'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useLanguage } from '@/lib/LanguageContext';
import type { FirewallAction, FirewallProtocol } from '@/lib/firewall';
import {
  isFirewallLogPage,
  LOG_PAGE_SIZE,
  sortBlockedSources,
  type FirewallLogPage,
  type SortDirection,
  type SourceSortField,
} from '@/lib/firewall-logs';
import styles from './page.module.css';
import logStyles from './BlockLogPanel.module.css';
import HintTooltip from './HintTooltip';

export interface BlockLogSummary {
  status: 'loading' | 'ready' | 'error';
  active: boolean;
  startedAt: number | null;
  sourceCount: number;
  alertCount: number;
}

export interface LogRulePreset {
  ip: string;
  protocol?: FirewallProtocol;
  ports?: string;
  action?: FirewallAction;
}

interface BlockLogPanelProps {
  isActive?: boolean;
  autoRefresh?: boolean;
  refreshSignal?: number;
  onSummaryChange?: (summary: BlockLogSummary) => void;
  onRefreshingChange?: (refreshing: boolean) => void;
  onCreateRuleFromLog?: (preset: LogRulePreset) => void;
  canCreateRule?: boolean;
  onInstallComponent?: () => void;
  installingComponent?: boolean;
}

async function copyAddress(ip: string) {
  try {
    await navigator.clipboard.writeText(ip);
    return true;
  } catch {
    // LAN dashboards served over HTTP may only have the selection-based copy API.
    const button = document.activeElement;
    const field = document.createElement('textarea');
    field.value = ip;
    field.className = logStyles.clipboard;
    field.readOnly = true;
    document.body.appendChild(field);
    try {
      field.select();
      return document.execCommand('copy');
    } finally {
      field.remove();
      if (button instanceof HTMLElement) button.focus({ preventScroll: true });
    }
  }
}

function looksLikeIp(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 45 || !/^[0-9a-f.:]+$/i.test(trimmed)) return false;
  if (trimmed.includes(':')) return trimmed.split(':').length >= 3;
  const parts = trimmed.split('.');
  return parts.length === 4 && parts.every((part) => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
}

type LogState =
  | { kind: 'loading'; data: FirewallLogPage | null; loadedIp: string | null }
  | { kind: 'error'; upgrade: boolean; data: FirewallLogPage | null; loadedIp: string | null }
  | { kind: 'loaded'; data: FirewallLogPage; loadedIp: string | null };

export default function BlockLogPanel({
  isActive = true,
  autoRefresh = true,
  refreshSignal = 0,
  onSummaryChange,
  onRefreshingChange,
  onCreateRuleFromLog,
  canCreateRule = false,
  onInstallComponent,
  installingComponent = false,
}: BlockLogPanelProps) {
  const { t, effectiveLang } = useLanguage();
  const labels = t.firewallLogs;

  const [sourceOffset, setSourceOffset] = useState(0);
  const [detail, setDetail] = useState<{ ip: string; offset: number } | null>(null);
  const [revision, setRevision] = useState(0);
  const [isPageVisible, setIsPageVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState === 'visible'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SourceSortField>('lastAt');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [protoFilter, setProtoFilter] = useState<'all' | 'tcp' | 'udp'>('all');
  const [alertsExpanded, setAlertsExpanded] = useState(true);
  const [state, setState] = useState<LogState>({ kind: 'loading', data: null, loadedIp: null });
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [copyResult, setCopyResult] = useState<{ ip: string; ok: boolean } | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSourceCountRef = useRef(0);
  const lastLoadedAtRef = useRef(0);
  const silentRefreshRef = useRef(false);

  const ip = detail?.ip ?? null;
  const offset = detail?.offset ?? sourceOffset;

  useEffect(() => {
    if (refreshSignal > 0) {
      setRevision((n) => n + 1);
    }
  }, [refreshSignal]);

  useEffect(() => {
    onRefreshingChange?.(isRefreshing);
  }, [isRefreshing, onRefreshingChange]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      setIsPageVisible(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  useEffect(() => {
    if (!autoRefresh || !isActive || !isPageVisible) return;
    if (lastLoadedAtRef.current > 0 && Date.now() - lastLoadedAtRef.current >= 5_000) {
      silentRefreshRef.current = true;
      setRevision((n) => n + 1);
    }
    const timer = setInterval(() => {
      silentRefreshRef.current = true;
      setRevision((n) => n + 1);
    }, 5_000);
    return () => clearInterval(timer);
  }, [autoRefresh, isActive, isPageVisible]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ view: 'logs' });
    if (ip) query.set('ip', ip);
    if (offset) query.set('offset', String(offset));

    const silent = silentRefreshRef.current;
    silentRefreshRef.current = false;
    if (!silent) {
      setIsRefreshing(true);
    }

    async function load() {
      try {
        const response = await fetch(`/api/firewall?${query}`, { cache: 'no-store', signal: controller.signal });
        const body: unknown = await response.json();
        if (controller.signal.aborted) return;
        if (response.ok && isFirewallLogPage(body)) {
          lastLoadedAtRef.current = Date.now();
          setState({ kind: 'loaded', data: body, loadedIp: ip });
          if (!ip) {
            lastSourceCountRef.current = body.sources.length;
          }
          onSummaryChange?.({
            status: 'ready',
            active: body.active,
            startedAt: body.startedAt,
            sourceCount: !ip ? body.sources.length : lastSourceCountRef.current,
            alertCount: body.alerts.length,
          });
        } else {
          const upgrade = !!body && typeof body === 'object' && 'error' in body && body.error === 'upgrade_required';
          setState((prev) => ({ kind: 'error', upgrade, data: prev.data, loadedIp: prev.loadedIp }));
          onSummaryChange?.({ status: 'error', active: false, startedAt: null, sourceCount: 0, alertCount: 0 });
        }
      } catch {
        if (!controller.signal.aborted) {
          setState((prev) => ({ kind: 'error', upgrade: false, data: prev.data, loadedIp: prev.loadedIp }));
          onSummaryChange?.({ status: 'error', active: false, startedAt: null, sourceCount: 0, alertCount: 0 });
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsRefreshing(false);
        }
      }
    }

    void load();
    return () => controller.abort();
  }, [ip, offset, revision, onSummaryChange]);

  const formatter = useMemo(
    () => new Intl.DateTimeFormat(effectiveLang, { dateStyle: 'short', timeStyle: 'medium' }),
    [effectiveLang]
  );

  const renderTimestamp = (ms: number) => (
    <time dateTime={new Date(ms).toISOString()}>{formatter.format(ms)}</time>
  );

  const handleCopy = async (address: string) => {
    const ok = await copyAddress(address).catch(() => false);
    setCopyResult({ ip: address, ok });
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopyResult(null), 2400);
  };

  const openIpDetail = (targetIp: string) => {
    setProtoFilter('all');
    setDetail({ ip: targetIp, offset: 0 });
  };

  const handleSearchSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = searchQuery.trim();
    if (looksLikeIp(trimmed)) {
      openIpDetail(trimmed);
    }
  };

  const handlePageChange = (nextOffset: number) => {
    const safeOffset = Math.max(0, nextOffset);
    if (detail) {
      setDetail({ ip: detail.ip, offset: safeOffset });
    } else {
      setSourceOffset(safeOffset);
    }
  };

  const renderCopyButton = (address: string) => {
    const copied = copyResult?.ip === address && copyResult.ok;
    return (
      <button
        type="button"
        className={`${styles.iconAction} ${copied ? logStyles.copiedAction : ''}`}
        title={copied ? labels.copied : labels.copy}
        aria-label={`${labels.copy} ${address}`}
        onClick={() => void handleCopy(address)}
      >
        {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      </button>
    );
  };

  const renderProtocolPill = (protocol: 'tcp' | 'udp' | 'other') => {
    const cls =
      protocol === 'tcp'
        ? styles.protoTcp
        : protocol === 'udp'
          ? styles.protoUdp
          : styles.protoBoth;
    const text = protocol === 'other' ? t.common.unknown : protocol.toUpperCase();
    return <span className={`${styles.protoChip} ${cls}`}>{text}</span>;
  };

  const handleSourceSort = (field: SourceSortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
  };

  const getAriaSort = (field: SourceSortField): 'ascending' | 'descending' | 'none' => {
    if (sortField !== field) return 'none';
    return sortDirection === 'asc' ? 'ascending' : 'descending';
  };

  const renderSortIcon = (field: SourceSortField) => {
    if (sortField !== field) {
      return <ArrowUpDown size={13} className={logStyles.sortIconIdle} aria-hidden="true" />;
    }
    const Icon = sortDirection === 'asc' ? ArrowUp : ArrowDown;
    return <Icon size={13} className={logStyles.sortIconActive} aria-hidden="true" />;
  };

  const data = state.data;
  const viewMatchesData = data !== null && state.loadedIp === ip;

  const filteredSources = useMemo(() => {
    if (!data) return [];
    const keyword = searchQuery.trim().toLowerCase();
    const matched = keyword
      ? data.sources.filter((item) => item.ip.toLowerCase().includes(keyword))
      : data.sources;
    return sortBlockedSources(matched, sortField, sortDirection);
  }, [data, searchQuery, sortField, sortDirection]);

  const filteredDetails = useMemo(() => {
    if (!data) return [];
    if (protoFilter === 'all') return data.details;
    return data.details.filter((item) => item.protocol === protoFilter);
  }, [data, protoFilter]);

  const maxPackets = useMemo(() => {
    if (!filteredSources.length) return 1;
    return Math.max(1, ...filteredSources.map((row) => row.packets));
  }, [filteredSources]);

  const pagePacketTotal = useMemo(
    () => filteredSources.reduce((acc, row) => acc + row.packets, 0),
    [filteredSources]
  );

  const rawRowCount = data ? (ip ? data.details.length : data.sources.length) : 0;
  const currentPage = Math.floor(offset / LOG_PAGE_SIZE) + 1;
  const rangeStart = rawRowCount > 0 ? offset + 1 : 0;
  const rangeEnd = offset + rawRowCount;

  return (
    <div className={logStyles.container} aria-labelledby="block-log-heading">
      <h2 id="block-log-heading" className={styles.srOnly}>
        {labels.title}
      </h2>

      {/* Error State */}
      {state.kind === 'error' && (
        <div role="alert" className={`${styles.alertBanner} ${styles.alertBannerDanger}`}>
          <AlertTriangle size={18} className={styles.alertIcon} aria-hidden="true" />
          <div className={styles.alertBody}>
            <span className={styles.alertTitle}>
              {state.upgrade ? labels.upgrade : t.common.errors.logFetchFailed}
            </span>
          </div>
          {state.upgrade && onInstallComponent && (
            <button
              type="button"
              className={`btn btn-primary btn-sm ${styles.alertAction}`}
              disabled={installingComponent}
              onClick={onInstallComponent}
            >
              {t.firewall.install}
            </button>
          )}
        </div>
      )}

      {/* Initial Loading State */}
      {isRefreshing && !viewMatchesData && (
        <div className={styles.stateBox} role="status">
          <div className={styles.stateIcon}>
            <RefreshCw size={22} className="animate-spin" aria-hidden="true" />
          </div>
          <p className={styles.stateText}>{t.common.loading}</p>
        </div>
      )}

      {/* Loaded Content */}
      {data && viewMatchesData && (
        <>
          {/* Recent TCP Alerts Card (Source View) */}
          {!ip && data.alerts.length > 0 && (
            <section className={logStyles.alertCard} aria-label={labels.alerts}>
              <button
                type="button"
                className={logStyles.alertHeader}
                aria-expanded={alertsExpanded}
                onClick={() => setAlertsExpanded((prev) => !prev)}
              >
                <span className={logStyles.alertHeaderLeft}>
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span>{labels.alerts}</span>
                  <span className={logStyles.alertCountBadge}>{data.alerts.length}</span>
                </span>
                <ChevronDown
                  size={16}
                  className={`${logStyles.alertChevron} ${alertsExpanded ? logStyles.alertChevronOpen : ''}`}
                  aria-hidden="true"
                />
              </button>
              {alertsExpanded && (
                <div className={logStyles.alertTableWrap}>
                  <table className={`${styles.table} ${logStyles.alertsTable}`}>
                    <colgroup>
                      <col className={logStyles.colTime} />
                      <col className={logStyles.colFluid} />
                      <col className={logStyles.colAttempts} />
                      <col className={logStyles.colAlertActions} />
                    </colgroup>
                    <thead>
                      <tr>
                        <th scope="col">{labels.time}</th>
                        <th scope="col">{labels.source}</th>
                        <th scope="col">
                          <HintTooltip label={labels.attempts} hint={labels.attemptsHint} />
                        </th>
                        <th scope="col" className={styles.alignRight}>
                          {t.common.actions}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.alerts.map((alert) => (
                        <tr key={alert.id}>
                          <td className={logStyles.timeCell}>{renderTimestamp(alert.at)}</td>
                          <td>
                            <button
                              type="button"
                              className={logStyles.ipButton}
                              onClick={() => openIpDetail(alert.ip)}
                              aria-label={`${t.common.details} ${alert.ip}`}
                            >
                              <span>{alert.ip}</span>
                              <ChevronRight size={14} aria-hidden="true" />
                            </button>
                          </td>
                          <td>
                            <span className={logStyles.attemptsBadge}>
                              {alert.attempts.toLocaleString(effectiveLang)}
                            </span>
                          </td>
                          <td className={styles.alignRight}>
                            <div className={styles.rowActions}>
                              {renderCopyButton(alert.ip)}
                              {canCreateRule && onCreateRuleFromLog && (
                                <button
                                  type="button"
                                  className={styles.iconAction}
                                  title={t.firewall.add}
                                  aria-label={`${t.firewall.add} ${alert.ip}`}
                                  onClick={() => onCreateRuleFromLog({ ip: alert.ip, action: 'allow' })}
                                >
                                  <Plus size={15} aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* Contextual Toolbar: Source List vs Packet Detail */}
          {ip ? (
            <div className={logStyles.detailBar}>
              <div className={logStyles.detailLeft}>
                <button
                  type="button"
                  className={`btn btn-sm ${styles.outlineBtn}`}
                  onClick={() => setDetail(null)}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  {t.common.back}
                </button>
                <span className={logStyles.breadcrumbSep} aria-hidden="true">
                  /
                </span>
                <span className={logStyles.activeIpPill}>{ip}</span>
                {renderCopyButton(ip)}
                {canCreateRule && onCreateRuleFromLog && (
                  <button
                    type="button"
                    className={`btn btn-sm ${styles.outlineBtn}`}
                    onClick={() => onCreateRuleFromLog({ ip, action: 'allow' })}
                  >
                    <Plus size={14} aria-hidden="true" />
                    {t.firewall.add}
                  </button>
                )}
              </div>

              <div className={styles.filterGroup} role="group" aria-label={t.firewall.protocol}>
                {(['all', 'tcp', 'udp'] as const).map((proto) => (
                  <button
                    key={proto}
                    type="button"
                    className={`${styles.filterBtn} ${protoFilter === proto ? styles.filterBtnActive : ''}`}
                    onClick={() => setProtoFilter(proto)}
                  >
                    {proto === 'all' ? t.common.all : proto.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className={logStyles.toolbar}>
              <form className={logStyles.searchForm} onSubmit={handleSearchSubmit}>
                <div className={styles.searchWrap}>
                  <Search size={15} className={styles.searchIcon} aria-hidden="true" />
                  <input
                    type="text"
                    className={styles.searchInput}
                    placeholder={`${labels.source}...`}
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    aria-label={labels.source}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      className={styles.searchClear}
                      onClick={() => setSearchQuery('')}
                      aria-label={t.common.clear}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
                {looksLikeIp(searchQuery) && (
                  <button type="submit" className={`btn btn-sm ${styles.outlineBtn}`}>
                    <span>{t.common.details}</span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                )}
              </form>

              <div className={logStyles.pageStats}>
                <span className={logStyles.statChip}>
                  <Clock size={13} aria-hidden="true" />
                  <span>{labels.started}</span>
                  <strong>{data.startedAt !== null ? renderTimestamp(data.startedAt) : '—'}</strong>
                </span>
                <span className={logStyles.statChip}>
                  <span>{labels.source}</span>
                  <strong>{filteredSources.length.toLocaleString(effectiveLang)}</strong>
                </span>
                <span className={logStyles.statChip}>
                  <span>{labels.packets}</span>
                  <strong>{pagePacketTotal.toLocaleString(effectiveLang)}</strong>
                </span>
              </div>
            </div>
          )}

          {/* Data Table (Always keeps fixed header columns visible even when filtered empty) */}
          <div
            className={`${styles.tableWrap} ${logStyles.rows} ${
              isRefreshing ? logStyles.rowsRefreshing : ''
            }`}
          >
            {ip ? (
              <table className={`${styles.table} ${logStyles.detailsTable}`}>
                <colgroup>
                  <col className={logStyles.colTime} />
                  <col className={logStyles.colProto} />
                  <col className={logStyles.colPort} />
                  <col className={logStyles.colFluid} />
                  <col className={logStyles.colPort} />
                  {canCreateRule && onCreateRuleFromLog && <col className={logStyles.colDetailAction} />}
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">{labels.time}</th>
                    <th scope="col">{t.firewall.protocol}</th>
                    <th scope="col">{labels.sourcePort}</th>
                    <th scope="col">{t.firewall.destination}</th>
                    <th scope="col">{t.firewall.ports}</th>
                    {canCreateRule && onCreateRuleFromLog && (
                      <th scope="col" className={styles.alignRight}>
                        {t.common.actions}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {filteredDetails.length > 0 ? (
                    filteredDetails.map((packet, index) => (
                      <tr key={`${packet.at}-${packet.sourcePort ?? 'x'}-${packet.destinationPort ?? 'x'}-${index}`}>
                        <td className={logStyles.timeCell}>{renderTimestamp(packet.at)}</td>
                        <td>{renderProtocolPill(packet.protocol)}</td>
                        <td className={logStyles.monoCell}>
                          {packet.sourcePort ?? <span className={logStyles.mutedDash}>—</span>}
                        </td>
                        <td className={logStyles.monoCell}>{packet.destination}</td>
                        <td>
                          {packet.destinationPort !== null ? (
                            <span className={logStyles.portPill}>{packet.destinationPort}</span>
                          ) : (
                            <span className={logStyles.mutedDash}>—</span>
                          )}
                        </td>
                        {canCreateRule && onCreateRuleFromLog && (
                          <td className={styles.alignRight}>
                            <div className={styles.rowActions}>
                              <button
                                type="button"
                                className={styles.iconAction}
                                title={t.firewall.add}
                                aria-label={`${t.firewall.add} ${ip}`}
                                onClick={() =>
                                  onCreateRuleFromLog({
                                    ip,
                                    action: 'allow',
                                    protocol:
                                      packet.protocol === 'tcp' || packet.protocol === 'udp'
                                        ? packet.protocol
                                        : 'tcp/udp',
                                    ports: packet.destinationPort !== null ? String(packet.destinationPort) : '*',
                                  })
                                }
                              >
                                <Plus size={15} aria-hidden="true" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))
                  ) : (
                    <tr className={styles.emptyTableRow}>
                      <td colSpan={canCreateRule && onCreateRuleFromLog ? 6 : 5}>
                        <div className={styles.stateBox}>
                          <div className={styles.stateIcon}>
                            <ShieldCheck size={24} aria-hidden="true" />
                          </div>
                          <p className={styles.stateText}>{protoFilter !== 'all' ? t.common.none : labels.empty}</p>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            ) : (
              <table className={`${styles.table} ${logStyles.sourcesTable}`}>
                <colgroup>
                  <col className={logStyles.colFluid} />
                  <col className={logStyles.colPackets} />
                  <col className={logStyles.colTime} />
                  <col className={logStyles.colTime} />
                  <col className={logStyles.colSourceActions} />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">{labels.source}</th>
                    <th scope="col" aria-sort={getAriaSort('packets')}>
                      <div className={logStyles.sortHeaderGroup}>
                        <button
                          type="button"
                          className={`${logStyles.sortButton} ${
                            sortField === 'packets' ? logStyles.sortButtonActive : ''
                          }`}
                          onClick={() => handleSourceSort('packets')}
                        >
                          <span>{labels.packets}</span>
                          {renderSortIcon('packets')}
                        </button>
                        <HintTooltip hint={labels.packetHint} ariaLabel={labels.packets} />
                      </div>
                    </th>
                    <th scope="col" aria-sort={getAriaSort('firstAt')}>
                      <button
                        type="button"
                        className={`${logStyles.sortButton} ${
                          sortField === 'firstAt' ? logStyles.sortButtonActive : ''
                        }`}
                        onClick={() => handleSourceSort('firstAt')}
                      >
                        <span>{labels.first}</span>
                        {renderSortIcon('firstAt')}
                      </button>
                    </th>
                    <th scope="col" aria-sort={getAriaSort('lastAt')}>
                      <button
                        type="button"
                        className={`${logStyles.sortButton} ${
                          sortField === 'lastAt' ? logStyles.sortButtonActive : ''
                        }`}
                        onClick={() => handleSourceSort('lastAt')}
                      >
                        <span>{labels.last}</span>
                        {renderSortIcon('lastAt')}
                      </button>
                    </th>
                    <th scope="col" className={styles.alignRight}>
                      {t.common.actions}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSources.length > 0 ? (
                    filteredSources.map((source) => {
                      const ratio = Math.max(6, Math.round((source.packets / maxPackets) * 100));
                      return (
                        <tr key={source.ip}>
                          <td>
                            <button
                              type="button"
                              className={logStyles.ipButton}
                              onClick={() => openIpDetail(source.ip)}
                              aria-label={`${t.common.details} ${source.ip}`}
                            >
                              <span>{source.ip}</span>
                              <ChevronRight size={14} aria-hidden="true" />
                            </button>
                          </td>
                          <td>
                            <div className={logStyles.packetCell}>
                              <span className={logStyles.packetCount}>
                                {source.packets.toLocaleString(effectiveLang)}
                              </span>
                              <div className={logStyles.packetBarTrack} aria-hidden="true">
                                <div className={logStyles.packetBarFill} style={{ width: `${ratio}%` }} />
                              </div>
                            </div>
                          </td>
                          <td className={`${logStyles.timeCell} ${sortField === 'firstAt' ? '' : logStyles.timeCellMuted}`}>
                            {renderTimestamp(source.firstAt)}
                          </td>
                          <td className={`${logStyles.timeCell} ${sortField === 'firstAt' ? logStyles.timeCellMuted : ''}`}>
                            {renderTimestamp(source.lastAt)}
                          </td>
                          <td className={styles.alignRight}>
                            <div className={styles.rowActions}>
                              {renderCopyButton(source.ip)}
                              {canCreateRule && onCreateRuleFromLog && (
                                <button
                                  type="button"
                                  className={styles.iconAction}
                                  title={t.firewall.add}
                                  aria-label={`${t.firewall.add} ${source.ip}`}
                                  onClick={() => onCreateRuleFromLog({ ip: source.ip, action: 'allow' })}
                                >
                                  <Plus size={15} aria-hidden="true" />
                                </button>
                              )}
                              <button
                                type="button"
                                className={styles.iconAction}
                                title={t.common.details}
                                aria-label={`${t.common.details} ${source.ip}`}
                                onClick={() => openIpDetail(source.ip)}
                              >
                                <ChevronRight size={15} aria-hidden="true" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr className={styles.emptyTableRow}>
                      <td colSpan={5}>
                        <div className={styles.stateBox}>
                          <div className={styles.stateIcon}>
                            <ShieldCheck size={24} aria-hidden="true" />
                          </div>
                          <p className={styles.stateText}>
                            {searchQuery.trim() ? t.common.none : labels.empty}
                          </p>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>

          {/* Pagination Footer */}
          {(offset > 0 || data.hasMore) && (
            <div className={logStyles.paginationBar}>
              <span className={logStyles.pageRange}>
                {rawRowCount > 0 ? `${rangeStart} – ${rangeEnd}` : '0'}
              </span>
              <div className={logStyles.pageControls}>
                <button
                  type="button"
                  className={`btn btn-sm ${styles.outlineBtn}`}
                  disabled={offset === 0 || isRefreshing}
                  onClick={() => handlePageChange(offset - LOG_PAGE_SIZE)}
                >
                  <ChevronLeft size={15} aria-hidden="true" />
                  {labels.previousPage}
                </button>
                <span className={logStyles.pageNumber}>#{currentPage}</span>
                <button
                  type="button"
                  className={`btn btn-sm ${styles.outlineBtn}`}
                  disabled={!data.hasMore || isRefreshing}
                  onClick={() => handlePageChange(offset + LOG_PAGE_SIZE)}
                >
                  {labels.nextPage}
                  <ChevronRight size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Copy Feedback Toast */}
      {copyResult && (
        <div
          role="status"
          className={`${logStyles.copyToast} ${
            copyResult.ok ? logStyles.copyToastSuccess : logStyles.copyToastError
          }`}
        >
          {copyResult.ok ? <Check size={15} aria-hidden="true" /> : <AlertTriangle size={15} aria-hidden="true" />}
          <span>
            {copyResult.ok ? labels.copied : t.common.actionFailed} · {copyResult.ip}
          </span>
        </div>
      )}
    </div>
  );
}
