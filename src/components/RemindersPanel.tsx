import React, { useState, useEffect } from 'react';
import { collection, query, onSnapshot, orderBy, limit, addDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { Reminder, User } from '../types';
import { 
  Bell, 
  Clock, 
  Send, 
  Users, 
  Globe, 
  Sparkles, 
  CheckCircle2, 
  AlertCircle, 
  Calendar, 
  Radio, 
  Smartphone, 
  RefreshCw,
  SlidersHorizontal,
  ShieldAlert,
  ArrowRight,
  Mail,
  Key,
  ShieldCheck,
  X
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import toast from 'react-hot-toast';
import { TIMEZONE_OPTIONS as COMMON_TIMEZONES } from '../constants/timezones';
import { ModalShell } from './ui/ModalShell';

interface RemindersPanelProps {
  users: any[];
  onTriggerPushSubscription?: () => void;
  isPushSubscribed?: boolean;
}

export default function RemindersPanel({ users, onTriggerPushSubscription, isPushSubscribed }: RemindersPanelProps) {
  const { profile, isAdmin } = useAuth();

  // Reminder form state
  const [title, setTitle] = useState('⏰ 9:00 PM Evening Check-In & Daily Report Reminder');
  const [message, setMessage] = useState('It is 9:00 PM. Please ensure your daily engineering progress report, task updates, and blockers are logged in the portal.');
  const [targetRole, setTargetRole] = useState<string>('all');
  const [priority, setPriority] = useState<'Normal' | 'High' | 'Urgent'>('High');
  const [selectedTimezone, setSelectedTimezone] = useState<string>('Africa/Cairo');
  const [isSending, setIsSending] = useState(false);
  const [lastDispatchResult, setLastDispatchResult] = useState<any | null>(null);

  // Broadcast History
  const [remindersHistory, setRemindersHistory] = useState<Reminder[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);

  // SMTP Diagnostics State
  const [smtpStatus, setSmtpStatus] = useState<any>(null);
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [smtpError, setSmtpError] = useState<string | null>(null);
  const [showSmtpConfigModal, setShowSmtpConfigModal] = useState(false);
  const [smtpHost, setSmtpHost] = useState('smtp.hostinger.com');
  const [smtpPort, setSmtpPort] = useState('465');
  const [smtpUser, setSmtpUser] = useState('info@smartpyramids.com');
  const [smtpPass, setSmtpPass] = useState('');
  const [isSavingSmtp, setIsSavingSmtp] = useState(false);

  // Live countdown state
  const [timeUntilNinePm, setTimeUntilNinePm] = useState<{ hours: number; minutes: number; seconds: number; isPassed: boolean }>({
    hours: 0,
    minutes: 0,
    seconds: 0,
    isPassed: false,
  });
  const [currentLocalTime, setCurrentLocalTime] = useState<string>('');

  // Preset templates
  const presets = [
    {
      label: 'Daily 9 PM Report Due',
      title: '⏰ 9:00 PM Evening Check-In & Daily Report Reminder',
      message: 'It is 9:00 PM. Please make sure your daily progress report, tasks updates, and blockers are submitted in the Reports Hub.',
      priority: 'High' as const,
    },
    {
      label: 'Sprint Review & Standup',
      title: '📋 9:00 PM Sprint Wrap-up & Tomorrow Standup Prep',
      message: 'Evening milestone review: verify that all completed sprint deliverables and pull requests are updated before tomorrow morning.',
      priority: 'Normal' as const,
    },
    {
      label: 'Hardware Lab Safety',
      title: '🔬 9:00 PM Lab Shift Wrap-Up & Instrument Power-Down',
      message: 'Notice to hardware engineers: ensure all prototype soldering benches, laser cutters, and 3D print runs are monitored or safely powered down.',
      priority: 'Urgent' as const,
      role: 'hardware',
    },
    {
      label: 'Faceplate Design Review',
      title: '🎨 9:00 PM Faceplate Artwork & CMF Sync',
      message: 'Design sync: please ensure vector artwork for Smart Switch capacitive faceplates and laser etching stencils are committed.',
      priority: 'Normal' as const,
      role: 'designer',
    },
  ];

  // Calculate live countdown to next 9:00 PM in the chosen timezone
  useEffect(() => {
    const updateCountdown = () => {
      const now = new Date();
      setCurrentLocalTime(now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));

      // Target 9 PM (21:00) today
      const target = new Date();
      target.setHours(21, 0, 0, 0);

      let diff = target.getTime() - now.getTime();
      let isPassed = false;

      if (diff <= 0) {
        // If 9 PM today has already passed, next 9 PM is tomorrow
        isPassed = true;
        const tomorrowTarget = new Date(target);
        tomorrowTarget.setDate(tomorrowTarget.getDate() + 1);
        diff = tomorrowTarget.getTime() - now.getTime();
      }

      const totalSeconds = Math.max(0, Math.floor(diff / 1000));
      const hours = Math.floor(totalSeconds / 3600);
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      const seconds = totalSeconds % 60;

      setTimeUntilNinePm({ hours, minutes, seconds, isPassed });
    };

    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);
    return () => clearInterval(interval);
  }, [selectedTimezone]);

  // Subscribe to reminders history
  useEffect(() => {
    const qReminders = query(
      collection(db, 'reminders'),
      orderBy('createdAt', 'desc'),
      limit(20)
    );

    const unsubscribe = onSnapshot(
      qReminders,
      (snapshot) => {
        const list: Reminder[] = snapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data(),
        } as Reminder));
        setRemindersHistory(list);
        setLoadingHistory(false);
      },
      (error) => {
        // Fallback to fetch REST if snapshot fails
        console.warn('Reminders snapshot listener paused, falling back to REST:', error);
        fetch('/api/reminders/history')
          .then((r) => r.json())
          .then((data) => {
            if (data.success && Array.isArray(data.reminders)) {
              setRemindersHistory(data.reminders);
            }
          })
          .catch(() => {})
          .finally(() => setLoadingHistory(false));
      }
    );

    // Check SMTP status
    fetch('/api/smtp/status')
      .then((r) => r.json())
      .then((data) => {
        setSmtpStatus(data);
        if (data.host) setSmtpHost(data.host);
        if (data.port) setSmtpPort(String(data.port));
        if (data.user) setSmtpUser(data.user);
      })
      .catch(() => {});

    return () => unsubscribe();
  }, []);

  const handleTestSmtp = async () => {
    setTestingSmtp(true);
    setSmtpError(null);
    try {
      const res = await fetch('/api/test-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toEmail: profile?.email || 'info@smartpyramids.com' })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(
          data.simulated
            ? 'SMTP is simulated in development: handled cleanly!'
            : 'SMTP Connection Verified! Test email dispatched successfully.'
        );
        setSmtpError(null);
      } else {
        const msg = data.error || 'Failed to authenticate with SMTP server.';
        setSmtpError(msg);
        toast.error(msg, { duration: 7000 });
      }
    } catch (err: any) {
      setSmtpError(err.message);
      toast.error('Network error testing SMTP');
    } finally {
      setTestingSmtp(false);
    }
  };

  const handleSaveSmtp = async () => {
    setIsSavingSmtp(true);
    try {
      const res = await fetch('/api/smtp/configure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: smtpHost,
          port: Number(smtpPort),
          user: smtpUser,
          pass: smtpPass
        })
      });
      if (res.ok) {
        toast.success('SMTP configuration saved successfully!');
        setShowSmtpConfigModal(false);
        setSmtpPass('');
        fetch('/api/smtp/status').then((r) => r.json()).then(setSmtpStatus).catch(() => {});
      } else {
        toast.error('Failed to save SMTP configuration');
      }
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setIsSavingSmtp(false);
    }
  };

  // Send Reminder Handler
  const handleSendReminder = async () => {
    if (!title.trim() || !message.trim()) {
      toast.error('Please specify both a title and a message for the reminder.');
      return;
    }

    try {
      setIsSending(true);

      const payload = {
        title: title.trim(),
        message: message.trim(),
        targetRole,
        priority,
        targetTimezone: selectedTimezone,
        triggeredBy: profile?.uid || 'admin',
        triggeredByName: profile?.name || 'Administrator',
      };

      const res = await fetch('/api/reminders/send-9pm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to dispatch reminder');
      }

      const data = await res.json();
      setLastDispatchResult(data);

      toast.success(
        `Successfully sent 9 PM reminder to ${data.recipientsCount || 'all'} member(s)!` +
        (data.pushSentCount ? ` (${data.pushSentCount} push notifications)` : '')
      );

      // Play audio feedback
      try {
        const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(440, ctx.currentTime + 0.3);
        gain.gain.setValueAtTime(0.2, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.3);
      } catch {}

    } catch (err: any) {
      console.error('Error dispatching 9 PM reminder:', err);
      toast.error(`Error sending reminder: ${err.message}`);
    } finally {
      setIsSending(false);
    }
  };

  const targetedMembers = users.filter((u) => {
    if (targetRole === 'all') return true;
    return u.role === targetRole;
  });

  return (
    <div className="space-y-6">
      {/* Top Countdown & Status Banner */}
      <div className="bg-slate-900 text-white rounded-3xl p-6 sm:p-8 shadow-sm border border-slate-800 relative overflow-hidden">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-400">
              <Clock className="w-4 h-4 text-emerald-400" />
              <span>Automated Daily 9:00 PM Trigger</span>
              <span className="text-slate-500">·</span>
              <span className="text-slate-300">Active Cron & In-App Alerts</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white font-display">
              Send 9 PM Reminder to All Members
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 font-medium">
              Broadcasts synchronous push alerts, in-app notification center entries, and optional email dispatches to ensure all engineers submit daily logs.
            </p>
          </div>

          {/* Countdown Clock Display */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 bg-slate-800/80 border border-slate-700/80 rounded-2xl p-4.5 shrink-0">
            <div className="space-y-1">
              <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Next 9:00 PM In
              </p>
              <div className="flex items-baseline gap-2 font-mono tabular-nums text-2xl sm:text-3xl font-black text-white">
                <span>{String(timeUntilNinePm.hours).padStart(2, '0')}</span>
                <span className="text-slate-500 text-xl">:</span>
                <span>{String(timeUntilNinePm.minutes).padStart(2, '0')}</span>
                <span className="text-slate-500 text-xl">:</span>
                <span className="text-emerald-400">{String(timeUntilNinePm.seconds).padStart(2, '0')}</span>
              </div>
            </div>

            <div className="h-8 w-px bg-slate-700 hidden sm:block" />

            <div className="space-y-1 text-xs">
              <div className="text-slate-400">
                Current Time: <span className="text-white font-mono font-bold tabular-nums">{currentLocalTime}</span>
              </div>
              <div className="text-slate-400">
                Timezone: <span className="text-slate-200 font-medium">{selectedTimezone.replace('_', ' ')}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Grid: Reminder Composer + Quick Presets */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column (2 Cols): Broadcast Form */}
        <div className="lg:col-span-2 bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-7 shadow-sm space-y-6">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Bell className="w-4 h-4 text-indigo-600" />
                Reminder Message & Target Audience
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Configure content and dispatch to all members instantly or review scheduled triggers.
              </p>
            </div>

            {isAdmin && (
              <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-100 px-2.5 py-1 rounded-xl">
                Admin Controls
              </span>
            )}
          </div>

          {/* Quick Preset Buttons */}
          <div className="space-y-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider block">
              Quick Presets
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {presets.map((preset, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setTitle(preset.title);
                    setMessage(preset.message);
                    setPriority(preset.priority);
                    if (preset.role) setTargetRole(preset.role);
                  }}
                  className="text-left p-3 rounded-2xl border border-slate-200/80 hover:border-indigo-300 hover:bg-indigo-50/40 transition-all cursor-pointer group"
                >
                  <p className="text-xs font-extrabold text-slate-800 group-hover:text-indigo-900 flex items-center justify-between">
                    <span>{preset.label}</span>
                    <ArrowRight className="w-3 h-3 text-slate-400 group-hover:text-indigo-600 transition-transform group-hover:translate-x-0.5" />
                  </p>
                  <p className="text-[11px] text-slate-500 truncate mt-1">
                    {preset.message}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {/* Form Fields */}
          <div className="space-y-4">
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                Reminder Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. ⏰ 9:00 PM Evening Check-In & Daily Report Reminder"
                className="w-full px-4 py-2.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                Notification Message Body
              </label>
              <textarea
                rows={3}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Write the message that will appear in in-app notifications and browser alerts..."
                className="w-full px-4 py-2.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Target Member Role
                </label>
                <select
                  value={targetRole}
                  onChange={(e) => setTargetRole(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 cursor-pointer"
                >
                  <option value="all">All Members ({users.length})</option>
                  <option value="hardware">Hardware Engineers</option>
                  <option value="firmware">Firmware Engineers</option>
                  <option value="cloud">Cloud Engineers</option>
                  <option value="designer">Graphic Designers</option>
                  <option value="admin">Admins Only</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Priority Flag
                </label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as any)}
                  className="w-full px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 cursor-pointer"
                >
                  <option value="Normal">Normal</option>
                  <option value="High">High Priority</option>
                  <option value="Urgent">🚨 Urgent</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Target Timezone
                </label>
                <select
                  value={selectedTimezone}
                  onChange={(e) => setSelectedTimezone(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 cursor-pointer"
                >
                  {COMMON_TIMEZONES.map((tz) => (
                    <option key={tz.value} value={tz.value}>
                      {tz.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Action Row */}
          <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
              <Users className="w-4 h-4 text-slate-400" />
              <span>
                Dispatching to <strong>{targetedMembers.length} member(s)</strong>
              </span>
            </div>

            <button
              type="button"
              disabled={isSending}
              onClick={handleSendReminder}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl text-xs font-black text-white bg-indigo-600 hover:bg-indigo-700 active:scale-95 transition-all shadow-sm cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isSending ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Sending 9 PM Reminders...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>Send Reminder to All Members in 9 PM</span>
                </>
              )}
            </button>
          </div>

          {/* Confirmation Notice */}
          <AnimatePresence>
            {lastDispatchResult && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs space-y-1.5"
              >
                <div className="flex items-center gap-2 font-bold text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Reminder Successfully Dispatched at {new Date(lastDispatchResult.timestamp).toLocaleTimeString()}</span>
                </div>
                <p className="text-[11px] text-emerald-700">
                  Notification delivered to {lastDispatchResult.recipientsCount} member(s) with {lastDispatchResult.pushSentCount || 0} browser push alert(s) sent.
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Right Column (1 Col): Timezone Distribution & Notification Setup */}
        <div className="space-y-6">
          {/* Member Timezones Matrix Card */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <Globe className="w-4 h-4 text-indigo-600" />
                Team Timezone Presence
              </h4>
              <span className="text-[10px] font-bold text-slate-400">
                {users.length} Members
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Local times across registered engineers for 9:00 PM alignment:
            </p>

            <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1 custom-scrollbar">
              {users.map((member) => {
                const tz = member.timezone || 'Africa/Cairo';
                let memberLocalTime = '—';
                try {
                  memberLocalTime = new Date().toLocaleTimeString('en-US', {
                    timeZone: tz,
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                } catch {
                  memberLocalTime = currentLocalTime;
                }

                // Check if 9 PM reached in their timezone
                const hourInTz = (() => {
                  try {
                    return parseInt(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hour12: false }).format(new Date()), 10);
                  } catch {
                    return new Date().getHours();
                  }
                })();

                const isPastNinePm = hourInTz >= 21;

                return (
                  <div
                    key={member.id || member.uid}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-xs"
                  >
                    <div className="min-w-0 pr-2">
                      <p className="font-bold text-slate-800 truncate">{member.name}</p>
                      <p className="text-[10px] text-slate-400 truncate">{tz.split('/')[1] || tz}</p>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="font-mono font-bold text-slate-900 tabular-nums">
                        {memberLocalTime}
                      </span>
                      {isPastNinePm && (
                        <span className="block text-[9px] font-extrabold text-rose-600 mt-0.5">
                          Past 9 PM
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Browser Desktop Push Notification Status */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-sm space-y-3">
            <div className="flex items-center gap-2 text-slate-900 font-extrabold text-sm">
              <Smartphone className="w-4 h-4 text-emerald-600" />
              <span>Browser Push Notifications</span>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              When 9 PM arrives or an admin sends a broadcast, receive instant system popups even if this tab is in the background.
            </p>

            <div className="pt-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600">
                Push Alert Status:
              </span>
              {isPushSubscribed ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  Active
                </span>
              ) : (
                <button
                  type="button"
                  onClick={onTriggerPushSubscription}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 transition-all cursor-pointer shadow-2xs"
                >
                  Enable Alerts
                </button>
              )}
            </div>
          </div>

          {/* Email & SMTP Notification Health Card */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-slate-900 font-extrabold text-sm">
                <Mail className="w-4 h-4 text-indigo-600" />
                <span>SMTP Email Dispatch</span>
              </div>
              <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black ${
                smtpStatus?.configured
                  ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                  : 'bg-slate-100 text-slate-600'
              }`}>
                {smtpStatus?.configured ? 'Configured' : 'Local Fallback'}
              </span>
            </div>

            <p className="text-xs text-slate-500 leading-relaxed">
              Automated email delivery to managers and late members alongside in-app and browser notifications.
            </p>

            {smtpError && (
              <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs space-y-1">
                <div className="flex items-center gap-1.5 font-bold">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>SMTP Authentication Issue</span>
                </div>
                <p className="text-[11px] text-rose-700 leading-relaxed font-medium">
                  {smtpError.includes('535') 
                    ? 'Authentication failed (535): Invalid login credentials. If using Gmail / Google Workspace, an App Password is required (2-Step Verification > App passwords) instead of your normal password. If using Hostinger, verify your mailbox password.' 
                    : smtpError}
                </p>
              </div>
            )}

            <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] text-slate-500 font-mono truncate max-w-[150px]" title={smtpStatus?.user || 'info@smartpyramids.com'}>
                {smtpStatus?.user || 'info@smartpyramids.com'}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTestSmtp}
                  disabled={testingSmtp}
                  className="px-2.5 py-1.5 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-all cursor-pointer shadow-2xs flex items-center gap-1 disabled:opacity-50"
                  title="Test sending a diagnostic email"
                >
                  {testingSmtp ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                  <span>Test Connection</span>
                </button>

                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setShowSmtpConfigModal(true)}
                    className="px-2.5 py-1.5 rounded-xl text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 transition-all cursor-pointer shadow-2xs flex items-center gap-1"
                    title="Update SMTP settings"
                  >
                    <Key className="w-3 h-3" />
                    <span>Config</span>
                  </button>
                )}
              </div>
            </div>

            <div className="text-[11px] text-slate-400 pt-1 border-t border-slate-100 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>In-App alerts & browser push remain 100% active.</span>
            </div>
          </div>
        </div>
      </div>

      {/* Broadcast History & Notification Log Table */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-7 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Radio className="w-4 h-4 text-emerald-600 animate-pulse" />
              9 PM Reminder Dispatch Audit Log
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Live chronological record of all 9 PM check-in broadcasts and delivery recipients.
            </p>
          </div>

          <div className="text-xs text-slate-400 font-medium">
            Showing {remindersHistory.length} broadcast records
          </div>
        </div>

        {loadingHistory ? (
          <div className="py-12 text-center text-xs text-slate-400 font-medium">
            Loading reminder history...
          </div>
        ) : remindersHistory.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <Bell className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-xs font-bold text-slate-600">No 9 PM reminders recorded yet</p>
            <p className="text-[11px] text-slate-400">Use the form above to trigger the first 9 PM reminder broadcast.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50/70">
                <tr>
                  <th scope="col" className="px-4 py-3 text-left font-bold text-slate-500 uppercase tracking-wider">
                    Reminder Title & Message
                  </th>
                  <th scope="col" className="px-4 py-3 text-left font-bold text-slate-500 uppercase tracking-wider">
                    Target Role
                  </th>
                  <th scope="col" className="px-4 py-3 text-left font-bold text-slate-500 uppercase tracking-wider">
                    Priority
                  </th>
                  <th scope="col" className="px-4 py-3 text-left font-bold text-slate-500 uppercase tracking-wider">
                    Dispatched By
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-bold text-slate-500 uppercase tracking-wider">
                    Dispatched Time
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {remindersHistory.map((rem, i) => (
                  <tr key={rem.id || i} className="hover:bg-slate-50/60 transition-colors">
                    <td className="px-4 py-3.5 max-w-sm">
                      <p className="font-extrabold text-slate-900 truncate">{rem.title}</p>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">{rem.message}</p>
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap font-semibold text-slate-600 capitalize">
                      {rem.targetRole || 'All Members'}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                        rem.priority === 'Urgent' 
                          ? 'bg-rose-50 text-rose-700 border-rose-200' 
                          : rem.priority === 'High' 
                          ? 'bg-amber-50 text-amber-700 border-amber-200' 
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}>
                        {rem.priority || 'Normal'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap text-slate-700 font-medium">
                      {rem.createdByName || rem.createdBy || 'System Cron'}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap text-right text-slate-500 font-mono tabular-nums">
                      {rem.createdAt ? new Date(rem.createdAt).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit'
                      }) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* SMTP Configuration Modal */}
      <ModalShell
        isOpen={showSmtpConfigModal}
        onClose={() => setShowSmtpConfigModal(false)}
        backdropClassName="bg-slate-900/50 backdrop-blur-sm"
        animate={false}
      >
        <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 font-extrabold text-slate-900 text-sm">
                <Mail className="w-4 h-4 text-indigo-600" />
                <span>Configure SMTP Credentials</span>
              </div>
              <button
                type="button"
                onClick={() => setShowSmtpConfigModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">SMTP Host</label>
                <input
                  type="text"
                  value={smtpHost}
                  onChange={(e) => setSmtpHost(e.target.value)}
                  placeholder="e.g. smtp.hostinger.com or smtp.gmail.com"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Port</label>
                  <input
                    type="text"
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(e.target.value)}
                    placeholder="465 or 587"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Security</label>
                  <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-500 font-semibold">
                    {smtpPort === '465' ? 'SSL (465)' : 'TLS / 587'}
                  </div>
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">SMTP Username / Email</label>
                <input
                  type="email"
                  value={smtpUser}
                  onChange={(e) => setSmtpUser(e.target.value)}
                  placeholder="e.g. info@smartpyramids.com"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">SMTP Password / App Password</label>
                <input
                  type="password"
                  value={smtpPass}
                  onChange={(e) => setSmtpPass(e.target.value)}
                  placeholder="Enter mailbox password or 16-char App Password"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 font-mono"
                />
                <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                  For Gmail / Google Workspace: Generate an App Password in your Google Account Security settings (2-Step Verification &gt; App passwords). For Hostinger: Use your Hostinger email account password.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowSmtpConfigModal(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveSmtp}
                disabled={isSavingSmtp || !smtpPass.trim()}
                className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {isSavingSmtp ? 'Saving...' : 'Save & Update'}
              </button>
            </div>
        </div>
      </ModalShell>
    </div>
  );
}
