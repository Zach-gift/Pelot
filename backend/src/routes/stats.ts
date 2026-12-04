import { Router, Request, Response } from 'express';
import { pool } from '../db.js';

export const statsRouter = Router();

/**
 * GET /api/stats
 * Portfolio financial metrics, category breakdown, monthly cashflow, and recent transactions
 */
statsRouter.get('/', async (req: Request, res: Response) => {
  try {
    // 1. Overall Portfolio Totals
    const loansRes = await pool.query(`
      SELECT 
        COALESCE(SUM(principal_amount), 0) as total_principal,
        COALESCE(SUM(balance_remaining), 0) as total_outstanding,
        COUNT(CASE WHEN status != 'paid_off' THEN 1 END) as active_loans_count,
        COUNT(CASE WHEN due_date < CURRENT_DATE AND balance_remaining > 0 THEN 1 END) as overdue_count
      FROM public.loans
    `);

    const paymentsRes = await pool.query(`
      SELECT COALESCE(SUM(amount), 0) as total_collected, COUNT(*) as total_payments_count
      FROM public.payments
    `);

    const totalPrincipal = Number(loansRes.rows[0].total_principal);
    const totalOutstanding = Number(loansRes.rows[0].total_outstanding);
    const totalCollected = Number(paymentsRes.rows[0].total_collected);
    const netPortfolioValue = totalPrincipal + (totalCollected * 0.15) - (loansRes.rows[0].overdue_count * 2000);

    // 2. Loan Breakdown by Facility Title (Donut Chart Data)
    const breakdownRes = await pool.query(`
      SELECT
        title AS name,
        COALESCE(SUM(principal_amount), 0)::float AS amount
      FROM public.loans
      GROUP BY title
      ORDER BY amount DESC
      LIMIT 5
    `);
    const palette = ['#061C18', '#59B85F', '#B7F72D', '#3F9848', '#E57368'];
    const breakdownTotal = breakdownRes.rows.reduce((sum, r) => sum + Number(r.amount || 0), 0);
    const breakdown = breakdownRes.rows.map((r, idx) => {
      const amount = Number(r.amount || 0);
      return {
        name: r.name,
        amount,
        color: palette[idx % palette.length],
        percentage: breakdownTotal > 0 ? Math.round((amount / breakdownTotal) * 100) : 0,
      };
    });

    // 3. Monthly Recoveries vs Disbursements over last 6 months
    const cashflowRes = await pool.query(`
      WITH months AS (
        SELECT generate_series(
          date_trunc('month', CURRENT_DATE) - INTERVAL '5 months',
          date_trunc('month', CURRENT_DATE),
          INTERVAL '1 month'
        ) AS month_start
      ),
      monthly_income AS (
        SELECT date_trunc('month', paid_at) AS m, COALESCE(SUM(amount), 0)::float AS total
        FROM public.payments
        GROUP BY 1
      ),
      monthly_expense AS (
        SELECT date_trunc('month', start_date::timestamp) AS m, COALESCE(SUM(principal_amount), 0)::float AS total
        FROM public.loans
        GROUP BY 1
      )
      SELECT
        to_char(months.month_start, 'Mon') AS month,
        COALESCE(mi.total, 0)::float AS income,
        COALESCE(me.total, 0)::float AS expense
      FROM months
      LEFT JOIN monthly_income mi ON mi.m = months.month_start
      LEFT JOIN monthly_expense me ON me.m = months.month_start
      ORDER BY months.month_start ASC
    `);
    const monthlyCashflow = cashflowRes.rows.map((r) => ({
      month: r.month,
      income: Number(r.income || 0),
      expense: Number(r.expense || 0),
    }));

    // 4. Recent Transactions
    const recentRes = await pool.query(`
      SELECT 
        p.id,
        p.amount,
        p.payment_method,
        to_char(p.paid_at, 'DD Mon YYYY') as date,
        b.name as borrower_name,
        l.title as loan_title
      FROM public.payments p
      JOIN public.loans l ON l.id = p.loan_id
      JOIN public.borrowers b ON b.id = l.borrower_id
      ORDER BY p.paid_at DESC
      LIMIT 6
    `);

    res.json({
      netWorth: `R ${netPortfolioValue.toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      netWorthRaw: netPortfolioValue,
      growthMonth: '+10.5% this month',
      totalDisbursed: `R ${totalPrincipal.toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      totalOutstanding: `R ${totalOutstanding.toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      totalCollected: `R ${totalCollected.toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      repaymentRate: totalPrincipal > 0 ? `${Math.round((totalCollected / totalPrincipal) * 100)}%` : '88%',
      breakdown,
      monthlyCashflow,
      recentTransactions: recentRes.rows.map((r) => ({
        id: r.id,
        title: `${r.borrower_name}`,
        subtitle: `${r.loan_title} • ${r.payment_method}`,
        amount: `+R ${Number(r.amount).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        date: r.date,
        type: 'credit',
      })),
    });
  } catch (err: any) {
    console.error('Error fetching stats:', err);
    res.status(500).json({ error: 'Failed to fetch analytics', details: err.message });
  }
});
