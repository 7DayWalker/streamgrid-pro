import { readFile } from 'node:fs/promises';
import { get } from 'node:http';
import path from 'node:path';
import { CLIP_BYTES, ROUTED_SCREENS, parseRoutedConfig } from './routed-config.js';
import { isPublicIpv4 } from '../ops/egress/observations.js';

const bundledClip = new URL('../public/regional/test-pattern-v1.mp4', import.meta.url);
const loopbacks = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const localHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?$/;

export function requestWorker(socketPath, action, signal, expectedIpv4) {
  return new Promise((resolve, reject) => {
    const headers = expectedIpv4 ? { 'X-StreamGrid-Expected-IPv4': expectedIpv4 } : undefined;
    const request = get({ socketPath, path: `/${action}`, agent: false, signal, headers }, async (response) => {
      try {
        const chunks = [];
        const limit = response.statusCode === 200 && action === 'clip' ? CLIP_BYTES : 512;
        let bytes = 0;
        for await (const chunk of response) {
          bytes += chunk.length;
          if (bytes > limit) throw new Error('Worker response exceeded its limit.');
          chunks.push(chunk);
        }
        const data = Buffer.concat(chunks, bytes);
        if (response.statusCode === 429) throw new Error('This route is busy; try again.');
        if (response.statusCode !== 200) throw new Error(response.statusCode === 502 && bytes ? data.toString('utf8') : 'Worker unavailable.');
        resolve({ observedIpv4: response.headers['x-streamgrid-ipv4'], data });
      } catch (error) {
        response.destroy();
        reject(error);
      }
    });
    request.once('error', reject);
  });
}

export function createRoutedWall({ mode = 'off', config, socketDirectory, workerRequest = requestWorker } = {}) {
  if (mode === 'off') return { mode };
  if (mode === 'demo') return { mode, load: async (_screen, action) => ({ data: action === 'clip' ? await readFile(bundledClip) : undefined }) };
  if (!['wireguard', 'diagnostic'].includes(mode) || typeof socketDirectory !== 'string' || !path.isAbsolute(socketDirectory)) {
    throw new Error('Routed mode requires a WireGuard config and an absolute worker socket directory.');
  }
  const { routes, screenCount } = parseRoutedConfig(config, mode);
  const routeFor = (screen) => (screen - 1) % routes.length + 1;
  return {
    mode,
    screenCount,
    routeFor,
    async load(screen, action, signal) {
      const route = routeFor(screen);
      const { expectedIpv4 } = routes[route - 1];
      const result = await workerRequest(path.join(socketDirectory, `${route}`, 'worker.sock'), action, signal, expectedIpv4);
      if (!isPublicIpv4(result.observedIpv4)) throw new Error('Worker did not report a public IPv4.');
      if (mode === 'wireguard' && result.observedIpv4 !== expectedIpv4) throw new Error('Worker did not verify the assigned public IPv4.');
      if (action === 'clip' && result.data?.length !== CLIP_BYTES) throw new Error('Worker did not return the complete test clip.');
      return result;
    },
  };
}

export async function loadRoutedWall(env) {
  const mode = env.STREAMGRID_ROUTED_MODE || 'off';
  if (!['wireguard', 'diagnostic'].includes(mode)) return createRoutedWall({ mode });
  const config = JSON.parse(await readFile(env.STREAMGRID_ROUTED_CONFIG, 'utf8'));
  return createRoutedWall({ mode, config, socketDirectory: env.STREAMGRID_ROUTED_SOCKETS });
}

export function registerRoutedWall(app, wall) {
  const base = '/api/routed-wall';
  const screenCount = wall.screenCount ?? ROUTED_SCREENS;
  const busy = new Set();
  app.use(base, (req, res, next) => {
    if (!loopbacks.has(req.socket.remoteAddress) || !localHost.test(req.get('host') ?? '')) {
      res.status(403).json({ error: 'The routed wall is available only on loopback.' });
    } else if (req.method === 'POST' && (req.get('origin') !== `http://${req.get('host')}` || !req.is('application/json'))) {
      res.status(403).json({ error: 'Open the routed wall from this local server.' });
    } else {
      next();
    }
  });
  app.get(`${base}/config`, (req, res) => res.json({ mode: wall.mode, screenCount }));
  // Screens can share a tunnel: requests are serialized per route, not per screen.
  const queues = new Map();
  function enterRoute(route) {
    const previous = queues.get(route) ?? Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    queues.set(route, previous.then(() => current));
    return previous.then(() => release);
  }
  app.post(`${base}/:screen/:action`, async (req, res) => {
    const { screen, action } = req.params;
    const number = Number(screen);
    if (!/^[1-9][0-9]*$/.test(screen) || number > screenCount || !['clip', 'check'].includes(action)) {
      res.status(404).json({ error: 'Unknown routed wall operation.' });
      return;
    }
    if (wall.mode === 'off') {
      res.status(503).json({ error: 'Routed wall is not configured.' });
      return;
    }
    const route = wall.routeFor ? wall.routeFor(number) : number;
    const release = await enterRoute(route);
    if (res.destroyed) {
      release();
      return;
    }
    const stopped = new AbortController();
    res.on('close', () => stopped.abort());
    const timer = setTimeout(() => stopped.abort(), 21_000);
    try {
      const { data, observedIpv4 } = await wall.load(number, action, stopped.signal);
      if (res.destroyed) return;
      if (action === 'clip') {
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Length', data.length);
        if (observedIpv4) res.setHeader('X-StreamGrid-IPv4', observedIpv4);
        res.end(data);
      } else {
        res.json({ observedIpv4: observedIpv4 ?? null });
      }
    } catch (error) {
      if (!res.destroyed) {
        const unavailable = ['ENOENT', 'ECONNREFUSED', 'ECONNRESET'].includes(error.code);
        res.status(502).json({ error: stopped.signal.aborted ? 'VPN route check timed out.' : unavailable ? 'Worker unavailable.' : error.message });
      }
    } finally {
      clearTimeout(timer);
      release();
      if (queues.get(route) === undefined) queues.delete(route);
    }
  });
}