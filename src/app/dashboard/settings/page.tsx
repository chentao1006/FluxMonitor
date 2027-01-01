"use client";

import { trackUsageEvent } from "@/components/AnalyticsProvider";
import { useState } from 'react';
import { useLanguage } from '@/lib/LanguageContext';
import { useSettings } from '@/lib/SettingsContext';
import { useAnalytics } from '@/components/AnalyticsProvider';
import { Sliders, Save, User, Cpu, Power, Info, AlertTriangle, Server, RotateCw } from 'lucide-react';
import { AppConfig, UserConfig } from '@/lib/types';

export default function SettingsPage() {
  const { t } = useLanguage();
  const { config: globalConfig, loading: settingsLoading, updateConfig } = useSettings();
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [saveStatus, setSaveStatus] = useState('');
  const [restarting, setRestarting] = useState(false);
  const [restartStatus, setRestartStatus] = useState('');
  const { enabled: analyticsEnabled, setEnabled: setAnalyticsEnabled } = useAnalytics();

  // Initialize local config once external settings are loaded
  if (!config && !settingsLoading && globalConfig) {
    setConfig({
      users: (globalConfig.users?.length) ? globalConfig.users : [{ username: '', password: '' }],
      ai: globalConfig.ai || {},
      features: globalConfig.features || {},
      jwtSecret: globalConfig.jwtSecret,
      deploy: globalConfig.deploy,
      version: globalConfig.version
    });
  }

  const saveConfig = async (newConfig: AppConfig) => {
    setSaveStatus(t.settings.saving);
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newConfig),
      });
      const data = await res.json();
      if (data.success) {
        setSaveStatus(t.settings.saveSuccess);
        updateConfig(newConfig);
        setTimeout(() => {
          setSaveStatus('');
        }, 3000);
      } else {
        setSaveStatus(`${t.common.saveFailed}: ${data.error}`);
      }
    } catch {
      setSaveStatus(t.common.networkError);
    }
  };

  const handleSave = () => {
    trackUsageEvent("settings_save_requested");
    if (config) saveConfig(config);
  };

  const handleRestart = async () => {
    trackUsageEvent("service_restart_requested");
    if (restarting || !window.confirm(t.settings.restartConfirm)) return;
    setRestarting(true);
    setRestartStatus(t.settings.restarting);
    try {
      const response = await fetch('/api/system/service', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Flux-Action': 'restart' },
        body: '{}',
        signal: AbortSignal.timeout(10000),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success || !result.instance) {
        const message = response.status === 401 ? t.settings.restartUnauthorized
          : response.status === 403 ? t.settings.restartRejected
          : response.status === 404 ? t.settings.restartUnavailable
          : result?.error === 'RESTART_UNSUPPORTED' ? t.settings.restartUnsupported
          : t.settings.restartRequestFailed;
        setRestartStatus(`${message} (HTTP ${response.status})`);
        return;
      }
      const deadline = Date.now() + 60000;
      while (Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        try {
          const health = await fetch('/api/system/service', {
            cache: 'no-store', signal: AbortSignal.timeout(3000),
          });
          if (health.ok) {
            const current = await health.json();
            if (current.instance && current.instance !== result.instance) {
              setRestartStatus(t.settings.restartSuccess);
              return;
            }
          }
        } catch { /* Service is temporarily unavailable during restart. */ }
      }
      setRestartStatus(t.settings.restartFailed);
    } catch {
      setRestartStatus(t.settings.restartRequestFailed);
    } finally {
      setRestarting(false);
    }
  };

  const updateAI = (field: string, value: string) => {
    if (!config) return;
    setConfig({
      ...config,
      ai: { ...config.ai, [field]: value }
    });
  };

  const updateFeature = (feature: string, enabled: boolean) => {
    if (!config) return;
    const newConfig = {
      ...config,
      features: { ...config.features, [feature]: enabled }
    };
    setConfig(newConfig);
    saveConfig(newConfig);
  };

  const updateUser = (index: number, field: string, value: string) => {
    if (!config) return;
    const newUsers = [...config.users];
    newUsers[index] = { ...newUsers[index], [field]: value };
    setConfig({ ...config, users: newUsers });
  };

  if (settingsLoading || !config) return <div className="flex-center" style={{ height: '70vh' }}>{t.common.loading}</div>;

  return (
    <div className="grid no-scrollbar animate-fade-in" style={{ gap: '1.25rem', width: '100%', maxWidth: '100%', overflowX: 'hidden' }}>
      <div className="flex-between flex-column-mobile" style={{ gap: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <div className="icon-container" style={{ background: 'var(--color-primary-light)', padding: '0.5rem', borderRadius: 'var(--radius-md)' }}>
            <Sliders size={24} color="var(--color-primary)" />
          </div>
          <h1 className="card-title" style={{ fontSize: '1.5rem', margin: 0 }}>{t.settings.title}</h1>
        </div>
        <button className="btn btn-primary mobile-full-width" onClick={handleSave} style={{ gap: '0.5rem', padding: '0.6rem 1.5rem' }}>
          <Save size={18} />
          {t.settings.saveBtn}
        </button>
      </div>

      {saveStatus && (
        <div style={{ position: 'fixed', top: '2rem', left: 0, right: 0, display: 'flex', justifyContent: 'center', pointerEvents: 'none', zIndex: 9999 }}>
          <div 
            className={`badge ${saveStatus.includes('成功') || saveStatus.includes('Success') ? 'badge-success' : 'badge-danger'} animate-fade-in`} 
            style={{ 
              padding: '0.75rem 1.5rem', 
              fontSize: '0.95rem',
              boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.2), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
              backdropFilter: 'blur(10px)',
              border: '1px solid var(--color-surface-border)',
              pointerEvents: 'auto'
            }}
          >
            {saveStatus}
          </div>
        </div>
      )}

      <div className="responsive-grid responsive-grid-2" style={{ gap: '1.25rem', width: '100%' }}>

        {/* Feature Toggles */}
        <section className="card glass-panel span-2" style={{ padding: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem' }}>
            <Power size={20} color="var(--color-primary)" />
            <h2 style={{ fontSize: '1.1rem', margin: 0 }}>{t.settings.features}</h2>
          </div>
          <div className="responsive-grid responsive-grid-auto" style={{ gap: '1rem' }}>
            {Object.entries(config.features || {}).map(([key, enabled]) => (
              <label
                key={key}
                className="flex-between glass-panel"
                style={{
                  padding: '0.75rem 1rem',
                  borderRadius: 'var(--radius-sm)',
                  cursor: 'pointer',
                  userSelect: 'none',
                  transition: 'all 0.2s',
                  border: enabled ? '1px solid var(--color-primary-light)' : '1px solid transparent'
                }}
              >
                <span style={{
                  fontWeight: 500,
                  color: enabled ? 'var(--color-primary)' : 'var(--color-text-muted)',
                  opacity: enabled ? 1 : 0.7
                }}>
                  {(t.sidebar as Record<string, string>)[key] || key}
                </span>
                <label className="switch" onClick={e => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={e => updateFeature(key, e.target.checked)}
                  />
                  <span className="slider"></span>
                </label>
              </label>
            ))}
          </div>
          <div style={{ marginTop: '1.5rem', display: 'flex', gap: '0.5rem', alignItems: 'center', color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
            <Info size={14} />
            <span>{t.settings.featuresDesc}</span>
          </div>
        </section>

        {/* Account Management */}

        <section className="card glass-panel" style={{ padding: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem' }}>
            <User size={20} color="var(--color-primary)" />
            <h2 style={{ fontSize: '1.1rem', margin: 0 }}>{t.settings.account}</h2>
          </div>
          {config.users.map((user: UserConfig, i: number) => (
            <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--color-text-muted)', marginBottom: '0.5rem' }}>{t.settings.username}</label>
                <input
                  type="text"
                  className="input"
                  value={user.username}
                  onChange={e => updateUser(i, 'username', e.target.value)}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--color-text-muted)', marginBottom: '0.5rem' }}>{t.settings.password}</label>
                <input
                  type="password"
                  className="input"
                  placeholder={t.settings.passwordPlaceholder}
                  onChange={e => e.target.value && updateUser(i, 'password', e.target.value)}
                />
              </div>
            </div>
          ))}
          <div style={{ marginTop: '1rem', padding: '0.75rem', background: 'rgba(245, 158, 11, 0.1)', borderRadius: 'var(--radius-sm)', display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
            <AlertTriangle size={16} color="#f59e0b" style={{ flexShrink: 0, marginTop: '2px' }} />
            <p style={{ fontSize: '0.75rem', color: '#b45309', margin: 0 }}>
              {t.settings.passwordNote}
            </p>
          </div>
        </section>

        {/* AI Configuration */}
        <section className="card glass-panel" style={{ padding: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem' }}>
            <Cpu size={20} color="var(--color-primary)" />
            <h2 style={{ fontSize: '1.1rem', margin: 0 }}>{t.settings.aiConfig}</h2>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--color-text-muted)', marginBottom: '0.5rem' }}>{t.settings.endpoint}</label>
              <input
                type="text"
                className="input"
                placeholder="https://api.openai.com/v1"
                value={config.ai?.url || ''}
                onChange={e => updateAI('url', e.target.value)}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--color-text-muted)', marginBottom: '0.5rem' }}>{t.settings.apiKey}</label>
              <input
                type="password"
                className="input"
                placeholder="sk-..."
                value={config.ai?.key || ''}
                onChange={e => updateAI('key', e.target.value)}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--color-text-muted)', marginBottom: '0.5rem' }}>{t.settings.model}</label>
              <input
                type="text"
                className="input"
                placeholder="gpt-4o-mini"
                value={config.ai?.model || ''}
                onChange={e => updateAI('model', e.target.value)}
              />
            </div>
          </div>
        </section>

        {/* Service / Analytics */}
        <section className="card glass-panel span-2" style={{ padding: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem' }}>
            <Server size={20} color="var(--color-primary)" />
            <h2 style={{ fontSize: '1.1rem', margin: 0 }}>{t.settings.service}</h2>
          </div>
          <div className="flex-between flex-column-mobile" style={{ gap: '1rem', marginBottom: '1.25rem' }}>
            <p style={{ margin: 0, color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>{t.settings.restartDesc}</p>
            <button type="button" className="btn btn-primary mobile-full-width" onClick={handleRestart} disabled={restarting} style={{ gap: '0.5rem', flexShrink: 0 }}>
              <RotateCw size={18} />
              {restarting ? t.settings.restarting : t.settings.restartService}
            </button>
          </div>
          {restartStatus && <p role="status" aria-live="polite" style={{ fontSize: '0.85rem', marginBottom: '1rem' }}>{restartStatus}</p>}
          <div className="responsive-grid responsive-grid-auto" style={{ gap: '1rem' }}>
            <label
              className="flex-between glass-panel"
              style={{
                padding: '0.75rem 1rem',
                borderRadius: 'var(--radius-sm)',
                cursor: 'pointer',
                userSelect: 'none',
                transition: 'all 0.2s',
                border: analyticsEnabled ? '1px solid var(--color-primary-light)' : '1px solid transparent'
              }}
            >
              <span style={{
                fontWeight: 500,
                color: analyticsEnabled ? 'var(--color-primary)' : 'var(--color-text-muted)',
                opacity: analyticsEnabled ? 1 : 0.7
              }}>
                {t.settings.analyticsEnable || '开启匿名数据统计'}
              </span>
              <label className="switch" onClick={e => e.stopPropagation()}>
                <input
                  type="checkbox"
                  checked={!!analyticsEnabled}
                  onChange={e => setAnalyticsEnabled(e.target.checked)}
                />
                <span className="slider"></span>
              </label>
            </label>
          </div>
          <div style={{ marginTop: '1.5rem', display: 'flex', gap: '0.5rem', alignItems: 'center', color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
            <Info size={14} />
            <span>{t.settings.analyticsDesc || '开启匿名使用数据统计，帮助我们改进产品功能与体验。'}</span>
          </div>
        </section>

      </div>
    </div>
  );
}
