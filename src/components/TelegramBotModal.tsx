import React, { useState, useEffect } from 'react';
import { 
  X, Send, Bot, Settings, Clock, 
  HelpCircle, Key, Hash, Eye, EyeOff, Check, RefreshCw,
  Terminal, Activity, Link2, Copy, CheckCircle2, AlertTriangle, ShieldCheck, Zap,
  FlaskConical, Radio, ExternalLink, CheckCircle, AlertCircle, Database, Code, Sparkles, Server
} from 'lucide-react';
import { motion } from 'motion/react';
import { toast } from 'react-hot-toast';
import { syncReportingSummaryToFirestore } from '../services/reportingSyncService';
import { useCopyToClipboard } from '../hooks/useCopyToClipboard';
import { ModalShell } from './ui/ModalShell';
import firebaseConfig from '../../firebase-applet-config.json';

const REPORTING_PROJECT_ID = firebaseConfig.projectId;
const REPORTING_DATABASE_ID = (firebaseConfig as any).firestoreDatabaseId || 'ai-studio-364d47fd-c84d-43e9-a7c8-f51f097acd7d';
const REPORTING_REST_ENDPOINT = `https://firestore.googleapis.com/v1/projects/${REPORTING_PROJECT_ID}/databases/${REPORTING_DATABASE_ID}/documents/reporting/summary?key=${firebaseConfig.apiKey}`;

interface TelegramBotModalProps {
  isOpen: boolean;
  onClose: () => void;
  onReportsSent?: () => void;
}

interface AuditLogItem {
  id?: string;
  timestamp: string;
  action: string;
  user: string;
  userId?: number | string;
  command?: string;
  details: string;
  status: 'success' | 'warning' | 'error';
}

interface LabLogItem {
  id?: string;
  timestamp: string;
  event: string;
  title: string;
  details?: string;
  priority: string;
  link?: string;
  statusCode?: number;
  status: 'delivered' | 'failed';
  responseSnippet?: string;
}

export default function TelegramBotModal({ isOpen, onClose, onReportsSent }: TelegramBotModalProps) {
  const [activeTab, setActiveTab] = useState<'config' | 'lab_webhook' | 'reporting' | 'webhook' | 'commands' | 'audit'>('config');

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [sendingDigest, setSendingDigest] = useState(false);
  const [broadcastingTasks, setBroadcastingTasks] = useState(false);
  const [registeringWebhook, setRegisteringWebhook] = useState(false);
  const [loadingWebhookInfo, setLoadingWebhookInfo] = useState(false);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [testingLabWebhook, setTestingLabWebhook] = useState(false);
  const [loadingLabLogs, setLoadingLabLogs] = useState(false);
  const [syncingReporting, setSyncingReporting] = useState(false);
  const [lastReportingSyncedAt, setLastReportingSyncedAt] = useState<string | null>(null);
  const [reportingDocPreview, setReportingDocPreview] = useState<any | null>(null);
  const [selectedCodeTab, setSelectedCodeTab] = useState<'curl' | 'python' | 'node'>('curl');

  // Configuration state
  const [configured, setConfigured] = useState(false);
  const [connected, setConnected] = useState(false);
  const [botInfo, setBotInfo] = useState<{ id?: number; firstName?: string; username?: string } | null>(null);
  
  const [botToken, setBotToken] = useState('');
  const [chatId, setChatId] = useState('');
  const [maskedToken, setMaskedToken] = useState('');
  const [showToken, setShowToken] = useState(false);

  const [enabled, setEnabled] = useState(true);
  const [scheduleHour, setScheduleHour] = useState(20); // 8:00 PM
  const [notifyOnSingleSubmission, setNotifyOnSingleSubmission] = useState(true);
  const [includeAiSummary, setIncludeAiSummary] = useState(true);

  // Webhook state
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookActive, setWebhookActive] = useState(false);
  const [lastWebhookSync, setLastWebhookSync] = useState<string | null>(null);
  const [webhookInfo, setWebhookInfo] = useState<any>(null);

  // Lab Webhook Relay state (smartpyramids.com)
  const [labWebhookSecret, setLabWebhookSecret] = useState('');
  const [hasLabWebhookSecret, setHasLabWebhookSecret] = useState(false);
  const [showLabSecret, setShowLabSecret] = useState(false);
  const [labWebhookUrl, setLabWebhookUrl] = useState('https://smartpyramids.com/api/public/lab-webhook');
  const [labWebhookEnabled, setLabWebhookEnabled] = useState(true);
  const [lastLabEventSentAt, setLastLabEventSentAt] = useState<string | null>(null);
  const [lastLabEventTitle, setLastLabEventTitle] = useState<string | null>(null);
  const [labLogs, setLabLogs] = useState<LabLogItem[]>([]);
  const [testResult, setTestResult] = useState<any>(null);

  // Test Sample Form
  const [testSampleForm, setTestSampleForm] = useState({
    event: 'New Sample',
    title: 'Sample #245',
    details: 'Inspection of sensors and electronic circuits in lab',
    priority: 'high' as 'low' | 'normal' | 'high',
    link: window.location.origin
  });

  // Audit Logs state
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  const [lastSentAt, setLastSentAt] = useState<string | null>(null);
  const [lastStatus, setLastStatus] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  const [showGuide, setShowGuide] = useState(false);
  const { copiedKey: copiedText, copy } = useCopyToClipboard();

  // Copy helper
  const handleCopy = (text: string, label: string) => {
    copy(text, label, `Copied ${label} to clipboard!`);
  };

  // Fetch current Telegram status and configuration
  const fetchStatus = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/telegram/status');
      const data = await res.json();
      if (data.success) {
        setConfigured(data.configured);
        setConnected(data.connected);
        setBotInfo(data.botInfo || null);
        setChatId(data.chatId || '');
        setMaskedToken(data.maskedToken || '');
        setEnabled(data.enabled ?? true);
        setScheduleHour(data.scheduleHour ?? 20);
        setNotifyOnSingleSubmission(data.notifyOnSingleSubmission ?? true);
        setIncludeAiSummary(data.includeAiSummary ?? true);
        setWebhookUrl(data.webhookUrl || `${window.location.origin}/api/telegram/webhook`);
        setWebhookActive(Boolean(data.webhookActive));
        setLastWebhookSync(data.lastWebhookSync || null);
        setLastSentAt(data.lastSentAt || null);
        setLastStatus(data.lastStatus || null);
        setLastError(data.lastError || null);

        // Lab webhook status
        setLabWebhookSecret(data.labWebhookSecret || '');
        setHasLabWebhookSecret(Boolean(data.hasLabWebhookSecret || data.labWebhookSecret));
        setLabWebhookUrl(data.labWebhookUrl || 'https://smartpyramids.com/api/public/lab-webhook');
        setLabWebhookEnabled(data.labWebhookEnabled ?? true);
        setLastLabEventSentAt(data.lastLabEventSentAt || null);
        setLastLabEventTitle(data.lastLabEventTitle || null);
      }
    } catch (err: any) {
      console.error('Failed to fetch Telegram status:', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchWebhookInfo = async () => {
    setLoadingWebhookInfo(true);
    try {
      const res = await fetch('/api/telegram/webhook-info');
      const data = await res.json();
      if (data.success) {
        setWebhookInfo(data.webhookInfo);
        toast.success('Live Telegram webhook information updated');
      } else {
        toast.error(data.error || 'Failed to retrieve webhook info');
      }
    } catch (err: any) {
      toast.error('Could not check webhook status');
    } finally {
      setLoadingWebhookInfo(false);
    }
  };

  const fetchAuditLogs = async () => {
    setLoadingLogs(true);
    try {
      const res = await fetch('/api/telegram/audit-logs?limit=25');
      const data = await res.json();
      if (data.success && Array.isArray(data.logs)) {
        setAuditLogs(data.logs);
      }
    } catch (err: any) {
      console.error('Failed to fetch audit logs:', err);
    } finally {
      setLoadingLogs(false);
    }
  };

  const fetchLabLogs = async () => {
    setLoadingLabLogs(true);
    try {
      const res = await fetch('/api/lab-webhook/logs?limit=25');
      const data = await res.json();
      if (data.success && Array.isArray(data.logs)) {
        setLabLogs(data.logs);
      }
    } catch (err: any) {
      console.error('Failed to fetch lab webhook logs:', err);
    } finally {
      setLoadingLabLogs(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchStatus();
      fetchAuditLogs();
      fetchLabLogs();
    }
  }, [isOpen]);

  useEffect(() => {
    if (activeTab === 'webhook') {
      fetchWebhookInfo();
    } else if (activeTab === 'lab_webhook') {
      fetchLabLogs();
    } else if (activeTab === 'reporting') {
      fetchReportingDoc();
    } else if (activeTab === 'audit') {
      fetchAuditLogs();
    }
  }, [activeTab]);

  const fetchReportingDoc = async () => {
    try {
      const res = await fetch(REPORTING_REST_ENDPOINT);
      if (res.ok) {
        const data = await res.json();
        setReportingDocPreview(data);
        if (data.updateTime) {
          setLastReportingSyncedAt(new Date(data.updateTime).toLocaleString('ar-EG'));
        }
      }
    } catch (e) {
      console.warn('Could not fetch reporting doc preview:', e);
    }
  };

  const handleSyncReportingNow = async () => {
    setSyncingReporting(true);
    try {
      await syncReportingSummaryToFirestore();
      const res = await fetch('/api/reporting/sync-now', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        setLastReportingSyncedAt(new Date().toLocaleString('en-US'));
        toast.success('Reporting data synchronized in Firestore successfully ⚡');
        await fetchReportingDoc();
      } else {
        toast.error(`Sync error: ${data.error}`);
      }
    } catch (err: any) {
      toast.error(`Sync failed: ${err?.message}`);
    } finally {
      setSyncingReporting(false);
    }
  };

  const handleSaveConfig = async (autoRegister = false) => {
    if (!botToken && !maskedToken && !labWebhookSecret) {
      toast.error('Please enter at least a Telegram Bot Token or Lab Webhook Secret');
      return;
    }
    if (!chatId.trim() && !labWebhookSecret) {
      toast.error('Please enter a Chat ID or Channel Username');
      return;
    }

    setSaving(true);
    try {
      const defaultWebhook = `${window.location.origin}/api/telegram/webhook`;
      const payload: any = {
        chatId: chatId.trim(),
        channelId: chatId.trim(),
        enabled,
        scheduleHour: Number(scheduleHour),
        notifyOnSingleSubmission,
        includeAiSummary,
        language: 'en',
        webhookUrl: webhookUrl || defaultWebhook,
        autoRegisterWebhook: autoRegister,
        // Lab Webhook Relay fields
        labWebhookSecret: labWebhookSecret.trim(),
        labWebhookUrl: labWebhookUrl.trim(),
        labWebhookEnabled
      };

      if (botToken.trim()) {
        payload.botToken = botToken.trim();
      }

      const res = await fetch('/api/telegram/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to save configuration');
      }

      toast.success('Settings & x-lab-secret saved permanently to Firestore!');
      setBotToken('');
      fetchStatus();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const handleRegisterWebhook = async () => {
    setRegisteringWebhook(true);
    try {
      const targetUrl = webhookUrl.trim() || `${window.location.origin}/api/telegram/webhook`;
      const payload: any = { webhookUrl: targetUrl };
      if (botToken.trim()) payload.botToken = botToken.trim();

      const res = await fetch('/api/telegram/webhook-register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to register webhook');
      }

      toast.success('Telegram Webhook registered & active!');
      setWebhookActive(true);
      fetchStatus();
      fetchWebhookInfo();
    } catch (err: any) {
      toast.error(`Webhook registration error: ${err?.message}`);
    } finally {
      setRegisteringWebhook(false);
    }
  };

  const handleDeleteWebhook = async () => {
    try {
      const res = await fetch('/api/telegram/webhook-delete', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        toast.success('Webhook unregistered from Telegram');
        setWebhookActive(false);
        fetchStatus();
        fetchWebhookInfo();
      } else {
        toast.error(data.error || 'Failed to delete webhook');
      }
    } catch (err: any) {
      toast.error('Error deleting webhook');
    }
  };

  const handleSendTestMessage = async () => {
    setTesting(true);
    try {
      const payload: any = {};
      if (botToken.trim()) payload.botToken = botToken.trim();
      if (chatId.trim()) payload.chatId = chatId.trim();

      const res = await fetch('/api/telegram/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to send test message');
      }

      toast.success('Test message sent successfully to Telegram!');
      fetchStatus();
      fetchAuditLogs();
    } catch (err: any) {
      toast.error(`Dispatch error: ${err?.message || 'Verify Bot Token and Chat ID'}`);
    } finally {
      setTesting(false);
    }
  };

  const handleTestLabWebhook = async () => {
    setTestingLabWebhook(true);
    setTestResult(null);
    try {
      const payload = {
        event: testSampleForm.event,
        title: testSampleForm.title,
        details: testSampleForm.details,
        priority: testSampleForm.priority,
        link: testSampleForm.link,
        secret: labWebhookSecret.trim() || undefined
      };

      const res = await fetch('/api/lab-webhook/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      setTestResult({
        ok: res.ok && data.success,
        status: res.status,
        data,
        payloadSent: payload
      });

      if (res.ok && data.success) {
        toast.success(`Event "${testSampleForm.title}" sent successfully to Lab Webhook! 🚨`);
        fetchStatus();
        fetchLabLogs();
      } else {
        toast.error(`Dispatch failed: ${data.error || 'Check secret key'}`);
      }
    } catch (err: any) {
      setTestResult({
        ok: false,
        status: 0,
        error: err?.message
      });
      toast.error(`Connection error: ${err?.message}`);
    } finally {
      setTestingLabWebhook(false);
    }
  };

  const handleSendTodayDigestNow = async () => {
    setSendingDigest(true);
    try {
      const res = await fetch('/api/telegram/send-digest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: true })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to broadcast daily digest');
      }

      toast.success(`Today's digest (${data.reportsCount} report(s)) sent to Telegram!`);
      fetchStatus();
      fetchAuditLogs();
      if (onReportsSent) onReportsSent();
    } catch (err: any) {
      toast.error(`Failed to send digest: ${err?.message || 'Dispatch error'}`);
    } finally {
      setSendingDigest(false);
    }
  };

  const handleBroadcastTaskReports = async () => {
    setBroadcastingTasks(true);
    try {
      const payload: any = { force: true, generateAiBrief: true };
      if (chatId.trim()) payload.channelId = chatId.trim();
      if (botToken.trim()) payload.botToken = botToken.trim();

      const res = await fetch('/api/telegram/broadcast-task-reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to broadcast task reports');
      }

      toast.success(`Task backlog broadcasted to Telegram (${data.tasksCount?.total || 0} tasks)!`);
      fetchStatus();
      fetchAuditLogs();
      if (onReportsSent) onReportsSent();
    } catch (err: any) {
      toast.error(`Broadcast failed: ${err?.message || 'Unknown error'}`);
    } finally {
      setBroadcastingTasks(false);
    }
  };

  if (!isOpen) return null;

  return (
    <ModalShell isOpen={isOpen} onClose={onClose} backdropClassName="bg-slate-900/60 backdrop-blur-xs">
      <motion.div 
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        className="w-full max-w-3xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]"
        dir="ltr"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-linear-to-r from-[#229ED9]/10 via-sky-50 to-white">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#229ED9] text-white flex items-center justify-center shadow-md shadow-[#229ED9]/25">
              <Send className="w-5 h-5 -rotate-45" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base font-bold text-slate-900">Telegram Bot & Lab Webhook Controller</h3>
                <span className={`px-2 py-0.5 text-[10px] font-bold rounded-full ${
                  connected 
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' 
                    : configured
                    ? 'bg-amber-50 text-amber-700 border border-amber-200'
                    : 'bg-slate-100 text-slate-600 border border-slate-200'
                }`}>
                  {connected ? '● Telegram Connected' : configured ? '● Configured' : '○ Not Configured'}
                </span>
                {hasLabWebhookSecret && (
                  <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 flex items-center gap-1">
                    <FlaskConical className="w-2.5 h-2.5 text-indigo-600" /> x-lab-secret Active
                  </span>
                )}
                {webhookActive && (
                  <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-sky-50 text-sky-700 border border-sky-200 flex items-center gap-1">
                    <Zap className="w-2.5 h-2.5" /> Webhook Live
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Bidirectional controller: tasks management, report approvals, and automated Lab event broadcasts
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex items-center px-6 border-b border-slate-200 bg-slate-50/50 gap-2 overflow-x-auto text-xs font-semibold">
          <button
            onClick={() => setActiveTab('config')}
            className={`py-3 px-3.5 border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'config'
                ? 'border-[#229ED9] text-[#229ED9] font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Connection & Persistence</span>
          </button>

          <button
            onClick={() => setActiveTab('lab_webhook')}
            className={`py-3 px-3.5 border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'lab_webhook'
                ? 'border-indigo-600 text-indigo-600 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5 text-indigo-600" />
            <span>Lab Webhook Relay (x-lab-secret)</span>
            {hasLabWebhookSecret && <span className="w-1.5 h-1.5 rounded-full bg-indigo-600"></span>}
          </button>

          <button
            onClick={() => setActiveTab('reporting')}
            className={`py-3 px-3.5 border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'reporting'
                ? 'border-emerald-600 text-emerald-600 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Database className="w-3.5 h-3.5 text-emerald-600" />
            <span>Firestore Direct & AI Agent (No Proxy)</span>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
          </button>

          <button
            onClick={() => setActiveTab('webhook')}
            className={`py-3 px-3.5 border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'webhook'
                ? 'border-[#229ED9] text-[#229ED9] font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Automated Webhook</span>
            {webhookActive && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>}
          </button>

          <button
            onClick={() => setActiveTab('commands')}
            className={`py-3 px-3.5 border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'commands'
                ? 'border-[#229ED9] text-[#229ED9] font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>Bot Commands Cheatsheet</span>
          </button>

          <button
            onClick={() => setActiveTab('audit')}
            className={`py-3 px-3.5 border-b-2 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'audit'
                ? 'border-[#229ED9] text-[#229ED9] font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Activity Audit Feed</span>
            {auditLogs.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-slate-200 text-slate-700 text-[10px]">
                {auditLogs.length}
              </span>
            )}
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 text-left">

          {/* TAB 1: CONNECTION & CONFIG */}
          {activeTab === 'config' && (
            <div className="space-y-6">
              {/* One-time Persistence Banner */}
              <div className="p-3.5 rounded-2xl bg-emerald-50/80 border border-emerald-200/90 flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="text-xs">
                  <p className="font-bold text-emerald-950">One-Time Firestore Persistence Active</p>
                  <p className="text-emerald-800 mt-0.5 leading-relaxed">
                    Bot credentials and Lab Webhook secret keys are stored once permanently in Cloud Firestore (<code className="font-mono bg-white/70 px-1 py-0.5 rounded text-[11px]">systemSettings/telegram</code>).
                  </p>
                </div>
              </div>

              {/* Bot Info & Actions */}
              <div className="flex items-center justify-between p-4 rounded-2xl border border-slate-200 bg-slate-50/50 flex-wrap gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 shadow-2xs flex items-center justify-center text-slate-700">
                    <Bot className="w-5 h-5 text-[#229ED9]" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-slate-900">
                      {botInfo ? `@${botInfo.username}` : configured ? 'Telegram Bot Configured' : 'Bot Not Configured'}
                    </h4>
                    <p className="text-xs text-slate-500">
                      {connected 
                        ? 'Active & responding to webhook updates and commands' 
                        : configured 
                        ? 'Token saved; test message or auto-register webhook to verify'
                        : 'Enter your HTTP API Token and Chat ID to start'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={handleSendTestMessage}
                    disabled={testing || (!configured && !botToken)}
                    className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl transition-all flex items-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
                    <span>Send Test Alert</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleBroadcastTaskReports}
                    disabled={broadcastingTasks || (!configured && !botToken)}
                    className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-all flex items-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50"
                  >
                    <Radio className={`w-3.5 h-3.5 ${broadcastingTasks ? 'animate-pulse' : ''}`} />
                    <span>Broadcast Backlog</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSendTodayDigestNow}
                    disabled={sendingDigest || (!configured && !botToken)}
                    className="px-3.5 py-1.5 text-xs font-bold text-white bg-[#229ED9] hover:bg-[#1f8fc4] rounded-xl transition-all flex items-center gap-1.5 shadow-xs shadow-[#229ED9]/20 cursor-pointer disabled:opacity-50"
                  >
                    <Send className={`w-3.5 h-3.5 ${sendingDigest ? 'animate-pulse' : ''}`} />
                    <span>Send Daily Digest</span>
                  </button>
                </div>
              </div>

              {/* Bot Creation Guide Accordion */}
              <div className="border border-sky-100 bg-sky-50/50 rounded-2xl p-4">
                <button
                  type="button"
                  onClick={() => setShowGuide(!showGuide)}
                  className="w-full flex items-center justify-between text-xs font-bold text-sky-900 cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <HelpCircle className="w-4 h-4 text-[#229ED9]" />
                    <span>How to create your Telegram Bot in 60 seconds:</span>
                  </div>
                  <span className="text-[11px] text-sky-600 underline">
                    {showGuide ? 'Hide Guide' : 'Show Instructions'}
                  </span>
                </button>

                {showGuide && (
                  <div className="mt-3 pt-3 border-t border-sky-200/60 text-xs text-slate-700 space-y-2 leading-relaxed">
                    <p>1. Open Telegram and search for the official account: <code className="px-1.5 py-0.5 bg-white rounded-md border border-sky-200 text-[#229ED9] font-mono">@BotFather</code></p>
                    <p>2. Send <code className="px-1.5 py-0.5 bg-white rounded-md border border-sky-200 font-mono">/newbot</code>, give it a name (e.g. <i>Smart Pyramids Bot</i>) and a username ending in <code>bot</code>.</p>
                    <p>3. Copy the <b>HTTP API Token</b> provided by BotFather (e.g. <code>7123456789:AAFxxx...</code>) and paste it below.</p>
                    <p>4. <b>Chat ID / Target Channel:</b> Add your bot as an <b>Admin</b> in your channel or supergroup. Paste the channel username (e.g. <code>@SmartPyramidsChannel</code>) or numeric ID (e.g. <code>-1001234567890</code>).</p>
                    <p>5. Click <b>"Save & Auto-Register Webhook"</b> to activate instant interactive Telegram control.</p>
                  </div>
                )}
              </div>

              {/* Form Fields */}
              <div className="space-y-4">
                {/* Bot Token Field */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                    <span>Telegram Bot Token (HTTP API)</span>
                    {maskedToken && !botToken && (
                      <span className="text-[10px] text-emerald-600 font-medium flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> Stored in Firestore ({maskedToken})
                      </span>
                    )}
                  </label>
                  <div className="relative">
                    <input
                      type={showToken ? 'text' : 'password'}
                      value={botToken}
                      onChange={(e) => setBotToken(e.target.value)}
                      placeholder={maskedToken ? 'Stored in Firestore. Paste here only to replace with a new token.' : 'e.g. 7123456789:AAFoK1z...'}
                      className="w-full text-xs p-3 pl-9 pr-10 rounded-xl border border-slate-200 bg-slate-50/50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#229ED9]/20 focus:border-[#229ED9] transition-all font-mono"
                    />
                    <Key className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
                    <button
                      type="button"
                      onClick={() => setShowToken(!showToken)}
                      className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 p-0.5 rounded cursor-pointer"
                    >
                      {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {/* Chat ID Field */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                    <span>Chat ID / Target Channel</span>
                    <span className="text-[10px] text-slate-400">Accepts numeric ID (-100...) or public channel @handle</span>
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      value={chatId}
                      onChange={(e) => setChatId(e.target.value)}
                      placeholder="e.g. -1001987654321 or @SmartPyramidsChannel"
                      className="w-full text-xs p-3 pl-9 rounded-xl border border-slate-200 bg-slate-50/50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#229ED9]/20 focus:border-[#229ED9] transition-all font-mono"
                    />
                    <Hash className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
                  </div>
                </div>

                {/* Lab Webhook Secret Field */}
                <div className="p-4 rounded-2xl bg-indigo-50/60 border border-indigo-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                      <FlaskConical className="w-4 h-4 text-indigo-600" />
                      <span>Lab Webhook Secret Key (<code className="font-mono text-indigo-600">x-lab-secret</code>)</span>
                    </label>
                    {hasLabWebhookSecret && (
                      <span className="text-[10px] text-emerald-700 font-semibold bg-emerald-100 px-2 py-0.5 rounded-full flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> Secret Saved & Active
                      </span>
                    )}
                  </div>
                  
                  <p className="text-[11px] text-indigo-900 leading-relaxed">
                    This key is sent in header <code className="bg-white px-1 py-0.5 rounded text-indigo-700 font-mono font-bold">x-lab-secret</code> with each new event (new sample, task, report) to:
                    <span className="block font-mono text-[11px] text-indigo-800 mt-0.5 font-semibold">https://smartpyramids.com/api/public/lab-webhook</span>
                  </p>

                  <div className="relative mt-2">
                    <input
                      type={showLabSecret ? 'text' : 'password'}
                      value={labWebhookSecret}
                      onChange={(e) => setLabWebhookSecret(e.target.value)}
                      placeholder="Enter x-lab-secret key for the lab here..."
                      className="w-full text-xs p-3 pl-9 pr-10 rounded-xl border border-indigo-200 bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-400 font-mono"
                    />
                    <Key className="w-4 h-4 text-indigo-400 absolute left-3 top-3.5" />
                    <button
                      type="button"
                      onClick={() => setShowLabSecret(!showLabSecret)}
                      className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 p-0.5 rounded cursor-pointer"
                    >
                      {showLabSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[10px] text-slate-500">
                      Saved in Firestore <code className="font-mono text-[10px]">systemSettings/telegram</code>
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('lab_webhook')}
                      className="text-xs text-indigo-600 font-bold hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <span>Open Lab Webhook Test & Config Panel</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* Scheduling & Feature Toggles */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-500" />
                      <span>Scheduled Daily Broadcast Time (Cairo Time)</span>
                    </label>
                    <select
                      value={scheduleHour}
                      onChange={(e) => setScheduleHour(Number(e.target.value))}
                      className="w-full text-xs p-2.5 rounded-xl border border-slate-200 bg-white focus:outline-hidden focus:ring-2 focus:ring-[#229ED9]/20 focus:border-[#229ED9] transition-all font-medium text-slate-800"
                    >
                      <option value={17}>05:00 PM (17:00)</option>
                      <option value={18}>06:00 PM (18:00)</option>
                      <option value={19}>07:00 PM (19:00)</option>
                      <option value={20}>08:00 PM (20:00 - Recommended)</option>
                      <option value={21}>09:00 PM (21:00)</option>
                      <option value={22}>10:00 PM (22:00)</option>
                    </select>
                  </div>

                  <div className="flex flex-col justify-center space-y-2 bg-slate-50 p-3 rounded-xl border border-slate-200/80">
                    <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-700 font-medium">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) => setEnabled(e.target.checked)}
                        className="w-4 h-4 rounded text-[#229ED9] focus:ring-[#229ED9]"
                      />
                      <span>Automated Daily Cron Broadcast Active</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-700 font-medium">
                      <input
                        type="checkbox"
                        checked={includeAiSummary}
                        onChange={(e) => setIncludeAiSummary(e.target.checked)}
                        className="w-4 h-4 rounded text-[#229ED9] focus:ring-[#229ED9]"
                      />
                      <span>Include Gemini 2.5 Flash Executive Brief</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-700 font-medium">
                      <input
                        type="checkbox"
                        checked={notifyOnSingleSubmission}
                        onChange={(e) => setNotifyOnSingleSubmission(e.target.checked)}
                        className="w-4 h-4 rounded text-[#229ED9] focus:ring-[#229ED9]"
                      />
                      <span>Instant channel alert on each daily log submission</span>
                    </label>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: LAB EVENTS WEBHOOK (smartpyramids.com) */}
          {activeTab === 'lab_webhook' && (
            <div className="space-y-6">
              {/* Specification Card */}
              <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                      <FlaskConical className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-slate-900">
                        Smart Pyramids Lab Webhook Relay (POST)
                      </h4>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Whenever a new event occurs in the lab app, it automatically sends a POST request to the approved URL with header <code className="font-mono text-indigo-700 font-bold">x-lab-secret</code>.
                      </p>
                    </div>
                  </div>
                  <span className={`px-2.5 py-1 text-xs font-bold rounded-lg shrink-0 ${
                    hasLabWebhookSecret 
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' 
                      : 'bg-amber-100 text-amber-800 border border-amber-300'
                  }`}>
                    {hasLabWebhookSecret ? '● Key Configured' : '○ Needs Key'}
                  </span>
                </div>

                {/* Target URL Display */}
                <div className="bg-white p-3 rounded-xl border border-indigo-100 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold">
                    <span>Lab Webhook Target URL:</span>
                    <span>POST</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex-1 text-xs font-mono bg-slate-50 p-2 rounded-lg border border-slate-200 text-slate-900 break-all select-all font-semibold">
                      https://smartpyramids.com/api/public/lab-webhook
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy('https://smartpyramids.com/api/public/lab-webhook', 'Lab Webhook URL')}
                      className="p-2 bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 rounded-lg transition-colors cursor-pointer"
                      title="Copy URL"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Payload Specification Schema */}
                <div className="p-3 bg-slate-900 rounded-xl text-slate-200 font-mono text-[11px] space-y-1.5">
                  <div className="flex items-center justify-between text-slate-400 text-[10px] border-b border-slate-800 pb-1">
                    <span>Payload Structure</span>
                    <span>Headers: x-lab-secret & Content-Type: application/json</span>
                  </div>
                  <pre className="text-emerald-400 overflow-x-auto text-[11px] leading-relaxed">
{`{
  "event": "New Sample",          // Event Name
  "title": "Sample #245",         // Event Title
  "details": "optional",          // Event Details (optional)
  "priority": "high",             // low | normal | high (high displays 🚨 in Telegram)
  "link": "https://..."           // optional: displays "Open in Lab App" button
}`}
                  </pre>
                  <p className="text-slate-400 text-[10px] pt-1">
                    💡 The <b>priority</b> value can be <code>low</code>, <code>normal</code>, or <code>high</code> (high is flagged with 🚨 in Telegram). The <b>details</b> and <b>link</b> fields are optional; including <b>link</b> generates an interactive button.
                  </p>
                </div>
              </div>

              {/* Secret Key Input & Save in this tab too */}
              <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3">
                <label className="block text-xs font-bold text-slate-800">
                  Lab Webhook Secret Key (x-lab-secret):
                </label>
                <div className="relative">
                  <input
                    type={showLabSecret ? 'text' : 'password'}
                    value={labWebhookSecret}
                    onChange={(e) => setLabWebhookSecret(e.target.value)}
                    placeholder="Place x-lab-secret key here for permanent storage..."
                    className="w-full text-xs p-3 pl-9 pr-10 rounded-xl border border-slate-200 bg-slate-50/50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 font-mono"
                  />
                  <Key className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
                  <button
                    type="button"
                    onClick={() => setShowLabSecret(!showLabSecret)}
                    className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 p-0.5 rounded cursor-pointer"
                  >
                    {showLabSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-slate-500">
                    {lastLabEventSentAt 
                      ? `Last dispatched: ${lastLabEventTitle || ''} (${new Date(lastLabEventSentAt).toLocaleTimeString()})`
                      : 'No events dispatched yet'}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSaveConfig(false)}
                    disabled={saving}
                    className="px-4 py-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-all shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : 'Save Secret to Firestore'}
                  </button>
                </div>
              </div>

              {/* Live Test Event Dispatcher */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Zap className="w-4 h-4 text-amber-500" />
                    <h4 className="text-xs font-bold text-slate-900">
                      Live Event Dispatch Test
                    </h4>
                  </div>
                  <span className="text-[11px] text-slate-500 font-mono">POST /api/lab-webhook/dispatch</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Event (event):</label>
                    <input
                      type="text"
                      value={testSampleForm.event}
                      onChange={(e) => setTestSampleForm({ ...testSampleForm, event: e.target.value })}
                      className="w-full p-2.5 rounded-xl border border-slate-200 bg-white font-medium"
                      placeholder="New Sample"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Title (title):</label>
                    <input
                      type="text"
                      value={testSampleForm.title}
                      onChange={(e) => setTestSampleForm({ ...testSampleForm, title: e.target.value })}
                      className="w-full p-2.5 rounded-xl border border-slate-200 bg-white font-medium"
                      placeholder="Sample #245"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Priority (priority):</label>
                    <select
                      value={testSampleForm.priority}
                      onChange={(e) => setTestSampleForm({ ...testSampleForm, priority: e.target.value as any })}
                      className="w-full p-2.5 rounded-xl border border-slate-200 bg-white font-medium"
                    >
                      <option value="high">🚨 High (Critical - shows 🚨 in Telegram)</option>
                      <option value="normal">Normal (Standard)</option>
                      <option value="low">Low (Background)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Link (link - optional):</label>
                    <input
                      type="text"
                      value={testSampleForm.link}
                      onChange={(e) => setTestSampleForm({ ...testSampleForm, link: e.target.value })}
                      className="w-full p-2.5 rounded-xl border border-slate-200 bg-white font-mono text-[11px]"
                      placeholder="https://..."
                    />
                  </div>

                  <div className="col-span-1 sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Details (details - optional):</label>
                    <input
                      type="text"
                      value={testSampleForm.details}
                      onChange={(e) => setTestSampleForm({ ...testSampleForm, details: e.target.value })}
                      className="w-full p-2.5 rounded-xl border border-slate-200 bg-white font-medium"
                      placeholder="Testing sensors and electronic circuits in lab"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleTestLabWebhook}
                    disabled={testingLabWebhook || (!labWebhookSecret && !hasLabWebhookSecret)}
                    className="px-5 py-2.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-all shadow-md flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Send className={`w-3.5 h-3.5 ${testingLabWebhook ? 'animate-spin' : ''}`} />
                    <span>🚀 Send Live Test Request to Lab Webhook Now</span>
                  </button>

                  <button
                    type="button"
                    onClick={fetchLabLogs}
                    disabled={loadingLabLogs}
                    className="px-3.5 py-2.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingLabLogs ? 'animate-spin' : ''}`} />
                    <span>Refresh Feed</span>
                  </button>
                </div>

                {/* Test Result Indicator */}
                {testResult && (
                  <div className={`p-3.5 rounded-xl border font-mono text-xs ${
                    testResult.ok 
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900' 
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}>
                    <div className="flex items-center gap-2 font-bold mb-1">
                      {testResult.ok ? <CheckCircle className="w-4 h-4 text-emerald-600" /> : <AlertCircle className="w-4 h-4 text-rose-600" />}
                      <span>{testResult.ok ? 'Dispatch Success (HTTP ' + testResult.status + ')' : 'Dispatch Failed (HTTP ' + (testResult.status || 'Error') + ')'}</span>
                    </div>
                    <pre className="text-[11px] overflow-x-auto bg-white/70 p-2 rounded-lg border border-slate-200 mt-1">
                      {JSON.stringify(testResult.data || testResult.error, null, 2)}
                    </pre>
                  </div>
                )}
              </div>

              {/* Dispatched Events Audit Trail */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-900">Recent Dispatched Events Feed</h4>
                  <span className="text-[11px] text-slate-500 font-medium">{labLogs.length} events logged</span>
                </div>

                {labLogs.length === 0 ? (
                  <div className="p-6 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-xs text-slate-500">
                    <FlaskConical className="w-6 h-6 text-slate-300 mx-auto mb-1.5" />
                    <p className="font-semibold text-slate-700">No lab events dispatched yet</p>
                    <p className="text-[11px] mt-0.5">Click "Send Live Test Request" above to verify connection and Telegram alerts.</p>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                    {labLogs.map((log, idx) => (
                      <div 
                        key={log.id || idx}
                        className="p-3 rounded-xl border border-slate-200 bg-white flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className={`px-2 py-0.5 text-[10px] font-bold rounded-md ${
                              log.priority === 'high'
                                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                : 'bg-blue-50 text-blue-700 border border-blue-200'
                            }`}>
                              {log.priority === 'high' ? '🚨 HIGH' : log.priority?.toUpperCase()}
                            </span>
                            <span className="font-bold text-slate-900">{log.event}</span>
                            <span className="text-slate-600 font-semibold">• {log.title}</span>
                          </div>
                          {log.details && (
                            <p className="text-slate-500 text-[11px]">{log.details}</p>
                          )}
                        </div>

                        <div className="text-right shrink-0">
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            log.status === 'delivered' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                          }`}>
                            {log.statusCode ? `HTTP ${log.statusCode}` : log.status}
                          </span>
                          <span className="block text-[10px] text-slate-400 mt-1">
                            {new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Read-Only Reporting API Card for External AI / Dashboards */}
              <div className="p-4 rounded-2xl bg-slate-900 text-slate-100 space-y-3 border border-slate-800">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 font-mono">GET</span>
                    <span className="text-xs font-bold text-white">Read-Only Reporting API</span>
                  </div>
                  <span className="text-[10px] text-slate-400 font-mono">JSON Endpoint</span>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">
                  Protected endpoint ready for external dashboards and AI assistants to query comprehensive metrics without browser cookies:
                </p>

                <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800 font-mono text-[11px] space-y-1">
                  <div className="flex items-center justify-between text-slate-400 text-[10px]">
                    <span>Endpoint URL</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(`${window.location.origin}/api/reports/summary`, 'Endpoint URL')}
                      className="text-sky-400 hover:text-sky-300 flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" /> Copy URL
                    </button>
                  </div>
                  <div className="text-sky-300 font-bold break-all select-all">
                    {window.location.origin}/api/reports/summary
                  </div>
                </div>

                <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800 font-mono text-[11px] space-y-1">
                  <div className="flex items-center justify-between text-slate-400 text-[10px]">
                    <span>Required Auth Header</span>
                    <span>x-api-key OR x-lab-secret</span>
                  </div>
                  <div className="text-emerald-400 font-bold select-all">
                    x-api-key: {labWebhookSecret || 'SPX_SECRET_KEY'}
                  </div>
                </div>

                <div className="pt-1 flex items-center justify-between flex-wrap gap-2">
                  <span className="text-[11px] text-slate-400">
                    💡 Also supports query parameter: <code className="text-amber-300">?apiKey=...</code>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(
                      `curl -H "x-api-key: ${labWebhookSecret || 'YOUR_SECRET'}" ${window.location.origin}/api/reports/summary`,
                      'cURL Command'
                    )}
                    className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy cURL Command</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB: DIRECT FIRESTORE REPORTING & AI AGENT INTEGRATION */}
          {activeTab === 'reporting' && (
            <div className="space-y-6">
              {/* Header Banner */}
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-emerald-600/20">
                    <Database className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-slate-900">Direct Firestore Connection (No Proxy)</h4>
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                      This endpoint connects directly to official Google Cloud Firestore without going through preview proxies. Available for external server callers and AI assistants 24/7.
                    </p>
                  </div>
                </div>
                <div className="shrink-0">
                  <span className="px-2.5 py-1 text-xs font-bold rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1">
                    <CheckCircle className="w-3.5 h-3.5" />
                    <span>Available 24/7</span>
                  </span>
                </div>
              </div>

              {/* Status and Action Controls */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-2xs">
                  <div className="text-[11px] font-semibold text-slate-500">Google Cloud Project</div>
                  <div className="text-xs font-bold text-slate-900 mt-1 font-mono">{REPORTING_PROJECT_ID}</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">Project ID</div>
                </div>

                <div className="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-2xs">
                  <div className="text-[11px] font-semibold text-slate-500">Firestore Database ID</div>
                  <div className="text-xs font-bold text-emerald-700 mt-1 font-mono break-all">{REPORTING_DATABASE_ID}</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">Database ID</div>
                </div>

                <div className="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-2xs flex flex-col justify-between">
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">Document Path</div>
                    <div className="text-xs font-bold text-indigo-700 mt-1 font-mono">reporting/summary</div>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    {lastReportingSyncedAt ? `Last Sync: ${lastReportingSyncedAt}` : 'Updated automatically on each event'}
                  </div>
                </div>
              </div>

              {/* Manual Force Sync Button */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-emerald-600" />
                    <span>Automated Sync & Reporting Document</span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    The system calculates sample counts, inventory metrics, and alerts, syncing them to Firestore. Force instant synchronization now.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleSyncReportingNow}
                  disabled={syncingReporting}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-sm shrink-0 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingReporting ? 'animate-spin' : ''}`} />
                  <span>{syncingReporting ? 'Syncing...' : 'Sync & Update Now'}</span>
                </button>
              </div>

              {/* Code Snippets Section */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <Code className="w-4 h-4 text-slate-600" />
                    <span>External Caller Code Snippets</span>
                  </div>

                  {/* Language switch */}
                  <div className="flex items-center bg-slate-100 p-0.5 rounded-lg text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setSelectedCodeTab('curl')}
                      className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                        selectedCodeTab === 'curl' ? 'bg-white text-slate-900 shadow-2xs font-bold' : 'text-slate-500 hover:text-slate-900'
                      }`}
                    >
                      cURL
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedCodeTab('python')}
                      className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                        selectedCodeTab === 'python' ? 'bg-white text-slate-900 shadow-2xs font-bold' : 'text-slate-500 hover:text-slate-900'
                      }`}
                    >
                      Python
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedCodeTab('node')}
                      className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                        selectedCodeTab === 'node' ? 'bg-white text-slate-900 shadow-2xs font-bold' : 'text-slate-500 hover:text-slate-900'
                      }`}
                    >
                      Node.js
                    </button>
                  </div>
                </div>

                {/* Snippet box */}
                <div className="rounded-2xl bg-slate-950 p-4 border border-slate-800 text-left font-mono text-xs text-slate-200 overflow-x-auto shadow-inner relative" dir="ltr">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-800 text-[10px] text-slate-400">
                    <span className="flex items-center gap-1 text-emerald-400 font-semibold">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                      Direct Google Cloud Firestore Endpoint
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const snippet = selectedCodeTab === 'curl' 
                          ? `curl -X GET "${REPORTING_REST_ENDPOINT}"`
                          : selectedCodeTab === 'python'
                          ? `import requests\n\n# Direct query to Google Cloud Firestore (No Preview Cookies Needed)\nurl = "${REPORTING_REST_ENDPOINT}"\nresponse = requests.get(url)\ndata = response.json()\nprint("Status Code:", response.status_code)\nprint("Summary Fields:", data.get("fields", {}))`
                          : `// Direct fetch to Google Cloud Firestore REST API\nconst url = "${REPORTING_REST_ENDPOINT}";\nconst res = await fetch(url);\nconst json = await res.json();\nconsole.log(json.fields);`;
                        handleCopy(snippet, selectedCodeTab.toUpperCase() + ' Snippet');
                      }}
                      className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md transition-all flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </button>
                  </div>

                  {selectedCodeTab === 'curl' && (
                    <pre className="text-emerald-400 whitespace-pre-wrap break-all select-all">
{`curl -X GET "${REPORTING_REST_ENDPOINT}"`}
                    </pre>
                  )}

                  {selectedCodeTab === 'python' && (
                    <pre className="text-sky-300 whitespace-pre-wrap select-all">
{`import requests

url = "${REPORTING_REST_ENDPOINT}"
res = requests.get(url)
data = res.json()
fields = data.get("fields", {})

# 1. Overview & Last Sync
print("Updated At:", fields.get("updatedAt", {}).get("stringValue"))

# 2. Daily Engineering Reports (dailyReportsList)
# Contains: [ { id, engineer, date, summary, hours, blockers } ]
reports = fields.get("dailyReportsList", {}).get("arrayValue", {}).get("values", [])
print(f"Total Daily Reports Loaded: {len(reports)}")

# 3. Lab Tasks (tasksList)
# Contains: [ { id, title, assignedTo, status, priority, completedAt } ]
tasks = fields.get("tasksList", {}).get("arrayValue", {}).get("values", [])
print(f"Total Tasks Loaded: {len(tasks)}")

# 4. Completed Tasks Summary (completedTasksSummary)
done = fields.get("completedTasksSummary", {}).get("arrayValue", {}).get("values", [])
print(f"Completed Tasks: {len(done)}")`}
                    </pre>
                  )}

                  {selectedCodeTab === 'node' && (
                    <pre className="text-amber-300 whitespace-pre-wrap select-all">
{`// Direct fetch from Node.js (v18+) without cookies
const url = "${REPORTING_REST_ENDPOINT}";
const res = await fetch(url);
const doc = await res.json();
const fields = doc.fields || {};

console.log("Daily Reports:", fields.dailyReportsList?.arrayValue?.values?.length || 0);
console.log("Tasks:", fields.tasksList?.arrayValue?.values?.length || 0);
console.log("Completed Tasks:", fields.completedTasksSummary?.arrayValue?.values?.length || 0);`}
                    </pre>
                  )}
                </div>
              </div>

              {/* Live Preview Box */}
              {reportingDocPreview && (
                <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                    <span className="flex items-center gap-1.5">
                      <CheckCircle className="w-4 h-4 text-emerald-600" />
                      <span>Live Document Preview from Firestore</span>
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono">
                      {reportingDocPreview.updateTime ? `UpdateTime: ${reportingDocPreview.updateTime}` : ''}
                    </span>
                  </div>

                  <div className="max-h-48 overflow-y-auto rounded-xl bg-slate-900 p-3 text-left font-mono text-[11px] text-emerald-400" dir="ltr">
                    <pre>{JSON.stringify(reportingDocPreview.fields, null, 2)}</pre>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: AUTOMATED WEBHOOK */}
          {activeTab === 'webhook' && (
            <div className="space-y-6">
              <div className="p-4 rounded-2xl bg-sky-50 border border-sky-200 flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#229ED9] text-white flex items-center justify-center shrink-0">
                    <Zap className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-slate-900">Automated Telegram Webhook Engine</h4>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Enables real-time bidirectional communication. Commands sent to the bot (e.g. <code>/tasks</code>, <code>/approve</code>) are processed with sub-second response times.
                    </p>
                  </div>
                </div>
                <div className="shrink-0">
                  <span className={`px-2.5 py-1 text-xs font-bold rounded-lg ${
                    webhookActive 
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' 
                      : 'bg-amber-100 text-amber-800 border border-amber-300'
                  }`}>
                    {webhookActive ? '● Webhook Active' : '○ Webhook Pending'}
                  </span>
                </div>
              </div>

              {/* Webhook Endpoint Card */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <label className="block text-xs font-semibold text-slate-700">
                  App Webhook Receiver Endpoint:
                </label>
                <div className="flex items-center gap-2">
                  <div className="flex-1 text-xs font-mono bg-white p-2.5 rounded-xl border border-slate-200 overflow-x-auto text-slate-800">
                    {webhookUrl || `${window.location.origin}/api/telegram/webhook`}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(webhookUrl || `${window.location.origin}/api/telegram/webhook`, 'Webhook URL')}
                    className="p-2.5 bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 rounded-xl transition-colors cursor-pointer"
                    title="Copy Webhook URL"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-2 pt-2 flex-wrap">
                  <button
                    type="button"
                    onClick={handleRegisterWebhook}
                    disabled={registeringWebhook}
                    className="px-4 py-2 text-xs font-bold text-white bg-[#229ED9] hover:bg-[#1f8fc4] rounded-xl transition-all flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${registeringWebhook ? 'animate-spin' : ''}`} />
                    <span>Auto-Register Webhook with Telegram</span>
                  </button>

                  <button
                    type="button"
                    onClick={fetchWebhookInfo}
                    disabled={loadingWebhookInfo}
                    className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl transition-all flex items-center gap-1.5 shadow-2xs cursor-pointer"
                  >
                    <Activity className={`w-3.5 h-3.5 ${loadingWebhookInfo ? 'animate-spin' : ''}`} />
                    <span>Inspect Webhook Health</span>
                  </button>

                  {webhookActive && (
                    <button
                      type="button"
                      onClick={handleDeleteWebhook}
                      className="px-3 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                    >
                      Delete Webhook
                    </button>
                  )}
                </div>
              </div>

              {/* Live Webhook Info Details */}
              {webhookInfo && (
                <div className="p-4 rounded-2xl bg-slate-900 text-slate-100 font-mono text-xs space-y-2">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2 text-slate-400 text-[11px]">
                    <span>Telegram getWebhookInfo Status</span>
                    <span>Live Telemetry</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                    <p><span className="text-slate-400">Registered URL:</span> <span className="text-sky-300 break-all">{webhookInfo.url || 'None'}</span></p>
                    <p><span className="text-slate-400">Custom Certificate:</span> <span className="text-white">{webhookInfo.has_custom_certificate ? 'Yes' : 'No'}</span></p>
                    <p><span className="text-slate-400">Pending Updates Queue:</span> <span className={webhookInfo.pending_update_count > 0 ? 'text-amber-400' : 'text-emerald-400'}>{webhookInfo.pending_update_count}</span></p>
                    <p><span className="text-slate-400">Max Connections:</span> <span className="text-white">{webhookInfo.max_connections || 40}</span></p>
                    {webhookInfo.last_error_message && (
                      <p className="col-span-2 text-rose-400">
                        <span className="text-slate-400">Last Telegram Error:</span> {webhookInfo.last_error_message}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: COMMAND CHEATSHEET */}
          {activeTab === 'commands' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
                <p className="font-bold text-slate-900">Interactive Bot Command Reference</p>
                <p className="text-slate-500 text-[11px] mt-0.5">
                  Send any of the following commands in private chat or your channel to manage sprints, tasks, and reports:
                </p>
              </div>

              <div className="space-y-3">
                {/* Core Commands */}
                <div className="p-3.5 rounded-2xl border border-slate-200 bg-white hover:border-[#229ED9]/50 transition-all space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-sky-100 text-[#229ED9] font-mono text-xs font-bold">/help</span>
                      <span className="text-xs font-bold text-slate-800">Quick Guide & Interactive Menu</span>
                    </div>
                    <button
                      onClick={() => handleCopy('/help', '/help command')}
                      className="text-xs text-[#229ED9] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" /> Copy
                    </button>
                  </div>
                  <p className="text-xs text-slate-600">
                    Displays bot welcome card with interactive inline buttons for tasks, reports, AI briefs, and sprint velocity.
                  </p>
                </div>

                {/* Task Operations */}
                <div className="p-3.5 rounded-2xl border border-slate-200 bg-white hover:border-[#229ED9]/50 transition-all space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-sky-100 text-[#229ED9] font-mono text-xs font-bold">/tasks</span>
                      <span className="text-xs font-bold text-slate-800">Active Sprint Deliverables</span>
                    </div>
                    <button
                      onClick={() => handleCopy('/tasks', '/tasks command')}
                      className="text-xs text-[#229ED9] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" /> Copy
                    </button>
                  </div>
                  <p className="text-xs text-slate-600">
                    Lists upcoming sprint tasks with priorities and assignees. Use <code>/tasks overdue</code> to filter critical bottlenecks.
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl border border-slate-200 bg-white hover:border-[#229ED9]/50 transition-all space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-mono text-xs font-bold">/addtask &lt;title&gt; | &lt;assignee&gt; | &lt;priority&gt;</span>
                      <span className="text-xs font-bold text-slate-800">Direct Backlog Creation</span>
                    </div>
                    <button
                      onClick={() => handleCopy('/addtask Gateway PCB testing | Ahmed | High | 2026-10-15', 'sample addtask')}
                      className="text-xs text-[#229ED9] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" /> Sample
                    </button>
                  </div>
                  <p className="text-xs text-slate-600">
                    Instantly creates a new task in Firestore and broadcasts update to the engineering team.
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl border border-slate-200 bg-white hover:border-[#229ED9]/50 transition-all space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-mono text-xs font-bold">/done &lt;id&gt;</span>
                      <span className="text-xs font-bold text-slate-800">Mark Task Complete</span>
                    </div>
                    <button
                      onClick={() => handleCopy('/done ', '/done command')}
                      className="text-xs text-[#229ED9] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" /> Copy
                    </button>
                  </div>
                  <p className="text-xs text-slate-600">
                    Marks task as Completed in Firestore with completion timestamp and user attribution.
                  </p>
                </div>

                {/* Report Governance */}
                <div className="p-3.5 rounded-2xl border border-slate-200 bg-white hover:border-[#229ED9]/50 transition-all space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 font-mono text-xs font-bold">/reports</span>
                      <span className="text-xs font-bold text-slate-800">Engineering Submission Status</span>
                    </div>
                    <button
                      onClick={() => handleCopy('/reports', '/reports command')}
                      className="text-xs text-[#229ED9] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" /> Copy
                    </button>
                  </div>
                  <p className="text-xs text-slate-600">
                    Displays today's submitted engineering logs, hours, ratings, and identifies who is yet to submit. Includes inline approval buttons.
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl border border-slate-200 bg-white hover:border-[#229ED9]/50 transition-all space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-mono text-xs font-bold">/approve &lt;id&gt;</span>
                      <span className="text-xs font-bold text-slate-800">One-Tap Manager Approval</span>
                    </div>
                    <button
                      onClick={() => handleCopy('/approve ', '/approve command')}
                      className="text-xs text-[#229ED9] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" /> Copy
                    </button>
                  </div>
                  <p className="text-xs text-slate-600">
                    Officially marks the daily log as Approved in Firestore with management signature.
                  </p>
                </div>

                {/* Executive Intelligence */}
                <div className="p-3.5 rounded-2xl border border-slate-200 bg-white hover:border-[#229ED9]/50 transition-all space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-purple-100 text-purple-800 font-mono text-xs font-bold">/summary</span>
                      <span className="text-xs font-bold text-slate-800">Gemini 2.5 Flash Executive Brief</span>
                    </div>
                    <button
                      onClick={() => handleCopy('/summary', '/summary command')}
                      className="text-xs text-[#229ED9] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" /> Copy
                    </button>
                  </div>
                  <p className="text-xs text-slate-600">
                    Calls Gemini 2.5 Flash on-demand to summarize sprint deliverables and analyze blockers in 3 bullets.
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl border border-slate-200 bg-white hover:border-[#229ED9]/50 transition-all space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 font-mono text-xs font-bold">/stats</span>
                      <span className="text-xs font-bold text-slate-800">Live Sprint KPIs</span>
                    </div>
                    <button
                      onClick={() => handleCopy('/stats', '/stats command')}
                      className="text-xs text-[#229ED9] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" /> Copy
                    </button>
                  </div>
                  <p className="text-xs text-slate-600">
                    Computes completion %, total hours logged, overdue counts, and active deliverables.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: ACTIVITY AUDIT FEED */}
          {activeTab === 'audit' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-slate-900">Recent Telegram Command Executions</h4>
                  <p className="text-[11px] text-slate-500">Audit trail of commands and webhook actions executed via Telegram</p>
                </div>
                <button
                  type="button"
                  onClick={fetchAuditLogs}
                  disabled={loadingLogs}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingLogs ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {auditLogs.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-xs text-slate-500">
                  <Terminal className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                  <p className="font-semibold text-slate-700">No Telegram actions recorded yet</p>
                  <p className="text-[11px] mt-1">Send <code>/help</code> or <code>/tasks</code> to your bot to trigger live activity logs.</p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                  {auditLogs.map((log, idx) => (
                    <div 
                      key={log.id || idx}
                      className="p-3 rounded-2xl border border-slate-200 bg-white flex items-start justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 text-[10px] font-bold rounded-md ${
                            log.status === 'success' 
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' 
                              : log.status === 'warning'
                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                          }`}>
                            {log.action}
                          </span>
                          <span className="font-semibold text-slate-900">{log.user}</span>
                          {log.command && (
                            <code className="text-[10px] px-1 py-0.5 bg-slate-100 text-[#229ED9] rounded font-mono">
                              {log.command}
                            </code>
                          )}
                        </div>
                        <p className="text-slate-600 text-[11px] font-mono break-all">{log.details}</p>
                      </div>

                      <span className="text-[10px] text-slate-400 whitespace-nowrap shrink-0">
                        {new Date(log.timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-100 bg-slate-50/80">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors cursor-pointer"
          >
            Close
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleSaveConfig(true)}
              disabled={saving}
              className="px-5 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-all shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {saving ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving to Firestore...</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Save Settings & x-lab-secret</span>
                </>
              )}
            </button>
          </div>
        </div>
      </motion.div>
    </ModalShell>
  );
}
