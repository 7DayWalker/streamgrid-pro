import { open, readdir } from 'node:fs/promises';
import { get } from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_WINDOWS } from '../../lib/analytics.js';
import { createManifest, createObservation, validateManifest, verifyObservations } from './observations.js';

const IP_CHECK_URL = 'https://api4.ipify.org/';
const MAX_JSON_BYTES = 32 * 1024;
const USAGE = `Usage: node preflight.js <command>
  new <screen-count>                       Print a new manifest (2–${MAX_WINDOWS} screens).
  probe <manifest.json> <screen>           Query the public IPv4 from this player.
  record <manifest.json> <screen> <ipv4>   Record an IPv4 checked manually from this player.
  check <manifest.json> <report-directory> Check report coverage, freshness and IP uniqueness.`;

async function readJson(filename) {
  const file = await open(filename, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_JSON_BYTES) throw new Error(`Expected a JSON file of at most ${MAX_JSON_BYTES} bytes.`);
    return JSON.parse(await file.readFile('utf8'));
  } catch (error) {
    throw new Error(`${filename}: ${error.message}`);
  } finally {
    await file.close();
  }
}

async function readReports(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = entries.filter((entry) => entry.name.endsWith('.json')).sort((a, b) => a.name.localeCompare(b.name));
  if (files.length > 2 * MAX_WINDOWS) throw new Error('Too many JSON files. Use a directory for just this run’s reports.');
  const reports = [];
  for (const entry of files) {
    if (!entry.isFile()) throw new Error(`${entry.name}: expected a regular report file.`);
    reports.push(await readJson(path.join(directory, entry.name)));
  }
  return reports;
}

async function readProbeResponse(response) {
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Error(`IPv4 check returned HTTP ${response.statusCode}.`);
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of response) {
    bytes += chunk.length;
    if (bytes > 64) throw new Error('IPv4 check returned an oversized response.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}

export function probeIpv4(request = get) {
  return new Promise((resolve, reject) => {
    request(IP_CHECK_URL, { family: 4, agent: false, signal: AbortSignal.timeout(10_000) }, (response) => {
      readProbeResponse(response).then(resolve, reject);
    }).once('error', reject);
  });
}

function integer(value) {
  if (!/^[1-9][0-9]{0,2}$/.test(value)) throw new Error('Screen count and screen number must be whole numbers.');
  return Number(value);
}

async function main(args) {
  const [command, first, second, third] = args;
  if (command === '--help' && args.length === 1) {
    console.log(USAGE);
  } else if (command === 'new' && args.length === 2) {
    console.log(JSON.stringify(createManifest(integer(first)), null, 2));
  } else if ((command === 'probe' && args.length === 3) || (command === 'record' && args.length === 4)) {
    const manifest = await readJson(path.resolve(first));
    validateManifest(manifest);
    const screen = integer(second);
    if (screen > manifest.screens.length) throw new Error(`Screen must be an integer from 1 to ${manifest.screens.length}.`);
    const ipv4 = command === 'probe' ? await probeIpv4() : third;
    const report = createObservation(manifest, screen, ipv4, command === 'probe' ? 'https-probe' : 'manual');
    console.log(JSON.stringify(report));
  } else if (command === 'check' && args.length === 3) {
    const manifest = await readJson(path.resolve(first));
    validateManifest(manifest);
    const result = verifyObservations(manifest, await readReports(path.resolve(second)));
    console.log(`${result.passed ? 'PASS' : 'FAIL'}: ${result.observedCount}/${result.screenCount} screens with fresh reports; ${result.uniqueIpv4Count} distinct public IPv4s observed.`);
    for (const error of result.errors) console.error(`- ${error}`);
    if (!result.passed) process.exitCode = 1;
  } else {
    throw new Error(USAGE);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}