import { createHash } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Agent, get } from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPublicIpv4 } from '../egress/observations.js';
import { CLIP_BYTES, CLIP_PATH, CLIP_SHA256, DEFAULT_ROUTED_DNS, isRoutedDns, parseRoutedConfig, validateClipHost } from '../../lib/routed-config.js';
import { prepareProfile } from './profile.js';

const TRACE_PATH = '/cdn-cgi/trace';
const TRACE_BYTES = 4096;

export function readTrace(body, host) {
  const fields = body.toString('utf8').split(/\r?\n/);
  const origins = fields.filter((line) => line.startsWith('h='));
  const ips = fields.filter((line) => line.startsWith('ip='));
  if (origins.length !== 1 || origins[0] !== `h=${host}` || ips.length !== 1 || !isPublicIpv4(ips[0].slice(3))) {
    throw new Error('The clip host did not report a valid public IPv4.');
  }
  return ips[0].slice(3);
}

export function validateClip(body) {
  if (body.length !== CLIP_BYTES || createHash('sha256').update(body).digest('hex') !== CLIP_SHA256) {
    throw new Error('The hosted MP4 does not match the bundled StreamGrid test clip.');
  }
}

function httpsGet(host, pathname, agent, signal, limit, verifiedSocket) {
  return new Promise((resolve, reject) => {
    const request = get({ hostname: host, path: pathname, family: 4, rejectUnauthorized: true, agent, signal }, async (response) => {
      const { socket, statusCode } = response;
      try {
        if (statusCode !== 200 || (verifiedSocket && socket !== verifiedSocket)) {
          throw new Error(verifiedSocket && socket !== verifiedSocket
            ? 'The clip connection changed after IP verification.' : `Test host returned HTTP ${statusCode}.`);
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of response) {
          size += chunk.length;
          if (size > limit) throw new Error('The test host response was too large.');
          chunks.push(chunk);
        }
        resolve({ socket, data: Buffer.concat(chunks, size) });
      } catch (error) {
        response.destroy();
        reject(error);
      }
    });
    request.once('socket', (socket) => {
      if (verifiedSocket && socket !== verifiedSocket) request.destroy(new Error('The clip connection changed after IP verification.'));
    });
    request.once('error', reject);
  });
}

export async function getRoutedMedia(host, expectedIpv4, action, signal, request = httpsGet, dns = DEFAULT_ROUTED_DNS) {
  validateClipHost(host);
  if ((expectedIpv4 !== null && !isPublicIpv4(expectedIpv4)) || !isRoutedDns(dns) || !['check', 'clip'].includes(action)) throw new Error('Invalid worker request.');
  // Resolve via the worker's tunnel, not the host's resolver or a configured proxy.
  const resolver = new Resolver({ timeout: 2000, tries: 2 });
  resolver.setServers([dns]);
  const agent = new Agent({
    keepAlive: true,
    maxSockets: 1,
    maxCachedSessions: 0,
    lookup(hostname, options, callback) {
      resolver.resolve4(hostname).then((addresses) => {
        const address = addresses.find(isPublicIpv4);
        if (!address) callback(new Error('The clip host has no public IPv4.'));
        else if (options.all) callback(null, [{ address, family: 4 }]);
        else callback(null, address, 4);
      }, callback);
    },
  });
  try {
    const trace = await request(host, TRACE_PATH, agent, signal, TRACE_BYTES);
    const observedIpv4 = readTrace(trace.data, host);
    if (expectedIpv4 !== null && observedIpv4 !== expectedIpv4) throw new Error(`Expected ${expectedIpv4}; host saw ${observedIpv4}.`);
    if (action === 'check') return { observedIpv4 };
    if (!trace.socket) throw new Error('Could not identify the verified connection.');
    const { data, socket } = await request(host, CLIP_PATH, agent, signal, CLIP_BYTES, trace.socket);
    if (socket !== trace.socket) throw new Error('The clip connection changed after IP verification.');
    validateClip(data);
    return { observedIpv4, data };
  } finally {
    resolver.cancel();
    agent.destroy();
  }
}

export function createWorker(host, expectedIpv4, load = getRoutedMedia) {
  validateClipHost(host);
  if (expectedIpv4 !== null && !isPublicIpv4(expectedIpv4)) throw new Error('Invalid worker IPv4.');
  let busy = false;
  return createServer(async (req, res) => {
    const action = req.url === '/check' ? 'check' : req.url === '/clip' ? 'clip' : null;
    if (req.method !== 'GET' || !action || req.headers['transfer-encoding'] || Number(req.headers['content-length'])) {
      res.writeHead(404).end();
      return;
    }
    const requestedIp = req.headers['x-streamgrid-expected-ipv4'];
    if (requestedIp !== undefined && (!isPublicIpv4(requestedIp) || (expectedIpv4 !== null && requestedIp !== expectedIpv4))) {
      res.writeHead(400).end();
      return;
    }
    if (busy) {
      res.writeHead(429).end();
      return;
    }
    busy = true;
    const stopped = new AbortController();
    res.on('close', () => stopped.abort());
    const timer = setTimeout(() => stopped.abort(), 18_000);
    try {
      const { observedIpv4, data } = await load(host, requestedIp ?? expectedIpv4, action, stopped.signal);
      res.setHeader('X-StreamGrid-IPv4', observedIpv4);
      if (data) {
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Length', data.length);
      }
      res.end(data);
    } catch (error) {
      if (!res.destroyed) {
        res.writeHead(502, { 'Content-Type': 'text/plain' });
        res.end(stopped.signal.aborted ? 'The route timed out.' : error.message.slice(0, 240));
      }
    } finally {
      clearTimeout(timer);
      busy = false;
    }
  });
}

async function main(args) {
  const [command, first, second, third, fourth] = args;
  if (command === 'prepare-single' && args.length === 3 && !process.stdout.isTTY) {
    const { config, prepared } = prepareProfile(await readFile(first, 'utf8'), second);
    process.stdout.write(`${JSON.stringify(config)}\n${prepared}`);
  } else if (command === 'plan' && [2, 3].includes(args.length)) {
    const { host, routes } = parseRoutedConfig(JSON.parse(await readFile(first, 'utf8')), second);
    console.log(host);
    for (const { screen, address, expectedIpv4, dns } of routes) console.log(`${screen}\t${address}\t${expectedIpv4 ?? '-'}\t${dns}`);
  } else if (command === 'serve' && args.length === 5 && process.platform === 'linux' && process.getuid() !== 0 && path.isAbsolute(third)) {
    process.umask(0o077);
    if (!isRoutedDns(fourth)) throw new Error('Invalid worker DNS server.');
    const server = createWorker(first, second === '-' ? null : second,
      (host, expected, action, signal) => getRoutedMedia(host, expected, action, signal, httpsGet, fourth));
    server.listen(third);
  } else {
    throw new Error('Start a worker through the StreamGrid Linux launcher.');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}