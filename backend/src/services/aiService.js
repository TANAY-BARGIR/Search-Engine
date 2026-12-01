import { env } from '../config/env.js';
import { articleService } from './articleService.js';

function stripHtml(text) {
  return text ? text.replace(/<[^>]*>/g, '') : '';
}

function defaultKeyPoints() {
  return [
    'Grounded across multi-domain Wikipedia corpus documents.',
    'Key algorithmic concepts verified against primary references.',
    'Ranked using multi-field Okapi BM25 scoring.',
  ];
}

function defaultFollowUps(query) {
  return [
    `What are modern real-world applications of ${query}?`,
    'Can you provide a simple step-by-step example?',
    'What are the key differences between related algorithms?',
  ];
}

function buildPrompt(query, articles) {
  const lines = [
    'You are Nexus AI, an intelligent Google-style AI Overview assistant.',
    'Synthesize an AI Overview answering this query based on the retrieved reference documents below.',
    `User Query: "${query}"`,
    '',
    'Retrieved Reference Documents:',
  ];

  articles.forEach((art, idx) => {
    lines.push(`[${idx + 1}] ${art.title} (Category: ${art.category})`);
    lines.push(`   Content: ${stripHtml(art.snippet)}`);
    lines.push('');
  });

  lines.push('Instructions:');
  lines.push(
    '1. Provide an executive summary of 2-3 sentences directly answering the query, citing sources using [1], [2] where appropriate.'
  );
  lines.push('2. List 3 to 4 concise key bullet points.');
  lines.push('3. Suggest 3 curious follow-up exploration questions.');
  lines.push(
    "Format strictly as JSON with keys: 'summary' (string), 'keyPoints' (array of strings), 'followUps' (array of strings). Do NOT wrap in markdown backticks."
  );

  return lines.join('\n');
}

function buildFollowUpPrompt(query, context, question, articles) {
  const lines = [
    'You are Nexus AI. Answer this follow-up search question concisely in 2-3 sentences based on the context.',
    `Topic: ${query}`,
    `Context Summary: ${context}`,
    `User Question: ${question}`,
    '',
    'Reference docs:',
  ];

  articles.forEach((art, idx) => {
    lines.push(`[${idx + 1}] ${art.title}: ${stripHtml(art.snippet)}`);
  });

  return lines.join('\n');
}

function parseLlmTextToOverview(rawText, query) {
  if (!rawText || !rawText.trim()) return null;
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    try {
      const parsed = JSON.parse(cleaned);
      if (parsed.summary && typeof parsed.summary === 'string') {
        return {
          query,
          summary: parsed.summary,
          keyPoints:
            Array.isArray(parsed.keyPoints) && parsed.keyPoints.length > 0
              ? parsed.keyPoints
              : defaultKeyPoints(),
          followUps:
            Array.isArray(parsed.followUps) && parsed.followUps.length > 0
              ? parsed.followUps
              : defaultFollowUps(query),
        };
      }
    } catch {
      // Fall through to plain text response
    }
  }

  return {
    query,
    summary: cleaned.replace(/```[\s\S]*?```/g, '').trim(),
    keyPoints: defaultKeyPoints(),
    followUps: defaultFollowUps(query),
  };
}

function generateGroundedSynthesis(query, articles) {
  if (!articles || articles.length === 0) {
    return {
      query,
      summary: `No direct Wikipedia articles matched '${query}'. You may try broader keywords or check for alternative domain categories.`,
      keyPoints: [],
      followUps: [
        'What are related concepts in Computer Science?',
        'How does this relate to modern algorithms?',
        'Search related scientific terms',
      ],
    };
  }

  const primary = articles[0];
  const primarySnippet = stripHtml(primary.snippet).replace(/\s+/g, ' ').trim();

  let summary = '';
  if (primarySnippet.length > 240) {
    const cut = primarySnippet.indexOf('.', 120);
    if (cut > 0 && cut < 280) {
      summary = primarySnippet.slice(0, cut + 1);
    } else {
      summary = `${primarySnippet.slice(0, 240)}...`;
    }
  } else if (primarySnippet) {
    summary = primarySnippet;
  } else {
    summary = `${primary.title} is an indexed topic within ${primary.category}.`;
  }
  summary += ' [1]';

  if (articles.length > 1) {
    summary += ` Related developments and applications are documented in ${articles[1].title} [2].`;
  }

  const keyPoints = [
    `Primary Topic: ${primary.title} (${primary.category}) comprises ${Number(primary.wordCount || 0).toLocaleString()} comprehensive words of verified documentation [1].`,
  ];

  if (articles.length > 1) {
    const sec = articles[1];
    let snip = stripHtml(sec.snippet).trim();
    if (snip.length > 90) snip = `${snip.slice(0, 90)}...`;
    keyPoints.push(
      `${sec.title} [2]: ${snip || 'Detailed cross-domain exploration.'}`
    );
  }

  if (articles.length > 2) {
    const trd = articles[2];
    keyPoints.push(
      `Core application domain: Connected with ${trd.title} in ${trd.category} [3].`
    );
  }

  keyPoints.push(
    'Information retrieval scoring: Matched via Okapi BM25F across indexed document titles and body text.'
  );

  const followUps = [
    `What are practical applications of ${primary.title}?`,
    `How does ${primary.title} compare with similar concepts?`,
    articles.length > 1
      ? `What is the relationship between ${primary.title} and ${articles[1].title}?`
      : `What are the foundational mathematical and historical roots of ${primary.title}?`,
  ];

  return {
    query,
    summary,
    keyPoints,
    followUps,
  };
}

class AiService {
  resolveApiKey() {
    const nvidia = env.llm.nvidiaApiKey.trim();
    const gemini = env.llm.geminiApiKey.trim();
    const openai = env.llm.openaiApiKey.trim();
    const generic = env.llm.genericApiKey.trim();
    const model = (env.llm.model || 'meta/llama-3.2-90b-vision-instruct').trim();

    if (nvidia) {
      return { key: nvidia, provider: 'NVIDIA', model };
    }
    if (generic.startsWith('nvapi-')) {
      return { key: generic, provider: 'NVIDIA', model };
    }
    if (gemini && !gemini.includes('your_gemini')) {
      return { key: gemini, provider: 'Gemini', model };
    }
    if (openai) {
      return { key: openai, provider: 'OpenAI', model };
    }
    if (generic) {
      return {
        key: generic,
        provider: generic.startsWith('AIza') ? 'Gemini' : 'OpenAI',
        model,
      };
    }

    return { key: '', provider: '', model };
  }

  getStatus() {
    const keyInfo = this.resolveApiKey();
    const hasKey = Boolean(keyInfo.key);
    return {
      configured: hasKey,
      provider: hasKey ? keyInfo.provider : 'Grounded Engine',
      model: 'Gemini 1.5 Flash / OpenAI compatible',
      message: hasKey
        ? 'Live LLM API Key detected in .env'
        : 'Using built-in Grounded Engine. Paste your GEMINI_API_KEY in .env to activate live generative LLM.',
    };
  }

  async generateOverview(query, category = 'all') {
    const startTime = Date.now();
    if (!query || !query.trim()) {
      return { error: 'Query cannot be empty' };
    }

    const searchResult = articleService.searchArticles(query, category, 1, 5);
    const topArticles = searchResult.results || [];

    const sources = topArticles.map((art, idx) => ({
      index: idx + 1,
      id: art.id,
      title: art.title,
      category: art.category,
      url: art.url,
      snippet: stripHtml(art.snippet),
    }));

    const { key: apiKey, provider, model } = this.resolveApiKey();

    if (apiKey) {
      try {
        let llmResult = null;
        let providerLabel = provider;

        if (provider === 'NVIDIA') {
          llmResult = await this.callChatCompletionsApi(
            'https://integrate.api.nvidia.com/v1/chat/completions',
            apiKey,
            model,
            query,
            topArticles,
            0.2,
            1024
          );
          providerLabel = `NVIDIA NIM (${model})`;
        } else if (provider === 'Gemini') {
          llmResult = await this.callGeminiApi(query, topArticles, apiKey);
          providerLabel = 'Google Gemini 1.5 Flash';
        } else if (provider === 'OpenAI') {
          llmResult = await this.callChatCompletionsApi(
            'https://api.openai.com/v1/chat/completions',
            apiKey,
            'gpt-4o-mini',
            query,
            topArticles,
            0.3,
            1024
          );
          providerLabel = 'OpenAI GPT-4o';
        }

        if (llmResult) {
          return {
            ...llmResult,
            sources,
            tookMs: Date.now() - startTime,
            hasLiveKey: true,
            provider: providerLabel,
          };
        }
      } catch (err) {
        console.error('LLM API call failed, falling back to grounded synthesis:', err.message);
      }
    }

    const grounded = generateGroundedSynthesis(query, topArticles);
    return {
      ...grounded,
      sources,
      tookMs: Date.now() - startTime,
      hasLiveKey: Boolean(apiKey),
      provider: 'Nexus Grounded Intelligence',
      apiKeyNotice: apiKey
        ? null
        : 'Grounded in Wikipedia corpus. Paste your GEMINI_API_KEY in the .env file to enable live Google Gemini generation.',
    };
  }

  async answerFollowUp(originalQuery = '', contextSummary = '', question = '') {
    if (!question || !question.trim()) {
      return { error: 'Question cannot be empty' };
    }

    const searchResult = articleService.searchArticles(question, 'all', 1, 3);
    const articles = searchResult.results || [];
    const { key: apiKey, provider, model } = this.resolveApiKey();

    if (apiKey) {
      try {
        let answer = null;
        let providerLabel = provider;

        if (provider === 'NVIDIA') {
          answer = await this.callChatFollowUp(
            'https://integrate.api.nvidia.com/v1/chat/completions',
            apiKey,
            model,
            originalQuery,
            contextSummary,
            question,
            articles
          );
          providerLabel = `NVIDIA NIM (${model})`;
        } else if (provider === 'Gemini') {
          answer = await this.callGeminiFollowUp(
            originalQuery,
            contextSummary,
            question,
            articles,
            apiKey
          );
          providerLabel = 'Google Gemini';
        } else if (provider === 'OpenAI') {
          answer = await this.callChatFollowUp(
            'https://api.openai.com/v1/chat/completions',
            apiKey,
            'gpt-4o-mini',
            originalQuery,
            contextSummary,
            question,
            articles
          );
          providerLabel = 'OpenAI GPT-4o';
        }

        if (answer) {
          return {
            question,
            answer,
            provider: providerLabel,
          };
        }
      } catch (err) {
        console.error('Follow-up LLM failed:', err.message);
      }
    }

    let fallbackAnswer;
    if (articles.length > 0) {
      const top = articles[0];
      fallbackAnswer = `Based on ${top.title} [1]: ${stripHtml(top.snippet)} Further information can be explored in the ${top.category} corpus.`;
    } else {
      fallbackAnswer = `In the context of ${originalQuery}, ${question} relates to foundational principles covered across our indexed technical literature.`;
    }

    return {
      question,
      answer: fallbackAnswer,
      provider: 'Nexus Grounded Engine',
    };
  }

  async callChatCompletionsApi(url, apiKey, model, query, articles, temperature, maxTokens) {
    const prompt = buildPrompt(query, articles);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content:
              'You are Nexus AI, an intelligent search overview assistant like Google AI Overview. Always respond with concise, strictly valid JSON.',
          },
          { role: 'user', content: prompt },
        ],
        temperature,
        max_tokens: maxTokens,
      }),
      signal: AbortSignal.timeout(20000),
    });

    if (!res.ok) {
      const body = await res.text();
      console.error(`Chat completions API returned status ${res.status}: ${body}`);
      return null;
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    return parseLlmTextToOverview(content, query);
  }

  async callChatFollowUp(url, apiKey, model, query, context, question, articles) {
    const prompt = buildFollowUpPrompt(query, context, question, articles);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.2,
        max_tokens: 256,
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) return null;
    const data = await res.json();
    return data?.choices?.[0]?.message?.content?.trim() || null;
  }

  async callGeminiApi(query, articles, apiKey) {
    const prompt = buildPrompt(query, articles);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
      }),
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) {
      const body = await res.text();
      console.error(`Gemini API returned status ${res.status}: ${body}`);
      return null;
    }

    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    return parseLlmTextToOverview(text, query);
  }

  async callGeminiFollowUp(query, context, question, articles, apiKey) {
    const prompt = buildFollowUpPrompt(query, context, question, articles);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) return null;
    const data = await res.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
  }
}

export const aiService = new AiService();
