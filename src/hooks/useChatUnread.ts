import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db } from '../firebase';
import { LAB_FEED_THREAD_ID, isDmThreadId, parseDmPeerId } from '../lib/chatHelpers';

export interface ThreadLastMessage {
  text: string;
  createdAt: string;
  createdBy: string;
}

interface RawMsgSummary {
  id: string;
  threadId: string;
  createdBy: string;
  createdAt: string;
  text: string;
}

const READ_EVENT = 'spx-chat-read-updated';

function getStorageKey(uid: string): string {
  return `spx_chat_last_read_${uid}`;
}

export function readLastReadMap(uid: string): Record<string, string> {
  if (!uid || typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(getStorageKey(uid));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function markChatThreadAsRead(uid: string, threadId: string, timestampIso?: string) {
  if (!uid || !threadId || typeof window === 'undefined') return;
  try {
    const map = readLastReadMap(uid);
    const nextIso = timestampIso || new Date().toISOString();
    if (!map[threadId] || nextIso > map[threadId]) {
      map[threadId] = nextIso;
      localStorage.setItem(getStorageKey(uid), JSON.stringify(map));
      window.dispatchEvent(new CustomEvent(READ_EVENT, { detail: { uid, threadId, iso: nextIso } }));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function useChatUnread(myUid?: string | null) {
  const [recentMessages, setRecentMessages] = useState<RawMsgSummary[]>([]);
  const [lastReadMap, setLastReadMap] = useState<Record<string, string>>(() =>
    myUid ? readLastReadMap(myUid) : {}
  );

  // Sync read timestamps when another component (e.g. TeamChat) marks a thread read
  useEffect(() => {
    if (!myUid) {
      setLastReadMap({});
      return;
    }
    setLastReadMap(readLastReadMap(myUid));

    const handleReadEvent = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail || detail.uid === myUid) {
        setLastReadMap(readLastReadMap(myUid));
      }
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === getStorageKey(myUid)) {
        setLastReadMap(readLastReadMap(myUid));
      }
    };

    window.addEventListener(READ_EVENT, handleReadEvent);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(READ_EVENT, handleReadEvent);
      window.removeEventListener('storage', handleStorage);
    };
  }, [myUid]);

  // Single lightweight real-time subscription to latest 80 messages (uses single-field auto-index)
  useEffect(() => {
    if (!myUid) {
      setRecentMessages([]);
      return;
    }

    const q = query(collection(db, 'messages'), orderBy('createdAt', 'desc'), limit(80));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: RawMsgSummary[] = [];
        snap.forEach((d) => {
          const data = d.data();
          const threadId = String(data.threadId || '');
          if (!threadId) return;
          // Only track Lab Feed or DMs involving me
          if (threadId === LAB_FEED_THREAD_ID || parseDmPeerId(threadId, myUid) !== null) {
            list.push({
              id: d.id,
              threadId,
              createdBy: String(data.createdBy || ''),
              createdAt: String(data.createdAt || ''),
              text: String(data.text || ''),
            });
          }
        });
        setRecentMessages(list);
      },
      (err) => {
        console.warn('useChatUnread listener skipped:', err?.message || err);
      }
    );

    return () => unsub();
  }, [myUid]);

  const { unreadByThread, totalUnread, lastMessageByThread } = useMemo(() => {
    const unread: Record<string, number> = {};
    const lastByThread: Record<string, ThreadLastMessage> = {};
    let total = 0;

    if (!myUid) {
      return { unreadByThread: unread, totalUnread: 0, lastMessageByThread: lastByThread };
    }

    for (const msg of recentMessages) {
      // Messages are ordered newest-first, so first seen per thread is the latest message
      if (!lastByThread[msg.threadId]) {
        lastByThread[msg.threadId] = {
          text: msg.text,
          createdAt: msg.createdAt,
          createdBy: msg.createdBy,
        };
      }

      // Skip my own messages for unread counting
      if (msg.createdBy === myUid) continue;

      const lastReadIso = lastReadMap[msg.threadId];
      // If user has never opened this thread on this device:
      // count DMs from last 7 days as unread, and Lab Feed messages from last 24h as unread
      let isUnread = false;
      if (lastReadIso) {
        isUnread = msg.createdAt > lastReadIso;
      } else {
        const msgMs = Date.parse(msg.createdAt);
        const windowMs = isDmThreadId(msg.threadId)
          ? 7 * 24 * 60 * 60 * 1000
          : 24 * 60 * 60 * 1000;
        isUnread = !Number.isNaN(msgMs) && Date.now() - msgMs < windowMs;
      }

      if (isUnread) {
        unread[msg.threadId] = (unread[msg.threadId] || 0) + 1;
        total += 1;
      }
    }

    return { unreadByThread: unread, totalUnread: total, lastMessageByThread: lastByThread };
  }, [recentMessages, lastReadMap, myUid]);

  const markThreadRead = useCallback(
    (threadId: string, timestampIso?: string) => {
      if (!myUid) return;
      markChatThreadAsRead(myUid, threadId, timestampIso);
    },
    [myUid]
  );

  return {
    unreadByThread,
    totalUnread,
    lastMessageByThread,
    markThreadRead,
  };
}
