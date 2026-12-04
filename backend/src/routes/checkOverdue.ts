import { Router, Request, Response } from 'express';
import { pool } from '../db.js';

export const checkOverdueRouter = Router();

export async function runOverdueLoanCheck(recipientId?: string) {
  let userId = recipientId;
  if (!userId) {
    const p = await pool.query(`SELECT id FROM public.profiles ORDER BY created_at ASC LIMIT 1`);
    userId = p.rows[0]?.id;
  }

  if (!userId) {
    return { userId: null, new_notifications: 0, overdue_scanned: 0, upcoming_scanned: 0 };
  }

  // 1. Scan for overdue loans
  const overdueLoans = await pool.query(`
    SELECT l.id, l.loan_reference, l.balance_remaining, l.due_date, b.name as borrower_name, b.id as borrower_id
    FROM public.loans l
    JOIN public.borrowers b ON b.id = l.borrower_id
    WHERE l.due_date <= CURRENT_DATE 
      AND l.balance_remaining > 0 
      AND l.status != 'paid_off'
  `);

  let createdCount = 0;

  for (const loan of overdueLoans.rows) {
    const title = `Overdue: ${loan.borrower_name}`;
    const message = `Loan ${loan.loan_reference} has an overdue balance of R ${Number(loan.balance_remaining).toLocaleString('en-ZA', { minimumFractionDigits: 2 })}.`;

    const dup = await pool.query(
      `SELECT id FROM public.notifications 
       WHERE recipient_id = $1 
         AND title = $2 
         AND created_at::date = CURRENT_DATE`,
      [userId, title]
    );

    if (dup.rowCount === 0) {
      await pool.query(
        `INSERT INTO public.notifications (recipient_id, title, message, type, priority, action_route, metadata)
         VALUES ($1, $2, $3, 'loan_overdue', 'high', $4, $5)`,
        [
          userId,
          title,
          message,
          `/(tabs)/borrowers/${loan.borrower_id}`,
          JSON.stringify({ loan_id: loan.id, borrower_id: loan.borrower_id, amount: loan.balance_remaining }),
        ]
      );
      createdCount++;
    }
  }

  // 2. Scan for loans due within 3 days
  const upcomingLoans = await pool.query(`
    SELECT l.id, l.loan_reference, l.balance_remaining, l.due_date, b.name as borrower_name, b.id as borrower_id
    FROM public.loans l
    JOIN public.borrowers b ON b.id = l.borrower_id
    WHERE l.due_date > CURRENT_DATE 
      AND l.due_date <= CURRENT_DATE + INTERVAL '3 days'
      AND l.balance_remaining > 0 
      AND l.status != 'paid_off'
  `);

  for (const loan of upcomingLoans.rows) {
    const title = `Upcoming Payment: ${loan.borrower_name}`;
    const message = `Loan ${loan.loan_reference} is due soon (${loan.due_date}) for R ${Number(loan.balance_remaining).toLocaleString('en-ZA', { minimumFractionDigits: 2 })}.`;

    const dup = await pool.query(
      `SELECT id FROM public.notifications 
       WHERE recipient_id = $1 
         AND title = $2 
         AND created_at::date = CURRENT_DATE`,
      [userId, title]
    );

    if (dup.rowCount === 0) {
      await pool.query(
        `INSERT INTO public.notifications (recipient_id, title, message, type, priority, action_route, metadata)
         VALUES ($1, $2, $3, 'payment_due', 'medium', $4, $5)`,
        [
          userId,
          title,
          message,
          `/(tabs)/borrowers/${loan.borrower_id}`,
          JSON.stringify({ loan_id: loan.id, borrower_id: loan.borrower_id, amount: loan.balance_remaining }),
        ]
      );
      createdCount++;
    }
  }

  return {
    userId,
    new_notifications: createdCount,
    overdue_scanned: overdueLoans.rowCount ?? 0,
    upcoming_scanned: upcomingLoans.rowCount ?? 0,
  };
}

/**
 * POST /api/notifications/check-overdue
 * Scans active loans for overdue or upcoming payments and inserts notifications
 */
checkOverdueRouter.post('/check-overdue', async (req: Request, res: Response) => {
  try {
    const { recipient_id } = req.body || {};
    const result = await runOverdueLoanCheck(recipient_id);

    if (!result.userId) {
      return res.status(400).json({ error: 'No recipient profile found' });
    }

    res.json({
      success: true,
      new_notifications: result.new_notifications,
      overdue_scanned: result.overdue_scanned,
      upcoming_scanned: result.upcoming_scanned,
    });
  } catch (err: any) {
    console.error('Error scanning overdue loans:', err);
    res.status(500).json({ error: 'Failed to scan loans', details: err.message });
  }
});
