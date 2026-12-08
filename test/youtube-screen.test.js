import assert from 'node:assert/strict';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createYouTubeScreen, manualYoutubeLinks, verifyScreenNetwork, youtubeWindowArgs } from '../ops/routed-wall/youtube-screen.js';

const video = 'https://youtu.be/M7lc1UVf-VE?autoplay=1&loop=1';
const expectedIpv4 = '44.20.0.6';
const socketPath = path.join(tmpdir(), 'streamgrid-test', '6', 'worker.sock');
const screenOptions = { screen: 6, video, expectedIpv4, socketPath };
const youtubeLinks = {
  playerUrl: 'https://www.youtube.com/embed/M7lc1UVf-VE?autoplay=0&playsinline=1',
  watchUrl: 'https://www.youtube.com/watch?v=M7lc1UVf-VE',
};

async function openScreen(t, check) {
  const server = createYouTubeScreen({ ...screenOptions, check }).listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

test('routed YouTube links use the official watch page and an embed without autoplay or repeat', () => {
  assert.deepEqual(manualYoutubeLinks(video), youtubeLinks);
  assert.deepEqual(manualYoutubeLinks('https://www.youtube.com/live/M7lc1UVf-VE'), youtubeLinks);
  assert.throws(() => manualYoutubeLinks('https://www.facebook.com/watch/?v=3'), /only a YouTube video/);
  assert.throws(() => manualYoutubeLinks('https://www.youtube.com.example.test/embed/M7lc1UVf-VE'), /Only YouTube and Facebook/);
  assert.throws(() => createYouTubeScreen({ ...screenOptions, screen: 7 }), /verified pilot route/);
  assert.throws(() => createYouTubeScreen({ ...screenOptions, expectedIpv4: '192.168.0.1' }), /verified pilot route/);
});

test('Chrome pilot windows start on local pages with separate profiles and leave the sandbox enabled', () => {
  const origin = 'http://127.0.0.1:31417';
  const firstProfile = path.join(tmpdir(), 'screen-1');
  const lastProfile = path.join(tmpdir(), 'screen-6');
  const first = youtubeWindowArgs(origin, firstProfile, 1);
  const last = youtubeWindowArgs(origin, lastProfile, 6);
  assert.ok(first.includes(`--user-data-dir=${firstProfile}`));
  assert.ok(last.includes(`--user-data-dir=${lastProfile}`));
  assert.notEqual(first.find((arg) => arg.startsWith('--window-position')), last.find((arg) => arg.startsWith('--window-position')));
  assert.deepEqual(last.slice(-2), ['--new-window', `${origin}/`]);
  assert.ok(!last.some((arg) => arg.startsWith('--app=')));
  assert.ok(last.includes('--no-proxy-server'));
  assert.ok(!last.includes('--no-sandbox'));
});

test('Firefox starts a new instance with its own profile and a local page', () => {
  const origin = 'http://127.0.0.1:31417';
  for (const screen of [1, 6]) {
    const profile = path.join(tmpdir(), `screen-${screen}`, 'firefox-profile');
    assert.deepEqual(youtubeWindowArgs(origin, profile, screen, 'firefox'), [
      '--new-instance', '--profile', profile, '--new-window', `${origin}/`,
    ]);
  }
  assert.throws(() => youtubeWindowArgs(origin, tmpdir(), 1, 'unsupported'), /Choose chrome or firefox/);
});

test('a browser refuses to start outside the assigned WireGuard network', () => {
  const lo = [{ address: '127.0.0.1', internal: true }];
  const wg0 = [{ family: 'IPv4', cidr: '10.2.0.6/32' }];
  assert.doesNotThrow(() => verifyScreenNetwork('10.2.0.6/32', { lo, wg0 }));
  assert.throws(() => verifyScreenNetwork('10.2.0.6/32', { lo }), /WireGuard namespace/);
  assert.throws(() => verifyScreenNetwork('10.2.0.5/32', { lo, wg0 }), /assigned route/);
  assert.throws(() => verifyScreenNetwork('10.2.0.6/32', { lo, wg0, eth0: [] }), /only the assigned route/);
});

test('screen stays local and only offers the YouTube links after a same-origin check of the assigned exit', async (t) => {
  let checks = 0;
  const origin = await openScreen(t, async (socket, action, signal, expected) => {
    assert.equal(socket, socketPath);
    assert.equal(action, 'check');
    assert.equal(expected, expectedIpv4);
    assert.equal(signal.aborted, false);
    checks += 1;
    return { observedIpv4: expectedIpv4 };
  });
  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-src https:\/\/www\.youtube\.com; frame-ancestors 'none';/);
  assert.equal(page.headers.get('permissions-policy'), 'autoplay=()');
  const text = await page.text();
  assert.match(text, /Screen 006/);
  assert.match(text, /44\.20\.0\.6/);
  assert.match(text, /<a id="watch" class="original" target="_blank" rel="noopener noreferrer" hidden>/);
  assert.doesNotMatch(text, /<iframe|https:\/\/www\.youtube\.com/);
  assert.equal((await fetch(`${origin}/screen.js`)).status, 200);
  assert.equal((await fetch(`${origin}/wall.css`)).status, 200);
  assert.equal((await fetch(`${origin}/check`)).status, 404);
  for (const originHeader of [undefined, 'https://www.youtube.com']) {
    const response = await fetch(`${origin}/check`, { method: 'POST', headers: originHeader ? { Origin: originHeader } : undefined });
    assert.equal(response.status, 403);
  }
  assert.equal((await fetch(`${origin}/check`, { method: 'POST', headers: { Origin: origin }, body: 'data' })).status, 403);
  assert.equal(checks, 0);
  const verified = await fetch(`${origin}/check`, { method: 'POST', headers: { Origin: origin } });
  assert.equal(verified.status, 200);
  assert.deepEqual(await verified.json(), { ...youtubeLinks, observedIpv4: expectedIpv4 });
  assert.equal(checks, 1);
});

test('exit changes and unavailable VPN workers do not return YouTube links', async (t) => {
  let attempts = 0;
  const origin = await openScreen(t, async () => {
    attempts += 1;
    if (attempts === 1) return { observedIpv4: '44.20.0.5' };
    throw new Error('Worker unavailable');
  });
  for (let i = 0; i < 2; i += 1) {
    const response = await fetch(`${origin}/check`, { method: 'POST', headers: { Origin: origin } });
    assert.equal(response.status, 502);
    const result = await response.json();
    assert.equal(result.playerUrl, undefined);
    assert.equal(result.watchUrl, undefined);
    assert.match(result.error, /No player was loaded/);
  }
  assert.equal(attempts, 2);
});