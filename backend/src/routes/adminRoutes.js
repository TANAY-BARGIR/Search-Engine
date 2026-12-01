import { Router } from 'express';
import { adminService } from '../services/adminService.js';
import { authService, SESSION_COOKIE } from '../services/authService.js';

const router = Router();

function requireAdmin(req, res, next) {
  const sessionToken = req.cookies?.[SESSION_COOKIE];
  if (!authService.isAdmin(sessionToken)) {
    return res
      .status(403)
      .json({ error: 'Admin access required to view statistics.' });
  }
  return next();
}

router.use(requireAdmin);

router.get('/overview', async (_req, res) => {
  res.json(await adminService.getOverviewStats());
});

router.get('/queries/popular', async (req, res) => {
  res.json(await adminService.getPopularQueries(req.query.limit ?? 15));
});

router.get('/queries/zero-results', async (req, res) => {
  res.json(await adminService.getZeroResultQueries(req.query.limit ?? 15));
});

router.get('/queries/recent', async (req, res) => {
  res.json(await adminService.getRecentQueries(req.query.limit ?? 50));
});

router.get('/queries/categories', async (_req, res) => {
  res.json(await adminService.getSearchCategoryFilterDistribution());
});

router.get('/corpus/categories', async (_req, res) => {
  res.json(await adminService.getCategoryAnalytics());
});

router.get('/corpus/top-articles', async (req, res) => {
  res.json(await adminService.getTopArticles(req.query.limit ?? 10));
});

router.post('/reindex', async (_req, res) => {
  res.json(await adminService.reindexCorpus());
});

router.delete('/logs/clear', async (_req, res) => {
  res.json(await adminService.clearLogs());
});

export default router;
