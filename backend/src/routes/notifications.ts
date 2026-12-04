import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';

export const notificationsRouter = Router();

// Validation Schemas
const sendNotificationSchema = z.object({
  recipient_id: z.string().uuid(),
  title: z.string().min(1).max(255),
  message: z.string().min(1),
  type: z
    .enum([
      'payment_due',
      'payment_received',
      'loan_approved',
      'loan_overdue',
      'security_alert',
      'system_announcement',
    ])
    .default('payment_due'),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
  action_route: z.string().optional(),
  metadata: z.record(z.any()).optional().default({}),
});

const registerPushTokenSchema = z.object({
  profile_id: z.string().uuid(),
  expo_push_token: z.string().startsWith('ExponentPushToken['),
  device_type: z.enum(['ios', 'android', 'web']).optional(),
});

// Helper: Send Expo Push Notification
async function pushToExpoDevices(profileId: string, title: string, body: string, data?: any) {
  try {
    const res = await pool.query(
      `SELECT expo_push_token FROM public.device_push_tokens WHERE profile_id = $1 AND is_active = true`,
      [profileId]
    );

    const tokens = res.rows.map((r) => r.expo_push_token);
    if (tokens.length === 0) return;

    const messages = tokens.map((token) => ({
      to: token,
      sound: 'default',
      title,
      body,
      data: data || {},
    }));

    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Accept-encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(messages),
    });
  } catch (err) {
    console.warn('Expo push dispatch failed:', err);
  }
}

/**
 * GET /api/notifications
 * Query params:
 *   - recipient_id (UUID, required)
 *   - unread_only (boolean, optional)
 *   - limit (number, default 30)
 *   - offset (number, default 0)
 */
notificationsRouter.get('/', async (req: Request, res: Response) => {
  try {
    const { recipient_id, unread_only, limit = '30', offset = '0' } = req.query;

    if (!recipient_id || typeof recipient_id !== 'string') {
      return res.status(400).json({ error: 'recipient_id query parameter is required (UUID)' });
    }

    let query = `
      SELECT id, recipient_id, title, message, type, priority, is_read, read_at, action_route, metadata, created_at
      FROM public.notifications
      WHERE recipient_id = $1
    `;
    const params: any[] = [recipient_id];

    if (unread_only === 'true') {
      query += ` AND is_read = false`;
    }

    query += ` ORDER BY created_at DESC LIMIT $2 OFFSET $3`;
    params.push(parseInt(limit as string, 10) || 30, parseInt(offset as string, 10) || 0);

    const result = await pool.query(query, params);

    // Also get unread count
    const unreadCountRes = await pool.query(
      `SELECT count(*)::int as unread_count FROM public.notifications WHERE recipient_id = $1 AND is_read = false`,
      [recipient_id]
    );

    return res.json({
      notifications: result.rows,
      unread_count: unreadCountRes.rows[0]?.unread_count || 0,
    });
  } catch (err: any) {
    console.error('Error fetching notifications:', err);
    return res.status(500).json({ error: 'Internal server error', details: err.message });
  }
});

/**
 * POST /api/notifications
 * Dispatch a new notification to a user & fire Expo Push Notification
 */
notificationsRouter.post('/', async (req: Request, res: Response) => {
  try {
    const parsed = sendNotificationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation failed', details: parsed.error.format() });
    }

    const { recipient_id, title, message, type, priority, action_route, metadata } = parsed.data;

    const query = `
      INSERT INTO public.notifications (recipient_id, title, message, type, priority, action_route, metadata)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING *;
    `;
    const result = await pool.query(query, [
      recipient_id,
      title,
      message,
      type,
      priority,
      action_route || null,
      JSON.stringify(metadata),
    ]);

    const createdNotification = result.rows[0];

    // Trigger Mobile Push Notification in background
    pushToExpoDevices(recipient_id, title, message, {
      notification_id: createdNotification.id,
      action_route,
      ...metadata,
    });

    return res.status(201).json({
      message: 'Notification sent successfully',
      notification: createdNotification,
    });
  } catch (err: any) {
    console.error('Error creating notification:', err);
    return res.status(500).json({ error: 'Failed to create notification', details: err.message });
  }
});

/**
 * PATCH /api/notifications/:id/read
 * Mark a single notification as read
 */
notificationsRouter.patch('/:id/read', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const query = `
      UPDATE public.notifications
      SET is_read = true, read_at = NOW()
      WHERE id = $1
      RETURNING *;
    `;
    const result = await pool.query(query, [id]);

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Notification not found' });
    }

    return res.json({
      message: 'Notification marked as read',
      notification: result.rows[0],
    });
  } catch (err: any) {
    console.error('Error updating notification:', err);
    return res.status(500).json({ error: 'Failed to update notification', details: err.message });
  }
});

/**
 * POST /api/notifications/mark-all-read
 * Mark all notifications for a recipient as read
 */
notificationsRouter.post('/mark-all-read', async (req: Request, res: Response) => {
  try {
    const { recipient_id } = req.body;
    if (!recipient_id) {
      return res.status(400).json({ error: 'recipient_id is required' });
    }

    const query = `
      UPDATE public.notifications
      SET is_read = true, read_at = NOW()
      WHERE recipient_id = $1 AND is_read = false;
    `;
    const result = await pool.query(query, [recipient_id]);

    return res.json({
      message: 'All notifications marked as read',
      updated_count: result.rowCount,
    });
  } catch (err: any) {
    console.error('Error marking all notifications as read:', err);
    return res.status(500).json({ error: 'Failed to mark notifications as read', details: err.message });
  }
});

/**
 * DELETE /api/notifications/:id
 * Delete a notification
 */
notificationsRouter.delete('/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const result = await pool.query(`DELETE FROM public.notifications WHERE id = $1 RETURNING id`, [id]);

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Notification not found' });
    }

    return res.json({ message: 'Notification deleted successfully' });
  } catch (err: any) {
    console.error('Error deleting notification:', err);
    return res.status(500).json({ error: 'Failed to delete notification', details: err.message });
  }
});

/**
 * POST /api/notifications/push-token
 * Register device Expo push token for user
 */
notificationsRouter.post('/push-token', async (req: Request, res: Response) => {
  try {
    const parsed = registerPushTokenSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation failed', details: parsed.error.format() });
    }

    const { profile_id, expo_push_token, device_type } = parsed.data;

    const query = `
      INSERT INTO public.device_push_tokens (profile_id, expo_push_token, device_type, is_active, last_used_at)
      VALUES ($1, $2, $3, true, NOW())
      ON CONFLICT (profile_id, expo_push_token)
      DO UPDATE SET is_active = true, last_used_at = NOW()
      RETURNING *;
    `;
    const result = await pool.query(query, [profile_id, expo_push_token, device_type || null]);

    return res.json({
      message: 'Push token registered successfully',
      device: result.rows[0],
    });
  } catch (err: any) {
    console.error('Error registering push token:', err);
    return res.status(500).json({ error: 'Failed to register push token', details: err.message });
  }
});
