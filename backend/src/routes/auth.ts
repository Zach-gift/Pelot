import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import { pool } from '../db.js';
import { hashSecret, verifySecret, generateToken } from '../utils/crypto.js';

// Validation Schemas
const registerSchema = z.object({
  username: z.string().min(2).max(50),
  email: z.string().email(),
  password: z.string().min(8),
  pin: z.string().regex(/^\d{4}$/, 'PIN must be exactly 4 digits').optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const pinLoginSchema = z.object({
  email_or_username: z.string().min(1),
  pin: z.string().regex(/^\d{4}$/, 'PIN must be exactly 4 digits'),
});

const setPinSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  pin: z.string().regex(/^\d{4}$/, 'PIN must be exactly 4 digits'),
});

const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

const resetPasswordSchema = z.object({
  email: z.string().email(),
  code: z.string().regex(/^\d{6}$/, 'Reset code must be six digits'),
  password: z.string().min(8),
});

const RESET_CODE_LIFETIME_MINUTES = 15;
const PASSWORD_RESET_RESPONSE =
  'If an account exists for that email, a password reset code has been sent.';

async function sendPasswordResetCode(email: string, code: string): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.AUTH_FROM_EMAIL;
  if (!apiKey || !from) {
    throw new Error('Password reset email is not configured');
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [email],
      subject: 'Your Pelot password reset code',
      text: `Your Pelot password reset code is ${code}. It expires in ${RESET_CODE_LIFETIME_MINUTES} minutes. If you did not request this, you can ignore this email.`,
      html: `<p>Your Pelot password reset code is <strong>${code}</strong>.</p><p>It expires in ${RESET_CODE_LIFETIME_MINUTES} minutes. If you did not request this, you can ignore this email.</p>`,
    }),
  });

  if (!response.ok) {
    throw new Error(`Password reset email provider returned ${response.status}`);
  }
}

export function createAuthRouter(
  database: Pick<typeof pool, 'query' | 'connect'> = pool,
  sendResetCode: typeof sendPasswordResetCode = sendPasswordResetCode
): Router {
  const authRouter = Router();

  /**
   * POST /api/auth/register
   * Register a user profile with username, email, password, and optional PIN
   */
  authRouter.post('/register', async (req: Request, res: Response) => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Validation failed', details: parsed.error.format() });
      }

      const { username, email, password, pin } = parsed.data;
      const cleanEmail = email.trim().toLowerCase();
      const cleanUsername = username.trim();

      // Check if username or email is already taken
      const existing = await database.query(
        `SELECT id, email, username FROM public.profiles WHERE LOWER(email) = $1 OR LOWER(username) = $2 LIMIT 1`,
        [cleanEmail, cleanUsername.toLowerCase()]
      );

      if (existing.rowCount && existing.rowCount > 0) {
        const match = existing.rows[0];
        if (match.email.toLowerCase() === cleanEmail) {
          return res.status(409).json({ error: 'An account with this email already exists.' });
        }
        return res.status(409).json({ error: 'This username is already taken.' });
      }

      // Hash password & optional PIN
      const passwordHash = hashSecret(password);
      const pinHash = pin ? hashSecret(pin) : null;

      const result = await database.query(
        `INSERT INTO public.profiles (username, email, password_hash, pin_hash, role)
         VALUES ($1, $2, $3, $4, 'loan_officer')
         RETURNING id, username, email, role, created_at;`,
        [cleanUsername, cleanEmail, passwordHash, pinHash]
      );

      const user = result.rows[0];
      const token = generateToken();

      return res.status(201).json({
        message: 'Account registered successfully',
        token,
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          role: user.role,
          hasPin: Boolean(pinHash),
        },
      });
    } catch (err: any) {
      console.error('Error during registration:', err);
      return res.status(500).json({ error: 'Registration failed', details: err.message });
    }
  });

  /**
   * POST /api/auth/forgot-password
   * Send a short-lived reset code without disclosing whether an account exists
   */
  authRouter.post('/forgot-password', async (req: Request, res: Response) => {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }

    if (!process.env.RESEND_API_KEY || !process.env.AUTH_FROM_EMAIL) {
      return res.status(503).json({
        error: 'Password recovery is not configured. Please contact support.',
      });
    }

    const email = parsed.data.email.trim().toLowerCase();
    let resetCodeId: string | null = null;

    try {
      const profileResult = await database.query(
        `SELECT id, email FROM public.profiles WHERE LOWER(email) = $1 LIMIT 1`,
        [email]
      );

      if (profileResult.rowCount === 0) {
        return res.status(202).json({ message: PASSWORD_RESET_RESPONSE });
      }

      const profile = profileResult.rows[0];
      const recentCodes = await database.query(
        `SELECT COUNT(*)::int AS count
         FROM public.password_reset_codes
         WHERE profile_id = $1 AND created_at > NOW() - INTERVAL '15 minutes'`,
        [profile.id]
      );

      if (recentCodes.rows[0].count >= 3) {
        return res.status(202).json({ message: PASSWORD_RESET_RESPONSE });
      }

      const code = String(crypto.randomInt(100000, 1000000));
      const inserted = await database.query(
        `INSERT INTO public.password_reset_codes (profile_id, code_hash, expires_at)
         VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 minute'))
         RETURNING id`,
        [profile.id, hashSecret(code), RESET_CODE_LIFETIME_MINUTES]
      );
      resetCodeId = inserted.rows[0].id;

      await sendResetCode(profile.email, code);
      await database.query(
        `UPDATE public.password_reset_codes
         SET used_at = NOW()
         WHERE profile_id = $1 AND id <> $2 AND used_at IS NULL`,
        [profile.id, resetCodeId]
      );

      return res.status(202).json({ message: PASSWORD_RESET_RESPONSE });
    } catch (err) {
      if (resetCodeId) {
        try {
          await database.query('DELETE FROM public.password_reset_codes WHERE id = $1', [
            resetCodeId,
          ]);
        } catch (cleanupError) {
          console.error('Failed to remove unsent password reset code', cleanupError);
        }
      }
      console.error('Password reset request failed', err);
      return res.status(503).json({
        error: 'We could not send a reset code right now. Please try again later.',
      });
    }
  });

  /**
   * POST /api/auth/reset-password
   * Validate and consume a short-lived reset code
   */
  authRouter.post('/reset-password', async (req: Request, res: Response) => {
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Enter a valid email, six-digit code, and password of at least 8 characters.',
      });
    }

    const { code, password } = parsed.data;
    const email = parsed.data.email.trim().toLowerCase();
    const client = await database.connect();

    try {
      await client.query('BEGIN');
      const result = await client.query(
        `SELECT prc.id, prc.profile_id, prc.code_hash
         FROM public.password_reset_codes prc
         JOIN public.profiles p ON p.id = prc.profile_id
         WHERE LOWER(p.email) = $1
           AND prc.used_at IS NULL
           AND prc.expires_at > NOW()
           AND prc.attempt_count < 5
         ORDER BY prc.created_at DESC
         LIMIT 5
         FOR UPDATE OF prc`,
        [email]
      );

      const matchingCode = result.rows.find((row) =>
        verifySecret(code, row.code_hash)
      );
      if (!matchingCode) {
        await client.query(
          `UPDATE public.password_reset_codes prc
           SET attempt_count = attempt_count + 1
           FROM public.profiles p
           WHERE prc.profile_id = p.id
             AND LOWER(p.email) = $1
             AND prc.used_at IS NULL
             AND prc.expires_at > NOW()
             AND prc.attempt_count < 5`,
          [email]
        );
        await client.query('COMMIT');
        return res.status(400).json({
          error: 'That reset code is invalid or expired. Request a new code and try again.',
        });
      }

      const consumed = await client.query(
        `UPDATE public.password_reset_codes
         SET used_at = NOW()
         WHERE id = $1 AND used_at IS NULL AND expires_at > NOW()
         RETURNING profile_id`,
        [matchingCode.id]
      );
      if (consumed.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: 'That reset code is invalid or expired. Request a new code and try again.',
        });
      }

      await client.query(
        `UPDATE public.profiles
         SET password_hash = $1, updated_at = NOW()
         WHERE id = $2`,
        [hashSecret(password), consumed.rows[0].profile_id]
      );
      await client.query(
        `UPDATE public.password_reset_codes
         SET used_at = NOW()
         WHERE profile_id = $1 AND used_at IS NULL`,
        [consumed.rows[0].profile_id]
      );
      await client.query('COMMIT');

      return res.json({ message: 'Your password has been reset. You can now sign in.' });
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Password reset failed', err);
      return res.status(500).json({ error: 'Password reset failed. Please try again.' });
    } finally {
      client.release();
    }
  });

  /**
   * POST /api/auth/set-pin
   * Update or assign a 4-digit PIN after verifying the account password
   */
  authRouter.post('/set-pin', async (req: Request, res: Response) => {
    try {
      const parsed = setPinSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Enter your email, password, and a valid 4-digit PIN.' });
      }

      const { pin } = parsed.data;
      const email = parsed.data.email.trim().toLowerCase();
      const account = await database.query(
        `SELECT id, password_hash
         FROM public.profiles
         WHERE LOWER(email) = $1
         LIMIT 1`,
        [email]
      );
      if (
        account.rowCount !== 1 ||
        !account.rows[0].password_hash ||
        !verifySecret(parsed.data.password, account.rows[0].password_hash)
      ) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      const pinHash = hashSecret(pin);

      const result = await database.query(
        `UPDATE public.profiles
         SET pin_hash = $1, updated_at = NOW()
         WHERE id = $2
         RETURNING id, username, email;`,
        [pinHash, account.rows[0].id]
      );

      if (result.rowCount === 0) {
        return res.status(404).json({ error: 'Profile not found' });
      }

      return res.json({
        message: 'PIN successfully secured',
        profile_id: result.rows[0].id,
        hasPin: true,
      });
    } catch (err: any) {
      console.error('Error setting PIN:', err);
      return res.status(500).json({ error: 'Failed to update PIN', details: err.message });
    }
  });

  /**
   * POST /api/auth/login
   * Standard email + password authentication
   */
  authRouter.post('/login', async (req: Request, res: Response) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Email and password are required' });
      }

      const { email, password } = parsed.data;
      const cleanEmail = email.trim().toLowerCase();

      const result = await database.query(
        `SELECT id, username, email, password_hash, pin_hash, role
         FROM public.profiles
         WHERE LOWER(email) = $1 LIMIT 1;`,
        [cleanEmail]
      );

      if (result.rowCount === 0) {
        return res.status(401).json({ error: 'Invalid email or password' });
      }

      const user = result.rows[0];
      const passwordMatch = user.password_hash ? verifySecret(password, user.password_hash) : false;

      if (!passwordMatch) {
        return res.status(401).json({ error: 'Invalid email or password' });
      }

      const token = generateToken();

      return res.json({
        message: 'Login successful',
        token,
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          role: user.role,
          hasPin: Boolean(user.pin_hash),
        },
      });
    } catch (err: any) {
      console.error('Error during login:', err);
      return res.status(500).json({ error: 'Login failed', details: err.message });
    }
  });

  /**
   * POST /api/auth/pin-login
   * Fast PIN authentication for returning users
   */
  authRouter.post('/pin-login', async (req: Request, res: Response) => {
    try {
      const parsed = pinLoginSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid identifier or 4-digit PIN' });
      }

      const { email_or_username, pin } = parsed.data;
      const identifier = email_or_username.trim().toLowerCase();

      const result = await database.query(
        `SELECT id, username, email, pin_hash, role
         FROM public.profiles
         WHERE LOWER(email) = $1 OR LOWER(username) = $1 LIMIT 1;`,
        [identifier]
      );

      if (result.rowCount === 0) {
        return res.status(404).json({ error: 'User profile not found' });
      }

      const user = result.rows[0];
      if (!user.pin_hash) {
        return res.status(400).json({ error: 'No PIN is configured for this account. Please log in with password.' });
      }

      const pinMatch = verifySecret(pin, user.pin_hash);
      if (!pinMatch) {
        return res.status(401).json({ error: 'Incorrect PIN. Please try again.' });
      }

      const token = generateToken();

      return res.json({
        message: 'PIN verified successfully',
        token,
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          role: user.role,
          hasPin: true,
        },
      });
    } catch (err: any) {
      console.error('Error verifying PIN:', err);
      return res.status(500).json({ error: 'PIN verification failed', details: err.message });
    }
  });

  return authRouter;
}

export const authRouter = createAuthRouter();
