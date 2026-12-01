import { distance as levenshteinDistance } from 'fastest-levenshtein';
import { stemmer } from 'stemmer';
import { pool } from '../config/database.js';

// BM25 Hyperparameters
const K1 = 1.2;
const B = 0.75;
const TITLE_WEIGHT = 3.5;
const CATEGORY_WEIGHT = 1.5;
const BODY_WEIGHT = 1.0;

// Special technical tokens preserved without stripping punctuation
const SPECIAL_TOKENS = new Set([
  'c++',
  'c#',
  '.net',
  'tcp/ip',
  'wi-fi',
  'node.js',
  'c',
  'r',
]);

const TOKEN_REGEX = /c\+\+|c#|\.net|tcp\/ip|wi-fi|node\.js|\b[a-z0-9]+(?:['-][a-z0-9]+)*\b/gi;

// Standard English stop words
const STOP_WORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'am', 'an', 'and', 'any', 'are',
  'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below', 'between', 'both', 'but',
  'by', 'could', 'did', 'do', 'does', 'doing', 'down', 'during', 'each', 'few', 'for', 'from',
  'further', 'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him',
  'himself', 'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself', 'just',
  'me', 'more', 'most', 'my', 'myself', 'no', 'nor', 'not', 'of', 'off', 'on', 'once',
  'only', 'or', 'other', 'our', 'ours', 'ourselves', 'out', 'over', 'own', 'same', 'she',
  'should', 'so', 'some', 'such', 'than', 'that', 'the', 'their', 'theirs', 'them', 'themselves',
  'then', 'there', 'these', 'they', 'this', 'those', 'through', 'to', 'too', 'under', 'until',
  'up', 'very', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'whom',
  'why', 'with', 'would', 'you', 'your', 'yours', 'yourself', 'yourselves',
]);

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

class ArticleService {
  constructor() {
    this.titleIndex = new Map();
    this.categoryIndex = new Map();
    this.bodyIndex = new Map();
    this.documents = new Map();
    this.docLengths = new Map();
    this.idfMap = new Map();
    this.vocabulary = new Set();
    this.avgdl = 1.0;
  }

  async init() {
    try {
      console.log('Initializing Okapi BM25 Index with Porter Stemmer...');
      await this.loadAndIndexArticles();
      console.log(
        `Okapi BM25 Index ready! Indexed ${this.documents.size} documents with ${this.vocabulary.size} unique vocabulary terms (avgdl=${this.avgdl.toFixed(1)}).`
      );
    } catch (err) {
      console.error('Failed to build Inverted Index on startup:', err.message);
    }
  }

  /**
   * Loads all articles from MySQL and builds multi-field BM25 inverted indexes.
   */
  async loadAndIndexArticles() {
    this.titleIndex.clear();
    this.categoryIndex.clear();
    this.bodyIndex.clear();
    this.documents.clear();
    this.docLengths.clear();
    this.idfMap.clear();
    this.vocabulary.clear();
    this.avgdl = 1.0;

    const [rows] = await pool.query(
      'SELECT id, title, url, category, word_count, text FROM articles'
    );

    for (const row of rows) {
      const id = Number(row.id);
      const article = {
        id,
        title: row.title || '',
        url: row.url || '',
        category: row.category || '',
        wordCount: Number(row.word_count || 0),
        text: row.text || '',
      };
      this.documents.set(id, article);
      this.indexDocument(article);
    }

    const totalDocuments = this.documents.size;
    if (totalDocuments === 0) return;

    let totalWeightedLength = 0.0;
    for (const len of this.docLengths.values()) {
      totalWeightedLength += len;
    }
    this.avgdl = totalWeightedLength / totalDocuments;

    // Precompute BM25 IDF for all terms in vocabulary
    for (const term of this.vocabulary) {
      const docSet = new Set();
      const tPostings = this.titleIndex.get(term);
      if (tPostings) {
        for (const docId of tPostings.keys()) docSet.add(docId);
      }
      const cPostings = this.categoryIndex.get(term);
      if (cPostings) {
        for (const docId of cPostings.keys()) docSet.add(docId);
      }
      const bPostings = this.bodyIndex.get(term);
      if (bPostings) {
        for (const docId of bPostings.keys()) docSet.add(docId);
      }

      const docFrequency = docSet.size;
      const idf = Math.log((totalDocuments - docFrequency + 0.5) / (docFrequency + 0.5) + 1.0);
      this.idfMap.set(term, Math.max(idf, 0.1));
    }
  }

  indexDocument(article) {
    const titleTokens = this.tokenize(article.title, true);
    const catTokens = this.tokenize(article.category, true);
    const bodyTokens = this.tokenize(article.text, true);

    const weightedLen =
      TITLE_WEIGHT * titleTokens.length +
      CATEGORY_WEIGHT * catTokens.length +
      BODY_WEIGHT * bodyTokens.length;

    this.docLengths.set(article.id, weightedLen);

    this.indexTokens(this.titleIndex, article.id, titleTokens);
    this.indexTokens(this.categoryIndex, article.id, catTokens);
    this.indexTokens(this.bodyIndex, article.id, bodyTokens);
  }

  indexTokens(index, docId, tokens) {
    const counts = new Map();
    for (const t of tokens) {
      counts.set(t, (counts.get(t) || 0) + 1);
      this.vocabulary.add(t);
    }
    for (const [term, count] of counts.entries()) {
      let postings = index.get(term);
      if (!postings) {
        postings = new Map();
        index.set(term, postings);
      }
      postings.set(docId, count);
    }
  }

  /**
   * Tokenizes text with technical token preservation and optional Porter Stemming.
   */
  tokenize(text, applyStemming = true) {
    if (!text || !text.trim()) return [];

    const tokens = [];
    const lower = text.toLowerCase();
    for (const match of lower.matchAll(TOKEN_REGEX)) {
      const token = match[0];
      if (SPECIAL_TOKENS.has(token)) {
        tokens.push(token);
      } else if (token.length > 1 && !STOP_WORDS.has(token)) {
        tokens.push(token);
        if (applyStemming) {
          const stemmed = stemmer(token);
          if (stemmed && stemmed !== token && stemmed.length > 1) {
            tokens.push(stemmed);
          }
        }
      }
    }
    return tokens;
  }

  /**
   * Multi-field Okapi BM25F search with typo tolerance, faceting, pagination, and highlighting.
   */
  searchArticles(query, filterCategory = null, page = 1, pageSize = 10) {
    const startTime = Date.now();
    const cleanQuery = query ? query.trim() : '';
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const safePageSize = Math.max(1, Number.parseInt(pageSize, 10) || 10);

    if (!cleanQuery) {
      const defaults = this.getDefaultArticles(safePageSize);
      return {
        results: defaults,
        totalHits: defaults.length,
        page: 1,
        pageSize: safePageSize,
        totalPages: 1,
        tookMs: Date.now() - startTime,
        didYouMean: null,
        categoryCounts: {},
      };
    }

    let queryTokens = this.tokenize(cleanQuery, true);
    let didYouMean = null;

    const hasKnownTerms = queryTokens.some((t) => this.idfMap.has(t));

    // Typo tolerance via Levenshtein distance when no query token hits vocabulary
    if (!hasKnownTerms) {
      const rawTokens = this.tokenize(cleanQuery, false);
      const correctedParts = [];
      let anyCorrection = false;

      for (const rt of rawTokens) {
        const bestMatch = this.findClosestVocabularyTerm(rt);
        if (bestMatch && bestMatch.toLowerCase() !== rt.toLowerCase()) {
          correctedParts.push(bestMatch);
          anyCorrection = true;
        } else {
          correctedParts.push(rt);
        }
      }

      if (anyCorrection) {
        didYouMean = correctedParts.join(' ').trim();
        queryTokens = this.tokenize(didYouMean, true);
      }
    }

    if (queryTokens.length === 0) {
      const defaults = this.getDefaultArticles(safePageSize);
      return {
        results: defaults,
        totalHits: 0,
        page: safePage,
        pageSize: safePageSize,
        totalPages: 0,
        tookMs: Date.now() - startTime,
        didYouMean,
        categoryCounts: {},
      };
    }

    // Gather candidate documents containing at least one query token
    const candidateDocIds = new Set();
    for (const term of queryTokens) {
      const tPostings = this.titleIndex.get(term);
      if (tPostings) for (const id of tPostings.keys()) candidateDocIds.add(id);

      const cPostings = this.categoryIndex.get(term);
      if (cPostings) for (const id of cPostings.keys()) candidateDocIds.add(id);

      const bPostings = this.bodyIndex.get(term);
      if (bPostings) for (const id of bPostings.keys()) candidateDocIds.add(id);
    }

    const lowerQuery = cleanQuery.toLowerCase();
    const hasCategoryFilter =
      filterCategory &&
      filterCategory.trim() !== '' &&
      filterCategory.trim().toLowerCase() !== 'all';
    const lowerFilterCategory = hasCategoryFilter ? filterCategory.trim().toLowerCase() : null;

    const uniqueQueryTokens = Array.from(new Set(queryTokens));
    const scoredDocs = [];
    const categoryCounts = {};

    for (const docId of candidateDocIds) {
      const article = this.documents.get(docId);
      if (!article) continue;

      if (hasCategoryFilter && article.category.toLowerCase() !== lowerFilterCategory) {
        continue;
      }

      categoryCounts[article.category] = (categoryCounts[article.category] || 0) + 1;

      let score = 0.0;
      const docLen = this.docLengths.get(docId) ?? this.avgdl;
      const lenNorm = 1.0 - B + B * (docLen / this.avgdl);

      for (const t of uniqueQueryTokens) {
        const idf = this.idfMap.get(t) || 0.0;
        if (idf <= 0) continue;

        const tfTitle = this.titleIndex.get(t)?.get(docId) || 0;
        const tfCat = this.categoryIndex.get(t)?.get(docId) || 0;
        const tfBody = this.bodyIndex.get(t)?.get(docId) || 0;

        const tfEffective =
          TITLE_WEIGHT * tfTitle + CATEGORY_WEIGHT * tfCat + BODY_WEIGHT * tfBody;

        if (tfEffective > 0) {
          score += (idf * (tfEffective * (K1 + 1.0))) / (tfEffective + K1 * lenNorm);
        }
      }

      const titleLower = article.title.toLowerCase();
      if (titleLower === lowerQuery) {
        score += 15.0;
      } else if (titleLower.includes(lowerQuery)) {
        score += 6.0;
      }

      if (score > 0.0) {
        scoredDocs.push({ docId, score });
      }
    }

    scoredDocs.sort((a, b) => b.score - a.score);

    const totalHits = scoredDocs.length;
    const fromIndex = (safePage - 1) * safePageSize;
    const toIndex = Math.min(fromIndex + safePageSize, totalHits);

    const results = [];
    if (fromIndex < totalHits) {
      const highlightTokens = this.tokenize(didYouMean || cleanQuery, false);

      for (let i = fromIndex; i < toIndex; i++) {
        const original = this.documents.get(scoredDocs[i].docId);
        if (!original) continue;

        const snippet = this.createHighlightedSnippet(original.text, highlightTokens, cleanQuery);
        const isTitleMatch = this.isTopicTitleMatch(original.title, queryTokens, cleanQuery);

        results.push({
          id: original.id,
          title: original.title,
          url: original.url,
          category: original.category,
          snippet,
          wordCount: original.wordCount,
          isTitleMatch,
          matchType: isTitleMatch ? 'TOPIC' : 'CONTENT',
        });
      }
    }

    const totalPages = safePageSize > 0 ? Math.ceil(totalHits / safePageSize) : 1;
    const tookMs = Date.now() - startTime;

    return {
      results,
      totalHits,
      page: safePage,
      pageSize: safePageSize,
      totalPages,
      tookMs,
      didYouMean,
      categoryCounts,
    };
  }

  findClosestVocabularyTerm(word) {
    if (!word || word.length < 3) return null;
    const w = word.toLowerCase();

    let bestTerm = null;
    let bestDistance = 3;
    let bestDocFreq = -1;

    for (const term of this.vocabulary) {
      if (Math.abs(term.length - w.length) > 2) continue;
      const dist = levenshteinDistance(w, term);
      if (dist <= 2) {
        const df =
          (this.bodyIndex.get(term)?.size || 0) + (this.titleIndex.get(term)?.size || 0);
        if (dist < bestDistance || (dist === bestDistance && df > bestDocFreq)) {
          bestDistance = dist;
          bestTerm = term;
          bestDocFreq = df;
        }
      }
    }
    return bestTerm;
  }

  createHighlightedSnippet(text, queryTokens, fullQuery) {
    if (!text || !text.trim()) {
      return 'No description preview available.';
    }

    const sentences = text.split(/(?<=[.!?])\s+/);
    let bestSentence = '';
    let maxMatches = -1;
    const lowerFullQuery = fullQuery ? fullQuery.toLowerCase() : '';

    for (const sentence of sentences) {
      const sLower = sentence.toLowerCase();
      let matches = 0;
      if (lowerFullQuery && sLower.includes(lowerFullQuery)) {
        matches += 10;
      }
      for (const qt of queryTokens) {
        if (sLower.includes(qt.toLowerCase())) {
          matches += 2;
        }
      }
      if (matches > maxMatches) {
        maxMatches = matches;
        bestSentence = sentence;
      }
    }

    let snippetBase = bestSentence;
    if (!snippetBase || maxMatches <= 0) {
      snippetBase = text.slice(0, 220).replace(/\s+/g, ' ').trim();
      if (text.length > 220) snippetBase += '...';
    } else if (snippetBase.length > 260) {
      snippetBase = `${snippetBase.slice(0, 260).trim()}...`;
    }

    const distinctTokens = new Set(queryTokens);
    if (fullQuery && fullQuery.trim().length > 1) {
      distinctTokens.add(fullQuery.trim());
    }

    const patterns = [];
    const sortedTokens = Array.from(distinctTokens)
      .filter((t) => t.length >= 2 || SPECIAL_TOKENS.has(t.toLowerCase()))
      .sort((a, b) => b.length - a.length);

    for (const token of sortedTokens) {
      const escaped = escapeRegex(token);
      if (/^[a-z0-9].*[a-z0-9]$/i.test(token)) {
        patterns.push(`\\b${escaped}\\b`);
      } else {
        patterns.push(`(?<![a-z0-9])${escaped}(?![a-z0-9])`);
      }
    }

    if (patterns.length === 0) return snippetBase;

    // Single-pass alternation avoids matching inside already-inserted <mark> tags
    const combinedRegex = new RegExp(`(${patterns.join('|')})`, 'gi');
    return snippetBase.replace(combinedRegex, '<mark class="search-highlight">$1</mark>');
  }

  isTopicTitleMatch(title, queryTokens, fullQuery) {
    if (!title || !fullQuery) return false;
    const lowerTitle = title.toLowerCase();
    const lowerQuery = fullQuery.toLowerCase();

    if (lowerTitle.includes(lowerQuery)) return true;

    const titleTokens = new Set(this.tokenize(title, false));
    return queryTokens.some((qToken) => titleTokens.has(qToken));
  }

  getDefaultArticles(limit) {
    const results = [];
    for (const original of this.documents.values()) {
      if (results.length >= limit) break;
      let snippet = original.text || '';
      if (snippet.length > 220) {
        snippet = `${snippet.slice(0, 220).replace(/\s+/g, ' ').trim()}...`;
      }
      results.push({
        id: original.id,
        title: original.title,
        url: original.url,
        category: original.category,
        snippet,
        wordCount: original.wordCount,
        isTitleMatch: false,
        matchType: 'CONTENT',
      });
    }
    return results;
  }

  getArticleCount() {
    return this.documents.size;
  }

  getVocabularySize() {
    return this.vocabulary.size;
  }

  getAvgDocLength() {
    return this.avgdl;
  }

  getIndexedDocumentCount() {
    return this.documents.size;
  }

  getBM25Parameters() {
    return {
      k1: K1,
      b: B,
      titleWeight: TITLE_WEIGHT,
      categoryWeight: CATEGORY_WEIGHT,
      bodyWeight: BODY_WEIGHT,
      stemmer: 'Porter Stemmer',
      specialTokensCount: SPECIAL_TOKENS.size,
      stopWordsCount: STOP_WORDS.size,
    };
  }
}

export const articleService = new ArticleService();
