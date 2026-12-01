import { Router } from 'express';
import { testConnection } from '../config/database.js';

const router = Router();

/**
 * GET /api/health
 * Returns application and database connection status.
 */
router.get('/health', async (_req, res) => {
  const dbConnected = await testConnection();
  const payload = {
    status: 'UP',
    backend: 'Node.js + Express is running',
    database: dbConnected ? 'CONNECTED' : 'DISCONNECTED',
  };

  if (dbConnected) {
    return res.json(payload);
  }

  return res.status(503).json({
    ...payload,
    message:
      'Unable to connect to MySQL database. Please verify MySQL service is running.',
  });
});

export default router;
