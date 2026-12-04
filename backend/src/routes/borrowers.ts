import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';

export const borrowersRouter = Router();

// Validation Schemas
const createBorrowerSchema = z.object({
  name: z.string().min(2),
  phone: z.string().optional(),
  email: z.string().email().optional().or(z.literal('')),
  location: z.string().optional(),
  risk: z.enum(['Low', 'Moderate', 'High']).default('Low'),
  national_id: z.string().optional(),
  notes: z.string().optional(),
});

/**
 * GET /api/borrowers
 * Returns all borrowers with their aggregated active loans, balances, and loan details
 */
borrowersRouter.get('/', async (req: Request, res: Response) => {
  try {
    const { search, risk } = req.query;

    let query = `
      SELECT 
        b.id,
        b.name,
        b.phone,
        b.email,
        b.national_id,
        COALESCE(b.location, 'Johannesburg, Gauteng') as location,
        COALESCE(b.risk, 'Low') as risk,
        COALESCE(b.notes, '') as notes,
        b.created_at,
        b.updated_at,
        COALESCE(
          json_agg(
            json_build_object(
              'id', l.loan_reference,
              'title', l.title,
              'principal', concat('R ', to_char(l.principal_amount, 'FM999,999,990.00')),
              'outstanding', concat('R ', to_char(l.balance_remaining, 'FM999,999,990.00')),
              'disbursedDate', to_char(l.start_date, 'DD Mon YYYY'),
              'dueDate', to_char(l.due_date, 'DD Mon YYYY'),
              'status', CASE 
                WHEN l.status = 'paid_off' THEN 'Completed'
                WHEN l.due_date < CURRENT_DATE AND l.balance_remaining > 0 THEN 'Overdue'
                ELSE 'Current'
              END,
              'paidAmount', concat('R ', to_char(COALESCE(p_totals.total_paid, 0), 'FM999,999,990.00')),
              'progress', CASE 
                WHEN (l.principal_amount + COALESCE(p_totals.total_paid, 0)) > 0 
                THEN LEAST(100, ROUND((COALESCE(p_totals.total_paid, 0) / (COALESCE(p_totals.total_paid, 0) + l.balance_remaining)) * 100))
                ELSE 0
              END,
              'paymentHistory', COALESCE(l_payments.history, '[]'::json)
            )
          ) FILTER (WHERE l.id IS NOT NULL),
          '[]'::json
        ) as loans
      FROM public.borrowers b
      LEFT JOIN public.loans l ON l.borrower_id = b.id
      LEFT JOIN (
        SELECT loan_id, SUM(amount) as total_paid
        FROM public.payments
        GROUP BY loan_id
      ) p_totals ON p_totals.loan_id = l.id
      LEFT JOIN (
        SELECT 
          p.loan_id,
          json_agg(
            json_build_object(
              'id', p.id,
              'date', to_char(p.paid_at, 'DD Mon'),
              'amount', concat('R ', to_char(p.amount, 'FM999,999,990.00')),
              'method', p.payment_method,
              'status', 'Completed'
            ) ORDER BY p.paid_at DESC
          ) as history
        FROM public.payments p
        GROUP BY p.loan_id
      ) l_payments ON l_payments.loan_id = l.id
      WHERE 1=1
    `;

    const params: any[] = [];
    if (risk && risk !== 'All') {
      params.push(risk);
      query += ` AND b.risk = $${params.length}`;
    }

    if (search) {
      params.push(`%${search}%`);
      query += ` AND (b.name ILIKE $${params.length} OR b.phone ILIKE $${params.length} OR b.email ILIKE $${params.length})`;
    }

    query += ` GROUP BY b.id ORDER BY b.created_at DESC`;

    const result = await pool.query(query, params);

    // Format output to match Pelot Borrower interface
    const formatted = result.rows.map((row) => {
      const loans = row.loans || [];
      const activeLoans = loans.filter((l: any) => l.status !== 'Completed').length;
      
      const totalOutNum = loans.reduce((sum: number, l: any) => {
        const val = parseFloat(l.outstanding.replace(/[^0-9.-]+/g, '')) || 0;
        return sum + val;
      }, 0);

      const latestPayment = loans
        .flatMap((l: any) => l.paymentHistory || [])
        .sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];

      return {
        id: row.id,
        name: row.name,
        phone: row.phone || '',
        email: row.email || '',
        location: row.location,
        risk: row.risk,
        totalOutstanding: `R ${totalOutNum.toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        nextDue: loans[0] ? `${loans[0].outstanding} • ${loans[0].dueDate}` : 'No active due date',
        lastPayment: latestPayment ? `${latestPayment.amount} • ${latestPayment.date}` : 'None recorded',
        repaymentRate: row.risk === 'Low' ? '96%' : row.risk === 'Moderate' ? '84%' : '68%',
        activeLoans,
        notes: row.notes,
        loans,
      };
    });

    res.json({ borrowers: formatted, count: formatted.length });
  } catch (err: any) {
    console.error('Error fetching borrowers:', err);
    res.status(500).json({ error: 'Failed to fetch borrowers', details: err.message });
  }
});

/**
 * GET /api/borrowers/:id
 */
borrowersRouter.get('/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const result = await pool.query(`SELECT * FROM public.borrowers WHERE id = $1`, [id]);

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Borrower not found' });
    }

    res.json({ borrower: result.rows[0] });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch borrower', details: err.message });
  }
});

/**
 * POST /api/borrowers
 */
borrowersRouter.post('/', async (req: Request, res: Response) => {
  try {
    const parsed = createBorrowerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation failed', details: parsed.error.format() });
    }

    const { name, phone, email, location, risk, national_id, notes } = parsed.data;

    const result = await pool.query(
      `INSERT INTO public.borrowers (name, phone, email, location, risk, national_id, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [name, phone, email || null, location || 'Johannesburg, Gauteng', risk, national_id || null, notes || '']
    );

    res.status(201).json({ borrower: result.rows[0] });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to create borrower', details: err.message });
  }
});

/**
 * DELETE /api/borrowers/:id
 */
borrowersRouter.delete('/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    await pool.query(`DELETE FROM public.borrowers WHERE id = $1`, [id]);
    res.json({ success: true, message: 'Borrower deleted successfully' });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to delete borrower', details: err.message });
  }
});
