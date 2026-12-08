import { BlockList, isIPv4 } from 'node:net';
import { isPublicIpv4 } from '../ops/egress/observations.js';

export const ROUTED_SCREENS = 8;
export const SIX_SCREEN_PILOT = 6;
export const MAX_ROUTED_SCREENS = 128;

// A wall can reuse the verified tunnels: each extra multiple of the pool size
// adds one more screen per route. Six routes therefore support 6/12/24/48/96.
export function routedScreenSizes(pool = SIX_SCREEN_PILOT) {
  const sizes = [];
  for (let multiplier = 1; pool * multiplier <= MAX_ROUTED_SCREENS; multiplier *= 2) sizes.push(pool * multiplier);
  return sizes;
}
export const DEFAULT_ROUTED_DNS = '1.1.1.1';
export const CLIP_PATH = '/test-pattern-v1.mp4';
export const CLIP_BYTES = 1_790_352;
export const CLIP_SHA256 = '46e331fd676d621a54c82135f47f088d48dd78df618c0fb146cd9a3850125375';

const privateTunnel = new BlockList();
privateTunnel.addSubnet('10.0.0.0', 8, 'ipv4');
privateTunnel.addSubnet('172.16.0.0', 12, 'ipv4');
privateTunnel.addSubnet('192.168.0.0', 16, 'ipv4');

const dnsLabel = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const cloudflareAssetHost = new RegExp(`^(?:${dnsLabel}\\.pages\\.dev|${dnsLabel}\\.${dnsLabel}\\.workers\\.dev)$`);

export function validateClipHost(host) {
  if (typeof host !== 'string' || host.trim() !== host || !cloudflareAssetHost.test(host)) {
    throw new Error('Use the hostname of your own Cloudflare Pages or Workers site (without https:// or a path).');
  }
  return host;
}

export function isRoutedDns(ip) {
  return isIPv4(ip) && (privateTunnel.check(ip, 'ipv4') || isPublicIpv4(ip));
}

export function parseRoutedConfig(config, mode = 'wireguard') {
  if (!['wireguard', 'diagnostic', 'preflight'].includes(mode)) throw new Error('Invalid WireGuard mode.');
  const diagnostic = mode === 'diagnostic';
  const pinned = mode === 'wireguard';
  const host = validateClipHost(config?.host);
  const routeCount = Array.isArray(config?.routes) ? config.routes.length : 0;
  if (diagnostic ? routeCount !== 1 : ![SIX_SCREEN_PILOT, ROUTED_SCREENS].includes(routeCount)) {
    throw new Error(diagnostic ? 'The diagnostic requires exactly one route.' : 'Configure exactly six or eight tunnels.');
  }
  const sizes = diagnostic ? [1] : routedScreenSizes(routeCount);
  const screenCount = config.screenCount === undefined ? routeCount : config.screenCount;
  if (!sizes.includes(screenCount)) {
    throw new Error(diagnostic
      ? 'The diagnostic requires exactly one screen.'
      : `A ${routeCount}-tunnel wall supports ${sizes.join(', ')} screens.`);
  }
  const exits = new Set();
  const routes = config.routes.map((route, index) => {
    const { address, expectedIpv4, dns = DEFAULT_ROUTED_DNS } = route ?? {};
    const screen = index + 1;
    const ip = typeof address === 'string' && address.endsWith('/32') ? address.slice(0, -3) : '';
    // Each worker has its own network namespace; private addresses can repeat.
    if (!isIPv4(ip) || !privateTunnel.check(ip, 'ipv4')) {
      throw new Error(`Screen ${screen} needs a private WireGuard address ending in /32.`);
    }
    if (!isRoutedDns(dns)) throw new Error(`Screen ${screen} needs an IPv4 DNS server reachable through the tunnel.`);
    if (!pinned && expectedIpv4 !== undefined) throw new Error('This mode observes the exit IPv4; omit expectedIpv4.');
    if (pinned && (!isPublicIpv4(expectedIpv4) || exits.has(expectedIpv4))) {
      throw new Error(`Screen ${screen} needs a distinct expected public IPv4.`);
    }
    exits.add(expectedIpv4);
    return { screen, address, dns, expectedIpv4 };
  });
  return { host, screenCount, routes };
}