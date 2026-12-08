import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRoutedConfig, SIX_SCREEN_PILOT } from '../../lib/routed-config.js';
import { requestWorker } from '../../lib/routed-wall.js';
import { parseEmbedLink } from '../../public/wall/embed-sources.js';
import { isPublicIpv4 } from '../egress/observations.js';

const loopback = '127.0.0.1';
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-src https://www.youtube.com; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const assets = new Map([
  ['/screen.js', ['text/javascript; charset=utf-8', await readFile(new URL('./youtube-screen-client.js', import.meta.url))]],
  ['/wall.css', ['text/css; charset=utf-8', await readFile(new URL('../../public/wall/wall.css', import.meta.url))]],
]);

export function manualYoutubeLinks(link) {
  const source = parseEmbedLink(link);
  if (source.platform !== 'YouTube') throw new Error('This pilot accepts only a YouTube video link.');
  const url = new URL(source.embedUrl);
  url.search = 'autoplay=0&playsinline=1';
  return { playerUrl: url.href, watchUrl: source.watchUrl };
}

function screenPage(screen, expectedIpv4) {
  const title = `YouTube check · Screen ${String(screen).padStart(3, '0')}`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <link rel="stylesheet" href="/wall.css">
  <script type="module" src="/screen.js"></script>
</head>
<body>
  <article class="tile" aria-labelledby="screenTitle">
    <header class="tile-head">
      <h1 id="screenTitle" class="tile-title">${title}</h1>
      <span class="platform">WireGuard · ${expectedIpv4}</span>
    </header>
    <div id="display" class="display"><span class="display-label">No player loaded</span></div>
    <div class="tile-controls">
      <button type="button" id="load" class="tile-action">Load player</button>
      <button type="button" id="stop" class="tile-action" disabled>Close player</button>
      <a id="watch" class="original" target="_blank" rel="noopener noreferrer" hidden>Open on YouTube ↗</a>
      <p id="screenStatus" class="route-meta" role="status">Load player to recheck the exit via your test site. Playback starts only when you press Play.</p>
    </div>
  </article>
</body>
</html>`;
}

function reply(res, code, type, body) {
  res.writeHead(code, { 'Content-Type': type });
  res.end(body);
}

export function createYouTubeScreen({ screen, video, expectedIpv4, socketPath, check = requestWorker }) {
  if (!Number.isInteger(screen) || screen < 1 || screen > SIX_SCREEN_PILOT || !isPublicIpv4(expectedIpv4) || !path.isAbsolute(socketPath)) {
    throw new Error('A YouTube screen requires a verified pilot route.');
  }
  const links = manualYoutubeLinks(video);
  const html = screenPage(screen, expectedIpv4);
  const json = (res, code, value) => reply(res, code, 'application/json; charset=utf-8', JSON.stringify(value));
  let busy = false;
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Security-Policy', policy);
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'autoplay=()');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    const host = `${loopback}:${req.socket.localPort}`;
    if (req.socket.remoteAddress !== loopback || req.headers.host !== host) {
      json(res, 403, { error: 'Open this screen in its local test window.' });
      return;
    }
    if (req.method === 'GET' && req.url === '/') {
      reply(res, 200, 'text/html; charset=utf-8', html);
      return;
    }
    const asset = req.method === 'GET' && assets.get(req.url);
    if (asset) {
      reply(res, 200, ...asset);
      return;
    }
    if (req.method !== 'POST' || req.url !== '/check') {
      json(res, 404, { error: 'Unknown screen operation.' });
      return;
    }
    if (req.headers.origin !== `http://${host}` || req.headers['transfer-encoding'] || Number(req.headers['content-length'])) {
      json(res, 403, { error: 'Request a check from this screen.' });
      return;
    }
    if (busy) {
      json(res, 429, { error: 'An exit check is already running. Try again in a moment.' });
      return;
    }
    busy = true;
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    const timer = setTimeout(() => controller.abort(), 21_000);
    try {
      const { observedIpv4 } = await check(socketPath, 'check', controller.signal, expectedIpv4);
      if (!res.destroyed) {
        if (controller.signal.aborted || observedIpv4 !== expectedIpv4) throw new Error('Exit verification failed.');
        json(res, 200, { ...links, observedIpv4 });
      }
    } catch {
      if (!res.destroyed) json(res, 502, { error: 'Could not confirm the assigned VPN exit. No player was loaded.' });
    } finally {
      clearTimeout(timer);
      busy = false;
    }
  });
  return server;
}

export function youtubeWindowArgs(origin, profile, screen, browser = 'chrome') {
  if (browser === 'firefox') return ['--new-instance', '--profile', profile, '--new-window', `${origin}/`];
  if (browser !== 'chrome') throw new Error('Choose chrome or firefox for the YouTube pilot.');
  const col = (screen - 1) % 3;
  const row = Math.floor((screen - 1) / 3);
  return [
    '--ozone-platform=x11', '--no-first-run', '--no-default-browser-check', '--no-proxy-server',
    '--disable-background-mode', '--disable-background-networking',
    `--user-data-dir=${profile}`, '--window-size=408,368', `--window-position=${12 + col * 416},${8 + row * 376}`,
    '--new-window', `${origin}/`,
  ];
}

export function verifyScreenNetwork(address, interfaces = networkInterfaces()) {
  const local = interfaces.lo?.some((entry) => entry.address === loopback && entry.internal);
  const assigned = interfaces.wg0?.some((entry) => entry.family === 'IPv4' && entry.cidr === address);
  const extra = Object.keys(interfaces).some((name) => name !== 'lo' && name !== 'wg0');
  if (!local || !assigned || extra) throw new Error('The browser must start inside its WireGuard namespace with only the assigned route and loopback.');
}

async function openScreen(configPath, screen, executable, video, browserType) {
  const config = parseRoutedConfig(JSON.parse(await readFile(configPath, 'utf8')));
  if (config.screenCount !== SIX_SCREEN_PILOT || config.routes.length !== SIX_SCREEN_PILOT) {
    throw new Error('The YouTube pilot needs a verified six-tunnel configuration.');
  }
  const route = config.routes[screen - 1];
  verifyScreenNetwork(route.address);
  const directory = path.join(path.dirname(configPath), String(screen));
  const profile = path.join(directory, `${browserType}-profile`);
  if (browserType === 'firefox') await mkdir(profile, { mode: 0o700 });
  const browserName = browserType === 'firefox' ? 'Firefox' : 'Chrome';
  const server = createYouTubeScreen({ screen, video, expectedIpv4: route.expectedIpv4, socketPath: path.join(directory, 'worker.sock') });
  let browser;
  let stopping = false;
  let force;

  function signalBrowser(signal) {
    if (!browser?.pid) return;
    try {
      process.kill(-browser.pid, signal);
    } catch (error) {
      if (error.code !== 'ESRCH') console.error(`Screen ${screen}: could not stop ${browserName} (${error.code}).`);
    }
  }

  function stop() {
    if (stopping) return;
    stopping = true;
    server.close();
    server.closeAllConnections();
    signalBrowser('SIGTERM');
    if (browser?.pid) force = setTimeout(() => signalBrowser('SIGKILL'), 2_000);
  }

  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    server.listen(0, loopback);
    await once(server, 'listening');
    if (stopping) return;
    const origin = `http://${loopback}:${server.address().port}`;
    browser = spawn(executable, youtubeWindowArgs(origin, profile, screen, browserType), {
      detached: true,
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    const [code, signal] = await once(browser, 'exit');
    if (!stopping && code !== 0) throw new Error(`Screen ${screen}: ${browserName} stopped (${signal ?? code}). Check the local display and browser sandbox.`);
  } finally {
    stop();
    clearTimeout(force);
    signalBrowser('SIGKILL');
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

async function main(args) {
  if (args[0] === 'validate' && args.length === 2) {
    manualYoutubeLinks(args[1]);
    return;
  }
  const [command, config, screen, executable, video, browser = 'chrome'] = args;
  if (command !== 'run' || ![5, 6].includes(args.length) || process.platform !== 'linux' || process.getuid() === 0 ||
    !path.isAbsolute(config) || !path.isAbsolute(executable) || !/^[1-6]$/.test(screen) || !['chrome', 'firefox'].includes(browser)) {
    throw new Error('Start a YouTube screen through the StreamGrid Linux launcher.');
  }
  process.umask(0o077);
  await openScreen(config, Number(screen), executable, video, browser);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}