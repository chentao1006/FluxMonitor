export const LOG_PAGE_SIZE = 50;

export type SourceSortField = 'packets' | 'firstAt' | 'lastAt';
export type SortDirection = 'asc' | 'desc';

export interface SourceSummary {
  ip: string;
  packets: number;
  firstAt: number;
  lastAt: number;
}

export function sortBlockedSources(
  sources: readonly SourceSummary[],
  field: SourceSortField,
  direction: SortDirection = 'desc'
): SourceSummary[] {
  const factor = direction === 'asc' ? 1 : -1;
  return [...sources].sort((a, b) => {
    const primary = (a[field] - b[field]) * factor;
    if (primary !== 0) return primary;
    if (field !== 'lastAt' && a.lastAt !== b.lastAt) return b.lastAt - a.lastAt;
    if (field !== 'packets' && a.packets !== b.packets) return b.packets - a.packets;
    return a.ip.localeCompare(b.ip);
  });
}

export interface BlockedPacket {
  at: number;
  sourcePort: number | null;
  destination: string;
  destinationPort: number | null;
  protocol: 'tcp' | 'udp' | 'other';
}

export interface FirewallLogPage {
  active: boolean;
  startedAt: number | null;
  sources: SourceSummary[];
  details: BlockedPacket[];
  hasMore: boolean;
  alerts: { id: number; ip: string; attempts: number; at: number }[];
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function time(value: unknown): value is number {
  return count(value) && value <= 8640000000000000;
}

function port(value: unknown): value is number | null {
  return value === null || (count(value) && value <= 65535);
}

function address(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 45 && /^[0-9a-f.:]+$/i.test(value);
}

export function isFirewallLogPage(value: unknown): value is FirewallLogPage {
  return record(value) && typeof value.active === 'boolean' && typeof value.hasMore === 'boolean'
    && (time(value.startedAt) || (value.startedAt === null && !value.active))
    && Array.isArray(value.sources) && value.sources.length <= LOG_PAGE_SIZE
    && value.sources.every(row => record(row) && address(row.ip) && count(row.packets)
      && time(row.firstAt) && time(row.lastAt) && row.firstAt <= row.lastAt)
    && Array.isArray(value.details) && value.details.length <= LOG_PAGE_SIZE
    && value.details.every(row => record(row) && time(row.at) && port(row.sourcePort)
      && address(row.destination) && port(row.destinationPort)
      && (row.protocol === 'tcp' || row.protocol === 'udp' || row.protocol === 'other'))
    && Array.isArray(value.alerts) && value.alerts.length <= LOG_PAGE_SIZE
    && value.alerts.every(row => record(row) && count(row.id) && address(row.ip)
      && count(row.attempts) && time(row.at));
}
