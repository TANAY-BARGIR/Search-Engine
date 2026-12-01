import { Router } from 'express';
import { aiService } from '../services/aiService.js';

const router = Router();

router.get('/overview', async (req, res) => {
  const query = typeof req.query.q === 'string' ? req.query.q : '';
  const category =
    typeof req.query.category === 'string' && req.query.category
      ? req.query.category
      : 'all';
  return res.json(await aiService.generateOverview(query, category));
});

router.post('/overview', async (req, res) => {
  const payload = req.body || {};
  const query = payload.query ?? payload.q ?? '';
  const category = payload.category ?? 'all';
  return res.json(await aiService.generateOverview(query, category));
});

router.post('/followup', async (req, res) => {
  const payload = req.body || {};
  const query = payload.query ?? '';
  const context = payload.context ?? '';
  const question = payload.question ?? '';
  return res.json(await aiService.answerFollowUp(query, context, question));
});

router.get('/status', (_req, res) => {
  return res.json(aiService.getStatus());
});

export default router;
