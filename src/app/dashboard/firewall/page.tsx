'use client';

import { trackUsageEvent } from "@/components/AnalyticsProvider";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ListFilter,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Save,
  ScrollText,
  Search,
  Shield,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { useLanguage } from '@/lib/LanguageContext';
import {
  FIREWALL_LIMITS,
  createBlankRule,
  normalizeFirewallErrorCode,
  parseFirewallStatus,
  parseRuleDraft,
  policiesEqual,
  type FirewallAction,
  type FirewallErrorCode,
  type FirewallPolicy,
  type FirewallProtocol,
  type FirewallRule,
  type FirewallStatus,
} from '@/lib/firewall';
import styles from './page.module.css';
import BlockLogPanel, { type BlockLogSummary, type LogRulePreset } from './BlockLogPanel';
import HintTooltip, { OverflowChipTooltip } from './HintTooltip';

class FirewallRequestError extends Error {
  readonly code: FirewallErrorCode;

  constructor(code: FirewallErrorCode) {
    super(code);
    this.code = code;
  }
}

interface DraftRule {
  id: number;
  rule: FirewallRule;
}

interface DraftPolicy {
  version: 1;
  enabled: boolean;
  rules: DraftRule[];
}

interface FirewallPageState {
  saved: FirewallStatus | null;
  draft: DraftPolicy | null;
  nextRuleId: number;
  busy: boolean;
  conflict: boolean;
  error: FirewallErrorCode | null;
  applied: boolean;
}

type FirewallPageAction =
  | { type: 'request_start' }
  | { type: 'load_success'; snapshot: FirewallStatus; applied: boolean }
  | { type: 'request_error'; error: FirewallErrorCode }
  | { type: 'toggle_rule'; id: number; enabled: boolean }
  | { type: 'move_rule'; id: number; offset: -1 | 1 }
  | { type: 'delete_rule'; id: number }
  | { type: 'commit_rule'; targetId: number | null; rule: FirewallRule }
  | { type: 'discard_local' }
  | { type: 'clear_applied' };

interface RuleEditorState {
  targetId: number | null;
  enabled: boolean;
  action: FirewallAction;
  protocol: FirewallProtocol;
  sourcesText: string;
  portsText: string;
  description: string;
  error: FirewallErrorCode | 'single_source' | null;
}

function createDraftFromPolicy(policy: FirewallPolicy, startId: number): { draft: DraftPolicy; nextId: number } {
  let id = startId;
  const rules: DraftRule[] = policy.rules.map((rule) => ({
    id: id++,
    rule: { ...rule, sources: [...rule.sources] },
  }));
  return {
    draft: { version: 1, enabled: policy.enabled, rules },
    nextId: id,
  };
}

function toFirewallPolicy(draft: DraftPolicy): FirewallPolicy {
  return {
    version: 1,
    enabled: draft.enabled,
    rules: draft.rules.map((entry) => entry.rule),
  };
}

const initialState: FirewallPageState = {
  saved: null,
  draft: null,
  nextRuleId: 1,
  busy: true,
  conflict: false,
  error: null,
  applied: false,
};

function firewallReducer(state: FirewallPageState, action: FirewallPageAction): FirewallPageState {
  switch (action.type) {
    case 'request_start':
      return {
        ...state,
        busy: true,
        error: null,
        applied: false,
      };
    case 'load_success': {
      const { draft, nextId } = createDraftFromPolicy(action.snapshot.policy, state.nextRuleId);
      return {
        saved: action.snapshot,
        draft,
        nextRuleId: nextId,
        busy: false,
        conflict: false,
        error: null,
        applied: action.applied,
      };
    }
    case 'request_error':
      return {
        ...state,
        busy: false,
        error: action.error,
        conflict: action.error === 'conflict' || state.conflict,
        applied: false,
      };
    case 'toggle_rule': {
      if (!state.draft) {
        return state;
      }
      return {
        ...state,
        draft: {
          ...state.draft,
          rules: state.draft.rules.map((entry) =>
            entry.id === action.id ? { ...entry, rule: { ...entry.rule, enabled: action.enabled } } : entry
          ),
        },
        applied: false,
        error: state.conflict ? state.error : null,
      };
    }
    case 'move_rule': {
      if (!state.draft) {
        return state;
      }
      const index = state.draft.rules.findIndex((entry) => entry.id === action.id);
      const targetIndex = index + action.offset;
      if (index === -1 || targetIndex < 0 || targetIndex >= state.draft.rules.length) {
        return state;
      }
      const nextRules = [...state.draft.rules];
      const [moved] = nextRules.splice(index, 1);
      nextRules.splice(targetIndex, 0, moved);
      return {
        ...state,
        draft: { ...state.draft, rules: nextRules },
        applied: false,
        error: state.conflict ? state.error : null,
      };
    }
    case 'delete_rule': {
      if (!state.draft) {
        return state;
      }
      return {
        ...state,
        draft: {
          ...state.draft,
          rules: state.draft.rules.filter((entry) => entry.id !== action.id),
        },
        applied: false,
        error: state.conflict ? state.error : null,
      };
    }
    case 'commit_rule': {
      if (!state.draft) {
        return state;
      }
      if (action.targetId === null) {
        return {
          ...state,
          draft: {
            ...state.draft,
            rules: [...state.draft.rules, { id: state.nextRuleId, rule: action.rule }],
          },
          nextRuleId: state.nextRuleId + 1,
          applied: false,
          error: state.conflict ? state.error : null,
        };
      }
      return {
        ...state,
        draft: {
          ...state.draft,
          rules: state.draft.rules.map((entry) =>
            entry.id === action.targetId ? { ...entry, rule: action.rule } : entry
          ),
        },
        applied: false,
        error: state.conflict ? state.error : null,
      };
    }
    case 'discard_local': {
      if (!state.saved) {
        return state;
      }
      const { draft, nextId } = createDraftFromPolicy(state.saved.policy, state.nextRuleId);
      return {
        ...state,
        draft,
        nextRuleId: nextId,
        error: null,
        applied: false,
      };
    }
    case 'clear_applied':
      return {
        ...state,
        applied: false,
      };
  }
}

async function requestFirewallStatus(options?: RequestInit): Promise<FirewallStatus> {
  let response: Response;
  try {
    response = await fetch('/api/firewall', { cache: 'no-store', ...options });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new FirewallRequestError('unavailable');
  }
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    throw new FirewallRequestError(normalizeFirewallErrorCode(undefined, response.status));
  }
  if (response.ok) {
    const parsed = parseFirewallStatus(data);
    if (parsed.ok) {
      return parsed.value;
    }
    throw new FirewallRequestError(parsed.error);
  }
  const rawError =
    data && typeof data === 'object' && 'error' in data ? (data as { error?: unknown }).error : undefined;
  throw new FirewallRequestError(normalizeFirewallErrorCode(rawError, response.status));
}

export default function FirewallPage() {
  const { t } = useLanguage();
  const f = t.firewall;
  const fl = t.firewallLogs;

  const [state, dispatch] = useReducer(firewallReducer, initialState);
  const [activeTab, setActiveTab] = useState<'rules' | 'logs'>('rules');
  const [actionFilter, setActionFilter] = useState<'all' | FirewallAction>('all');
  const [ruleSearch, setRuleSearch] = useState('');
  const [editor, setEditor] = useState<RuleEditorState | null>(null);
  const [logRefreshSignal, setLogRefreshSignal] = useState(0);
  const [logRefreshing, setLogRefreshing] = useState(false);
  const [logAutoRefresh, setLogAutoRefresh] = useState(true);
  const [logSummary, setLogSummary] = useState<BlockLogSummary>({
    status: 'loading',
    active: false,
    startedAt: null,
    sourceCount: 0,
    alertCount: 0,
  });

  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    requestFirewallStatus({ signal: controller.signal })
      .then((snapshot) => {
        if (!controller.signal.aborted) {
          dispatch({ type: 'load_success', snapshot, applied: false });
        }
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        const code = reason instanceof FirewallRequestError ? reason.code : 'unavailable';
        dispatch({ type: 'request_error', error: code });
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!state.applied) return;
    const timer = setTimeout(() => dispatch({ type: 'clear_applied' }), 3200);
    return () => clearTimeout(timer);
  }, [state.applied]);

  const isEditorOpen = editor !== null;
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (isEditorOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isEditorOpen && dialog.open) {
      dialog.close();
    }
  }, [isEditorOpen]);

  const draftPolicy = state.draft ? toFirewallPolicy(state.draft) : null;
  const dirty = state.saved !== null && draftPolicy !== null && !policiesEqual(draftPolicy, state.saved.policy);
  const hasFilter = actionFilter !== 'all' || ruleSearch.trim().length > 0;
  const canAddRule =
    state.saved !== null &&
    state.draft !== null &&
    !state.busy &&
    !state.conflict &&
    state.draft.rules.length < FIREWALL_LIMITS.maxRules;

  const ruleStats = useMemo(() => {
    const rules = state.draft?.rules ?? [];
    let allow = 0;
    let deny = 0;
    let enabled = 0;
    for (const entry of rules) {
      if (entry.rule.action === 'allow') allow += 1;
      else deny += 1;
      if (entry.rule.enabled) enabled += 1;
    }
    return { total: rules.length, allow, deny, enabled };
  }, [state.draft]);

  const filteredRules = useMemo(() => {
    const rules = state.draft?.rules ?? [];
    const keyword = ruleSearch.trim().toLowerCase();
    return rules
      .map((entry, originalIndex) => ({ entry, originalIndex }))
      .filter(({ entry }) => {
        if (actionFilter !== 'all' && entry.rule.action !== actionFilter) return false;
        if (!keyword) return true;
        const haystack = [
          entry.rule.action,
          f[entry.rule.action],
          entry.rule.protocol,
          entry.rule.sources.join(' '),
          entry.rule.ports,
          entry.rule.description,
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(keyword);
      });
  }, [state.draft, actionFilter, ruleSearch, f]);

  const handleLogSummaryChange = useCallback((summary: BlockLogSummary) => {
    setLogSummary(summary);
  }, []);

  async function reloadStatus(install = false) {
    if (install) trackUsageEvent("firewall_install_requested");
    dispatch({ type: 'request_start' });
    try {
      const snapshot = await requestFirewallStatus({ method: install ? 'POST' : 'GET' });
      dispatch({ type: 'load_success', snapshot, applied: false });
      if (install) {
        setLogRefreshSignal((n) => n + 1);
      }
    } catch (reason: unknown) {
      const code = reason instanceof FirewallRequestError ? reason.code : 'unavailable';
      dispatch({ type: 'request_error', error: code });
    }
  }

  async function applyChanges(policy = draftPolicy) {
    trackUsageEvent("firewall_apply_requested");
    if (!state.saved || !policy) {
      return;
    }
    dispatch({ type: 'request_start' });
    try {
      const snapshot = await requestFirewallStatus({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: state.saved.revision, policy }),
      });
      dispatch({ type: 'load_success', snapshot, applied: true });
      trackUsageEvent("firewall_apply_succeeded");
    } catch (reason: unknown) {
      trackUsageEvent("firewall_apply_failed");
      const code = reason instanceof FirewallRequestError ? reason.code : 'unavailable';
      dispatch({ type: 'request_error', error: code });
    }
  }

  function handleDiscard() {
    if (state.conflict) {
      void reloadStatus();
      return;
    }
    dispatch({ type: 'discard_local' });
  }

  function openNewRuleEditor(preset?: LogRulePreset) {
    const blank = createBlankRule();
    setEditor({
      targetId: null,
      enabled: blank.enabled,
      action: preset?.action ?? blank.action,
      protocol: preset?.protocol ?? blank.protocol,
      sourcesText: preset?.ip ?? blank.sources.join('\n'),
      portsText: preset?.ports ?? blank.ports,
      description: blank.description,
      error: null,
    });
  }

  function openExistingRuleEditor(entry: DraftRule) {
    setEditor({
      targetId: entry.id,
      enabled: entry.rule.enabled,
      action: entry.rule.action,
      protocol: entry.rule.protocol,
      sourcesText: entry.rule.sources.join(', '),
      portsText: entry.rule.ports,
      description: entry.rule.description,
      error: null,
    });
  }

  const handleCreateRuleFromLog = useCallback((preset: LogRulePreset) => {
    setActiveTab('rules');
    openNewRuleEditor(preset);
  }, []);

  function updateEditor(patch: Partial<Omit<RuleEditorState, 'error'>>) {
    setEditor((prev) => (prev ? { ...prev, ...patch, error: null } : null));
  }

  function handleEditorSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) {
      return;
    }
    const trimmedSource = editor.sourcesText.trim();
    if (/[\s,，、;；]/.test(trimmedSource)) {
      setEditor({ ...editor, error: 'single_source' });
      return;
    }
    const parsed = parseRuleDraft({
      enabled: editor.enabled,
      action: editor.action,
      protocol: editor.protocol,
      sourcesText: trimmedSource,
      portsText: editor.portsText,
      description: editor.description,
    });
    if (!parsed.ok) {
      setEditor({ ...editor, error: parsed.error });
      return;
    }
    if (parsed.value.sources.length !== 1) {
      setEditor({ ...editor, error: 'single_source' });
      return;
    }
    dispatch({ type: 'commit_rule', targetId: editor.targetId, rule: parsed.value });
    setEditor(null);
  }

  const handleHeaderRefresh = () => {
    if (activeTab === 'logs') {
      setLogRefreshSignal((n) => n + 1);
      return;
    }
    void reloadStatus();
  };

  const errorMessages: Record<FirewallErrorCode, string> = {
    unauthorized: t.common.errors.accessDenied,
    forbidden: t.common.errors.accessDenied,
    setup_required: f.setup,
    permission_denied: f.permissionDenied,
    upgrade_required: f.upgrade,
    unavailable: f.unavailable,
    conflict: f.conflict,
    management_access: f.blocked,
    invalid_request: f.invalid,
    unsupported_media_type: f.invalid,
    request_size: f.limit,
    policy: f.invalid,
    rule: f.invalid,
    rule_limit: f.limit,
    port: f.invalid,
    sources: f.invalid,
    source_address: f.invalid,
  };

  const showInstallButton =
    state.error === 'setup_required' ||
    state.error === 'permission_denied' ||
    state.error === 'upgrade_required';
  const showPendingStatus = state.saved !== null && state.draft !== null && (dirty || state.conflict || !state.saved.inSync);
  const footerHasError = state.saved !== null && state.draft !== null && state.error !== null && !showInstallButton;
  const showInlineErrorBanner = state.error !== null && (!footerHasError || showInstallButton);

  const renderSourceChips = (sources: string[]) => {
    if (sources[0] === 'any') {
      return <span className={`${styles.codeChip} ${styles.codeChipMuted}`}>{f.any}</span>;
    }
    const primary = sources[0];
    const hidden = sources.length - 1;
    return (
      <div className={styles.chipList}>
        <span className={`${styles.codeChip} ${styles.sourceChip}`} title={primary}>
          {primary}
        </span>
        {hidden > 0 && <OverflowChipTooltip count={hidden} items={sources} />}
      </div>
    );
  };

  const renderPortChips = (ports: string) => {
    if (ports === '*') {
      return <span className={`${styles.codeChip} ${styles.codeChipMuted}`}>{f.any}</span>;
    }
    const parts = ports.split(',').filter(Boolean);
    const visible = parts.slice(0, 2);
    const hidden = parts.length - visible.length;
    return (
      <div className={styles.chipList}>
        {visible.map((part) => (
          <span key={part} className={styles.codeChip}>
            {part}
          </span>
        ))}
        {hidden > 0 && <OverflowChipTooltip count={hidden} items={parts} />}
      </div>
    );
  };

  const renderProtocolChip = (protocol: FirewallProtocol) => {
    const cls =
      protocol === 'tcp'
        ? styles.protoTcp
        : protocol === 'udp'
          ? styles.protoUdp
          : styles.protoBoth;
    return <span className={`${styles.protoChip} ${cls}`}>{protocol.toUpperCase()}</span>;
  };

  return (
    <div className={styles.page}>
      {state.applied &&
        typeof document !== 'undefined' &&
        createPortal(
          <div role="status" className={styles.toast}>
            <Check size={16} aria-hidden="true" />
            <span>{t.common.saveSuccess}</span>
          </div>,
          document.body
        )}

      {/* Page Header */}
      <header className={styles.pageHeader}>
        <div className={styles.titleArea}>
          <div className={styles.iconBox}>
            <Shield size={22} aria-hidden="true" />
          </div>
          <div className={styles.titleMeta}>
            <h1 className={styles.pageTitle}>{t.sidebar.firewall}</h1>
            {state.saved && (
              <span
                className={`${styles.statusPill} ${
                  state.saved.pfEnabled ? styles.statusPillSuccess : styles.statusPillMuted
                }`}
              >
                <span
                  className={`${styles.statusDot} ${state.saved.pfEnabled ? styles.statusDotPulse : ''}`}
                  aria-hidden="true"
                />
                {state.saved.pfEnabled ? t.common.enabled : t.common.disabled}
              </span>
            )}
            {state.saved && state.draft && (
              <span
                role={showPendingStatus || footerHasError ? 'status' : undefined}
                aria-live="polite"
                aria-hidden={!showPendingStatus && !footerHasError}
                className={`${styles.statusPill} ${
                  footerHasError || state.conflict ? styles.statusPillDanger : styles.statusPillWarning
                } ${styles.headerPendingPill} ${
                  showPendingStatus || footerHasError
                    ? styles.headerPendingVisible
                    : styles.headerPendingHidden
                }`}
              >
                <span
                  className={`${styles.statusDot} ${
                    showPendingStatus && !footerHasError && !state.conflict
                      ? styles.statusDotPulseWarning
                      : ''
                  }`}
                  aria-hidden="true"
                />
                {dirty ? f.pending : !state.saved.inSync ? f.drift : f.pending}
              </span>
            )}
          </div>
        </div>

        <div className={styles.headerActions}>
          <button
            type="button"
            className={`btn ${styles.outlineBtn}`}
            disabled={
              activeTab === 'rules'
                ? state.busy || (dirty && !state.conflict)
                : logRefreshing
            }
            onClick={handleHeaderRefresh}
          >
            <RefreshCw
              size={16}
              className={(activeTab === 'rules' ? state.busy : logRefreshing) ? 'animate-spin' : undefined}
              aria-hidden="true"
            />
            {activeTab === 'rules' && state.conflict ? f.reload : t.common.refresh}
          </button>
        </div>
      </header>

      {/* Error / Setup Guidance Banner */}
      {showInlineErrorBanner && state.error && (
        <div role="alert" className={styles.alertBanner}>
          <AlertTriangle size={18} className={styles.alertIcon} aria-hidden="true" />
          <div className={styles.alertBody}>
            <span className={styles.alertTitle}>{errorMessages[state.error]}</span>
          </div>
          {showInstallButton && (
            <button
              type="button"
              className={`btn btn-primary btn-sm ${styles.alertAction}`}
              disabled={state.busy}
              onClick={() => void reloadStatus(true)}
            >
              {f.install}
            </button>
          )}
        </div>
      )}

      {/* Missing Anchor Alert */}
      {state.saved && !state.saved.attached && (
        <div role="alert" className={`${styles.alertBanner} ${styles.alertBannerDanger}`}>
          <ShieldAlert size={18} className={styles.alertIcon} aria-hidden="true" />
          <div className={styles.alertBody}>
            <span className={styles.alertTitle}>{f.missing}</span>
          </div>
        </div>
      )}

      {/* 4-Card Status & Control Overview */}
      {state.saved && state.draft && (
        <div className={styles.kpiGrid}>
          {/* Card 1: System PF */}
          <div className={styles.kpiCard}>
            <div className={styles.kpiTop}>
              <span className={styles.kpiLabelRow}>
                <span
                  className={`${styles.kpiIcon} ${
                    state.saved.pfEnabled ? styles.kpiIconSuccess : ''
                  }`}
                >
                  {state.saved.pfEnabled ? (
                    <ShieldCheck size={16} aria-hidden="true" />
                  ) : (
                    <ShieldOff size={16} aria-hidden="true" />
                  )}
                </span>
                <span className={styles.kpiLabel}>{f.system}</span>
              </span>
            </div>
            <div className={styles.kpiValueRow}>
              <span className={styles.kpiValue}>
                {state.saved.pfEnabled ? t.common.enabled : t.common.disabled}
              </span>
              <span
                className={`${styles.statusPill} ${
                  state.saved.inSync ? styles.statusPillSuccess : styles.statusPillWarning
                }`}
              >
                {state.saved.inSync ? f.synced : f.drift}
              </span>
            </div>
            <div className={styles.kpiFoot}>
              <span>
                {f.destination}: <strong>{f.host}</strong>
              </span>
            </div>
          </div>

          {/* Card 2: Firewall Master Switch (One-Click Enable / Disable) */}
          <div className={styles.kpiCard}>
            <div className={styles.kpiTop}>
              <span className={styles.kpiLabelRow}>
                <span
                  className={`${styles.kpiIcon} ${
                    state.saved.policy.enabled ? styles.kpiIconSuccess : ''
                  }`}
                >
                  <Power size={16} aria-hidden="true" />
                </span>
                <span className={styles.kpiLabel}>{t.sidebar.firewall}</span>
              </span>
              <label
                className={styles.miniSwitch}
                title={state.saved.policy.enabled ? f.disableNow : f.enableNow}
                aria-label={state.saved.policy.enabled ? f.disableNow : f.enableNow}
              >
                <input
                  type="checkbox"
                  checked={state.saved.policy.enabled}
                  disabled={
                    state.busy ||
                    state.conflict ||
                    (!state.saved.policy.enabled && !state.saved.attached)
                  }
                  onChange={() => {
                    const enabled = !state.saved!.policy.enabled;
                    if (!enabled && !window.confirm(f.disableConfirm)) {
                      return;
                    }
                    if (draftPolicy) {
                      void applyChanges({ ...draftPolicy, enabled });
                    }
                  }}
                />
                <span className={styles.miniSlider} />
              </label>
            </div>
            <div className={styles.kpiValueRow}>
              <span className={styles.kpiValue}>
                {state.saved.policy.enabled ? t.common.enabled : t.common.disabled}
              </span>
            </div>
            <div className={styles.kpiFoot}>
              <span>
                {t.common.enabled}: <strong>{ruleStats.enabled}</strong> / {ruleStats.total}
              </span>
            </div>
          </div>

          {/* Card 3: Rules Summary */}
          <button
            type="button"
            className={`${styles.kpiCard} ${styles.kpiCardInteractive}`}
            onClick={() => setActiveTab('rules')}
          >
            <div className={styles.kpiTop}>
              <span className={styles.kpiLabelRow}>
                <span className={styles.kpiIcon}>
                  <ListFilter size={16} aria-hidden="true" />
                </span>
                <span className={styles.kpiLabel}>{f.rules}</span>
              </span>
            </div>
            <div className={styles.kpiValueRow}>
              <span className={styles.kpiValue}>
                <span>{ruleStats.total}</span>
                <span className={styles.kpiValueMuted}>/ {FIREWALL_LIMITS.maxRules}</span>
              </span>
            </div>
            <div className={styles.kpiFoot}>
              <span className={`${styles.metricTag} ${styles.metricTagAllow}`}>
                <ShieldCheck size={13} aria-hidden="true" />
                {f.allow} {ruleStats.allow}
              </span>
              <span className={`${styles.metricTag} ${styles.metricTagDeny}`}>
                <ShieldBan size={13} aria-hidden="true" />
                {f.deny} {ruleStats.deny}
              </span>
            </div>
          </button>

          {/* Card 4: Block Log Collector Summary */}
          <button
            type="button"
            className={`${styles.kpiCard} ${styles.kpiCardInteractive}`}
            onClick={() => setActiveTab('logs')}
          >
            <div className={styles.kpiTop}>
              <span className={styles.kpiLabelRow}>
                <span
                  className={`${styles.kpiIcon} ${
                    logSummary.alertCount > 0
                      ? styles.kpiIconDanger
                      : logSummary.active
                        ? styles.kpiIconSuccess
                        : ''
                  }`}
                >
                  <Activity size={16} aria-hidden="true" />
                </span>
                <span className={styles.kpiLabel}>{fl.title}</span>
              </span>
              {logSummary.alertCount > 0 && (
                <span className={`${styles.statusPill} ${styles.statusPillDanger}`}>
                  <AlertTriangle size={12} aria-hidden="true" />
                  {logSummary.alertCount}
                </span>
              )}
            </div>
            <div className={styles.kpiValueRow}>
              <span className={styles.kpiValue}>
                {logSummary.status === 'loading'
                  ? t.common.loading
                  : logSummary.status === 'error'
                    ? '—'
                    : logSummary.active
                      ? t.common.enabled
                      : t.common.disabled}
              </span>
              {logSummary.status === 'ready' && (
                <span
                  className={`${styles.statusPill} ${
                    logSummary.active ? styles.statusPillSuccess : styles.statusPillMuted
                  }`}
                >
                  <span
                    className={`${styles.statusDot} ${logSummary.active ? styles.statusDotPulse : ''}`}
                    aria-hidden="true"
                  />
                  {logSummary.active ? fl.active : fl.stopped}
                </span>
              )}
            </div>
            <div className={styles.kpiFoot}>
              <span>
                {fl.source}: <strong>{logSummary.status === 'ready' ? logSummary.sourceCount : '—'}</strong>
              </span>
            </div>
          </button>
        </div>
      )}

      {/* Unified Control-Panel Tabbed Workspace */}
      <section className={styles.workspace}>
        <div className={styles.tabBar}>
          <div className={styles.tabList} role="tablist" aria-label={t.sidebar.firewall}>
            <button
              type="button"
              role="tab"
              id="firewall-tab-rules"
              aria-selected={activeTab === 'rules'}
              aria-controls="firewall-panel-rules"
              className={`${styles.tabButton} ${activeTab === 'rules' ? styles.tabButtonActive : ''}`}
              onClick={() => setActiveTab('rules')}
            >
              <Shield size={16} aria-hidden="true" />
              <span>{f.rules}</span>
              {state.draft && (
                <span
                  className={`${styles.tabBadge} ${dirty ? styles.tabBadgeWarning : ''}`}
                  title={dirty ? f.pending : undefined}
                >
                  {state.draft.rules.length}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              id="firewall-tab-logs"
              aria-selected={activeTab === 'logs'}
              aria-controls="firewall-panel-logs"
              className={`${styles.tabButton} ${activeTab === 'logs' ? styles.tabButtonActive : ''}`}
              onClick={() => setActiveTab('logs')}
            >
              <ScrollText size={16} aria-hidden="true" />
              <span>{fl.title}</span>
              {logSummary.alertCount > 0 && (
                <span className={`${styles.tabBadge} ${styles.tabBadgeDanger}`}>
                  {logSummary.alertCount}
                </span>
              )}
            </button>
          </div>

          {activeTab === 'rules' && state.saved && state.draft && (
            <div className={styles.tabActions}>
              <button
                type="button"
                className={`btn btn-primary ${styles.tabPrimaryAction}`}
                disabled={!canAddRule}
                onClick={() => openNewRuleEditor()}
              >
                <Plus size={16} aria-hidden="true" />
                {f.add}
              </button>
            </div>
          )}

          {activeTab === 'logs' && (
            <div className={styles.tabActions}>
              <label className={styles.tabAutoRefresh}>
                <span>{t.common.autoRefresh}</span>
                <span className={styles.miniSwitch}>
                  <input
                    type="checkbox"
                    checked={logAutoRefresh}
                    onChange={(event) => setLogAutoRefresh(event.target.checked)}
                  />
                  <span className={styles.miniSlider} />
                </span>
              </label>
            </div>
          )}
        </div>

        {/* Tab 1: Inbound Rules */}
        <div
          id="firewall-panel-rules"
          role="tabpanel"
          aria-labelledby="firewall-tab-rules"
          className={`${styles.tabBody} ${activeTab !== 'rules' ? styles.hiddenPanel : ''}`}
        >
          {!state.saved && state.busy ? (
            <div className={styles.stateBox} role="status">
              <div className={styles.stateIcon}>
                <RefreshCw size={22} className="animate-spin" aria-hidden="true" />
              </div>
              <p className={styles.stateText}>{t.common.loading}</p>
            </div>
          ) : state.saved && state.draft ? (
            <>
              <div className={styles.toolbar}>
                <div className={styles.toolbarLeft}>
                  <div className={styles.filterGroup} role="group" aria-label={f.action}>
                    {(['all', 'allow', 'deny'] as const).map((filterValue) => (
                      <button
                        key={filterValue}
                        type="button"
                        className={`${styles.filterBtn} ${
                          actionFilter === filterValue ? styles.filterBtnActive : ''
                        }`}
                        onClick={() => setActionFilter(filterValue)}
                      >
                        {filterValue === 'all' ? t.common.all : f[filterValue]}
                      </button>
                    ))}
                  </div>

                  <div className={styles.searchWrap}>
                    <Search size={15} className={styles.searchIcon} aria-hidden="true" />
                    <input
                      type="text"
                      className={styles.searchInput}
                      placeholder={t.common.search}
                      value={ruleSearch}
                      onChange={(event) => setRuleSearch(event.target.value)}
                      aria-label={t.common.search}
                    />
                    {ruleSearch && (
                      <button
                        type="button"
                        className={styles.searchClear}
                        onClick={() => setRuleSearch('')}
                        aria-label={t.common.clear}
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                <div className={styles.toolbarRight}>
                  <span className={styles.countSummary}>
                    {filteredRules.length} / {state.draft.rules.length}
                  </span>
                </div>
              </div>

              <div className={styles.tableWrap}>
                <table className={`${styles.table} ${styles.rulesTable}`}>
                  <colgroup>
                    <col className={styles.colPriority} />
                    <col className={styles.colAction} />
                    <col className={styles.colProtocol} />
                    <col className={styles.colSource} />
                    <col className={styles.colDestination} />
                    <col className={styles.colPorts} />
                    <col className={styles.colNote} />
                    <col className={styles.colEnabled} />
                    <col className={styles.colRowActions} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">
                        <HintTooltip label={f.order} hint={f.orderHint} />
                      </th>
                      <th scope="col">{f.action}</th>
                      <th scope="col">{f.protocol}</th>
                      <th scope="col">{f.sources}</th>
                      <th scope="col">{f.destination}</th>
                      <th scope="col">{f.ports}</th>
                      <th scope="col">{f.description}</th>
                      <th scope="col">{t.common.enabled}</th>
                      <th scope="col" className={styles.alignRight}>
                        {t.common.actions}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRules.length > 0 ? (
                      filteredRules.map(({ entry, originalIndex }) => (
                        <tr
                          key={entry.id}
                          className={!entry.rule.enabled ? styles.rowDisabled : undefined}
                        >
                          <td>
                            <span className={styles.orderBadge}>{originalIndex + 1}</span>
                          </td>
                          <td>
                            <span
                              className={`${styles.actionPill} ${
                                entry.rule.action === 'allow' ? styles.actionAllow : styles.actionDeny
                              }`}
                            >
                              {entry.rule.action === 'allow' ? (
                                <ShieldCheck size={13} aria-hidden="true" />
                              ) : (
                                <ShieldBan size={13} aria-hidden="true" />
                              )}
                              {f[entry.rule.action]}
                            </span>
                          </td>
                          <td>{renderProtocolChip(entry.rule.protocol)}</td>
                          <td>{renderSourceChips(entry.rule.sources)}</td>
                          <td className={styles.hostLabel}>{f.host}</td>
                          <td>{renderPortChips(entry.rule.ports)}</td>
                          <td className={styles.noteCell} title={entry.rule.description || undefined}>
                            {entry.rule.description || '—'}
                          </td>
                          <td className={styles.switchCell}>
                            <label className={styles.miniSwitch}>
                              <input
                                type="checkbox"
                                aria-label={`${t.common.enabled} ${originalIndex + 1}`}
                                checked={entry.rule.enabled}
                                disabled={state.busy || state.conflict}
                                onChange={(event) =>
                                  dispatch({
                                    type: 'toggle_rule',
                                    id: entry.id,
                                    enabled: event.target.checked,
                                  })
                                }
                              />
                              <span className={styles.miniSlider} />
                            </label>
                          </td>
                          <td className={styles.alignRight}>
                            <div className={styles.rowActions}>
                              <button
                                type="button"
                                className={styles.iconAction}
                                aria-label={`${f.up} ${originalIndex + 1}`}
                                title={f.up}
                                disabled={state.busy || state.conflict || hasFilter || originalIndex === 0}
                                onClick={() => dispatch({ type: 'move_rule', id: entry.id, offset: -1 })}
                              >
                                <ArrowUp size={15} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className={styles.iconAction}
                                aria-label={`${f.down} ${originalIndex + 1}`}
                                title={f.down}
                                disabled={
                                  state.busy ||
                                  state.conflict ||
                                  hasFilter ||
                                  originalIndex + 1 === state.draft!.rules.length
                                }
                                onClick={() => dispatch({ type: 'move_rule', id: entry.id, offset: 1 })}
                              >
                                <ArrowDown size={15} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className={styles.iconAction}
                                aria-label={`${t.common.edit} ${originalIndex + 1}`}
                                title={t.common.edit}
                                disabled={state.busy || state.conflict}
                                onClick={() => openExistingRuleEditor(entry)}
                              >
                                <Pencil size={15} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className={`${styles.iconAction} ${styles.iconActionDanger}`}
                                aria-label={`${t.common.delete} ${originalIndex + 1}`}
                                title={t.common.delete}
                                disabled={state.busy || state.conflict}
                                onClick={() => dispatch({ type: 'delete_rule', id: entry.id })}
                              >
                                <Trash2 size={15} aria-hidden="true" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr className={styles.emptyTableRow}>
                        <td colSpan={9}>
                          <div className={styles.stateBox}>
                            <div className={styles.stateIcon}>
                              <Shield size={24} aria-hidden="true" />
                            </div>
                            <p className={styles.stateText}>{hasFilter ? t.common.none : f.empty}</p>
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Tab Bottom-Right Action Footer (Zero-CLS fixed slot) */}
              <div className={styles.tabActionFooter}>
                <div className={styles.tabFooterInfo}>
                  {(footerHasError || state.conflict) && state.error && (
                    <span
                      role="alert"
                      className={`${styles.tabFooterAlert} ${
                        footerHasError ? styles.tabFooterAlertDanger : ''
                      }`}
                    >
                      <AlertTriangle size={15} aria-hidden="true" />
                      <span>{errorMessages[state.error]}</span>
                    </span>
                  )}
                </div>

                <div className={styles.tabFooterActions}>
                  <button
                    type="button"
                    tabIndex={dirty || state.conflict ? 0 : -1}
                    aria-hidden={!dirty && !state.conflict}
                    className={`btn ${styles.outlineBtn} ${styles.tabFooterBtn} ${
                      dirty || state.conflict ? styles.discardVisible : styles.discardHidden
                    }`}
                    disabled={state.busy || (!dirty && !state.conflict)}
                    onClick={handleDiscard}
                  >
                    <Undo2 size={15} aria-hidden="true" />
                    {state.conflict ? f.reload : f.discard}
                  </button>
                  <button
                    type="button"
                    className={`btn btn-primary ${styles.tabFooterBtn}`}
                    disabled={
                      state.busy ||
                      state.conflict ||
                      (!dirty && state.saved.inSync) ||
                      (state.draft.enabled && !state.saved.attached)
                    }
                    onClick={() => void applyChanges()}
                  >
                    <Save size={15} aria-hidden="true" />
                    {state.busy ? t.common.saving : t.common.save}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className={styles.stateBox}>
              <div className={styles.stateIcon}>
                <ShieldOff size={24} aria-hidden="true" />
              </div>
              <p className={styles.stateText}>{state.error ? errorMessages[state.error] : f.unavailable}</p>
            </div>
          )}
        </div>

        {/* Tab 2: Block Log */}
        <div
          id="firewall-panel-logs"
          role="tabpanel"
          aria-labelledby="firewall-tab-logs"
          className={`${styles.tabBody} ${activeTab !== 'logs' ? styles.hiddenPanel : ''}`}
        >
          <BlockLogPanel
            isActive={activeTab === 'logs'}
            autoRefresh={logAutoRefresh}
            refreshSignal={logRefreshSignal}
            onSummaryChange={handleLogSummaryChange}
            onRefreshingChange={setLogRefreshing}
            onCreateRuleFromLog={handleCreateRuleFromLog}
            canCreateRule={canAddRule}
            onInstallComponent={() => void reloadStatus(true)}
            installingComponent={state.busy}
          />
        </div>
      </section>

      {/* Rule Editor Modal */}
      {editor && (
        <dialog
          ref={dialogRef}
          aria-labelledby="firewall-editor-title"
          className={styles.dialog}
          onCancel={(event) => {
            event.preventDefault();
            setEditor(null);
          }}
        >
          <form noValidate className={styles.dialogForm} onSubmit={handleEditorSubmit}>
            <div className={styles.dialogHeader}>
              <div className={styles.dialogTitleGroup}>
                <span className={styles.kpiIcon}>
                  {editor.targetId === null ? (
                    <Plus size={16} aria-hidden="true" />
                  ) : (
                    <Pencil size={15} aria-hidden="true" />
                  )}
                </span>
                <h2 id="firewall-editor-title" className={styles.dialogTitle}>
                  {editor.targetId === null ? f.add : t.common.edit}
                </h2>
              </div>
              <button
                type="button"
                className={styles.iconAction}
                aria-label={t.common.close}
                onClick={() => setEditor(null)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            <div className={styles.dialogBody}>
              {editor.error && (
                <div role="alert" className={`${styles.alertBanner} ${styles.alertBannerDanger}`}>
                  <AlertCircle size={17} className={styles.alertIcon} aria-hidden="true" />
                  <div className={styles.alertBody}>
                    <span className={styles.alertTitle}>
                      {editor.error === 'single_source' ? f.sourceHint : errorMessages[editor.error]}
                    </span>
                  </div>
                </div>
              )}

              <div className={styles.fieldGridProtocol}>
                <div className={styles.field}>
                  <span className={styles.fieldLabel}>{f.action}</span>
                  <div className={styles.segmented} role="group" aria-label={f.action}>
                    <button
                      type="button"
                      className={`${styles.segmentOption} ${
                        editor.action === 'allow' ? styles.segmentAllowActive : ''
                      }`}
                      onClick={() => updateEditor({ action: 'allow' })}
                    >
                      <ShieldCheck size={14} aria-hidden="true" />
                      {f.allow}
                    </button>
                    <button
                      type="button"
                      className={`${styles.segmentOption} ${
                        editor.action === 'deny' ? styles.segmentDenyActive : ''
                      }`}
                      onClick={() => updateEditor({ action: 'deny' })}
                    >
                      <ShieldBan size={14} aria-hidden="true" />
                      {f.deny}
                    </button>
                  </div>
                </div>

                <div className={styles.field}>
                  <span className={styles.fieldLabel}>{f.protocol}</span>
                  <div className={styles.segmented} role="group" aria-label={f.protocol}>
                    {(['tcp', 'udp', 'tcp/udp'] as const).map((proto) => (
                      <button
                        key={proto}
                        type="button"
                        className={`${styles.segmentOption} ${
                          editor.protocol === proto ? styles.segmentOptionActive : ''
                        }`}
                        onClick={() => updateEditor({ protocol: proto })}
                      >
                        {proto.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className={styles.field}>
                <div className={styles.fieldLabelRow}>
                  <span className={styles.fieldLabel}>
                    <HintTooltip label={f.sources} hint={f.sourceHint} htmlFor="fw-sources" />
                  </span>
                  <button
                    type="button"
                    className={styles.quickChipBtn}
                    onClick={() => updateEditor({ sourcesText: 'any' })}
                  >
                    {f.any} (any)
                  </button>
                </div>
                <input
                  id="fw-sources"
                  type="text"
                  autoFocus
                  className={`${styles.textInput} ${styles.monoInput}`}
                  placeholder="192.168.10.0/24"
                  value={editor.sourcesText}
                  onChange={(event) => updateEditor({ sourcesText: event.target.value })}
                />
              </div>

              <div className={styles.fieldGridProtocol}>
                <div className={styles.field}>
                  <label htmlFor="fw-destination" className={styles.fieldLabel}>
                    {f.destination}
                  </label>
                  <input id="fw-destination" className={styles.textInput} value={f.host} readOnly />
                </div>

                <div className={styles.field}>
                  <div className={styles.fieldLabelRow}>
                    <span className={styles.fieldLabel}>
                      <HintTooltip label={f.ports} hint={f.portHint} htmlFor="fw-ports" />
                    </span>
                    <button
                      type="button"
                      className={styles.quickChipBtn}
                      onClick={() => updateEditor({ portsText: '*' })}
                    >
                      {f.any} (*)
                    </button>
                  </div>
                  <input
                    id="fw-ports"
                    className={`${styles.textInput} ${styles.monoInput}`}
                    value={editor.portsText}
                    placeholder="80, 443, 8000-8010"
                    onChange={(event) => updateEditor({ portsText: event.target.value })}
                  />
                </div>
              </div>

              <div className={styles.field}>
                <div className={styles.fieldLabelRow}>
                  <label htmlFor="fw-description" className={styles.fieldLabel}>
                    {f.description}
                  </label>
                  <span className={styles.fieldMeta}>
                    {editor.description.length} / {FIREWALL_LIMITS.maxDescriptionLength}
                  </span>
                </div>
                <input
                  id="fw-description"
                  className={styles.textInput}
                  maxLength={FIREWALL_LIMITS.maxDescriptionLength}
                  value={editor.description}
                  onChange={(event) => updateEditor({ description: event.target.value })}
                />
              </div>

              <div className={styles.toggleRow}>
                <span className={styles.fieldLabel}>{t.common.enabled}</span>
                <label className={styles.miniSwitch} aria-label={t.common.enabled}>
                  <input
                    type="checkbox"
                    checked={editor.enabled}
                    onChange={(event) => updateEditor({ enabled: event.target.checked })}
                  />
                  <span className={styles.miniSlider} />
                </label>
              </div>
            </div>

            <div className={styles.dialogFooter}>
              <button type="button" className="btn btn-ghost" onClick={() => setEditor(null)}>
                {t.common.cancel}
              </button>
              <button type="submit" className="btn btn-primary">
                <Check size={15} aria-hidden="true" />
                {t.common.confirm}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </div>
  );
}
