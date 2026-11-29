import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authRouter } from './src/server/routes/authRoutes.ts';
import { accountsLedgerRouter } from './src/server/routes/accountsAndLedgerRoutes.ts';
import { creditCardRouter } from './src/server/routes/creditCardRoutes.ts';
import { payablesReceivablesRouter } from './src/server/routes/payablesReceivablesRoutes.ts';
import { planningRegistryRouter } from './src/server/routes/planningAndRegistryRoutes.ts';
import { analyticsSystemRouter } from './src/server/routes/analyticsAndSystemRoutes.ts';
import { twoFactorRouter } from './src/server/routes/twoFactorRoutes.ts';
import { ensureGlobalSeeds } from './src/server/seedService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.use(express.json({ limit: '12mb' }));
  app.use(express.urlencoded({ extended: true, limit: '12mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'KendyWeb' });
  });

  app.use('/api', authRouter);
  app.use('/api', accountsLedgerRouter);
  app.use('/api', creditCardRouter);
  app.use('/api', payablesReceivablesRouter);
  app.use('/api', planningRegistryRouter);
  app.use('/api', analyticsSystemRouter);
  app.use('/api', twoFactorRouter);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KendyWeb server listening on http://0.0.0.0:${PORT}`);
    void ensureGlobalSeeds();
  });
}

startServer().catch((err) => {
  console.error('Failed to start KendyWeb server:', err);
  process.exit(1);
});
