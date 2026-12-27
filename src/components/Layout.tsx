import React, { useState, useEffect, useMemo, useRef, Suspense, lazy } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useAppData } from '../contexts/AppDataContext';
import { db } from '../firebase';
import { doc, updateDoc, collection, query, where, onSnapshot, limit } from 'firebase/firestore';
import { LayoutDashboard, Package, CheckSquare, FileText, LogOut, User, Users, Folder, Sparkles, Menu, X, MessageSquare, Database, Presentation, Bell, BellOff, Smartphone, Download, WifiOff, Activity, FlaskConical, Send, Calendar, AlertTriangle, RefreshCw } from 'lucide-react';
import Logo from './Logo';
import NotificationCenter from './NotificationCenter';
import { cn } from '../lib/utils';
import { playNotificationSound, playTaskSound } from '../lib/sound';
import toast from 'react-hot-toast';
import { connectGoogleWorkspace } from '../lib/googleAuth';
import { useDriveStatus } from '../hooks/useDriveStatus';
import { isPrimaryAdmin } from '../constants/auth';
import ErrorBoundary from './ErrorBoundary';
import { recordCollectionState } from '../lib/firestoreDiagnostics';

const LabSampleModal = lazy(() => import('./LabSampleModal'));
const TelegramBotModal = lazy(() => import('./TelegramBotModal'));
const BackupExportModal = lazy(() => import('./BackupExportModal'));

function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getFormattedHeaderDate(): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    }).format(new Date());
  } catch {
    return getTodayDateKey();
  }
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding)
    .replace(/\-/g, '+')
    .replace(/_/g, '/');

  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export default function Layout() {
  const { user, profile, isAdmin, isHardware, logout } = useAuth();
  const { isPermanent: isDrivePermanent, checkDriveStatus } = useDriveStatus();
  const { tasks: appTasks, dailyReports: appDailyReports, connectionStatus, retryConnection } = useAppData();
  const rawUid = profile?.uid || user?.uid;
  const activeUid = typeof rawUid === 'string' && rawUid.trim().length > 0 ? rawUid.trim() : null;
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [pushStatus, setPushStatus] = useState<'loading' | 'unsupported' | 'prompt' | 'subscribed' | 'denied'>('loading');
  const location = useLocation();
  const navigate = useNavigate();

  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showInstallBtn, setShowInstallBtn] = useState(false);
  const [isSampleModalOpen, setIsSampleModalOpen] = useState(false);
  const [isTelegramModalOpen, setIsTelegramModalOpen] = useState(false);
  const [isBackupModalOpen, setIsBackupModalOpen] = useState(false);
  const headerDateLabel = useMemo(() => getFormattedHeaderDate(), []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      toast.success('Your internet connection is restored! 🌐', { id: 'network-toast' });
    };
    const handleOffline = () => {
      setIsOnline(false);
      toast.error('You are currently offline. Running in Offline Mode. 📴', { id: 'network-toast', duration: 10000 });
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setShowInstallBtn(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    window.addEventListener('appinstalled', () => {
      setDeferredPrompt(null);
      setShowInstallBtn(false);
      toast.success('Smart Pyramids Lab installed successfully! 📱');
    });

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, []);

  const handleInstallApp = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    console.log(`User response to install prompt: ${outcome}`);
    setDeferredPrompt(null);
    setShowInstallBtn(false);
  };

  useEffect(() => {
    if (!profile) return;
    
    const checkStatus = async () => {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        setPushStatus('unsupported');
        return;
      }

      try {
        const registration = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('SW Timeout')), 3000))
        ]);
        const subscription = await registration.pushManager.getSubscription();
        if (subscription) {
          await saveSubscriptionToBackend(subscription);
          setPushStatus('subscribed');
        } else {
          const notifPerm = typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default';
          setPushStatus(notifPerm === 'denied' ? 'denied' : 'prompt');
        }
      } catch (err) {
        console.error('Error checking push subscription:', err);
        setPushStatus('prompt');
      }
    };

    checkStatus();
  }, [profile]);

  const saveSubscriptionToBackend = async (subscription: PushSubscription) => {
    try {
      await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subscription,
          userId: profile?.uid,
          userEmail: profile?.email
        })
      });
    } catch (e) {
      console.error('Failed to notify backend of subscription', e);
    }
  };

  const handleSubscribePush = async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      toast.error('This browser does not support push notifications.');
      return;
    }

    try {
      setPushStatus('loading');
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setPushStatus('denied');
        toast.error('Browser notification permission was denied.');
        return;
      }

      const response = await fetch('/api/push/public-key');
      if (!response.ok) throw new Error('Failed to get public VAPID key');
      const { publicKey } = await response.json();

      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey)
      });

      await saveSubscriptionToBackend(subscription);
      setPushStatus('subscribed');
      toast.success('Notifications enabled successfully! 🔔');

      // Test message
      await fetch('/api/push/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userIds: [profile?.uid],
          title: 'Push Alerts Enabled 🚀',
          body: 'Notifications have been successfully enabled on this browser!',
          url: '/tasks'
        })
      });

    } catch (err: any) {
      console.error('Push registration fail:', err);
      toast.error('Failed to subscribe to notifications: ' + err.message);
      setPushStatus('prompt');
    }
  };

  const hasReportedTodayRef = useRef(false);
  useEffect(() => {
    if (!activeUid) {
      hasReportedTodayRef.current = false;
      return;
    }
    const today = getTodayDateKey();
    hasReportedTodayRef.current = appDailyReports.some(
      (r) => (r.uid === activeUid || r.userId === activeUid) && r.date === today
    );
  }, [activeUid, appDailyReports]);

  useEffect(() => {
    if (!activeUid) return;

    const checkTime = () => {
      const currentHour = new Date().getHours();
      if (currentHour >= 21 && !hasReportedTodayRef.current) {
        toast.error('Alert: You are late in submitting your daily report (past 9 PM)!', {
          duration: 10000,
          id: 'late-report-alert',
          icon: '⏰'
        });
        playNotificationSound();
      }
    };
    
    const timer = setTimeout(checkTime, 4000);
    const interval = setInterval(checkTime, 15 * 60 * 1000); // Check every 15 mins
    
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [activeUid]);


  const handleReconnectDrive = async () => {
    try {
      const result = await connectGoogleWorkspace({ isAdmin: true });
      if (result.connected) {
        await checkDriveStatus();
        toast(
          result.permanent
            ? 'Google Drive linked permanently (24/7) for all users!'
            : 'Google Drive connected successfully for all users!',
          { icon: '✅' }
        );
      }
    } catch (e) {
      console.error(e);
      toast('An error occurred during connection request.', { icon: '❌' });
    }
  };

  useEffect(() => {
    if (!activeUid) return;
    
    // Request notification permissions
    if ('Notification' in window && Notification.permission !== 'granted' && Notification.permission !== 'denied') {
      Notification.requestPermission();
    }

    const startTimestamp = new Date().toISOString();
    
    const qMsg = query(
      collection(db, 'messages'),
      where('createdAt', '>=', startTimestamp),
      limit(30)
    );

    const unsubscribe = onSnapshot(
      qMsg,
      (snapshot) => {
        recordCollectionState('messages', 'live', { docCount: snapshot.size, source: 'Layout' });
        snapshot.docChanges().forEach((change) => {
          if (change.type === 'added') {
            const msg = change.doc.data();
            
            // Ignore our own messages
            if (msg.createdBy === activeUid) return; 
            
            if (msg.threadId === 'group_all' || (typeof msg.threadId === 'string' && msg.threadId.includes(activeUid))) {
              // New message received!
              playNotificationSound();

              toast(`New message from ${msg.creatorName}: ${msg.text.substring(0, 30)}...`, {
                icon: '💬',
              });

              if ('Notification' in window && Notification.permission === 'granted') {
                new Notification('New Message', {
                  body: `${msg.creatorName}: ${msg.text.substring(0, 50)}...`,
                  icon: '/vite.svg'
                });
              }
            }
          }
        });
      },
      (err) => {
        console.error('[Layout] messages listener error:', err);
        recordCollectionState('messages', 'error', { error: err, source: 'Layout' });
      }
    );

    return () => unsubscribe();
  }, [activeUid]);

  const myAssignedTasks = useMemo(() => {
    if (!activeUid) return [];
    return appTasks.filter((t) => t.assignedTo === activeUid);
  }, [appTasks, activeUid]);

  const taskCount = useMemo(
    () => myAssignedTasks.filter((t) => t.status !== 'Completed').length,
    [myAssignedTasks]
  );

  const seenAssignedTaskIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!activeUid) {
      seenAssignedTaskIdsRef.current = null;
      return;
    }
    const currentIds = new Set(myAssignedTasks.map((t) => t.id));
    if (seenAssignedTaskIdsRef.current === null) {
      if (appTasks.length > 0) {
        seenAssignedTaskIdsRef.current = currentIds;
      }
      return;
    }
    myAssignedTasks.forEach((task) => {
      if (!seenAssignedTaskIdsRef.current?.has(task.id)) {
        playTaskSound();
        toast(`New task assigned to you: ${(task.title || '').substring(0, 30)}...`, {
          icon: '📋',
        });
        if ('Notification' in window && Notification.permission === 'granted') {
          new Notification('New Task Assigned', {
            body: `${(task.title || '').substring(0, 50)}...`,
            icon: '/vite.svg',
          });
        }
      }
    });
    seenAssignedTaskIdsRef.current = currentIds;
  }, [activeUid, myAssignedTasks, appTasks.length]);

  useEffect(() => {
    if (!activeUid || profile?.isFallback) return;
    
    // Update lastSeen only when tab is visible, throttled to every 5 minutes to avoid cascade re-renders across clients
    const updateLastSeen = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        await updateDoc(doc(db, 'users', activeUid), { 
          lastSeen: new Date().toISOString() 
        });
      } catch (err: any) {
        if (err?.code !== 'not-found') {
          console.error("Error updating last seen:", err);
        }
      }
    };
    
    updateLastSeen();
    
    const interval = setInterval(updateLastSeen, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [activeUid, profile?.isFallback]);

  const renderSidebarContent = () => {
    const coreEngineering = [
      { name: 'Dashboard', path: '/', icon: LayoutDashboard },
      { name: 'Products Hub', path: '/products', icon: Package },
      { name: 'Tasks', path: '/tasks', icon: CheckSquare, badge: taskCount > 0 ? taskCount : undefined },
      { name: 'Reports Hub', path: '/reports', icon: FileText },
    ];

    const operationsAndTeam = [
      ...((isAdmin || isHardware) ? [{ name: 'Inventory & BOM', path: '/inventory', icon: Database }] : []),
      { name: 'Files & Drive', path: '/files', icon: Folder },
      { name: 'Team Hub', path: '/team', icon: Users },
      ...(isAdmin ? [{ name: 'GTM Timeline', path: '/gtm-timeline', icon: Calendar }] : []),
      ...(isAdmin ? [{ name: 'Projects & Pitches', path: '/projects-pitches', icon: Presentation }] : []),
    ];

    const intelligenceAndOps = [
      { name: isAdmin ? 'AI Agent & Performance' : 'AI Assistant', path: '/assistant', icon: Sparkles },
      { name: 'Team Chat', path: '/chat', icon: MessageSquare },
      ...(isAdmin ? [{ name: 'Activity Log', path: '/activity-log', icon: Activity }] : []),
    ];

    const renderNavSection = (title: string, sectionItems: typeof coreEngineering) => {
      if (sectionItems.length === 0) return null;
      return (
        <div className="space-y-1 pb-3">
          <p className="px-3 text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">{title}</p>
          {sectionItems.map((item) => (
            <NavLink
              key={item.name}
              to={item.path}
              onClick={() => setIsMobileMenuOpen(false)}
              className={({ isActive }) =>
                cn(
                  'group relative flex items-center justify-between px-3 py-2 rounded-xl transition-all duration-150 font-medium text-xs',
                  isActive
                    ? 'bg-[#2098D0]/15 text-white font-semibold border border-[#2098D0]/30 shadow-xs'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/70 border border-transparent'
                )
              }
            >
              {({ isActive }) => (
                <>
                  <div className="flex items-center min-w-0">
                    <item.icon className={cn(
                      "mr-2.5 h-4 w-4 flex-shrink-0 transition-colors",
                      isActive ? "text-[#38BDF8]" : "text-slate-500 group-hover:text-slate-200"
                    )} />
                    <span className="truncate">{item.name}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.badge !== undefined && (
                       <span className={cn(
                          "inline-flex h-4.5 min-w-[18px] items-center justify-center px-1.5 rounded-full text-[9px] font-bold transition-colors",
                          isActive ? "bg-[#2098D0] text-white" : "bg-slate-800 text-slate-300 border border-slate-700"
                       )}>
                          {item.badge}
                       </span>
                    )}
                  </div>
                </>
              )}
            </NavLink>
          ))}
        </div>
      );
    };

    return (
      <>
        <div className="px-5 py-4 hidden lg:flex items-center justify-between border-b border-slate-800/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[#2098D0]/20 border border-[#2098D0]/40 flex items-center justify-center text-[#38BDF8] font-extrabold text-xs shrink-0">
              SPX
            </div>
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-white tracking-tight truncate">Smart Pyramids Lab</p>
              <p className="text-[10px] text-slate-400 font-medium truncate">R&amp;D Engineering Hub</p>
            </div>
          </div>
        </div>
        
        <nav aria-label="Main navigation" className="flex-1 px-3 space-y-2 overflow-y-auto pt-4 custom-scrollbar">
          {renderNavSection('Core Engineering', coreEngineering)}
          {renderNavSection('Operations & Stock', operationsAndTeam)}
          {renderNavSection('Intelligence & Ops', intelligenceAndOps)}
        </nav>

        <div className="p-3 mt-auto border-t border-slate-800/80 bg-[#080E1A]">
          <div className="bg-slate-900/90 rounded-xl p-3 border border-slate-800 space-y-2.5">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-[#2098D0]/20 border border-[#2098D0]/40 text-[#38BDF8] flex items-center justify-center font-bold text-xs shrink-0">
                {profile?.name ? profile.name.charAt(0).toUpperCase() : <User className="w-4 h-4" />}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-white truncate">
                  {profile?.name || 'Team Member'}
                </p>
                <p className="text-[10px] text-slate-400 truncate uppercase font-bold tracking-wider">
                  {profile?.role || 'Member'}
                </p>
              </div>
            </div>

            {/* Centralized Drive note for admin */}
            {isPrimaryAdmin(profile?.email) && (
              <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-2">
                <span className="text-[9px] text-slate-400 font-medium truncate max-w-[120px]">
                  Drive: {profile.email}
                </span>
                {isDrivePermanent ? (
                  <span className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    24/7 Linked
                  </span>
                ) : (
                  <button 
                    onClick={handleReconnectDrive}
                    className="shrink-0 text-[9px] font-bold text-[#38BDF8] hover:text-sky-300 hover:underline cursor-pointer"
                  >
                    Connect
                  </button>
                )}
              </div>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  setIsBackupModalOpen(true);
                }}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-[10px] font-bold text-slate-200 bg-slate-800/80 hover:bg-slate-800 border border-slate-700 transition-colors cursor-pointer"
                title="Download all Firestore data and site source code"
              >
                <Download className="w-3 h-3 text-[#38BDF8]" />
                <span>Backup &amp; Export</span>
              </button>
            )}

            {/* Quick Actions Row */}
            <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-1.5">
              {/* Push Toggle */}
              <button
                onClick={pushStatus === 'subscribed' ? undefined : handleSubscribePush}
                className={cn(
                  "flex-1 flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg text-[10px] font-semibold border transition-all cursor-pointer",
                  pushStatus === 'subscribed' 
                    ? "bg-emerald-950/60 text-emerald-300 border-emerald-700/50 cursor-default"
                    : "bg-slate-800/80 text-slate-300 hover:bg-slate-800 border-slate-700"
                )}
                title={pushStatus === 'subscribed' ? 'Notifications active' : 'Enable notifications'}
              >
                {pushStatus === 'subscribed' ? (
                  <Bell className="w-3 h-3 text-emerald-400" />
                ) : (
                  <BellOff className="w-3 h-3 text-slate-400" />
                )}
                <span>{pushStatus === 'subscribed' ? 'Alerts On' : 'Alerts'}</span>
              </button>

              {/* Sign Out */}
              <button
                onClick={async () => {
                  try {
                    await logout();
                    toast.success('Successfully signed out');
                    navigate('/login', { replace: true });
                  } catch (e) {
                    console.error('Logout error:', e);
                  }
                }}
                className="flex items-center justify-center py-1.5 px-2.5 text-[10px] font-semibold text-rose-300 bg-rose-950/60 hover:bg-rose-900/60 rounded-lg transition-colors border border-rose-800/60 cursor-pointer"
                title="Sign out of your session"
              >
                <LogOut className="h-3 w-3 mr-1" />
                <span>Exit</span>
              </button>
            </div>
          </div>
        </div>
      </>
    );
  };

  const getPageTitle = () => {
    const path = location.pathname;
    if (path === '/') return { title: 'Executive Dashboard', subtitle: 'Overview of products, phases, team activity, and metrics' };
    if (path === '/tasks') return { title: 'Task & Workflow Board', subtitle: 'Manage sprints, backlogs, deliverables, and Kanban status' };
    if (path === '/activity-log') return { title: 'System Activity Log', subtitle: 'Audit trail and real-time operations history' };
    if (path === '/reports') return { title: 'Daily & Weekly Reports', subtitle: 'Daily logs, weekly progress, deliverables, and AI audits' };
    if (path === '/team') return { title: 'Team Hub & Availability', subtitle: 'Member capacity, roles, and real-time availability' };
    if (path === '/projects-pitches') return { title: 'Projects & Pitches', subtitle: 'Strategic initiatives, milestones, and deliverables' };
    if (path === '/gtm-timeline') return { title: 'GTM Launch Timeline', subtitle: 'Commercial rollout roadmap, pilots, and campaign milestones' };
    if (path === '/products') return { title: 'Products, Stages & Pricing', subtitle: 'Product catalog, EVT/DVT/PVT stage gates, and BOM pricing engine' };
    if (path === '/inventory') return { title: 'Lab Stock — Inventory & BOM', subtitle: 'Drawer locations, supplier bills, and board assembly pick lists' };
    if (path === '/files') return { title: 'Files & Documentation', subtitle: 'Centralized repository and Google Drive sync' };
    if (path === '/assistant') {
      return isAdmin
        ? { title: 'AI Agent & Performance Hub', subtitle: 'Streaming intelligence, talent analytics, and project matching' }
        : { title: 'AI Copilot Assistant', subtitle: 'Streaming intelligence, document analysis, and planning' };
    }
    if (path === '/chat') return { title: 'Team Chat & Channels', subtitle: 'Instant team discussions and project communication' };
    return { title: 'Smart Pyramids Lab', subtitle: 'Workspace' };
  };

  const pageMeta = getPageTitle();

  return (
    <div className="flex flex-col lg:flex-row h-screen bg-[#F8FAFC] overflow-hidden text-slate-800">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-4 focus:py-2 focus:bg-slate-900 focus:text-white focus:rounded-xl focus:text-xs focus:font-bold focus:shadow-lg"
      >
        Skip to main content
      </a>
      {/* Mobile Sticky Header */}
      {!isDesktop && (
      <div className="lg:hidden flex items-center justify-between px-3.5 py-2.5 bg-white border-b border-slate-200 z-30 sticky top-0 shrink-0 h-14">
        <div className="flex items-center gap-2 min-w-0">
          <Logo className="h-6 shrink-0" />
          <div className="h-4 w-px bg-slate-200 mx-0.5" />
          <h2 className="text-xs font-bold text-slate-900 leading-none truncate">
            {pageMeta.title}
          </h2>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <NotificationCenter />

          <button
            type="button"
            onClick={() => setIsSampleModalOpen(true)}
            className="flex items-center justify-center p-2 rounded-xl bg-indigo-50 active:bg-indigo-100 text-indigo-700 border border-indigo-200 min-h-[40px] min-w-[40px]"
            title="Log lab sample"
          >
            <FlaskConical className="w-4 h-4 text-indigo-600" />
          </button>

          {showInstallBtn && (
            <button
              type="button"
              onClick={handleInstallApp}
              className="flex items-center justify-center p-2 rounded-xl bg-blue-600 text-white shadow-xs active:scale-95 min-h-[40px] min-w-[40px]"
              title="Install App"
            >
              <Download className="w-4 h-4" />
            </button>
          )}

          <button 
            type="button"
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="p-2 bg-slate-50 rounded-xl border border-slate-200 text-slate-700 active:scale-95 transition-transform min-h-[40px] min-w-[40px] flex items-center justify-center"
            aria-label="Toggle navigation menu"
            aria-expanded={isMobileMenuOpen}
          >
            {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>
      )}

      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 bg-[#0B1220] text-slate-200 border-r border-slate-800/80 flex-col relative z-20 shrink-0">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {isMobileMenuOpen && (
        <>
          <div 
            onClick={() => setIsMobileMenuOpen(false)}
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-40 lg:hidden"
          />
          <aside className="fixed top-0 left-0 bottom-0 w-[280px] max-w-[85vw] bg-[#0B1220] text-slate-200 z-50 flex flex-col shadow-2xl lg:hidden">
            <div className="flex items-center justify-between p-4 border-b border-slate-800 shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-md bg-[#2098D0]/20 border border-[#2098D0]/40 flex items-center justify-center text-[#38BDF8] font-extrabold text-[10px]">
                  SPX
                </div>
                <span className="text-xs font-extrabold text-white">Smart Pyramids Lab</span>
              </div>
              <button 
                type="button"
                onClick={() => setIsMobileMenuOpen(false)} 
                className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {showInstallBtn && (
              <div className="p-3 bg-linear-to-r from-blue-600 to-indigo-600 text-white flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <Smartphone className="w-5 h-5 text-blue-200 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold leading-none truncate">Install Mobile App</p>
                    <p className="text-[10px] text-blue-100 truncate mt-0.5">Offline mode & fast access</p>
                  </div>
                </div>
                <button
                  onClick={handleInstallApp}
                  className="px-3 py-1.5 bg-white text-blue-700 font-extrabold text-xs rounded-lg shadow-xs shrink-0 active:scale-95"
                >
                  Install
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto">
              {renderSidebarContent()}
            </div>
          </aside>
        </>
      )}

      {/* Main View Area with Top Header */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden bg-[#F8FAFC]">
        {/* Desktop Smart Top Header */}
        {isDesktop && (
        <header className="hidden lg:flex h-14 bg-white/90 backdrop-blur-md border-b border-slate-200/80 px-8 items-center justify-between shrink-0 z-10">
          <div className="flex items-center gap-3 min-w-0">
            <div>
              <h1 className="text-sm font-bold text-slate-900 tracking-tight leading-tight">
                {pageMeta.title}
              </h1>
              <p className="text-[11px] text-slate-400 font-medium truncate max-w-lg">
                {pageMeta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="text-[11px] text-slate-500 font-medium px-2.5 py-1 rounded-lg bg-slate-100/70 border border-slate-200/50">
              {headerDateLabel}
            </div>

            <button
              onClick={() => setIsSampleModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition-colors cursor-pointer"
              title="Log new lab sample"
            >
              <FlaskConical className="w-3.5 h-3.5 text-indigo-600" />
              <span>New Sample</span>
            </button>

            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => setIsBackupModalOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 transition-colors cursor-pointer"
                  title="Download all data and site source code"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Backup</span>
                </button>
                <button
                  onClick={() => setIsTelegramModalOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 transition-colors cursor-pointer"
                  title="Bot & Lab Webhook Settings"
                >
                  <Send className="w-3.5 h-3.5 text-[#229ED9] -rotate-45" />
                  <span>Bot & Webhook</span>
                </button>
              </>
            )}

            <NotificationCenter />
          </div>
        </header>
        )}

        {/* Scrollable Page Content */}
        <main id="main-content" tabIndex={-1} className="flex-1 overflow-y-auto relative pb-24 lg:pb-8 focus:outline-none">
          <div className="p-3.5 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-4 sm:space-y-6">
            {(connectionStatus === 'quota_exceeded' || connectionStatus === 'offline' || connectionStatus === 'permission_denied' || connectionStatus === 'error') && (
              <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span className="truncate">
                    {connectionStatus === 'quota_exceeded'
                      ? 'Database daily quota reached. Some live updates are paused.'
                      : connectionStatus === 'offline'
                        ? 'Working from local cache while offline.'
                        : 'Having trouble syncing with the server.'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={retryConnection}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-800 hover:bg-amber-100 shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry</span>
                </button>
              </div>
            )}
            <ErrorBoundary scope="route">
              <Outlet />
            </ErrorBoundary>
          </div>
        </main>
      </div>

      {/* Mobile Sticky Bottom Tab Bar */}
      {!isDesktop && (
      <nav aria-label="Mobile quick navigation" className="lg:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 z-40 px-1 py-1 flex items-center justify-around shadow-lg min-h-[56px]">
        {[
          { name: 'Home', path: '/', icon: LayoutDashboard },
          { name: 'Tasks', path: '/tasks', icon: CheckSquare, badge: taskCount > 0 ? taskCount : undefined },
          { name: 'Reports', path: '/reports', icon: FileText },
          { name: 'Team', path: '/team', icon: Users },
          { name: 'Assistant', path: '/assistant', icon: Sparkles },
        ].map((item) => (
          <NavLink
            key={item.name}
            to={item.path}
            className={({ isActive }) =>
              cn(
                "relative flex flex-col items-center justify-center py-1 px-2 rounded-xl transition-colors text-[10px] font-semibold gap-0.5 min-h-[48px] min-w-[52px]",
                isActive 
                  ? "text-blue-600 font-bold" 
                  : "text-slate-500 hover:text-slate-800"
              )
            }
          >
            {({ isActive }) => (
              <>
                <div className="relative">
                  <item.icon className={cn("w-5 h-5", isActive && "text-blue-600")} />
                  {item.badge !== undefined && (
                    <span className="absolute -top-1 -right-1.5 min-w-[14px] h-[14px] px-0.5 bg-rose-500 text-white rounded-full text-[8px] font-black flex items-center justify-center">
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className="tracking-tight">{item.name}</span>
                {isActive && (
                  <span className="absolute -bottom-0.5 w-5 h-0.5 bg-blue-600 rounded-full" />
                )}
              </>
            )}
          </NavLink>
        ))}

        <button
          type="button"
          onClick={() => setIsMobileMenuOpen(true)}
          className="flex flex-col items-center justify-center py-1 px-2 rounded-xl text-slate-500 hover:text-slate-800 text-[10px] font-semibold gap-0.5 min-h-[48px] min-w-[52px]"
          aria-label="Open menu drawer"
        >
          <Menu className="w-5 h-5 text-slate-500" />
          <span>More</span>
        </button>
      </nav>
      )}

      {/* Network Offline Status Floating Alert */}
      {!isOnline && (
        <div className="fixed bottom-16 right-4 sm:right-6 md:right-8 z-50 flex items-center gap-2.5 bg-rose-600 text-white font-bold text-xs px-3.5 py-2.5 rounded-xl shadow-lg border border-rose-500 max-w-xs">
          <WifiOff className="w-4 h-4 text-white shrink-0" />
          <span>Offline Mode • Local cache enabled</span>
        </div>
      )}

      {isSampleModalOpen && (
        <Suspense fallback={null}>
          <LabSampleModal
            isOpen={isSampleModalOpen}
            onClose={() => setIsSampleModalOpen(false)}
          />
        </Suspense>
      )}

      {isTelegramModalOpen && (
        <Suspense fallback={null}>
          <TelegramBotModal
            isOpen={isTelegramModalOpen}
            onClose={() => setIsTelegramModalOpen(false)}
          />
        </Suspense>
      )}

      {isBackupModalOpen && (
        <Suspense fallback={null}>
          <BackupExportModal
            isOpen={isBackupModalOpen}
            onClose={() => setIsBackupModalOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
