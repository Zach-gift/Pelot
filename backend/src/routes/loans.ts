import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';

export const loansRouter = Router();

const createLoanSchema = z.object({
  borrower_id: z.string().uuid(),
  title: z.string().default('Personal Loan'),
  principal_amount: z.number().positive(),
  interest_rate: z.number().min(0).default(0),
  term_months: z.number().int().positive().default(1),
  start_date: z.string().optional(),
  due_date: z.string(),
});

/**
 * GET /api/loans
 */
loansRouter.get('/', async (req: Request, res: Response) => {
  try {
    const result = await pool.query(`
      SELECT 
        l.*,
        b.name as borrower_name,
        b.phone as borrower_phone
      FROM public.loans l
      JOIN public.borrowers b ON b.id = l.borrower_id
      ORDER BY l.created_at DESC
    `);
    res.json({ loans: result.rows });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch loans', details: err.message });
  }
});

/**
 * POST /api/loans
 */
loansRouter.post('/', async (req: Request, res: Response) => {
  try {
    const parsed = createLoanSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation failed', details: parsed.error.format() });
    }

    const { borrower_id, title, principal_amount, interest_rate, term_months, start_date, due_date } = parsed.data;

    const totalAmount = interest_rate > 0 
      ? principal_amount * (1 + interest_rate / 100)
      : principal_amount;

    const loanReference = `LN-${Math.floor(1000 + Math.random() * 9000)}`;

    const result = await pool.query(
      `INSERT INTO public.loans (
        borrower_id, loan_reference, title, principal_amount, interest_rate, term_months, balance_remaining, start_date, due_date, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8, CURRENT_DATE), $9, 'active')
      RETURNING *`,
      [borrower_id, loanReference, title, principal_amount, interest_rate, term_months, totalAmount, start_date || null, due_date]
    );

    res.status(201).json({ loan: result.rows[0] });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to create loan', details: err.message });
  }
});

const updateLoanSchema = z.object({
  title: z.string().min(1).optional(),
  principal_amount: z.number().positive().optional(),
  balance_remaining: z.number().min(0).optional(),
  start_date: z.string().optional(),
  due_date: z.string().optional(),
  status: z.enum(['Current', 'Overdue', 'Completed', 'active', 'paid_off']).optional(),
});

/**
 * PATCH /api/loans/:id
 * Update a loan by UUID or loan_reference
 */
loansRouter.patch('/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const parsed = updateLoanSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation failed', details: parsed.error.format() });
    }

    const existing = await pool.query(
      `SELECT * FROM public.loans WHERE id::text = $1 OR loan_reference = $1 LIMIT 1`,
      [id]
    );
    if (existing.rowCount === 0) {
      return res.status(404).json({ error: 'Loan not found' });
    }

    const current = existing.rows[0];
    const data = parsed.data;
    const nextBalance =
      data.balance_remaining !== undefined ? data.balance_remaining : Number(current.balance_remaining);
    let nextStatus = data.status ?? current.status;
    if (nextBalance <= 0) {
      nextStatus = 'paid_off';
    } else if (nextStatus === 'Completed') {
      nextStatus = 'paid_off';
    } else if (nextStatus === 'Current') {
      nextStatus = 'active';
    }

    const updated = await pool.query(
      `UPDATE public.loans
       SET title = $1,
           principal_amount = $2,
           balance_remaining = $3,
           start_date = COALESCE($4, start_date),
           due_date = COALESCE($5, due_date),
           status = $6,
           updated_at = NOW()
       WHERE id = $7
       RETURNING *`,
      [
        data.title ?? current.title,
        data.principal_amount ?? Number(current.principal_amount),
        nextBalance,
        data.start_date || null,
        data.due_date || null,
        nextStatus,
        current.id,
      ]
    );

    res.json({ loan: updated.rows[0] });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to update loan', details: err.message });
  }
});

/**
 * DELETE /api/loans/:id
 * Delete a loan by UUID or loan_reference
 */
loansRouter.delete('/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const deleted = await pool.query(
      `DELETE FROM public.loans WHERE id::text = $1 OR loan_reference = $1 RETURNING id`,
      [id]
    );
    if (deleted.rowCount === 0) {
      return res.status(404).json({ error: 'Loan not found' });
    }
    res.json({ success: true, message: 'Loan deleted successfully' });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to delete loan', details: err.message });
  }
});
