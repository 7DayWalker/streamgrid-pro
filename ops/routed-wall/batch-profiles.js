import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRoutedConfig, ROUTED_SCREENS, SIX_SCREEN_PILOT, routedScreenSizes } from '../../lib/routed-config.js';
import { requestWorker } from '../../lib/routed-wall.js';
import { isPublicIpv4 } from '../egress/observations.js';

function wholeNumber(value, fallback) {
  if (value === undefined) return fallback;
  return /^[0-9]{1,3}$/.test(value) ? Number(value) : NaN;
}

export function combineProfilePlans(plans, pool = ROUTED_SCREENS, screens = pool) {
  if (![SIX_SCREEN_PILOT, ROUTED_SCREENS].includes(pool)) throw new Error('Choose a six- or eight-tunnel pool.');
  if (!Array.isArray(plans) || plans.length !== pool) throw new Error(`Expected ${pool} prepared profiles.`);
  if (!routedScreenSizes(pool).includes(screens)) {
    throw new Error(`A ${pool}-tunnel wall supports ${routedScreenSizes(pool).join(', ')} screens.`);
  }
  const batches = plans.map((plan) => parseRoutedConfig(plan, 'diagnostic'));
  const host = batches[0].host;
  if (batches.some((plan) => plan.host !== host)) throw new Error('All profiles must use the same clip site.');
  const routes = batches.map(({ routes: [{ address, dns }] }) => ({ address, dns }));
  return { host, screenCount: screens, routes };
}

export async function pinProfileExits(config, socketDirectory, request = requestWorker) {
  const { host, screenCount, routes } = parseRoutedConfig(config, 'preflight');
  const exits = await Promise.all(routes.map(async ({ screen }) => {
    const socket = path.join(socketDirectory, String(screen), 'worker.sock');
    try {
      const { observedIpv4 } = await request(socket, 'check', AbortSignal.timeout(21_000));
      return isPublicIpv4(observedIpv4) ? observedIpv4 : null;
    } catch {
      return null;
    }
  }));
  const errors = [];
  const screensByIp = new Map();
  for (const [index, ip] of exits.entries()) {
    const screen = index + 1;
    if (!ip) errors.push(`Tunnel ${screen}: no public IPv4 reported. Check the profile and available VPN connections.`);
    else if (screensByIp.has(ip)) errors.push(`Tunnels ${screensByIp.get(ip)} and ${screen} share exit ${ip}. Select a different server for one of them.`);
    else screensByIp.set(ip, screen);
  }
  if (errors.length) throw new Error(`VPN preflight failed:\n${errors.join('\n')}`);
  const pinned = { host, screenCount, routes: routes.map(({ address, dns }, index) => ({ address, dns, expectedIpv4: exits[index] })) };
  parseRoutedConfig(pinned);
  return pinned;
}

async function main(args) {
  const [command, first, second, third, ...rest] = args;
  if (rest.length || !['combine', 'pin'].includes(command)) throw new Error('Start the profile batch through the StreamGrid Linux launcher.');
  if (command === 'combine' && third === undefined) {
    const pool = wholeNumber(first, ROUTED_SCREENS);
    const screens = wholeNumber(second, pool);
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const plans = Buffer.concat(chunks).toString('utf8').trim().split('\n').map((line) => JSON.parse(line));
    console.log(JSON.stringify(combineProfilePlans(plans, pool, screens)));
  } else if (command === 'pin' && path.isAbsolute(first ?? '') && path.isAbsolute(second ?? '')) {
    const config = JSON.parse(await readFile(first, 'utf8'));
    console.log(JSON.stringify(await pinProfileExits(config, second)));
  } else {
    throw new Error('Start the profile batch through the StreamGrid Linux launcher.');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}