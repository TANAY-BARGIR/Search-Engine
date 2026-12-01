import { pool } from './config/database.js';
import { env } from './config/env.js';
import { createApp } from './app.js';
import { adminService } from './services/adminService.js';
import { articleService } from './services/articleService.js';
import { authService } from './services/authService.js';

async function bootstrap() {
  await authService.init();
  await adminService.init();
  await articleService.init();

  const app = createApp();
  const server = app.listen(env.port, () => {
    console.log(`Nexus Search Engine Node.js backend listening on http://localhost:${env.port}`);
  });

  const shutdown = async () => {
    console.log('Shutting down backend...');
    server.close(async () => {
      await pool.end().catch(() => {});
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('Failed to start backend:', err);
  process.exit(1);
});
