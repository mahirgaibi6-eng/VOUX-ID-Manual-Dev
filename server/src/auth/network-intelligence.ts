import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';

type NetworkType = 'direct' | 'vpn' | 'proxy' | 'tor' | 'hosting';
export type NetworkIntel = { country: string; city: string | null; type: NetworkType };
const allowedTypes: NetworkType[] = ['direct', 'vpn', 'proxy', 'tor', 'hosting'];
const countryPattern = /^[A-Z]{2}$/;

function parseAddress(value: string): { bits: number; address: bigint } | null {
  const host = value.split('%')[0];
  if (isIP(host) === 4) return { bits: 32, address: host.split('.').reduce((number, octet) => (number << 8n) | BigInt(octet), 0n) };
  if (isIP(host) !== 6) return null;
  const normalized = new URL(`http://[${host}]`).hostname.slice(1, -1);
  const [head, tail] = normalized.split('::');
  const before = head ? head.split(':') : [];
  const after = tail ? tail.split(':') : [];
  const words = tail === undefined ? before : [...before, ...Array<string>(8 - before.length - after.length).fill('0'), ...after];
  const address = words.reduce((number, word) => (number << 16n) | BigInt('0x' + word), 0n);
  if (address >> 32n === 65535n) return { bits: 32, address: address & 0xffffffffn };
  return { bits: 128, address };
}

export function createNetworkIntelligence() {
  const path = process.env.NETWORK_INTEL_PATH?.trim();
  const blocked = new Set((process.env.BLOCKED_COUNTRIES ?? '').split(',').map((value) => value.trim().toUpperCase()).filter(Boolean));
  if ([...blocked].some((country) => !countryPattern.test(country)) || (blocked.size > 0 && !path)) {
    throw new Error('Country blocking needs a network dataset and two-letter country codes.');
  }
  const prefixes = new Map<number, Map<number, Map<bigint, NetworkIntel>>>();
  if (path) {
    const rows: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!Array.isArray(rows) || !rows.length) throw new Error('Network intelligence data must contain at least one range.');
    for (const row of rows) {
      if (!row || typeof row.cidr !== 'string' || typeof row.country !== 'string' || !countryPattern.test(row.country) ||
          !allowedTypes.includes(row.type) || (row.city != null && (typeof row.city !== 'string' || row.city.length > 100))) {
        throw new Error('Invalid network intelligence record.');
      }
      const [base, suffix, extra] = row.cidr.split('/');
      const parsed = parseAddress(base);
      const length = Number(suffix);
      if (!parsed || extra !== undefined || !/^\d{1,3}$/.test(suffix ?? '') || length > parsed.bits) {
        throw new Error('Invalid network intelligence CIDR.');
      }
      const byLength = prefixes.get(parsed.bits) ?? new Map<number, Map<bigint, NetworkIntel>>();
      prefixes.set(parsed.bits, byLength);
      const byPrefix = byLength.get(length) ?? new Map<bigint, NetworkIntel>();
      byLength.set(length, byPrefix);
      const prefix = parsed.address >> BigInt(parsed.bits - length);
      if (byPrefix.has(prefix)) throw new Error('Duplicate network intelligence CIDR.');
      byPrefix.set(prefix, { country: row.country, city: row.city ?? null, type: row.type });
    }
  }
  const sorted = new Map([...prefixes].map(([bits, entries]) => [bits, [...entries].sort(([a], [b]) => b - a)]));
  function lookup(ip: string): NetworkIntel | null {
    const parsed = parseAddress(ip);
    if (!parsed) return null;
    for (const [length, entries] of sorted.get(parsed.bits) ?? []) {
      const match = entries.get(parsed.address >> BigInt(parsed.bits - length));
      if (match) return match;
    }
    return null;
  }
  return {
    lookup,
    allows: (info: NetworkIntel | null) => blocked.size === 0 || Boolean(info && !blocked.has(info.country)),
  };
}
