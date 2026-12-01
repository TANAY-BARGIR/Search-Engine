import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import adminRoutes from './routes/adminRoutes.js';
import aiRoutes from './routes/aiRoutes.js';
import articleRoutes from './routes/articleRoutes.js';
import authRoutes from './routes/authRoutes.js';
import healthRoutes from './routes/healthRoutes.js';

export function createApp() {
  const app = express();

  app.use(
    cors({
      origin: (origin, callback) => callback(null, origin || true),
      credentials: true,
    })
  );
  app.use(express.json());
  app.use(cookieParser());

  app.use('/api', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/articles', articleRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/ai', aiRoutes);

  app.use((err, _req, res, _next) => {
    console.error('Unhandled Express error:', err);
    res.status(err.statusCode || 500).json({
      error: err.message || 'Internal Server Error',
    });
  });

  return app;
}
