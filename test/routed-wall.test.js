import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CLIP_BYTES, ROUTED_SCREENS, SIX_SCREEN_PILOT, parseRoutedConfig } from '../lib/routed-config.js';
import { createRoutedWall, requestWorker } from '../lib/routed-wall.js';
import { createWorker, getRoutedMedia, readTrace, validateClip } from '../ops/routed-wall/worker.js';
import { prepareProfile } from '../ops/routed-wall/profile.js';
import { combineProfilePlans, pinProfileExits } from '../ops/routed-wall/batch-profiles.js';
import { createApp } from '../server.js';

const host = 'streamgrid-test.pages.dev';
const configuration = () => ({
  host,
  routes: Array.from({ length: ROUTED_SCREENS }, (_, index) => ({
    address: `10.203.${index + 1}.2/32`, expectedIpv4: `44.20.0.${index + 1}`,
  })),
});
const clip = await readFile(new URL('../public/regional/test-pattern-v1.mp4', import.meta.url));
const trace = (ip) => Buffer.from(`h=${host}\nip=${ip}\n`);

async function openWall(t, routedWall) {
  const server = createApp({ routedWall }).listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  return (url, post = false, headers = {}) => fetch(`${origin}/api/routed-wall/${url}`, post ? {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...headers }, body: '{}',
  } : { headers });
}

test('routed pilot requires a fixed hosted clip and distinct public IPv4s for the selected size', () => {
  const config = configuration();
  assert.equal(parseRoutedConfig(config).routes[7].screen, 8);
  assert.equal(parseRoutedConfig({ ...config, host: 'test-clip.test-account.workers.dev' }).host, 'test-clip.test-account.workers.dev');
  for (const invalid of [
    'https://streamgrid-test.pages.dev', 'streamgrid-test.pages.dev/path', 'localhost', 'youtube.com',
    'test-account.workers.dev', 'a.b.c.workers.dev', 'a.b.workers.dev.example.com', 'a.b.workers.dev:443',
    '-a.b.workers.dev', 'a.b-.workers.dev', 'a.b.workers.dev\n',
  ]) {
    assert.throws(() => parseRoutedConfig({ ...config, host: invalid }), /own Cloudflare Pages or Workers site/);
  }
  assert.throws(() => parseRoutedConfig({ ...config, routes: [] }), /six or eight tunnels/);
  const sixRoutes = config.routes.slice(0, SIX_SCREEN_PILOT);
  assert.equal(parseRoutedConfig({ ...config, routes: sixRoutes }).screenCount, SIX_SCREEN_PILOT);
  assert.equal(parseRoutedConfig({ ...config, screenCount: SIX_SCREEN_PILOT, routes: sixRoutes }).routes.length, SIX_SCREEN_PILOT);
  assert.throws(() => parseRoutedConfig({ ...config, screenCount: 12, routes: sixRoutes.slice(0, 5) }), /six or eight tunnels/);
  assert.throws(() => parseRoutedConfig({ ...config, screenCount: 9, routes: sixRoutes }), /supports 6, 12, 24, 48, 96/);
  assert.throws(() => parseRoutedConfig({ ...config, screenCount: SIX_SCREEN_PILOT }), /supports 8, 16, 32, 64, 128/);
  assert.throws(() => parseRoutedConfig({ ...config, screenCount: 7 }), /supports 8, 16, 32, 64, 128/);
  assert.equal(parseRoutedConfig({ ...config, screenCount: 128 }).screenCount, 128);
  assert.equal(parseRoutedConfig({ ...config, screenCount: 96, routes: sixRoutes }).screenCount, 96);
  assert.throws(() => parseRoutedConfig({ ...config, screenCount: 192, routes: sixRoutes }), /supports/);
  const [first, second] = config.routes;
  const sharedPrivateAddress = [first, { ...second, address: first.address }, ...config.routes.slice(2)];
  assert.equal(parseRoutedConfig({ ...config, routes: sharedPrivateAddress }).routes[1].address, first.address);
  for (const [override, message] of [
    [{ expectedIpv4: first.expectedIpv4 }, /distinct expected public IPv4/],
    [{ expectedIpv4: '198.51.100.4' }, /distinct expected public IPv4/],
    [{ address: '8.8.8.8/32' }, /private WireGuard address/],
  ]) assert.throws(() => parseRoutedConfig({ ...config, routes: [first, { ...second, ...override }, ...config.routes.slice(2)] }), message);
});

test('worker checks the hosted IP before requesting the MP4 and rejects a changed HTTPS connection or wrong bytes', async () => {
  const signal = new AbortController().signal;
  const socket = {};
  const hits = [];
  const ipv4 = '44.20.0.1';
  const read = (reportedIp, mediaSocket = socket, body = clip) => async (name, pathname, agent, passedSignal, limit, verifiedSocket) => {
    assert.equal(name, host);
    assert.equal(signal, passedSignal);
    assert.equal(agent.maxSockets, 1);
    hits.push(pathname);
    if (pathname === '/cdn-cgi/trace') return { data: trace(reportedIp), socket };
    assert.equal(verifiedSocket, socket);
    assert.equal(limit, CLIP_BYTES);
    return { data: body, socket: mediaSocket };
  };
  await assert.rejects(getRoutedMedia(host, ipv4, 'clip', signal, read('44.20.0.2')), /Expected.*host saw/);
  assert.deepEqual(hits, ['/cdn-cgi/trace']);
  hits.length = 0;
  assert.deepEqual(await getRoutedMedia(host, ipv4, 'check', signal, read(ipv4)), { observedIpv4: ipv4 });
  assert.deepEqual(hits, ['/cdn-cgi/trace']);
  assert.deepEqual(await getRoutedMedia(host, ipv4, 'clip', signal, read(ipv4)), { observedIpv4: ipv4, data: clip });
  assert.deepEqual(await getRoutedMedia(host, null, 'clip', signal, read('44.20.0.2'), '10.2.0.1'), {
    observedIpv4: '44.20.0.2', data: clip,
  });
  await assert.rejects(getRoutedMedia(host, null, 'clip', signal, read('10.2.0.1')), /valid public IPv4/);
  await assert.rejects(getRoutedMedia(host, ipv4, 'clip', signal, read(ipv4, {})), /connection changed/);
  await assert.rejects(getRoutedMedia(host, ipv4, 'clip', signal, read(ipv4, socket, Buffer.alloc(CLIP_BYTES))), /does not match/);
  assert.throws(() => readTrace(Buffer.from(`${trace(ipv4)}ip=44.20.0.2\n`), host), /valid public IPv4/);
  assert.throws(() => readTrace(trace('::1'), host), /valid public IPv4/);
  assert.throws(() => readTrace(trace(ipv4), 'other.pages.dev'), /valid public IPv4/);
  validateClip(clip);
});

const privateKey = `${'B'.repeat(42)}A=`; // Synthetic test data only.
const publicKey = `${'C'.repeat(42)}E=`;
const downloadedProfile = [
  '[Interface]',
  `PrivateKey = ${privateKey}`,
  'Address = 10.2.0.2/32, fd00::2/128',
  'DNS = 10.2.0.1',
  '',
  '[Peer]',
  `PublicKey = ${publicKey}`,
  'Endpoint = 44.20.0.1:51820',
  'AllowedIPs = 0.0.0.0/0, ::/0',
  'PersistentKeepalive = 25',
].join('\r\n');

test('a diagnostic accepts one original IPv4 WireGuard profile without pinning the gateway IP', () => {
  const { config, prepared } = prepareProfile(downloadedProfile, `https://${host}/`);
  assert.deepEqual(config, { host, routes: [{ address: '10.2.0.2/32', dns: '10.2.0.1' }] });
  assert.deepEqual(parseRoutedConfig(config, 'diagnostic').routes, [
    { screen: 1, address: '10.2.0.2/32', dns: '10.2.0.1', expectedIpv4: undefined },
  ]);
  assert.throws(() => parseRoutedConfig(config), /six or eight tunnels/);
  assert.throws(() => parseRoutedConfig(configuration(), 'diagnostic'), /exactly one/);
  assert.throws(() => parseRoutedConfig({ host, routes: [{ ...config.routes[0], expectedIpv4: '44.20.0.1' }] }, 'diagnostic'), /omit expectedIpv4/);
  assert.doesNotMatch(JSON.stringify(config), /PrivateKey|44\.20\.0\.1/);
  assert.match(prepared, /^\[Interface\]\nPrivateKey = /);
  assert.match(prepared, /^AllowedIPs = 0\.0\.0\.0\/0$/m);
  assert.doesNotMatch(prepared, /Address|DNS|::/);
  assert.equal(prepareProfile(downloadedProfile.replace('DNS = 10.2.0.1', ''), host).config.routes[0].dns, '1.1.1.1');
  assert.equal(prepareProfile(downloadedProfile, 'https://test-clip.test-account.workers.dev/').config.host, 'test-clip.test-account.workers.dev');
});

test('profile preparation rejects hooks, repeated peers, split routes, malformed endpoints and invalid keys', () => {
  for (const [text, reason] of [
    [downloadedProfile.replace('[Peer]', 'PostUp = unwanted-command\n[Peer]'), /without custom options or hooks/],
    [`${downloadedProfile}\n[Peer]`, /single-peer/],
    [downloadedProfile.replace('0.0.0.0/0, ::/0', '44.20.0.0/24'), /full IPv4 tunnel/],
    [downloadedProfile.replace('44.20.0.1:51820', '44.20.0.1:65536'), /numeric public IPv4/],
    [downloadedProfile.replace('44.20.0.1:51820', 'vpn.example.com:51820'), /numeric public IPv4/],
    [downloadedProfile.replace(privateKey, 'secret-not-to-log'), /malformed WireGuard key/],
  ]) assert.throws(() => prepareProfile(text, host), reason);
});

test('preflight observes all eight exits and accepts repeated private addresses without copying keys', async () => {
  const { config } = prepareProfile(downloadedProfile, host);
  const plans = Array.from({ length: ROUTED_SCREENS }, () => config);
  const batch = combineProfilePlans(plans);
  assert.throws(() => combineProfilePlans(plans.slice(1)), /Expected 8/);
  assert.throws(() => combineProfilePlans([{ ...config, host: 'other.pages.dev' }, ...plans.slice(1)]), /same clip site/);
  assert.equal(batch.routes.length, ROUTED_SCREENS);
  assert.deepEqual(batch.routes, plans.map(({ routes }) => routes[0]));
  assert.doesNotMatch(JSON.stringify(batch), /PrivateKey|expectedIpv4/);
  const directory = tmpdir();
  const observed = configuration().routes.map(({ expectedIpv4 }) => expectedIpv4);
  const hit = [];
  const request = async (socket, action, signal) => {
    const screen = Number(path.basename(path.dirname(socket)));
    hit.push(screen);
    assert.equal(action, 'check');
    assert.equal(signal.aborted, false);
    const ip = observed[screen - 1];
    if (!ip) throw new Error('Test worker unavailable');
    return { observedIpv4: ip };
  };
  const pinned = await pinProfileExits(batch, directory, request);
  assert.deepEqual(hit, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(parseRoutedConfig(pinned).routes.map(({ expectedIpv4 }) => expectedIpv4), observed);
  observed[3] = observed[0];
  observed[4] = undefined;
  observed[5] = '10.2.0.1';
  await assert.rejects(pinProfileExits(batch, directory, request), /Tunnels 1 and 4 share exit .*\nTunnel 5: no public IPv4.*\nTunnel 6: no public IPv4/);
});

test('the explicit six-screen preflight pins all six exits and still rejects duplicates', async () => {
  const { config } = prepareProfile(downloadedProfile, host);
  const plans = Array.from({ length: SIX_SCREEN_PILOT }, () => config);
  assert.throws(() => combineProfilePlans(plans), /Expected 8/);
  assert.throws(() => combineProfilePlans(plans.slice(1), SIX_SCREEN_PILOT), /Expected 6/);
  const batch = combineProfilePlans(plans, SIX_SCREEN_PILOT);
  const directory = tmpdir();
  const exits = configuration().routes.slice(0, SIX_SCREEN_PILOT).map(({ expectedIpv4 }) => expectedIpv4);
  const request = async (socket, action) => {
    assert.equal(action, 'check');
    const screen = Number(path.basename(path.dirname(socket)));
    assert.ok(screen >= 1 && screen <= SIX_SCREEN_PILOT);
    return { observedIpv4: exits[screen - 1] };
  };
  const pinned = await pinProfileExits(batch, directory, request);
  assert.equal(pinned.screenCount, SIX_SCREEN_PILOT);
  assert.deepEqual(pinned.routes.map(({ expectedIpv4 }) => expectedIpv4), exits);
  exits[5] = exits[0];
  await assert.rejects(pinProfileExits(batch, directory, request), /Tunnels 1 and 6 share exit/);
});

test('a discovered exit becomes a required match on the worker socket before it loads the clip', async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'sgw-'));
  const socket = process.platform === 'win32' ? `\\\\.\\pipe\\streamgrid-${randomUUID()}` : path.join(folder, 'w.sock');
  const exit = '44.20.0.1';
  const newExit = '44.20.0.2';
  let reported = exit;
  const checks = [];
  const worker = createWorker(host, null, async (name, expected, action) => {
    assert.equal(name, host);
    checks.push([expected, action]);
    if (expected && expected !== reported) throw new Error('The exit changed.');
    return { observedIpv4: reported, data: action === 'clip' ? clip : undefined };
  });
  worker.listen(socket);
  t.after(async () => {
    await new Promise((resolve) => worker.close(resolve));
    await rm(folder, { recursive: true, force: true });
  });
  await once(worker, 'listening');
  assert.equal((await requestWorker(socket, 'check')).observedIpv4, exit);
  assert.equal((await requestWorker(socket, 'clip', undefined, exit)).data.length, CLIP_BYTES);
  reported = newExit;
  await assert.rejects(requestWorker(socket, 'clip', undefined, exit), /The exit changed/);
  await assert.rejects(requestWorker(socket, 'clip', undefined, '10.2.0.1'), /Worker unavailable/);
  assert.deepEqual(checks, [[null, 'check'], [exit, 'clip'], [exit, 'clip']]);
});

test('local demo serves all eight clips without reporting any VPN IP', async (t) => {
  const request = await openWall(t, createRoutedWall({ mode: 'demo' }));
  assert.deepEqual(await (await request('config')).json(), { mode: 'demo', screenCount: 8 });
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => request(`${i + 1}/clip`, true)));
  for (const response of results) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('content-type'), 'video/mp4');
    assert.equal(response.headers.get('x-streamgrid-ipv4'), null);
    validateClip(Buffer.from(await response.arrayBuffer()));
  }
  assert.equal((await request('9/clip', true)).status, 404);
  assert.equal((await request('1/clip', true, { Origin: 'https://different.example' })).status, 403);
});

test('the wall uses a different worker socket per screen and refuses missing or mismatched routes', async (t) => {
  const visited = [];
  const config = configuration();
  const directory = path.join(tmpdir(), 'streamgrid-wall-test');
  const request = await openWall(t, createRoutedWall({
    mode: 'wireguard', config, socketDirectory: directory,
    workerRequest: async (socket, action, _signal, pinnedIp) => {
      const screen = Number(path.basename(path.dirname(socket)));
      assert.equal(socket, path.join(directory, String(screen), 'worker.sock'));
      assert.equal(action, 'clip');
      assert.equal(pinnedIp, config.routes[screen - 1].expectedIpv4);
      visited.push(screen);
      if (screen === 7) throw Object.assign(new Error('socket missing'), { code: 'ENOENT' });
      const { expectedIpv4 } = config.routes[screen === 8 ? 0 : screen - 1];
      return { data: clip, observedIpv4: expectedIpv4 };
    },
  }));
  const results = await Promise.all(config.routes.map((_, i) => request(`${i + 1}/clip`, true)));
  assert.deepEqual([...visited].sort(), [1, 2, 3, 4, 5, 6, 7, 8]);
  for (const [index, response] of results.entries()) {
    if (index < 6) {
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('x-streamgrid-ipv4'), config.routes[index].expectedIpv4);
      await response.arrayBuffer();
    } else {
      assert.equal(response.status, 502);
      assert.equal(response.headers.get('x-streamgrid-ipv4'), null);
      assert.match((await response.json()).error, index === 6 ? /Worker unavailable/ : /did not verify/);
    }
  }
});

test('a six-screen wall exposes only the configured routes and rejects an exit change', async (t) => {
  const { host: clipHost, routes } = configuration();
  const directory = tmpdir();
  const visited = [];
  let changed = false;
  const request = await openWall(t, createRoutedWall({
    mode: 'wireguard', config: { host: clipHost, screenCount: SIX_SCREEN_PILOT, routes: routes.slice(0, SIX_SCREEN_PILOT) },
    socketDirectory: directory,
    workerRequest: async (socket, action, _signal, pinnedIp) => {
      const screen = Number(path.basename(path.dirname(socket)));
      visited.push(screen);
      assert.equal(action, 'clip');
      assert.equal(pinnedIp, routes[screen - 1].expectedIpv4);
      return { data: clip, observedIpv4: changed ? routes[0].expectedIpv4 : pinnedIp };
    },
  }));
  assert.deepEqual(await (await request('config')).json(), { mode: 'wireguard', screenCount: 6 });
  assert.equal((await request('7/clip', true)).status, 404);
  const ok = await request('6/clip', true);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('x-streamgrid-ipv4'), routes[5].expectedIpv4);
  validateClip(Buffer.from(await ok.arrayBuffer()));
  changed = true;
  const blocked = await request('6/clip', true);
  assert.equal(blocked.status, 502);
  assert.match((await blocked.json()).error, /did not verify/);
  assert.deepEqual(visited, [6, 6]);
});

test('diagnostic mode exposes only Screen 001 and fails closed without an observed public IPv4', async (t) => {
  const config = prepareProfile(downloadedProfile, host).config;
  const directory = path.join(tmpdir(), 'streamgrid-diagnostic-test');
  let observedIpv4 = '44.20.0.2';
  let requests = 0;
  const request = await openWall(t, createRoutedWall({
    mode: 'diagnostic', config, socketDirectory: directory,
    workerRequest: async (socket, action) => {
      requests += 1;
      assert.equal(socket, path.join(directory, '1', 'worker.sock'));
      assert.equal(action, 'clip');
      return { observedIpv4, data: clip };
    },
  }));
  assert.deepEqual(await (await request('config')).json(), { mode: 'diagnostic', screenCount: 1 });
  assert.equal((await request('2/clip', true)).status, 404);
  const first = await request('1/clip', true);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('X-StreamGrid-IPv4'), '44.20.0.2');
  validateClip(Buffer.from(await first.arrayBuffer()));
  observedIpv4 = undefined;
  const missing = await request('1/clip', true);
  assert.equal(missing.status, 502);
  assert.match((await missing.json()).error, /did not report a public IPv4/);
  assert.equal(requests, 2);
});

test('a 12-screen wall reuses the six tunnels and never overlaps requests on one tunnel', async (t) => {
  const routes = configuration().routes.slice(0, SIX_SCREEN_PILOT);
  const directory = tmpdir();
  const inFlight = new Map();
  const order = [];
  let overlaps = 0;
  const wall = createRoutedWall({
    mode: 'wireguard', config: { host, screenCount: 12, routes }, socketDirectory: directory,
    workerRequest: async (socket, action, _signal, pinnedIp) => {
      const route = Number(path.basename(path.dirname(socket)));
      const now = (inFlight.get(route) ?? 0) + 1;
      inFlight.set(route, now);
      if (now > 1) overlaps += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      inFlight.set(route, inFlight.get(route) - 1);
      order.push(route);
      assert.equal(action, 'clip');
      assert.equal(pinnedIp, routes[route - 1].expectedIpv4);
      return { data: clip, observedIpv4: pinnedIp };
    },
  });
  assert.equal(wall.screenCount, 12);
  assert.deepEqual([1, 6, 7, 12].map(wall.routeFor), [1, 6, 1, 6]);
  const request = await openWall(t, wall);
  assert.deepEqual(await (await request('config')).json(), { mode: 'wireguard', screenCount: 12 });
  assert.equal((await request('13/clip', true)).status, 404);
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => request(`${i + 1}/clip`, true)));
  for (const [index, response] of results.entries()) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-streamgrid-ipv4'), routes[index % SIX_SCREEN_PILOT].expectedIpv4);
    validateClip(Buffer.from(await response.arrayBuffer()));
  }
  assert.equal(overlaps, 0);
  assert.deepEqual([...order].sort((a, b) => a - b), [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
});

test('the default server does not run an unconfigured routed wall', async (t) => {
  const request = await openWall(t);
  assert.deepEqual(await (await request('config')).json(), { mode: 'off', screenCount: 8 });
  assert.equal((await request('1/clip', true)).status, 503);
});