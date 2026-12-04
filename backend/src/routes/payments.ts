import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';

export const paymentsRouter = Router();

const recordPaymentSchema = z.object({
  loan_id: z.string().min(1),
  amount: z.number().positive(),
  payment_method: z.string().default('EFT'),
  notes: z.string().optional(),
});

/**
 * GET /api/payments
 */
paymentsRouter.get('/', async (req: Request, res: Response) => {
  try {
    const result = await pool.query(`
      SELECT 
        p.*,
        l.loan_reference,
        l.title as loan_title,
        b.id as borrower_id,
        b.name as borrower_name
      FROM public.payments p
      JOIN public.loans l ON l.id = p.loan_id
      JOIN public.borrowers b ON b.id = l.borrower_id
      ORDER BY p.paid_at DESC
    `);
    res.json({ payments: result.rows });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch payments', details: err.message });
  }
});

/**
 * POST /api/payments
 * Record a payment, update loan remaining balance and status
 */
paymentsRouter.post('/', async (req: Request, res: Response) => {
  const client = await pool.connect();
  try {
    const parsed = recordPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation failed', details: parsed.error.format() });
    }

    const { loan_id, amount, payment_method, notes } = parsed.data;

    await client.query('BEGIN');

    // 1. Fetch loan by UUID or loan_reference
    const loanRes = await client.query(
      `SELECT * FROM public.loans WHERE id::text = $1 OR loan_reference = $1 FOR UPDATE`,
      [loan_id]
    );
    if (loanRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Loan not found' });
    }

    const loan = loanRes.rows[0];
    const resolvedLoanId = loan.id;
    const newBalance = Math.max(0, Number(loan.balance_remaining) - amount);
    const newStatus = newBalance <= 0 ? 'paid_off' : loan.status;

    // 2. Insert payment
    const paymentRes = await client.query(
      `INSERT INTO public.payments (loan_id, amount, payment_method, notes, paid_at)
       VALUES ($1, $2, $3, $4, NOW())
       RETURNING *`,
      [resolvedLoanId, amount, payment_method, notes || '']
    );

    // 3. Update loan
    await client.query(
      `UPDATE public.loans 
       SET balance_remaining = $1, status = $2, updated_at = NOW()
       WHERE id = $3`,
      [newBalance, newStatus, resolvedLoanId]
    );

    await client.query('COMMIT');

    res.status(201).json({
      payment: paymentRes.rows[0],
      updatedLoan: {
        id: loan.id,
        loan_reference: loan.loan_reference,
        new_balance: newBalance,
        status: newStatus,
      },
    });
  } catch (err: any) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'Failed to record payment', details: err.message });
  } finally {
    client.release();
  }
});

const updatePaymentSchema = z.object({
  amount: z.number().positive().optional(),
  payment_method: z.string().min(1).optional(),
  paid_at: z.string().optional(),
  notes: z.string().optional(),
});

/**
 * PATCH /api/payments/:id
 * Edit a payment and atomically adjust the parent loan's remaining balance
 */
paymentsRouter.patch('/:id', async (req: Request, res: Response) => {
  const client = await pool.connect();
  try {
    const { id } = req.params;
    const parsed = updatePaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation failed', details: parsed.error.format() });
    }

    await client.query('BEGIN');

    const pmtRes = await client.query(`SELECT * FROM public.payments WHERE id = $1 FOR UPDATE`, [id]);
    if (pmtRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Payment not found' });
    }
    const payment = pmtRes.rows[0];

    const loanRes = await client.query(`SELECT * FROM public.loans WHERE id = $1 FOR UPDATE`, [payment.loan_id]);
    if (loanRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Parent loan not found' });
    }
    const loan = loanRes.rows[0];

    const oldAmount = Number(payment.amount);
    const nextAmount = parsed.data.amount !== undefined ? parsed.data.amount : oldAmount;
    const currentBalance = Number(loan.balance_remaining);
    const maxAllowed = currentBalance + oldAmount;

    if (nextAmount > maxAllowed) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Payment cannot exceed ${maxAllowed.toFixed(2)}` });
    }

    const newBalance = Math.max(0, currentBalance + oldAmount - nextAmount);
    const newStatus = newBalance <= 0 ? 'paid_off' : loan.status === 'paid_off' ? 'active' : loan.status;

    const updatedPmt = await client.query(
      `UPDATE public.payments
       SET amount = $1,
           payment_method = $2,
           paid_at = COALESCE($3::timestamptz, paid_at),
           notes = COALESCE($4, notes)
       WHERE id = $5
       RETURNING *`,
      [
        nextAmount,
        parsed.data.payment_method ?? payment.payment_method,
        parsed.data.paid_at || null,
        parsed.data.notes ?? null,
        id,
      ]
    );

    await client.query(
      `UPDATE public.loans SET balance_remaining = $1, status = $2, updated_at = NOW() WHERE id = $3`,
      [newBalance, newStatus, loan.id]
    );

    await client.query('COMMIT');
    res.json({ payment: updatedPmt.rows[0], new_balance: newBalance, status: newStatus });
  } catch (err: any) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'Failed to update payment', details: err.message });
  } finally {
    client.release();
  }
});

/**
 * DELETE /api/payments/:id
 * Delete a payment and restore its amount to the parent loan's remaining balance
 */
paymentsRouter.delete('/:id', async (req: Request, res: Response) => {
  const client = await pool.connect();
  try {
    const { id } = req.params;
    await client.query('BEGIN');

    const pmtRes = await client.query(`SELECT * FROM public.payments WHERE id = $1 FOR UPDATE`, [id]);
    if (pmtRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Payment not found' });
    }
    const payment = pmtRes.rows[0];

    const loanRes = await client.query(`SELECT * FROM public.loans WHERE id = $1 FOR UPDATE`, [payment.loan_id]);
    if (loanRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Parent loan not found' });
    }
    const loan = loanRes.rows[0];

    const restoredBalance = Number(loan.balance_remaining) + Number(payment.amount);
    const nextStatus = restoredBalance > 0 && loan.status === 'paid_off' ? 'active' : loan.status;

    await client.query(`DELETE FROM public.payments WHERE id = $1`, [id]);
    await client.query(
      `UPDATE public.loans SET balance_remaining = $1, status = $2, updated_at = NOW() WHERE id = $3`,
      [restoredBalance, nextStatus, loan.id]
    );

    await client.query('COMMIT');
    res.json({ success: true, restored_balance: restoredBalance, status: nextStatus });
  } catch (err: any) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'Failed to delete payment', details: err.message });
  } finally {
    client.release();
  }
});
