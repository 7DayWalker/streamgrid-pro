import { isIPv4 } from 'node:net';
import { isPublicIpv4 } from '../egress/observations.js';
import { DEFAULT_ROUTED_DNS, isRoutedDns, parseRoutedConfig, validateClipHost } from '../../lib/routed-config.js';

const fields = {
  Interface: new Set(['PrivateKey', 'Address', 'DNS', 'MTU']),
  Peer: new Set(['PublicKey', 'PresharedKey', 'AllowedIPs', 'Endpoint', 'PersistentKeepalive']),
};
const key = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;

export function prepareProfile(text, site) {
  const host = validateClipHost(site.replace(/^https:\/\//, '').replace(/\/$/, ''));
  const entries = { Interface: new Map(), Peer: new Map() };
  let section;
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const clean = line.replace(/#.*/, '').trim();
    if (!clean) continue;
    if ((clean === '[Interface]' && !section) || (clean === '[Peer]' && section === 'Interface')) {
      section = clean.slice(1, -1);
      continue;
    }
    const match = /^([A-Za-z]+)\s*=\s*(.+)$/.exec(clean);
    if (!match || !section || !fields[section].has(match[1]) || entries[section].has(match[1])) {
      throw new Error('Use an original single-peer WireGuard download without custom options or hooks.');
    }
    entries[section].set(match[1], match[2]);
  }
  const iface = entries.Interface;
  const peer = entries.Peer;
  for (const value of [iface.get('PrivateKey'), peer.get('PublicKey'), peer.get('PresharedKey')].slice(0, peer.has('PresharedKey') ? 3 : 2)) {
    if (!key.test(value ?? '')) throw new Error('The profile has a missing or malformed WireGuard key.');
  }

  const values = (value) => (value ?? '').split(',').map((item) => item.trim());
  const localAddresses = values(iface.get('Address')).filter((item) => isIPv4(item.split('/')[0]));
  if (localAddresses.length !== 1) throw new Error('The profile must supply one private IPv4 tunnel address.');
  const dns = values(iface.get('DNS')).find(isRoutedDns) ?? DEFAULT_ROUTED_DNS;
  const config = { host, routes: [{ address: localAddresses[0], dns }] };
  parseRoutedConfig(config, 'diagnostic');

  const allowed = values(peer.get('AllowedIPs'));
  if (!allowed.includes('0.0.0.0/0') || allowed.some((item) => !['0.0.0.0/0', '::/0'].includes(item))) {
    throw new Error('The profile must allow a full IPv4 tunnel (0.0.0.0/0).');
  }
  const endpoint = /^([\d.]+):([1-9]\d{0,4})$/.exec(peer.get('Endpoint') ?? '');
  if (!endpoint || !isPublicIpv4(endpoint[1]) || Number(endpoint[2]) > 65535) {
    throw new Error('The profile needs a numeric public IPv4 endpoint and UDP port.');
  }
  const keepalive = peer.get('PersistentKeepalive');
  if (keepalive !== undefined && (!/^\d{1,5}$/.test(keepalive) || Number(keepalive) > 65535)) {
    throw new Error('The profile has an invalid PersistentKeepalive setting.');
  }

  const lines = ['[Interface]', `PrivateKey = ${iface.get('PrivateKey')}`, '', '[Peer]', `PublicKey = ${peer.get('PublicKey')}`];
  if (peer.has('PresharedKey')) lines.push(`PresharedKey = ${peer.get('PresharedKey')}`);
  lines.push(`Endpoint = ${peer.get('Endpoint')}`, 'AllowedIPs = 0.0.0.0/0');
  if (keepalive !== undefined) lines.push(`PersistentKeepalive = ${keepalive}`);
  return { config, prepared: `${lines.join('\n')}\n` };
}