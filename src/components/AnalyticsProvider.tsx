"use client";

import React, { createContext, useContext, useState, useEffect } from 'react';
import { init, trackEvent } from '@aptabase/web';
import { usePathname } from 'next/navigation';
import { useLanguage } from '@/lib/LanguageContext';

// Only fixed event names are accepted. Consent is checked at the action, not
// merely when the page mounted. Never attach action arguments or remote data.
const usageEvents = [
  "server_login_succeeded",
  "server_login_failed",
  "docker_action_succeeded",
  "docker_action_failed",
  "docker_logs_opened",
  "docker_log_ai_analyze_requested",
  "firewall_apply_succeeded",
  "firewall_apply_failed",
  "firewall_install_requested",
  "system_ai_analyze_requested",

  "config_add_requested",
  "config_ai_analyze_requested",
  "config_ai_modify_requested",
  "config_remove_requested",
  "config_save_requested",
  "docker_action_requested",
  "docker_ai_execute_requested",
  "docker_ai_generate_requested",
  "firewall_apply_requested",
  "launchagent_action_requested",
  "launchagent_add_opened",
  "launchagent_ai_analyze_requested",
  "launchagent_ai_generate_requested",
  "launchagent_ai_modify_requested",
  "launchagent_delete_requested",
  "launchagent_save_requested",
  "log_action_requested",
  "log_add_requested",
  "log_ai_analyze_requested",
  "log_remove_requested",
  "nginx_config_ai_analyze_requested",
  "nginx_config_ai_modify_requested",
  "nginx_log_ai_analyze_requested",
  "nginx_service_action_requested",
  "nginx_site_add_opened",
  "nginx_site_delete_requested",
  "nginx_site_edit_opened",
  "nginx_site_save_requested",
  "nginx_site_toggle_requested",
  "port_action_requested",
  "port_ai_analyze_requested",
  "process_action_requested",
  "process_ai_analyze_requested",
  "process_detail_opened",
  "quick_commands_modified",
  "server_login_requested",
  "service_restart_requested",
  "settings_save_requested",
  "terminal_execute_requested",
] as const;
type UsageEvent = typeof usageEvents[number];
const usageEventSet = new Set<string>(usageEvents);
let analyticsReady = false;
export function trackUsageEvent(event: UsageEvent) {
  if (!analyticsReady || !usageEventSet.has(event)) return;
  try {
    if (localStorage.getItem('analytics_enabled') === 'true') {
      void trackEvent(event).catch(() => {});
    }
  } catch {
    // Telemetry must not interrupt management actions.
  }
}

const pagePaths = new Set([
  '/', '/login', '/dashboard', '/dashboard/settings', '/dashboard/docker',
  '/dashboard/launchagent', '/dashboard/processes', '/dashboard/firewall',
  '/dashboard/logs', '/dashboard/nginx', '/dashboard/configs', '/dashboard/ports',
]);

interface AnalyticsContextType {
  enabled: boolean | null;
  setEnabled: (val: boolean) => void;
}

const AnalyticsContext = createContext<AnalyticsContextType | undefined>(undefined);

export function AnalyticsProvider({ children }: { children: React.ReactNode }) {
  const { t } = useLanguage();
  const [enabled, setEnabledState] = useState<boolean | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const [aptabaseKey, setAptabaseKey] = useState<string>('');
  const [appVersion, setAppVersion] = useState<string>('');
  const pathname = usePathname();

  useEffect(() => {
    // Fetch key from API
    fetch('/api/analytics')
      .then(res => res.json())
      .then(data => {
        if (data.success && data.key) {
          setAptabaseKey(data.key);
          if (data.version) {
            setAppVersion(data.version);
          }
        }
      })
      .catch(console.error);
  }, []);

  useEffect(() => {
    const stored = localStorage.getItem('analytics_enabled');
    if (stored !== null) {
      setTimeout(() => setEnabledState(stored === 'true'), 0);
    } else {
      // Delay prompt by 30 seconds to let user see the UI first
      const timer = setTimeout(() => {
        setShowPrompt(true);
      }, 30000);
      return () => clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    analyticsReady = false;
    if (enabled && aptabaseKey) {
      // Force isDebug to false so events from localhost or dev aren't hidden
      init(aptabaseKey, {
        appVersion,
        isDebug: false,
        ...(aptabaseKey.startsWith("A-SH-") ? { host: "https://appstats.ct106.cc" } : {}),
      });
      analyticsReady = true;
      void trackEvent('app_started').catch(() => {});
    }
    return () => { analyticsReady = false; };
  }, [enabled, aptabaseKey, appVersion]);

  useEffect(() => {
    if (analyticsReady && enabled && aptabaseKey && pathname && pagePaths.has(pathname)) {
      void trackEvent('page_view', { path: pathname }).catch(() => {});
    }
  }, [enabled, aptabaseKey, pathname]);

  const setEnabled = (val: boolean) => {
    if (!val) analyticsReady = false;
    setEnabledState(val);
    localStorage.setItem('analytics_enabled', val ? 'true' : 'false');
    setShowPrompt(false);
  };

  return (
    <AnalyticsContext.Provider value={{ enabled, setEnabled }}>
      {children}
      {showPrompt && (
        <div style={{
          position: 'fixed',
          bottom: '24px',
          right: '24px',
          zIndex: 10000,
          animation: 'fadeIn 0.3s ease'
        }}>
          <div className="card glass-panel" style={{ width: '100%', maxWidth: '350px', padding: '1.25rem', boxShadow: '0 10px 25px rgba(0,0,0,0.2)' }}>
            <h2 style={{ fontSize: '1.05rem', marginBottom: '0.75rem', fontWeight: 'bold' }}>
              {t.settings?.analyticsPromptTitle || 'Help Us Improve'}
            </h2>
            <p style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', marginBottom: '1.25rem', lineHeight: '1.5' }}>
              {t.settings?.analyticsPromptDesc || 'We use anonymous statistics to improve Flux Monitor. Do you agree to share anonymous usage data? You can change this later in settings.'}
            </p>
            <div className="flex-between" style={{ gap: '1rem' }}>
              <button 
                className="btn btn-ghost" 
                style={{ flex: 1 }}
                onClick={() => setEnabled(false)}
              >
                {t.settings?.analyticsDecline || 'Decline'}
              </button>
              <button 
                className="btn btn-primary" 
                style={{ flex: 1 }}
                onClick={() => setEnabled(true)}
              >
                {t.settings?.analyticsAgree || 'Agree'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AnalyticsContext.Provider>
  );
}

export function useAnalytics() {
  const context = useContext(AnalyticsContext);
  if (context === undefined) {
    throw new Error('useAnalytics must be used within an AnalyticsProvider');
  }
  return context;
}
