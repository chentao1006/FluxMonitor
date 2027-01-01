"use client";

import { trackUsageEvent } from "@/components/AnalyticsProvider";
import Link from 'next/link';
import { useEffect, useState, useCallback, useRef } from 'react';
import { useLanguage } from '@/lib/LanguageContext';
import { useSettings } from '@/lib/SettingsContext';
import { Rocket, ChevronLeft, Sparkles, Brain, Save, Trash2, X, Play, Square, Repeat, CheckCircle2 } from 'lucide-react';
import SudoModal from '@/components/SudoModal';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { streamAiContent } from '@/lib/aiStream';
import { PlistVisualEditor } from '@/components/PlistVisualEditor';

interface PlistItem {
  name: string;
  path: string;
  isLoaded: boolean;
  size: number;
  mtime: number;
}

export default function LaunchAgentDashboard() {
  const { t } = useLanguage();
  const { config: settingsConfig } = useSettings();

  const formatSize = (bytes: number) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  };

  const formatAbsoluteTime = (timestamp: number) => {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    const h = String(date.getHours()).padStart(2, '0');
    const i = String(date.getMinutes()).padStart(2, '0');
    return `${m}-${d} ${h}:${i}`;
  };

  const [listType, setListType] = useState<'agent' | 'daemon'>('agent');
  const [hasDaemons, setHasDaemons] = useState(true);
  const [plists, setPlists] = useState<PlistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  const [editingFile, setEditingFile] = useState<PlistItem | null>(null);
  const [editName, setEditName] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [saveStatus, setSaveStatus] = useState('');
  const [editorMode, setEditorMode] = useState<'visual' | 'code'>('visual');

  const [analysisResult, setAnalysisResult] = useState('');
  const [isAiAnalyzing, setIsAiAnalyzing] = useState(false);
  const [modalError, setModalError] = useState<{ title: string, content: string } | null>(null);
  const [sudoModal, setSudoModal] = useState({ isOpen: false, isError: false });
  const [, setSudoPassword] = useState('');
  const [pendingAction, setPendingAction] = useState<{ type: 'action' | 'save' | 'delete', filePath: string, action?: string } | null>(null);
  const [isAddingNew, setIsAddingNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [newContent, setNewContent] = useState('');
  const [newAiDemand, setNewAiDemand] = useState('');
  const [isGeneratingNew, setIsGeneratingNew] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [actionToast, setActionToast] = useState('');
  const [showAiModify, setShowAiModify] = useState(false);
  const [aiModifyDemand, setAiModifyDemand] = useState('');
  const [isAiModifying, setIsAiModifying] = useState(false);

  const stripPlistResponse = (text: string) => {
    const trimmed = text.trim();
    const fenced = trimmed.match(/^```(?:xml|plist)?\s*([\s\S]*?)\s*```$/i);
    return (fenced ? fenced[1] : trimmed).trim();
  };

  const openEditor = useCallback(async (item: PlistItem) => {
    setEditingFile(item);
    setEditName(item.name.replace('.plist', ''));
    setFileContent(t.common.loading);
    setSaveStatus('');
    setAnalysisResult('');
    try {
      const res = await fetch('/api/launchagent/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath: item.path, action: 'read' }),
      });
      const data = await res.json();
      if (data.success) {
        setFileContent(data.data);
      } else {
        setFileContent(`${t.common.error}: ${data.error}`);
      }
    } catch {
      setFileContent(t.common.networkError);
    }
  }, [t.common.error, t.common.loading, t.common.networkError]);

  const fetchPlists = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/launchagent/list?type=${listType}`);
      const data = await res.json();
      if (data.success) {
        setPlists(data.data);
        if (data.hasDaemons !== undefined) setHasDaemons(data.hasDaemons);
        setError('');
      } else {
        setError(data.error || t.common.fetchFailed);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [listType, t.common.fetchFailed, t.common.networkError]);

  useEffect(() => {
    fetchPlists();
  }, [fetchPlists]);

  useEffect(() => {
    if (!loading && plists.length > 0 && !editingFile && window.innerWidth > 768) {
      openEditor(plists[0]);
    }
  }, [plists, loading, editingFile, openEditor]);

  const handleAction = async (filePath: string, action: string, password?: string) => {
    trackUsageEvent("launchagent_action_requested");
    setActionLoading(`${filePath}-${action}`);
    try {
      const payload: { filePath: string; action: string; sudoPassword?: string } = { filePath, action };
      if (password) payload.sudoPassword = password;

      const res = await fetch('/api/launchagent/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      
      if (data.error === 'SUDO_REQUIRED') {
        setPendingAction({ type: 'action', filePath, action });
        setSudoModal({ isOpen: true, isError: false });
        return;
      }

      if (data.error === 'SUDO_PASSWORD_INCORRECT') {
        setSudoModal({ isOpen: true, isError: true });
        setSudoPassword('');
        return;
      }

      if (data.success) {
        setSudoModal({ isOpen: false, isError: false });
        setSudoPassword('');
        setPendingAction(null);
        fetchPlists();
        const actionMap: Record<string, string> = { 
          load: t.common.load || 'Load', 
          unload: t.common.unload || 'Unload', 
          reload: t.common.reload || 'Reload' 
        };
        setActionToast(`${actionMap[action] || action} ${t.common.saveSuccess?.replace('保存', '')?.replace('!', '') || 'Success'}`);
        setTimeout(() => setActionToast(''), 2500);
      } else {
        setModalError({
          title: action === 'load' ? t.launchagent.loadFailed : action === 'unload' ? t.launchagent.unloadFailed : t.common.actionFailed,
          content: data.details || data.error || t.common.unknownError
        });
      }
    } catch {
      setModalError({ title: t.common.networkError, content: 'Network connection failed.' });
    } finally {
      setActionLoading(null);
    }
  };

  const handleAddNew = () => {
    trackUsageEvent("launchagent_add_opened");
    const defaultName = 'com.example.agent.plist';
    setNewName(defaultName);
    setNewContent(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.example.agent</string>
    <key>ProgramArguments</key>
    <array>
        <string>/path/to/executable</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
</dict>
</plist>`);
    setNewAiDemand('');
    setIsAddingNew(true);
  };

  const handleGenerateNewAgent = async () => {
    trackUsageEvent("launchagent_ai_generate_requested");
    if (!newAiDemand.trim() || isGeneratingNew) return;

    setIsGeneratingNew(true);
    setSaveStatus(t.launchagent.aiGenerating);
    
    abortControllerRef.current?.abort();
    abortControllerRef.current = new AbortController();

    streamAiContent(
      {
        prompt: t.launchagent.aiPromptNew.replace('{demand}', newAiDemand.trim()),
        systemPrompt: 'You are an expert macOS LaunchAgent plist generator. Return only valid plist XML. Do not include Markdown fences, explanations, or extra text.',
        config: settingsConfig?.ai,
        signal: abortControllerRef.current.signal
      },
      (chunk) => {
        const generated = stripPlistResponse(chunk);
        setNewContent(generated);

        const label = generated.match(/<key>Label<\/key>\s*<string>(.*?)<\/string>/)?.[1];
        if (label) setNewName(label.endsWith('.plist') ? label : `${label}.plist`);
      },
      () => {
        setIsGeneratingNew(false);
        setSaveStatus(t.launchagent.generateSuccess);
        setTimeout(() => setSaveStatus(''), 2000);
      },
      (err) => {
        setIsGeneratingNew(false);
        setSaveStatus('');
        const content = err === 'AI_CONFIG_MISSING'
          ? `${t.common.errors.aiConfigMissing}: ${t.common.errors.aiConfigMissingDetail}`
          : `${t.launchagent.generateFailed}: ${err}`;
        setModalError({ title: t.launchagent.generateFailed, content });
      }
    );
  };

  const submitNewAgent = async () => {
    if (!newName) return;
    let name = newName;
    if (!name.endsWith('.plist')) name += '.plist';

    let basePath = '';
    if (plists.length > 0) {
      const firstPath = plists[0].path;
      basePath = firstPath.substring(0, firstPath.lastIndexOf('/') + 1);
    } else {
      basePath = listType === 'daemon' ? '/Library/LaunchDaemons/' : '/Users/chentao/Library/LaunchAgents/';
    }
    const newPath = basePath + name;

    setSaveStatus(t.common.saving);
    try {
      const res = await fetch('/api/launchagent/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath: newPath, action: 'write', content: newContent }),
      });
      const data = await res.json();
      if (data.success) {
        setIsAddingNew(false);
        fetchPlists();
        setSaveStatus(t.common.saveSuccess);
        setTimeout(() => setSaveStatus(''), 2000);
        // Automatically select the new one
        setEditingFile({ name, path: newPath, isLoaded: false, size: 0, mtime: Date.now() });
        setEditName(name.replace('.plist', ''));
        setFileContent(newContent);
      } else {
        setModalError({ title: t.common.saveFailed, content: data.error });
      }
    } catch {
      setModalError({ title: t.common.networkError, content: 'Network error' });
    }
  };

  const handleDelete = async (filePath: string, password?: string) => {
    trackUsageEvent("launchagent_delete_requested");
    if (!password && !window.confirm(t.common.deleteConfirm)) return;

    setActionLoading(`${filePath}-delete`);
    try {
      const payload: { filePath: string; action: string; sudoPassword?: string } = { filePath, action: 'delete' };
      if (password) payload.sudoPassword = password;

      const res = await fetch('/api/launchagent/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (data.error === 'SUDO_REQUIRED') {
        setPendingAction({ type: 'delete', filePath });
        setSudoModal({ isOpen: true, isError: false });
        return;
      }

      if (data.error === 'SUDO_PASSWORD_INCORRECT') {
        setSudoModal({ isOpen: true, isError: true });
        setSudoPassword('');
        return;
      }

      if (data.success) {
        setSudoModal({ isOpen: false, isError: false });
        setSudoPassword('');
        setPendingAction(null);
        if (editingFile?.path === filePath) setEditingFile(null);
        fetchPlists();
      } else {
        setModalError({ title: t.common.saveFailed, content: data.details || data.error || t.common.unknownError });
      }
    } catch {
      setModalError({ title: t.common.networkError, content: 'Network connection failed.' });
    } finally {
      setActionLoading(null);
    }
  };

  const saveFile = async (password?: string) => {
    trackUsageEvent("launchagent_save_requested");
    if (!editingFile) return;
    setSaveStatus(t.common.saving);
    try {
      let currentPath = editingFile.path;
      let currentName = editingFile.name;

      if (editName.replace('.plist', '') !== currentName.replace('.plist', '')) {
        let newName = editName;
        if (!newName.endsWith('.plist')) newName += '.plist';
        const basePath = currentPath.substring(0, currentPath.lastIndexOf('/') + 1);
        const newPath = basePath + newName;

        const renameRes = await fetch('/api/launchagent/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filePath: currentPath, action: 'rename', newFilePath: newPath }),
        });
        const renameData = await renameRes.json();
        if (renameData.success) {
          currentPath = newPath;
          currentName = newName;
          setEditingFile({ ...editingFile, path: newPath, name: newName });
        } else {
          setSaveStatus(`${t.common.renameFailed}: ${renameData.error}`);
          return;
        }
      }

      const payload: { filePath: string; action: string; content: string; sudoPassword?: string } = { filePath: currentPath, action: 'write', content: fileContent };
      if (password) payload.sudoPassword = password;

      const res = await fetch('/api/launchagent/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (data.error === 'SUDO_REQUIRED') {
        setPendingAction({ type: 'save', filePath: currentPath });
        setSudoModal({ isOpen: true, isError: false });
        setSaveStatus('');
        return;
      }

      if (data.error === 'SUDO_PASSWORD_INCORRECT') {
        setSudoModal({ isOpen: true, isError: true });
        setSudoPassword('');
        setSaveStatus(t.common.passwordIncorrect);
        return;
      }

      if (data.success) {
        setSudoModal({ isOpen: false, isError: false });
        setSudoPassword('');
        setPendingAction(null);
        setSaveStatus(t.common.saveSuccess);
        fetchPlists();
        setTimeout(() => setSaveStatus(''), 2000);
      } else {
        setSaveStatus(`${t.common.saveFailed}: ${data.error}`);
      }
    } catch {
      setSaveStatus(t.common.networkError);
    }
  };

  const handleSudoSubmit = (password: string) => {
    setSudoPassword(password);
    if (!pendingAction) return;

    if (pendingAction.type === 'action') {
      handleAction(pendingAction.filePath, pendingAction.action!, password);
    } else if (pendingAction.type === 'delete') {
      handleDelete(pendingAction.filePath, password);
    } else if (pendingAction.type === 'save') {
      saveFile(password);
    }
  };

  const handleAiModify = async () => {
    trackUsageEvent("launchagent_ai_modify_requested");
    if (!aiModifyDemand.trim() || isAiModifying) return;
    setIsAiModifying(true);
    setEditorMode('code');
    setSaveStatus(t.common.generating);
    
    abortControllerRef.current?.abort();
    abortControllerRef.current = new AbortController();

    streamAiContent(
      {
        prompt: `Modify the following file content based on this requirement: "${aiModifyDemand}".\n\nCurrent Content:\n\`\`\`\n${fileContent}\n\`\`\`\n\nOutput ONLY the modified or generated content. Do not include any explanations, markdown code fences, or any other text.`,
        systemPrompt: 'You are an expert macOS LaunchAgent plist generator. Return only valid plist XML. Do not include Markdown fences or extra text.',
        config: settingsConfig?.ai,
        signal: abortControllerRef.current.signal
      },
      (chunk) => {
        let text = chunk.trim();
        if (text.startsWith('```xml')) text = text.substring(6).trim();
        else if (text.startsWith('```plist')) text = text.substring(8).trim();
        else if (text.startsWith('```')) text = text.substring(3).trim();
        if (text.endsWith('```')) text = text.substring(0, text.length - 3).trim();
        setFileContent(text);
      },
      () => {
        setIsAiModifying(false);
        setSaveStatus(t.launchagent?.generateSuccess || 'Generated successfully');
        setTimeout(() => setSaveStatus(''), 2000);
      },
      (err) => {
        setIsAiModifying(false);
        setSaveStatus('');
        const content = err === 'AI_CONFIG_MISSING'
          ? `${t.common.errors.aiConfigMissing}: ${t.common.errors.aiConfigMissingDetail}`
          : `${t.launchagent?.generateFailed || 'Generate Failed'}: ${err}`;
        setModalError({ title: t.launchagent?.generateFailed || 'Generate Failed', content });
      }
    );
  };

  const handleAiExplain = async () => {
    trackUsageEvent("launchagent_ai_analyze_requested");
    if (!fileContent || isAiAnalyzing) return;
    if (analysisResult) { setAnalysisResult(''); return; }

    setIsAiAnalyzing(true);
    setAnalysisResult(`${t.common.analyzing}...`);
    
    abortControllerRef.current?.abort();
    abortControllerRef.current = new AbortController();
    
    streamAiContent(
      {
        prompt: t.launchagent.aiExplainPrompt
          .replace('{lang}', t.common.aiResponseLang)
          .replace('{content}', fileContent.length > 20000 ? `... [TRUNCATED] ...\n${fileContent.slice(-20000)}` : fileContent),
        systemPrompt: 'You are an expert system administrator Specialized in macOS Launch Agents and background processes.',
        config: settingsConfig?.ai,
        signal: abortControllerRef.current.signal
      },
      (chunk) => {
        setAnalysisResult(chunk);
      },
      () => {
        setIsAiAnalyzing(false);
      },
      (err) => {
        if (err === 'AI_CONFIG_MISSING') {
          setAnalysisResult(`${t.common.errors.aiConfigMissing}: ${t.common.errors.aiConfigMissingDetail}`);
        } else {
          setAnalysisResult(`${t.common.error}: ${err}`);
        }
        setIsAiAnalyzing(false);
      }
    );
  };

  if (loading && plists.length === 0) return <div className="flex-center" style={{ height: '70vh' }}>{t.common.loading}</div>;

  return (
    <div className="page-shell grid no-scrollbar animate-fade-in" style={{ width: '100%', maxWidth: '100%' }}>
      {actionToast && (
        <div style={{
          position: 'fixed',
          top: '20px',
          left: '50%',
          transform: 'translateX(-50%)',
          background: 'var(--color-primary)',
          color: 'white',
          padding: '0.6rem 1.5rem',
          borderRadius: '100px',
          boxShadow: '0 4px 12px rgba(59, 130, 246, 0.4)',
          zIndex: 9999,
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          fontSize: '0.9rem',
          fontWeight: 600,
          animation: 'fadeInDown 0.3s ease-out'
        }}>
          <CheckCircle2 size={16} />
          {actionToast}
        </div>
      )}
      <div className="flex-between dashboard-page-header" style={{ marginBottom: '0.5rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <div className="icon-container" style={{ background: 'var(--color-primary-light)', padding: '0.5rem', borderRadius: 'var(--radius-md)' }}>
            <Rocket size={24} color="var(--color-primary)" />
          </div>
          <h1 className="card-title" style={{ fontSize: '1.5rem', margin: 0 }}>{t.sidebar.launchagent}</h1>
          
          {hasDaemons && (
            <div className="btn-group" style={{ background: 'var(--color-surface-bg)', padding: '4px', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-surface-border)', marginLeft: '1rem' }}>
              <button 
                className={`btn ${listType === 'agent' ? 'btn-primary' : 'btn-ghost'} btn-sm`} 
                onClick={() => { setPlists([]); setListType('agent'); setEditingFile(null); }}
                style={{ borderRadius: '6px', height: '28px', fontSize: '0.8rem', padding: '0 0.75rem' }}
              >
                LaunchAgents
              </button>
              <button 
                className={`btn ${listType === 'daemon' ? 'btn-primary' : 'btn-ghost'} btn-sm`} 
                onClick={() => { setPlists([]); setListType('daemon'); setEditingFile(null); }}
                style={{ borderRadius: '6px', height: '28px', fontSize: '0.8rem', padding: '0 0.75rem' }}
              >
                LaunchDaemons
              </button>
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }} className="mobile-full-width">
          <button className="btn btn-primary" style={{ padding: '0.6rem 1.2rem' }} onClick={handleAddNew}>{t.launchagent.addConfig}</button>
          <button className="btn btn-ghost" style={{ padding: '0.6rem 1rem', border: '1px solid var(--color-surface-border)' }} onClick={fetchPlists}>{t.common.refresh}</button>
        </div>
      </div>

      <div className={`responsive-grid ${editingFile ? 'showing-content' : 'showing-list'} ${!editingFile ? 'responsive-grid-auto' : ''}`}>
        <div className="launchagent-sidebar card glass-panel" style={{ padding: '1rem', display: 'flex', flexDirection: 'column', height: 'calc(100vh - 140px)', overflow: 'hidden', width: '100%', maxWidth: '100%', boxSizing: 'border-box' }}>
          <h2 style={{ fontSize: '0.9rem', color: 'var(--color-text-muted)', marginBottom: '1rem', fontWeight: 600 }}>
            {listType === 'daemon' ? '/Library/LaunchDaemons' : '~/Library/LaunchAgents'}
          </h2>

          <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', width: '100%', paddingRight: '0.2rem' }}>
            {plists.map((plist) => (
              <div
                key={plist.name}
                className={`plist-tab ${editingFile?.name === plist.name ? 'active' : ''}`}
                onClick={() => openEditor(plist)}
                style={{
                  padding: '1rem',
                  marginBottom: '0.5rem',
                  borderRadius: 'var(--radius-sm)',
                  cursor: 'pointer',
                  transition: 'all 0.2s',
                  background: editingFile?.name === plist.name ? 'var(--color-primary-light)' : 'var(--color-surface-bg)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.5rem',
                  border: editingFile?.name === plist.name ? '1px solid rgba(59, 130, 246, 0.2)' : '1px solid transparent'
                }}
              >
                <div style={{ fontWeight: 600, fontSize: '0.9rem', color: editingFile?.name === plist.name ? 'var(--color-primary)' : 'inherit', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', direction: 'rtl', textAlign: 'left', unicodeBidi: 'plaintext' }}>
                  {plist.name.replace(/\.plist$/, '')}
                </div>
                <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', display: 'flex', justifyContent: 'space-between', fontWeight: 500, opacity: 0.7 }}>
                  <span>{formatSize(plist.size || 0)}</span>
                  <span>{formatAbsoluteTime(plist.mtime || 0)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className={`badge ${plist.isLoaded ? 'badge-success' : 'badge-warning'}`} style={{ fontSize: '0.6rem', padding: '0.1rem 0.4rem' }}>
                    {plist.isLoaded ? t.launchagent.loadedRunning : t.launchagent.notLoaded}
                  </span>

                  <div className="plist-quick-actions" style={{ display: 'flex', gap: '0.25rem' }}>
                    {plist.isLoaded ? (
                      <button className="btn-icon" onClick={(e) => { e.stopPropagation(); handleAction(plist.path, 'unload'); }} title={t.common.unload}><Square size={12} color="#ef4444" /></button>
                    ) : (
                      <button className="btn-icon" onClick={(e) => { e.stopPropagation(); handleAction(plist.path, 'load'); }} title={t.common.load}><Play size={12} color="#10b981" /></button>
                    )}
                    <button className="btn-icon" onClick={(e) => { e.stopPropagation(); handleAction(plist.path, 'reload'); }} title={t.common.reload}><Repeat size={12} color="#f59e0b" /></button>
                    <button className="btn-icon" onClick={(e) => { e.stopPropagation(); handleDelete(plist.path); }} title={t.common.delete}><Trash2 size={12} color="#64748b" /></button>
                  </div>
                </div>
              </div>
            ))}
            {plists.length === 0 && !loading && (
              <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--color-text-muted)' }}>{t.common.none}</div>
            )}
          </div>
        </div>

        <div className="launchagent-content card glass-panel" style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 140px)', padding: 0, overflow: 'hidden' }}>
          {editingFile ? (
            <>
              <div className="flex-between" style={{ padding: '1rem', borderBottom: '1px solid var(--color-surface-border)', background: 'var(--color-surface-bg)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flex: 1 }}>
                  <button className="btn btn-ghost mobile-only" onClick={() => setEditingFile(null)}><ChevronLeft size={20} /></button>
                  <input
                    type="text"
                    className="input-inline"
                    style={{ fontWeight: 600, fontSize: '0.95rem', border: 'none', background: 'transparent', width: '100%', color: 'var(--color-text-header)' }}
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder={t.launchagent.newConfigPrompt}
                  />
                </div>
                <div style={{ display: 'flex', gap: '0.4rem' }}>
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => setShowAiModify(!showAiModify)}
                    disabled={isAiModifying}
                    style={{ color: '#10b981', background: 'rgba(16, 185, 129, 0.1)', height: '28px', gap: '6px' }}
                  >
                    <Sparkles size={15} className={isAiModifying ? 'animate-pulse' : ''} />
                    <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>{isAiModifying ? t.common.generating : t.common.aiModify}</span>
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={handleAiExplain}
                    disabled={isAiAnalyzing}
                    style={{ color: 'var(--color-primary)', background: 'var(--color-primary-light)', height: '28px', gap: '6px' }}
                  >
                    <Brain size={15} className={isAiAnalyzing ? 'animate-pulse' : ''} />
                    <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>{isAiAnalyzing ? t.common.analyzing : t.common.analyze}</span>
                  </button>
                  <button className="btn btn-primary btn-sm" onClick={() => saveFile()} style={{ height: '28px', padding: '0 0.75rem' }}>
                    <Save size={14} /> {t.common.save}
                  </button>
                </div>
              </div>

              {showAiModify && (
                <div style={{ padding: '0.75rem 1rem', background: 'var(--color-surface-bg)', borderBottom: '1px solid var(--color-surface-border)', display: 'flex', gap: '0.5rem', alignItems: 'stretch' }}>
                  <input
                    type="text"
                    className="input"
                    placeholder={t.launchagent?.writePrompt || "Enter your requirement to modify or generate content..."}
                    value={aiModifyDemand}
                    onChange={e => setAiModifyDemand(e.target.value)}
                    style={{ flex: 1, fontSize: '0.85rem', padding: '0.4rem 0.6rem', border: '1px solid rgba(16, 185, 129, 0.3)' }}
                    onKeyDown={e => {
                      if (e.key === 'Enter') handleAiModify();
                    }}
                    disabled={isAiModifying}
                  />
                  <button className="btn btn-success btn-sm" onClick={handleAiModify} disabled={!aiModifyDemand.trim() || isAiModifying} style={{ gap: '0.5rem', padding: '0 1rem' }}>
                    <Sparkles size={14} className={isAiModifying ? 'animate-pulse' : ''} />
                    {isAiModifying ? t.common.generating : t.common.generate}
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setShowAiModify(false)} disabled={isAiModifying}>
                    <X size={16} />
                  </button>
                </div>
              )}

              {(analysisResult || isAiAnalyzing) && (
                <div className="ai-output-block" style={{
                  padding: 0,
                  background: 'var(--color-primary-light)',
                  borderBottom: '1px solid var(--color-surface-border)',
                  maxHeight: '300px',
                  display: 'flex',
                  flexDirection: 'column',
                  position: 'relative'
                }}>
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    padding: '0.75rem 1rem',
                    color: 'var(--color-primary)',
                    position: 'sticky',
                    top: 0,
                    background: 'var(--color-surface-bg)',
                    backdropFilter: 'blur(8px)',
                    zIndex: 5
                  }}>
                    <Brain size={16} />
                    <span style={{ fontSize: '0.8rem', fontWeight: 700 }}>{t.launchagent.aiExplainTitle}</span>
                    {isAiAnalyzing && <span className="text-xs text-[var(--color-text-muted)] animate-pulse ml-2" style={{ fontStyle: 'italic' }}>{t.common.analyzing || ''}...</span>}
                    <button className="btn-icon" onClick={() => {
                      abortControllerRef.current?.abort();
                      setAnalysisResult('');
                      setIsAiAnalyzing(false);
                    }} style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', fontSize: '1rem', color: 'var(--color-text-muted)' }}><X size={14} /></button>
                  </div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--color-text)', lineHeight: 1.6, padding: '1rem', overflowY: 'auto' }}>
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{analysisResult || (isAiAnalyzing ? t.launchagent.aiExplaining : '')}</ReactMarkdown>
                    {analysisResult.includes(t.common.errors.aiConfigMissing) && (
                      <div style={{ marginTop: '0.75rem' }}>
                        <Link href="/dashboard/settings" className="btn btn-primary btn-sm">{t.common.goToSettings}</Link>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', borderBottom: '1px solid var(--color-surface-border)', background: 'var(--color-surface-bg)' }}>
                <button 
                  onClick={() => setEditorMode('visual')}
                  style={{ padding: '0.5rem 1rem', background: 'transparent', border: 'none', borderBottom: editorMode === 'visual' ? '2px solid var(--color-primary)' : '2px solid transparent', color: editorMode === 'visual' ? 'var(--color-primary)' : 'var(--color-text-muted)', cursor: 'pointer', fontWeight: 600, fontSize: '0.85rem' }}
                >
                  {t.launchagent.visualMode || 'Visual Mode'}
                </button>
                <button 
                  onClick={() => setEditorMode('code')}
                  style={{ padding: '0.5rem 1rem', background: 'transparent', border: 'none', borderBottom: editorMode === 'code' ? '2px solid var(--color-primary)' : '2px solid transparent', color: editorMode === 'code' ? 'var(--color-primary)' : 'var(--color-text-muted)', cursor: 'pointer', fontWeight: 600, fontSize: '0.85rem' }}
                >
                  {t.launchagent.codeMode || 'Code Mode'}
                </button>
              </div>

              {editorMode === 'visual' ? (
                <PlistVisualEditor xml={fileContent} onChange={setFileContent} />
              ) : (
                <textarea
                  className="input"
                  style={{ flex: 1, fontFamily: 'monospace', fontSize: '0.85rem', padding: '1.5rem', resize: 'none', border: 'none', outline: 'none', background: 'transparent' }}
                  value={fileContent}
                  onChange={(e) => setFileContent(e.target.value)}
                  spellCheck={false}
                />
              )}

              <div style={{ padding: '0.5rem 1rem', background: 'var(--color-surface-bg)', borderTop: '1px solid var(--color-surface-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="save-status" style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', visibility: saveStatus ? 'visible' : 'hidden' }}>
                  {saveStatus}
                </span>
                <span style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', opacity: 0.6 }}>
                  {t.launchagent.saveNote}
                </span>
              </div>
            </>
          ) : (
            <div className="flex-center" style={{ flex: 1, flexDirection: 'column', color: 'var(--color-text-muted)', textAlign: 'center', padding: '2rem' }}>
              <Rocket size={64} strokeWidth={1} style={{ opacity: 0.1, marginBottom: '1.5rem' }} />
              <p style={{ fontSize: '0.9rem', maxWidth: '300px' }}>{t.launchagent.selectConfig}</p>
            </div>
          )}
        </div>
      </div>

      {modalError && (
        <div className="modal-overlay" onClick={() => setModalError(null)}>
          <div className="card glass-panel modal-content" onClick={e => e.stopPropagation()} style={{ maxWidth: '500px', width: '90%' }}>
            <h3 style={{ margin: 0, color: 'var(--color-danger)', marginBottom: '1rem' }}>⚠️ {modalError.title}</h3>
            <pre style={{ background: 'var(--color-surface-bg)', padding: '1rem', borderRadius: '4px', fontSize: '0.8rem', whiteSpace: 'pre-wrap', maxHeight: '300px', overflowY: 'auto', border: '1px solid var(--color-surface-border)' }}>
              {modalError.content}
            </pre>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1rem' }}>
              <button className="btn btn-primary" onClick={() => setModalError(null)}>{t.common.confirm}</button>
            </div>
          </div>
        </div>
      )}

      {isAddingNew && (
        <div className="modal-overlay" onClick={() => {
          abortControllerRef.current?.abort();
          setIsAddingNew(false);
        }}>
          <div className="card glass-panel modal-content" onClick={e => e.stopPropagation()} style={{ maxWidth: '800px', width: '95%', height: '80vh', display: 'flex', flexDirection: 'column' }}>
            <div className="flex-between" style={{ marginBottom: '1rem' }}>
              <h3 style={{ margin: 0 }}>{t.launchagent.addConfig}</h3>
              <button className="btn-icon" onClick={() => {
                abortControllerRef.current?.abort();
                setIsAddingNew(false);
              }}><X size={20} /></button>
            </div>
            
            <div style={{ marginBottom: '1rem' }}>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '0.4rem', color: 'var(--color-text-muted)' }}>{t.launchagent.newConfigPrompt}</label>
              <input 
                type="text" 
                className="input" 
                value={newName} 
                onChange={(e) => {
                  const val = e.target.value;
                  setNewName(val);
                  // Auto-update Label in content if it matches
                  const labelMatch = newContent.match(/<key>Label<\/key>\s*<string>(.*?)<\/string>/);
                  if (labelMatch) {
                    const oldLabel = labelMatch[1];
                    const newLabel = val.replace('.plist', '');
                    setNewContent(newContent.replace(`<string>${oldLabel}</string>`, `<string>${newLabel}</string>`));
                  }
                }}
                placeholder="com.example.app.plist"
              />
            </div>

            <div style={{ marginBottom: '1rem', display: 'flex', gap: '0.5rem', alignItems: 'stretch' }}>
              <textarea
                className="input"
                value={newAiDemand}
                onChange={(e) => setNewAiDemand(e.target.value)}
                placeholder={t.launchagent.writePrompt}
                style={{ minHeight: '42px', maxHeight: '84px', resize: 'vertical', fontSize: '0.85rem', flex: 1 }}
                disabled={isGeneratingNew}
              />
              <button
                className="btn btn-primary"
                onClick={handleGenerateNewAgent}
                disabled={!newAiDemand.trim() || isGeneratingNew}
                style={{ gap: '0.5rem', alignSelf: 'stretch', minWidth: '110px' }}
              >
                <Sparkles size={16} className={isGeneratingNew ? 'animate-pulse' : ''} />
                {isGeneratingNew ? t.launchagent.aiGenerating : t.common.generate}
              </button>
            </div>

            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '0.4rem', color: 'var(--color-text-muted)' }}>{t.launchagent.configContent}</label>
              <textarea 
                className="input" 
                style={{ flex: 1, fontFamily: 'monospace', fontSize: '0.85rem', padding: '1rem', resize: 'none' }}
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                spellCheck={false}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.5rem' }}>
              <button className="btn btn-ghost" onClick={() => setIsAddingNew(false)}>{t.common.cancel}</button>
              <button className="btn btn-primary" onClick={submitNewAgent} disabled={!newName}>{t.common.confirm}</button>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        .responsive-grid { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 3fr); gap: 1.5rem; align-items: start; width: 100%; max-width: 100%; box-sizing: border-box; }
        .plist-tab:hover { background: rgba(59, 130, 246, 0.05) !important; }
        .input-inline:focus { outline: none; border-bottom: 2px solid var(--color-primary); }
        .btn-icon { background: none; border: none; cursor: pointer; padding: 0.2rem; border-radius: 4px; display: flex; align-items: center; transition: background 0.2s; }
        .btn-icon:hover { background: rgba(0,0,0,0.05); }
        .save-status { animation: fadeIn 0.3s; }
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }

        .mobile-only { display: none; }
        .desktop-only { display: flex; }

        @media (max-width: 768px) {
          .page-shell { height: 100%; display: flex; flex-direction: column; overflow: hidden; }
          .responsive-grid { flex: 1 !important; min-height: 0; display: flex !important; flex-direction: column; height: auto !important; width: 100%; max-width: 100%; overflow-x: hidden; }
          .showing-content .launchagent-sidebar { display: none !important; }
          .showing-list .launchagent-content { display: none !important; }
          .mobile-only { display: flex !important; }
          .desktop-only { display: none !important; }
          .launchagent-sidebar, .launchagent-content {
            flex: 1 !important;
            min-height: 0;
            height: auto !important;
            width: 100% !important;
            max-width: 100% !important;
            box-sizing: border-box !important;
            overflow-x: hidden !important;
          }
        }
        .modal-overlay { position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0, 0, 0, 0.4); backdrop-filter: blur(10px); display: flex; align-items: center; justify-content: center; z-index: 1000; padding: 1rem; }
      `}</style>
      {/* Sudo Modal */}
      <SudoModal 
        isOpen={sudoModal.isOpen}
        isError={sudoModal.isError}
        onClose={() => {
          setSudoModal({ isOpen: false, isError: false });
          if (!sudoModal.isError) setPendingAction(null);
        }}
        onSubmit={handleSudoSubmit}
      />
    </div>
  );
}
