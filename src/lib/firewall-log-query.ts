import { isIP } from 'node:net';

type FirewallReadRequest = { action: 'status' } | { action: 'logs'; ip?: string; offset?: number };

export function parseFirewallReadQuery(params: URLSearchParams): FirewallReadRequest | null {
  if (!params.size) return { action: 'status' };
  if (params.get('view') !== 'logs') return null;
  const keys = Array.from(params.keys());
  if (new Set(keys).size !== keys.length || keys.some(key => !['view', 'ip', 'offset'].includes(key))) return null;

  const query: FirewallReadRequest = { action: 'logs' };
  const ip = params.get('ip');
  if (ip !== null) {
    if (!isIP(ip) || ip.includes('%')) return null;
    query.ip = ip;
  }
  const offset = params.get('offset');
  if (offset !== null) {
    if (!/^(0|[1-9]\d{0,9})$/.test(offset) || Number(offset) > 2147483647) return null;
    query.offset = Number(offset);
  }
  return query;
}
