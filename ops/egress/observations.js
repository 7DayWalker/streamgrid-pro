import { randomUUID } from 'node:crypto';
import { BlockList, isIPv4 } from 'node:net';
import { MAX_WINDOWS } from '../../lib/analytics.js';

const VERSION = 1;
const MAX_AGE_MS = 5 * 60_000;
const MAX_CLOCK_SKEW_MS = 30_000;
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sources = new Set(['https-probe', 'manual']);
const nonPublic = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
]) nonPublic.addSubnet(address, prefix, 'ipv4');

export function isPublicIpv4(value) {
  return typeof value === 'string' && isIPv4(value) && !nonPublic.check(value, 'ipv4');
}

export function createManifest(count) {
  if (!Number.isInteger(count) || count < 2 || count > MAX_WINDOWS) {
    throw new Error(`Screen count must be an integer from 2 to ${MAX_WINDOWS}.`);
  }
  const screens = Array.from({ length: count }, (_, index) => ({ screen: index + 1 }));
  return { version: VERSION, runId: randomUUID(), screens };
}

export function validateManifest(manifest) {
  const { version, runId, screens } = manifest ?? {};
  if (version !== VERSION || typeof runId !== 'string' || !UUID_V4.test(runId) || !Array.isArray(screens) ||
      screens.length < 2 || screens.length > MAX_WINDOWS) {
    throw new Error(`Invalid manifest. Generate one for 2–${MAX_WINDOWS} screens with the new command.`);
  }
  const assigned = new Set();
  for (let index = 0; index < screens.length; index += 1) {
    const entry = screens[index];
    if (entry?.screen !== index + 1) throw new Error('Manifest screens must be numbered consecutively from 1.');
    if (entry.expectedIpv4 === undefined) continue;
    if (!isPublicIpv4(entry.expectedIpv4)) throw new Error(`Screen ${entry.screen} has an invalid expected public IPv4.`);
    if (assigned.has(entry.expectedIpv4)) throw new Error(`Duplicate expected IPv4: ${entry.expectedIpv4}.`);
    assigned.add(entry.expectedIpv4);
  }
}

function requireScreen(manifest, screen) {
  if (!Number.isInteger(screen) || screen < 1 || screen > manifest.screens.length) {
    throw new Error(`Screen must be an integer from 1 to ${manifest.screens.length}.`);
  }
}

export function createObservation(manifest, screen, ipv4, source, now = Date.now()) {
  validateManifest(manifest);
  requireScreen(manifest, screen);
  if (!isPublicIpv4(ipv4)) throw new Error('Expected a public IPv4 address.');
  if (!sources.has(source)) throw new Error('Invalid observation source.');
  return { version: VERSION, runId: manifest.runId, screen, ipv4, source, checkedAt: new Date(now).toISOString() };
}

export function verifyObservations(manifest, observations, now = Date.now()) {
  validateManifest(manifest);
  const seen = new Set();
  const fresh = new Set();
  const owners = new Map();
  const errors = [];
  for (const [index, row] of observations.entries()) {
    if (row?.version !== VERSION || row.runId !== manifest.runId) {
      errors.push(`Observation ${index + 1} has the wrong run ID or version.`);
      continue;
    }
    const { screen, ipv4, source, checkedAt } = row;
    if (!Number.isInteger(screen) || screen < 1 || screen > manifest.screens.length) {
      errors.push(`Observation ${index + 1} has an unexpected screen number.`);
      continue;
    }
    if (seen.has(screen)) errors.push(`Screen ${screen} reported more than once.`);
    seen.add(screen);
    const time = typeof checkedAt === 'string' ? Date.parse(checkedAt) : NaN;
    if (!isPublicIpv4(ipv4) || !sources.has(source) || !Number.isFinite(time) || new Date(time).toISOString() !== checkedAt) {
      errors.push(`Screen ${screen} has an invalid IPv4, source, or timestamp.`);
      continue;
    }
    if (time < now - MAX_AGE_MS || time > now + MAX_CLOCK_SKEW_MS) {
      errors.push(`Screen ${screen} has a stale or future observation. Check the player clock and rerun the probe.`);
      continue;
    }
    fresh.add(screen);
    const expected = manifest.screens[screen - 1].expectedIpv4;
    if (expected !== undefined && ipv4 !== expected) errors.push(`Screen ${screen} expected ${expected} but reported ${ipv4}.`);
    if (owners.has(ipv4) && owners.get(ipv4) !== screen) {
      errors.push(`IPv4 ${ipv4} is shared by screens ${owners.get(ipv4)} and ${screen}.`);
    } else {
      owners.set(ipv4, screen);
    }
  }

  const missing = manifest.screens.filter(({ screen }) => !fresh.has(screen)).map(({ screen }) => screen);
  if (missing.length) errors.push(`No fresh observation for screens: ${missing.join(', ')}.`);
  return {
    passed: errors.length === 0,
    screenCount: manifest.screens.length,
    observedCount: fresh.size,
    uniqueIpv4Count: owners.size,
    errors,
  };
}