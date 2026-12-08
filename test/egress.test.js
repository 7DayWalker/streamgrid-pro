import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  createManifest, createObservation, validateManifest, verifyObservations,
} from '../ops/egress/observations.js';
import { probeIpv4 } from '../ops/egress/preflight.js';

const now = Date.UTC(2026, 11, 4, 12);
const exampleIp = (screen) => `44.20.0.${screen}`; // Fixture addresses; tests never connect to them.
const observe = (manifest, screen) => createObservation(manifest, screen, exampleIp(screen), 'https-probe', now);

test('accepts one fresh distinct public IPv4 for each of 128 players', () => {
  const manifest = createManifest(128);
  const reports = manifest.screens.map(({ screen }) => observe(manifest, screen));
  assert.deepEqual(verifyObservations(manifest, reports.reverse(), now), {
    passed: true, screenCount: 128, observedCount: 128, uniqueIpv4Count: 128, errors: [],
  });
});

test('reports shared IPs, repeated screens, and missing screens', () => {
  const manifest = createManifest(3);
  const first = observe(manifest, 1);
  const second = { ...observe(manifest, 2), ipv4: first.ipv4 };
  const result = verifyObservations(manifest, [first, first, second], now);
  assert.equal(result.passed, false);
  assert.equal(result.uniqueIpv4Count, 1);
  assert.deepEqual(result.errors, [
    'Screen 1 reported more than once.',
    'IPv4 44.20.0.1 is shared by screens 1 and 2.',
    'No fresh observation for screens: 3.',
  ]);
});

test('checks optional fixed routes without requiring IP assignments for shared exits', () => {
  const manifest = createManifest(2);
  manifest.screens[0].expectedIpv4 = exampleIp(2);
  const reports = [observe(manifest, 1), createObservation(manifest, 2, exampleIp(3), 'manual', now)];
  const result = verifyObservations(manifest, reports, now);
  assert.equal(result.passed, false);
  assert.deepEqual(result.errors, ['Screen 1 expected 44.20.0.2 but reported 44.20.0.1.']);
  manifest.screens[0].expectedIpv4 = exampleIp(1);
  assert.equal(verifyObservations(manifest, reports, now).passed, true);
  manifest.screens[1].expectedIpv4 = exampleIp(1);
  assert.throws(() => validateManifest(manifest), /Duplicate expected IPv4/);
});

test('rejects wrong-run, stale, future, malformed and nonpublic observations', () => {
  const manifest = createManifest(2);
  const first = observe(manifest, 1);
  const second = observe(manifest, 2);
  for (const override of [
    { runId: createManifest(2).runId }, { version: 9 }, { checkedAt: new Date(now - 300_001).toISOString() },
    { checkedAt: new Date(now + 30_001).toISOString() }, { checkedAt: 'today' }, { screen: 3 },
    { ipv4: '10.0.0.1' }, { ipv4: '100.64.0.1' }, { ipv4: '203.0.113.1' }, { ipv4: '::1' }, { source: 'unknown' },
  ]) {
    const result = verifyObservations(manifest, [first, { ...second, ...override }], now);
    assert.equal(result.passed, false, JSON.stringify(override));
    assert.equal(result.observedCount, 1);
  }
  assert.throws(() => createManifest(1), /Screen count/);
  assert.throws(() => createManifest(129), /Screen count/);
  assert.throws(() => createObservation(manifest, 1, '127.0.0.1', 'manual', now), /public IPv4/);
});

test('the probe uses direct IPv4 HTTPS and rejects redirects, oversized replies and request errors', async () => {
  function mockRequest(statusCode, body) {
    return (url, options, callback) => {
      assert.equal(url, 'https://api4.ipify.org/');
      assert.equal(options.family, 4);
      assert.equal(options.agent, false);
      assert.equal(options.signal.aborted, false);
      const response = Readable.from([Buffer.from(body)]);
      response.statusCode = statusCode;
      queueMicrotask(() => callback(response));
      return new EventEmitter();
    };
  }
  assert.equal(await probeIpv4(mockRequest(200, '44.20.0.1\n')), '44.20.0.1');
  await assert.rejects(probeIpv4(mockRequest(302, '')), /HTTP 302/);
  await assert.rejects(probeIpv4(mockRequest(200, 'x'.repeat(65))), /oversized/);
  await assert.rejects(probeIpv4(() => {
    const request = new EventEmitter();
    queueMicrotask(() => request.emit('error', new Error('connection unavailable')));
    return request;
  }), /connection unavailable/);
});

test('CLI exchanges JSON files and returns nonzero for a failed check', async (t) => {
  const cliPath = fileURLToPath(new URL('../ops/egress/preflight.js', import.meta.url));
  const run = (...args) => promisify(execFile)(process.execPath, [cliPath, ...args]);
  const work = await mkdtemp(path.join(tmpdir(), 'streamgrid-egress-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const folder = path.join(work, 'reports');
  await mkdir(folder);
  const manifest = path.join(work, 'manifest.json');
  const { stdout } = await run('new', '2');
  await writeFile(manifest, stdout);
  await Promise.all([1, 2].map(async (screen) => {
    const { stdout: json } = await run('record', manifest, String(screen), exampleIp(screen));
    await writeFile(path.join(folder, `${screen}.json`), json);
  }));
  assert.match((await run('check', manifest, folder)).stdout, /PASS: 2\/2 screens.+2 distinct public IPv4s/);
  const { stdout: changed } = await run('record', manifest, '2', exampleIp(1));
  await writeFile(path.join(folder, '2.json'), changed);
  await assert.rejects(run('check', manifest, folder), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /shared by screens 1 and 2/);
    return true;
  });
});