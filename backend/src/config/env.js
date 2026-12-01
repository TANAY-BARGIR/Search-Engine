import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const backendRoot = path.resolve(__dirname, '../..');
const projectRoot = path.resolve(backendRoot, '..');

// Load .env from backend folder first, then project root without overriding existing env vars
for (const envPath of [path.join(backendRoot, '.env'), path.join(projectRoot, '.env')]) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false });
  }
}

export const env = {
  port: Number(process.env.PORT || process.env.SERVER_PORT || 8081),
  db: {
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    database: process.env.MYSQL_DATABASE || 'mini_search_engine',
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD ?? 'Yash@MySQL',
  },
  llm: {
    nvidiaApiKey: process.env.NVIDIA_API_KEY || '',
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    genericApiKey: process.env.LLM_API_KEY || '',
    model: process.env.LLM_MODEL || 'meta/llama-3.2-90b-vision-instruct',
  },
};
