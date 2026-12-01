import { pool, testConnection } from '../config/database.js';
import { articleService } from './articleService.js';

export const adminService = {
  /**
   * Ensures the search_logs table exists for analytics tracking.
   */
  async init() {
    const sql = `
      CREATE TABLE IF NOT EXISTS search_logs (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        query VARCHAR(255) NOT NULL,
        category_filter VARCHAR(100) DEFAULT 'all',
        hits_count INT NOT NULL DEFAULT 0,
        took_ms BIGINT NOT NULL DEFAULT 0,
        did_you_mean VARCHAR(255),
        user_ip VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        KEY idx_created_at (created_at),
        KEY idx_query (query)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `;

    try {
      await pool.query(sql);
    } catch (err) {
      console.error('Notice: Could not auto-create search_logs table on init:', err.message);
    }
  },

  /**
   * Asynchronously logs an executed search query without blocking the search response.
   */
  logSearch(query, categoryFilter, hitsCount, tookMs, didYouMean) {
    if (!query || !query.trim()) return;

    const cleanQuery = query.trim().slice(0, 255);
    const cat = categoryFilter && categoryFilter.trim() ? categoryFilter.trim() : 'all';
    const dym = didYouMean && didYouMean.trim() ? didYouMean.trim().slice(0, 255) : null;

    setImmediate(async () => {
      try {
        await pool.execute(
          'INSERT INTO search_logs (query, category_filter, hits_count, took_ms, did_you_mean) VALUES (?, ?, ?, ?, ?)',
          [cleanQuery, cat, hitsCount, tookMs, dym]
        );
      } catch (err) {
        console.error('Failed to log search event:', err.message);
      }
    });
  },

  async getOverviewStats() {
    let totalSearches = 0;
    let avgLatency = 0;
    let zeroResultsCount = 0;
    let typoCorrectionsCount = 0;

    try {
      const [rows] = await pool.query(`
        SELECT
          COUNT(*) AS total_searches,
          COALESCE(AVG(took_ms), 0) AS avg_latency,
          COALESCE(SUM(CASE WHEN hits_count = 0 THEN 1 ELSE 0 END), 0) AS zero_results,
          COALESCE(SUM(CASE WHEN did_you_mean IS NOT NULL AND did_you_mean != '' THEN 1 ELSE 0 END), 0) AS typo_count
        FROM search_logs
      `);
      if (rows.length > 0) {
        totalSearches = Number(rows[0].total_searches || 0);
        avgLatency = Number(rows[0].avg_latency || 0);
        zeroResultsCount = Number(rows[0].zero_results || 0);
        typoCorrectionsCount = Number(rows[0].typo_count || 0);
      }
    } catch (err) {
      console.error('Error fetching overview stats from search_logs:', err.message);
    }

    let totalCorpusWords = 0;
    let dbArticleCount = 0;
    try {
      const [rows] = await pool.query(
        'SELECT COUNT(*) AS total_articles, COALESCE(SUM(word_count), 0) AS total_words FROM articles'
      );
      if (rows.length > 0) {
        dbArticleCount = Number(rows[0].total_articles || 0);
        totalCorpusWords = Number(rows[0].total_words || 0);
      }
    } catch (err) {
      console.error('Error fetching corpus stats:', err.message);
    }

    const dbConnected = await testConnection();

    return {
      totalSearches,
      avgLatencyMs: Math.round(avgLatency * 10) / 10,
      zeroResultsCount,
      typoCorrectionsCount,
      totalDocuments: dbArticleCount > 0 ? dbArticleCount : articleService.getIndexedDocumentCount(),
      totalVocabulary: articleService.getVocabularySize(),
      totalCorpusWords,
      avgDocLength: Math.round(articleService.getAvgDocLength()),
      bm25Parameters: articleService.getBM25Parameters(),
      databaseStatus: dbConnected ? 'CONNECTED' : 'DISCONNECTED',
      engineStatus: 'ONLINE',
    };
  },

  async getPopularQueries(limit = 15) {
    const safeLimit = Math.max(1, Number.parseInt(limit, 10) || 15);
    try {
      const [rows] = await pool.query(
        `SELECT query,
                COUNT(*) AS search_count,
                ROUND(AVG(hits_count)) AS avg_hits,
                ROUND(AVG(took_ms), 1) AS avg_latency,
                MAX(created_at) AS last_searched
         FROM search_logs
         GROUP BY query
         ORDER BY search_count DESC, last_searched DESC
         LIMIT ?`,
        [safeLimit]
      );
      return rows.map((row) => ({
        query: row.query,
        searchCount: Number(row.search_count || 0),
        avgHits: Number(row.avg_hits || 0),
        avgLatency: Number(row.avg_latency || 0),
        lastSearched: row.last_searched,
      }));
    } catch (err) {
      console.error('Error fetching popular queries:', err.message);
      return [];
    }
  },

  async getZeroResultQueries(limit = 15) {
    const safeLimit = Math.max(1, Number.parseInt(limit, 10) || 15);
    try {
      const [rows] = await pool.query(
        `SELECT query,
                COUNT(*) AS frequency,
                MAX(created_at) AS last_attempted
         FROM search_logs
         WHERE hits_count = 0
         GROUP BY query
         ORDER BY frequency DESC, last_attempted DESC
         LIMIT ?`,
        [safeLimit]
      );
      return rows.map((row) => ({
        query: row.query,
        frequency: Number(row.frequency || 0),
        lastAttempted: row.last_attempted,
      }));
    } catch (err) {
      console.error('Error fetching zero result queries:', err.message);
      return [];
    }
  },

  async getRecentQueries(limit = 50) {
    const safeLimit = Math.max(1, Number.parseInt(limit, 10) || 50);
    try {
      const [rows] = await pool.query(
        `SELECT id, query, category_filter, hits_count, took_ms, did_you_mean, created_at
         FROM search_logs
         ORDER BY id DESC
         LIMIT ?`,
        [safeLimit]
      );
      return rows.map((row) => ({
        id: Number(row.id),
        query: row.query,
        categoryFilter: row.category_filter,
        hitsCount: Number(row.hits_count || 0),
        tookMs: Number(row.took_ms || 0),
        didYouMean: row.did_you_mean,
        createdAt: row.created_at,
      }));
    } catch (err) {
      console.error('Error fetching recent queries:', err.message);
      return [];
    }
  },

  async getSearchCategoryFilterDistribution() {
    try {
      const [rows] = await pool.query(
        `SELECT category_filter, COUNT(*) AS query_count
         FROM search_logs
         GROUP BY category_filter
         ORDER BY query_count DESC`
      );
      return rows.map((row) => {
        const cat = row.category_filter;
        const normalized =
          !cat || !cat.trim() || cat.trim().toLowerCase() === 'all' ? 'All Domains' : cat;
        return {
          category: normalized,
          queryCount: Number(row.query_count || 0),
        };
      });
    } catch (err) {
      console.error('Error fetching search category distribution:', err.message);
      return [];
    }
  },

  async getCategoryAnalytics() {
    try {
      const [rows] = await pool.query(
        `SELECT category,
                COUNT(*) AS doc_count,
                SUM(word_count) AS total_words,
                ROUND(AVG(word_count)) AS avg_words,
                MIN(word_count) AS min_words,
                MAX(word_count) AS max_words
         FROM articles
         GROUP BY category
         ORDER BY doc_count DESC`
      );
      const grandTotalDocs = articleService.getIndexedDocumentCount();
      return rows.map((row) => {
        const docCount = Number(row.doc_count || 0);
        const percentage = grandTotalDocs > 0 ? (docCount / grandTotalDocs) * 100.0 : 0.0;
        return {
          category: row.category,
          docCount,
          totalWords: Number(row.total_words || 0),
          avgWords: Number(row.avg_words || 0),
          minWords: Number(row.min_words || 0),
          maxWords: Number(row.max_words || 0),
          percentage: Math.round(percentage * 10) / 10,
        };
      });
    } catch (err) {
      console.error('Error fetching category analytics:', err.message);
      return [];
    }
  },

  async getTopArticles(limit = 10) {
    const safeLimit = Math.max(1, Number.parseInt(limit, 10) || 10);
    try {
      const [rows] = await pool.query(
        `SELECT id, title, category, url, word_count
         FROM articles
         ORDER BY word_count DESC
         LIMIT ?`,
        [safeLimit]
      );
      return rows.map((row) => ({
        id: Number(row.id),
        title: row.title,
        category: row.category,
        url: row.url,
        wordCount: Number(row.word_count || 0),
      }));
    } catch (err) {
      console.error('Error fetching top articles:', err.message);
      return [];
    }
  },

  async reindexCorpus() {
    const start = Date.now();
    try {
      await articleService.loadAndIndexArticles();
      const durationMs = Date.now() - start;
      return {
        status: 'SUCCESS',
        message: 'Inverted index successfully rebuilt from database.',
        documentsIndexed: articleService.getIndexedDocumentCount(),
        vocabularySize: articleService.getVocabularySize(),
        avgDocLength: Math.round(articleService.getAvgDocLength()),
        durationMs,
      };
    } catch (err) {
      return {
        status: 'ERROR',
        message: `Failed to rebuild index: ${err.message}`,
      };
    }
  },

  async clearLogs() {
    try {
      await pool.query('TRUNCATE TABLE search_logs');
      return {
        status: 'SUCCESS',
        message: 'Search logs cleared successfully.',
      };
    } catch (err) {
      return {
        status: 'ERROR',
        message: `Failed to clear search logs: ${err.message}`,
      };
    }
  },
};
