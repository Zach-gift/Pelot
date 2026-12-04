import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { authRouter } from './routes/auth.js';
import { notificationsRouter } from './routes/notifications.js';
import { borrowersRouter } from './routes/borrowers.js';
import { loansRouter } from './routes/loans.js';
import { paymentsRouter } from './routes/payments.js';
import { checkOverdueRouter, runOverdueLoanCheck } from './routes/checkOverdue.js';
import { statsRouter } from './routes/stats.js';
import { pool } from './db.js';

dotenv.config({ override: true });

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors());
app.use(express.json());

// Health Check
app.get('/health', async (req, res) => {
  try {
    const dbRes = await pool.query('SELECT NOW()');
    res.json({
      status: 'ok',
      service: 'pelot-backend',
      timestamp: dbRes.rows[0].now,
    });
  } catch (err: any) {
    res.status(500).json({ status: 'db_error', message: err.message });
  }
});

// Mount Routes
app.use('/api/auth', authRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/notifications', checkOverdueRouter);
app.use('/api/borrowers', borrowersRouter);
app.use('/api/loans', loansRouter);
app.use('/api/payments', paymentsRouter);
app.use('/api/stats', statsRouter);

const OVERDUE_SCAN_INTERVAL_MS = 6 * 60 * 60 * 1000;

app.listen(PORT, () => {
  console.log(`🚀 Pelot Backend API server running on port ${PORT}`);

  // Run automated overdue & upcoming loan scan shortly after startup and every 6 hours
  setTimeout(() => {
    runOverdueLoanCheck().catch((err) =>
      console.warn('Initial overdue loan scan skipped:', err?.message || err)
    );
  }, 10_000).unref();

  setInterval(() => {
    runOverdueLoanCheck().catch((err) =>
      console.warn('Scheduled overdue loan scan failed:', err?.message || err)
    );
  }, OVERDUE_SCAN_INTERVAL_MS).unref();
});

