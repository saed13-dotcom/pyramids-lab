import React, { useState, useEffect, useRef } from 'react';
import { collection, query, where, onSnapshot, orderBy, limit, doc, updateDoc, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, isQuotaExceededError, OperationType } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { InAppNotification } from '../types';
import { 
  Bell, 
  Check, 
  CheckCheck, 
  Clock, 
  Trash2, 
  X, 
  ExternalLink, 
  AlertTriangle,
  Info,
  Calendar,
  Radio
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';

export default function NotificationCenter() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<InAppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'unread' | 'reminders'>('all');
  const dropdownRef = useRef<HTMLDivElement>(null);
  const isFirstMount = useRef(true);

  // Close when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  // Real-time Firestore subscription to notifications
  useEffect(() => {
    const myUid = profile?.uid;
    const myEmail = profile?.email?.toLowerCase();
    if (!myUid) {
      setLoading(false);
      return;
    }

    const q = query(
      collection(db, 'notifications'),
      orderBy('createdAt', 'desc'),
      limit(40)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list: InAppNotification[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          const recId = data.recipientId;
          const recEmail = data.recipientEmail?.toLowerCase();

          // Show if targeted to current user or broadcast to 'all'
          if (!recId || recId === 'all' || recId === myUid || (recEmail && recEmail === myEmail)) {
            list.push({
              id: docSnap.id,
              ...data,
            } as InAppNotification);
          }
        });

        // Trigger real-time sound/toast on new unread arrival after initial mount
        if (!isFirstMount.current) {
          snapshot.docChanges().forEach((change) => {
            if (change.type === 'added') {
              const item = change.doc.data();
              const recId = item.recipientId;
              const recEmail = item.recipientEmail?.toLowerCase();
              if (!recId || recId === 'all' || recId === myUid || (recEmail && recEmail === myEmail)) {
                if (!item.read) {
                  toast(`🔔 ${item.title || 'New Reminder'}: ${item.message?.slice(0, 50)}...`, {
                    duration: 6000,
                  });
                }
              }
            }
          });
        }
        isFirstMount.current = false;

        setNotifications(list);
        setLoading(false);
      },
      (error) => {
        if (!isQuotaExceededError(error)) {
          try {
            handleFirestoreError(error, OperationType.LIST, 'notifications');
          } catch {
            // Fall through to REST fallback
          }
        }
        // Fallback REST fetch
        fetch(`/api/notifications?userId=${myUid}`)
          .then((r) => r.json())
          .then((d) => {
            if (d.success && Array.isArray(d.notifications)) {
              setNotifications(d.notifications);
            }
          })
          .catch(() => {})
          .finally(() => setLoading(false));
      }
    );

    return () => unsubscribe();
  }, [profile?.uid, profile?.email]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const handleMarkAsRead = async (notifId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    try {
      await updateDoc(doc(db, 'notifications', notifId), {
        read: true,
        readAt: new Date().toISOString(),
      });
      setNotifications((prev) =>
        prev.map((n) => (n.id === notifId ? { ...n, read: true } : n))
      );
    } catch {
      // Fallback API call
      fetch(`/api/notifications/${notifId}/read`, { method: 'POST' }).catch(() => {});
    }
  };

  const handleMarkAllRead = async () => {
    if (unreadCount === 0) return;
    try {
      const batch = writeBatch(db);
      notifications.filter((n) => !n.read).forEach((n) => {
        batch.update(doc(db, 'notifications', n.id), {
          read: true,
          readAt: new Date().toISOString(),
        });
      });
      await batch.commit();
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      toast.success('All notifications marked as read');
    } catch {
      fetch('/api/notifications/mark-all-read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: profile?.uid }),
      }).then(() => {
        setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
        toast.success('All notifications marked as read');
      });
    }
  };

  const handleNotificationClick = (notif: InAppNotification) => {
    if (!notif.read) {
      handleMarkAsRead(notif.id);
    }
    setIsOpen(false);
    if (notif.url) {
      navigate(notif.url);
    } else if (notif.type === '9pm_reminder') {
      navigate('/reports');
    }
  };

  const filteredNotifications = notifications.filter((n) => {
    if (filter === 'unread') return !n.read;
    if (filter === 'reminders') return n.type === '9pm_reminder' || n.title.includes('9:00 PM') || n.title.includes('Reminder');
    return true;
  });

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Bell Action Button */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="relative flex items-center justify-center p-2 rounded-xl text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 transition-all cursor-pointer shadow-2xs active:scale-95 min-h-[38px] min-w-[38px]"
        title="In-App Notification Center"
        aria-label="Notifications"
      >
        <Bell className="w-4 h-4 text-slate-700" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-black text-white shadow-xs animate-in zoom-in-75">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {/* Dropdown Floating Drawer */}
      {isOpen && (
        <div
          className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl bg-white shadow-xl border border-slate-200/90 z-50 overflow-hidden text-slate-800"
        >
            {/* Header */}
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-sm text-slate-900">Notifications</span>
                {unreadCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                    {unreadCount} new
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 hover:underline cursor-pointer"
                  >
                    Mark all read
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Filter Tabs */}
            <div className="px-3 pt-2.5 pb-2 border-b border-slate-100 flex items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-colors cursor-pointer text-[11px] ${
                  filter === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
                }`}
              >
                All ({notifications.length})
              </button>
              <button
                type="button"
                onClick={() => setFilter('unread')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-colors cursor-pointer text-[11px] ${
                  filter === 'unread'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
                }`}
              >
                Unread ({unreadCount})
              </button>
              <button
                type="button"
                onClick={() => setFilter('reminders')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-colors cursor-pointer text-[11px] ${
                  filter === 'reminders'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
                }`}
              >
                ⏰ 9 PM Reminders
              </button>
            </div>

            {/* List Body */}
            <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 custom-scrollbar">
              {loading ? (
                <div className="py-8 text-center text-xs text-slate-400 font-medium">
                  Loading alerts...
                </div>
              ) : filteredNotifications.length === 0 ? (
                <div className="py-10 text-center space-y-1.5 px-4">
                  <Bell className="w-6 h-6 text-slate-300 mx-auto" />
                  <p className="text-xs font-bold text-slate-700">No notifications here</p>
                  <p className="text-[11px] text-slate-400">
                    {filter === 'unread' ? 'All caught up! No unread alerts.' : 'No reminder dispatches found.'}
                  </p>
                </div>
              ) : (
                filteredNotifications.map((n) => {
                  const is9pm = n.type === '9pm_reminder' || n.title.includes('9:00 PM');
                  return (
                    <div
                      key={n.id}
                      onClick={() => handleNotificationClick(n)}
                      className={`p-3.5 transition-colors cursor-pointer hover:bg-slate-50 flex items-start gap-3 relative ${
                        !n.read ? 'bg-indigo-50/30' : ''
                      }`}
                    >
                      <div className="mt-0.5 shrink-0">
                        {is9pm ? (
                          <div className="w-7 h-7 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold text-xs">
                            <Clock className="w-3.5 h-3.5" />
                          </div>
                        ) : n.priority === 'Urgent' ? (
                          <div className="w-7 h-7 rounded-lg bg-rose-100 text-rose-700 flex items-center justify-center font-bold text-xs">
                            <AlertTriangle className="w-3.5 h-3.5" />
                          </div>
                        ) : (
                          <div className="w-7 h-7 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center font-bold text-xs">
                            <Info className="w-3.5 h-3.5" />
                          </div>
                        )}
                      </div>

                      <div className="flex-1 min-w-0 space-y-0.5">
                        <div className="flex items-center justify-between gap-1">
                          <p className={`text-xs font-bold truncate ${!n.read ? 'text-slate-900' : 'text-slate-700'}`}>
                            {n.title}
                          </p>
                          <span className="text-[9px] text-slate-400 font-mono shrink-0 tabular-nums">
                            {n.createdAt ? new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 line-clamp-2 leading-relaxed">
                          {n.message}
                        </p>
                        <div className="flex items-center justify-between pt-1">
                          <span className="text-[9px] text-slate-400 font-medium">
                            {n.senderName || 'Smart Pyramids System'}
                          </span>
                          {!n.read && (
                            <button
                              type="button"
                              onClick={(e) => handleMarkAsRead(n.id, e)}
                              className="text-[10px] text-indigo-600 hover:text-indigo-800 font-bold"
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                      </div>

                      {!n.read && (
                        <span className="w-1.5 h-1.5 rounded-full bg-indigo-600 shrink-0 mt-2" />
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div className="p-2.5 border-t border-slate-100 bg-slate-50 text-center">
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  navigate('/team');
                }}
                className="text-xs font-bold text-indigo-600 hover:text-indigo-800 hover:underline"
              >
                Manage 9 PM Reminders in Team Hub →
              </button>
            </div>
          </div>
      )}
    </div>
  );
}
