import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.js';

async function openLab(t) {
  const server = createApp().listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  return (path, body, headers) => fetch(base + path, body === undefined ? { headers } : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const runOptions = {
  tileCount: 2,
  durationSeconds: 10,
  clientId: 'c83db790-ef9e-4019-bda8-b40dc0caff71',
  source: { type: 'generated' },
};
const tile = (index, playedSeconds = 8) => ({
  index, state: 'ended', startupMs: 10, playedSeconds, durationSeconds: 8, bufferingEvents: 0, errors: 0,
});

test('serves the lab and restricts browser media to local blobs', async (t) => {
  const request = await openLab(t);
  const page = await request('/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none';.*media-src blob:; connect-src 'self'/);
  assert.match(await page.text(), /StreamGrid Lab/);
  const health = await (await request('/api/health')).json();
  assert.equal(health.maxWindows, 128);
  const rejected = await request('/api/test-runs', { ...runOptions, source: { type: 'custom', url: 'https://www.youtube.com/watch?v=example' } });
  assert.equal(rejected.status, 400);
  assert.match((await rejected.json()).error, /URLs are not supported/);
});

test('serves the wall with a separate frame and referrer policy', async (t) => {
  const request = await openLab(t);
  for (const url of ['/wall', '/wall/', '/wall/index.html']) {
    const page = await request(url);
    assert.equal(page.status, 200);
    const policy = page.headers.get('content-security-policy');
    assert.match(policy, /script-src 'self' https:\/\/connect\.facebook\.net\/en_US\/;/);
    assert.match(policy, /frame-src https:\/\/www\.youtube\.com https:\/\/www\.facebook\.com https:\/\/staticxx\.facebook\.com\/x\/connect\/xd_arbiter\/;/);
    assert.match(policy, /connect-src 'self'; media-src blob:$/);
    assert.equal(page.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    const html = await page.text();
    assert.match(html, /data-size="6" aria-pressed="true">6<\/button>/);
    assert.match(html, /id="wallStatus" role="status">6 screens · 0 assigned · 0 active/);
    assert.match(html, /data-size="128"/);
    assert.match(html, /<option value="all" selected>All screens<\/option>/);
    assert.match(html, /id="startAll" disabled>Start all<\/button>/);
    assert.match(html, /id="stopAll" disabled>Stop all<\/button>/);
    assert.doesNotMatch(html, /<iframe\b/);
  }
  const lab = await request('/');
  assert.doesNotMatch(lab.headers.get('content-security-policy'), /frame-src/);
  assert.doesNotMatch(lab.headers.get('content-security-policy'), /connect\.facebook\.net/);
  assert.equal(lab.headers.get('referrer-policy'), 'no-referrer');
  const script = await request('/wall/wall.js');
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /javascript/);
});

test('serves the regional page with same-origin media and an MP4 range response', async (t) => {
  const request = await openLab(t);
  for (const url of ['/regional', '/regional/', '/regional/index.html']) {
    const page = await request(url);
    assert.equal(page.status, 200);
    const policy = page.headers.get('content-security-policy');
    assert.match(policy, /media-src 'self'/);
    assert.doesNotMatch(policy, /frame-src|connect-src/);
    assert.match(await page.text(), /Regional Playback Check/);
  }
  const media = await request('/regional/test-pattern-v1.mp4', undefined, { Range: 'bytes=0-31' });
  assert.equal(media.status, 206);
  assert.match(media.headers.get('content-type'), /video\/mp4/);
  assert.match(media.headers.get('content-range'), /^bytes 0-31\/\d+$/);
  const bytes = Buffer.from(await media.arrayBuffer());
  assert.equal(bytes.subarray(4, 8).toString('ascii'), 'ftyp');
});

test('finishes a run, validates tile coverage, and deduplicates across runs', async (t) => {
  const request = await openLab(t);
  async function start() {
    const response = await request('/api/test-runs', runOptions);
    assert.equal(response.status, 201);
    return `/api/test-runs/${(await response.json()).id}`;
  }
  const first = await start();
  const unfinished = await (await request(first)).json();
  assert.equal(unfinished.completedAt, null);
  assert.equal(unfinished.mockAnalytics.runs, 0);
  const duplicate = await request(`${first}/complete`, { tiles: [tile(1), tile(1)] });
  assert.equal(duplicate.status, 400);
  assert.match((await duplicate.json()).error, /unique index/);
  const response = await request(`${first}/complete`, { tiles: [tile(1), tile(2, 4)] });
  assert.equal(response.status, 200);
  const report = await response.json();
  assert.ok(report.completedAt);
  assert.equal(report.summary.started, 2);
  assert.equal(report.summary.qualifiedViews, 1);
  assert.equal(report.summary.rejectedViews, 1);
  assert.equal(report.summary.totalPlayedSeconds, 12);
  assert.equal(report.mockAnalytics.uniqueCountedViews, 1);
  assert.ok(!Object.hasOwn(report, 'clientId'));
  assert.deepEqual(await (await request(`${first}/complete`, { tiles: [] })).json(), report);

  const second = await start();
  const next = await (await request(`${second}/complete`, { tiles: [tile(1), tile(2)] })).json();
  assert.equal(next.mockAnalytics.uniqueCountedViews, 1);
  assert.equal(next.mockAnalytics.suppressedDuplicateViews, 2);
  assert.equal(next.mockAnalytics.runs, 2);
  assert.deepEqual(await (await request('/api/analytics/mock')).json(), next.mockAnalytics);
});
