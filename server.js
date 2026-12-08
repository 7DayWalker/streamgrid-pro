import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  MAX_WINDOWS,
  VIEW_RULE,
  buildMockAnalytics,
  clampDurationSeconds,
  clampWindowCount,
  normalizeTile,
  summarizeTiles,
} from './lib/analytics.js';
import { GENERATED_VIDEO_KEY, parseMediaSource } from './lib/media-policy.js';
import { createRoutedWall, loadRoutedWall, registerRoutedWall } from './lib/routed-wall.js';

const PUBLIC_DIR = fileURLToPath(new URL('./public', import.meta.url));
const MAX_RUNS = 25;
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const labPolicy = `${POLICY}; media-src blob:; connect-src 'self'`;
const wallPolicy = `${POLICY.replace("script-src 'self'", "script-src 'self' https://connect.facebook.net/en_US/")}; frame-src https://www.youtube.com https://www.facebook.com https://staticxx.facebook.com/x/connect/xd_arbiter/; connect-src 'self'; media-src blob:`;
const regionalPolicy = `${POLICY}; media-src 'self'`;

export function createApp({ routedWall = createRoutedWall() } = {}) {
  const runs = new Map();
  const app = express();

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const isWallPage = req.path === '/wall/' || req.path === '/wall/index.html';
    const isRegionalPage = req.path === '/regional/' || req.path === '/regional/index.html';
    const policy = isWallPage ? wallPolicy : isRegionalPage ? regionalPolicy : labPolicy;
    res.setHeader('Referrer-Policy', isWallPage ? 'strict-origin-when-cross-origin' : 'no-referrer');
    res.setHeader('Content-Security-Policy', policy);
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.static(PUBLIC_DIR));
  app.use(express.json({ limit: '64kb' }));
  registerRoutedWall(app, routedWall);

  function mockAnalytics(videoKey) {
    const completed = [...runs.values()].filter((run) => run.completedAt);
    return buildMockAnalytics(completed, { videoKey });
  }

  function report(run) {
    const { clientId, ...result } = run;
    return { ...result, mockAnalytics: mockAnalytics(run.videoKey) };
  }

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', app: 'streamgrid-lab', maxWindows: MAX_WINDOWS, viewRule: VIEW_RULE });
  });

  app.post('/api/test-runs', (req, res) => {
    try {
      const tileCount = clampWindowCount(req.body?.tileCount);
      const durationSeconds = clampDurationSeconds(req.body?.durationSeconds);
      const clientId = req.body?.clientId;
      if (typeof clientId !== 'string' || !/^[a-z0-9-]{16,64}$/i.test(clientId)) {
        throw new Error('A valid lab session ID is required.');
      }
      const { videoKey, ...source } = parseMediaSource(req.body?.source);
      const run = {
        id: crypto.randomUUID(), clientId, tileCount, durationSeconds, source, videoKey,
        createdAt: new Date().toISOString(), completedAt: null, tiles: [], summary: null,
      };
      runs.set(run.id, run);
      while (runs.size > MAX_RUNS) runs.delete(runs.keys().next().value);
      res.status(201).json({ id: run.id });
    } catch (error) {
      res.status(400).json({ error: error.message });
    }
  });

  app.post('/api/test-runs/:id/complete', (req, res) => {
    const run = runs.get(req.params.id);
    if (!run) return res.status(404).json({ error: 'Run not found or expired.' });
    if (run.completedAt) return res.json(report(run));

    try {
      const tiles = req.body?.tiles;
      if (!Array.isArray(tiles) || tiles.length !== run.tileCount) {
        throw new Error(`Expected a final snapshot of ${run.tileCount} tiles.`);
      }
      const normalized = tiles.map((tile) => normalizeTile(tile, run.tileCount));
      if (new Set(normalized.map((tile) => tile.index)).size !== run.tileCount) {
        throw new Error('Every tile in the snapshot must have a unique index.');
      }
      run.tiles = normalized.sort((a, b) => a.index - b.index);
      run.completedAt = new Date().toISOString();
      run.summary = summarizeTiles(run.tiles, {
        tileCount: run.tileCount, startedAt: run.createdAt, completedAt: run.completedAt,
      });
      return res.json(report(run));
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
  });

  app.get('/api/test-runs/:id', (req, res) => {
    const run = runs.get(req.params.id);
    if (!run) return res.status(404).json({ error: 'Run not found or expired.' });
    return res.json(report(run));
  });

  app.get('/api/analytics/mock', (req, res) => {
    const videoKey = typeof req.query.videoKey === 'string' ? req.query.videoKey : GENERATED_VIDEO_KEY;
    if (videoKey !== GENERATED_VIDEO_KEY && !/^local-file:[a-z0-9-]{16,64}$/i.test(videoKey)) {
      return res.status(400).json({ error: 'Unknown lab clip format.' });
    }
    return res.json(mockAnalytics(videoKey));
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Unknown API route.' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large.' });
    console.error(error);
    return res.status(500).json({ error: 'Unexpected server error.' });
  });

  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = process.env.PORT ?? '3000';
  const host = process.env.HOST || '127.0.0.1';
  if (!/^\d+$/.test(port) || Number(port) > 65535) throw new Error('PORT must be a valid TCP port.');
  const routedWall = await loadRoutedWall(process.env);
  if (routedWall.mode !== 'off' && !['127.0.0.1', '::1'].includes(host)) throw new Error('Routed wall requires a loopback HOST.');
  const server = createApp({ routedWall }).listen(Number(port), host, () => {
    console.log(`StreamGrid Lab listening at http://${host}:${server.address().port}`);
  });
}
