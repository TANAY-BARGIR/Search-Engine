import { Router } from 'express';
import { adminService } from '../services/adminService.js';
import { articleService } from '../services/articleService.js';
import {
  authService,
  GUEST_SEARCH_COOKIE,
  SESSION_COOKIE,
} from '../services/authService.js';

const router = Router();
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * GET /api/articles/count
 * Returns the total count of articles in the indexed corpus.
 */
router.get('/count', (_req, res) => {
  try {
    return res.json({ count: articleService.getArticleCount() });
  } catch {
    return res
      .status(500)
      .json({ error: 'Error occurred while fetching article count' });
  }
});

/**
 * GET /api/articles/search?q=java&category=...&page=1&pageSize=10
 * Performs multi-field Okapi BM25 ranking over the inverted index.
 */
router.get('/search', (req, res) => {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const category =
      typeof req.query.category === 'string' ? req.query.category : null;
    const page = Number.parseInt(req.query.page, 10) || 1;
    const pageSize = Number.parseInt(req.query.pageSize, 10) || 10;

    const sessionToken = req.cookies?.[SESSION_COOKIE];
    const guestCountStr = req.cookies?.[GUEST_SEARCH_COOKIE];
    const isAuthenticated = authService.getSession(sessionToken) !== null;

    if (!isAuthenticated && query.trim() !== '') {
      const parsed = Number.parseInt(guestCountStr, 10);
      const guestCount = Number.isNaN(parsed) ? 0 : parsed;

      if (page === 1 && guestCount >= 1) {
        return res.status(401).json({
          requiresAuth: true,
          error: 'Sign in required for a second search.',
        });
      }

      if (page === 1) {
        res.cookie(GUEST_SEARCH_COOKIE, String(guestCount + 1), {
          httpOnly: true,
          path: '/',
          maxAge: ONE_DAY_MS,
          sameSite: 'lax',
        });
      }
    }

    const response = articleService.searchArticles(query, category, page, pageSize);
    if (query.trim() !== '') {
      adminService.logSearch(
        query,
        category,
        response.totalHits,
        response.tookMs,
        response.didYouMean
      );
    }

    return res.json(response);
  } catch (err) {
    return res
      .status(500)
      .json({ error: `Error occurred while searching articles: ${err.message}` });
  }
});

export default router;
