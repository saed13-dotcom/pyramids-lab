import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  AtSign,
  Check,
  CheckCheck,
  CheckSquare,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Hash,
  Image as ImageIcon,
  Info,
  Loader2,
  Menu,
  MessageSquare,
  Mic,
  Moon,
  Package,
  Paperclip,
  Pin,
  Plus,
  Reply,
  Search,
  Send,
  Smile,
  SmilePlus,
  Sparkles,
  Sun,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { format, isSameDay, isToday, isYesterday } from 'date-fns';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useAppData } from '../contexts/AppDataContext';
import { useChatUnread } from '../hooks/useChatUnread';
import UserAvatar from '../components/ui/UserAvatar';
import VoiceMessagePlayer from '../components/chat/VoiceMessagePlayer';
import ChatMessageContent from '../components/chat/ChatMessageContent';
import QuickProfileModal from '../components/chat/QuickProfileModal';
import { cn } from '../lib/utils';
import { formatFileSize } from '../lib/fileIcons';
import {
  playMessageReceivedSound,
  playMessageSentSound,
  playReactionSound,
} from '../lib/sound';
import {
  CHAT_PRODUCTS,
  LAB_FEED_THREAD_ID,
  QUICK_REACTIONS,
  buildDmThreadId,
  dispatchMentionNotifications,
  extractMentionedUidsFromText,
  filterActiveChatUsers,
  isDmThreadId,
  matchProductByTagOrId,
  notifyTelegramP0ChatBlocker,
  parseDmPeerId,
  resolveChatUser,
  stripUndefinedDeep,
  uploadChatAttachmentToDrive,
  type ChatAttachment,
  type ChatFileAttachment,
  type ChatMessage,
  type ChatProductAttachment,
  type ChatReportAttachment,
  type ChatTaskAttachment,
} from '../lib/chatHelpers';

type FeedFilter =
  | 'all'
  | 'blockers'
  | 'files'
  | 'pinned'
  | 'mentions'
  | 'spx_smart_switch'
  | 'spx_home'
  | 'spx_core_rcu'
  | 'spx_ir_controller';

type DrawerTab = 'pinned' | 'media' | 'issues';

type AutocompleteItem =
  | { type: 'everyone'; id: string; label: string; subtitle: string }
  | { type: 'user'; id: string; label: string; subtitle: string; user: any }
  | { type: 'product'; id: string; label: string; subtitle: string; product: (typeof CHAT_PRODUCTS)[number] }
  | { type: 'task'; id: string; label: string; subtitle: string; task: any }
  | { type: 'report'; id: string; label: string; subtitle: string; report: any };

const EMOJI_GROUPS = [
  {
    label: 'Lab & Status',
    emojis: ['✅', '👀', '👍', '🔥', '🚀', '⚡', '🐛', '💡', '🎯', '🛠️'],
  },
  {
    label: 'Emotions',
    emojis: ['😄', '❤️', '🙏', '👏', '😂', '😍', '🤯', '😮', '🤔', '😅'],
  },
  {
    label: 'Signals',
    emojis: ['🚨', '⚠️', '📌', '🎉', '💯', '👌', '🤝', '💪', '⏱️', '🏆'],
  },
] as const;

const QUICK_TEMPLATES = [
  {
    id: 'p0',
    label: '🔴 Report P0 Blocker',
    p0: true,
    text: 'Blocker Summary:\n• Impact: \n• Root cause / Observation: \n• Action needed from @',
  },
  {
    id: 'test',
    label: '🧪 Share Lab Test Result',
    p0: false,
    text: 'Lab Test Update:\n• Unit / Rev: \n• Result (PASS / FAIL): \n• Measured values: ',
  },
  {
    id: 'review',
    label: '🙋 Request Review',
    p0: false,
    text: 'Ready for review:\n• Scope / PR / File: \n• Please check: @',
  },
];

function formatChatTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return format(d, 'h:mm a');
}

function formatDayDivider(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  if (isToday(d)) return 'Today';
  if (isYesterday(d)) return 'Yesterday';
  return format(d, 'EEEE, MMM d, yyyy');
}

function isUserRecentlyOnline(lastSeen?: string): boolean {
  if (!lastSeen) return false;
  const ms = Date.parse(lastSeen);
  if (Number.isNaN(ms)) return false;
  return Date.now() - ms < 10 * 60 * 1000;
}

function isMessageP0(msg: ChatMessage): boolean {
  if (msg.attachments?.some((a) => a.kind === 'blocker' && a.severity === 'P0')) return true;
  return /^\[?\s*P0\s*\]?/i.test(msg.text || '');
}

function getMessageProductIds(msg: ChatMessage): string[] {
  const ids = new Set<string>();
  for (const att of msg.attachments || []) {
    if (att.kind === 'product' && att.id) ids.add(att.id);
    if (att.kind === 'task' && att.productId) ids.add(att.productId);
  }
  const tagMatches = (msg.text || '').match(/#[A-Za-z0-9_-]+/g) || [];
  for (const raw of tagMatches) {
    const matched = matchProductByTagOrId(raw);
    if (matched) ids.add(matched.id);
  }
  return Array.from(ids);
}

export default function TeamChat() {
  const { profile, user, isAdmin } = useAuth();
  const { users, tasks, dailyReports, phases, products } = useAppData();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const myUid = profile?.uid || user?.uid || '';
  const myName = profile?.name || user?.displayName || profile?.email || 'Engineer';

  const activeMembers = useMemo(() => filterActiveChatUsers(users), [users]);
  const { unreadByThread, totalUnread, lastMessageByThread, markThreadRead } = useChatUnread(myUid);
  const dmMembers = useMemo(() => {
    return activeMembers
      .filter((u) => u.uid !== myUid)
      .sort((a, b) => {
        const aId = buildDmThreadId(myUid, a.uid);
        const bId = buildDmThreadId(myUid, b.uid);
        const aUnread = unreadByThread[aId] || 0;
        const bUnread = unreadByThread[bId] || 0;
        if (aUnread !== bUnread) return bUnread - aUnread;
        const aLast = lastMessageByThread[aId]?.createdAt || '';
        const bLast = lastMessageByThread[bId]?.createdAt || '';
        if (aLast !== bLast) return bLast.localeCompare(aLast);
        return String(a.name || '').localeCompare(String(b.name || ''));
      });
  }, [activeMembers, myUid, unreadByThread, lastMessageByThread]);
  const onlineCount = useMemo(
    () => activeMembers.filter((u) => u.uid === myUid || isUserRecentlyOnline(u.lastSeen)).length,
    [activeMembers, myUid]
  );

  // Thread & layout state
  const [activeThreadId, setActiveThreadId] = useState<string>(
    () => searchParams.get('thread') || LAB_FEED_THREAD_ID
  );
  const [mobileView, setMobileView] = useState<'list' | 'chat'>(() =>
    searchParams.get('thread') || searchParams.get('refId') ? 'chat' : 'chat'
  );
  const [activeActionMsgId, setActiveActionMsgId] = useState<string | null>(null);
  const [showMobileTools, setShowMobileTools] = useState(false);
  const [showToolsPopover, setShowToolsPopover] = useState(false);
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [pinnedBannerIndex, setPinnedBannerIndex] = useState(0);
  const [profileModalMember, setProfileModalMember] = useState<any | null>(null);
  const [isDarkChat, setIsDarkChat] = useState<boolean>(() => {
    try {
      return localStorage.getItem('spx_chat_theme') === 'dark';
    } catch {
      return false;
    }
  });

  const toggleChatTheme = () => {
    setIsDarkChat((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('spx_chat_theme', next ? 'dark' : 'light');
      } catch {
        // ignore
      }
      return next;
    });
  };
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(true);
  const [visibleCount, setVisibleCount] = useState(60);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [messageSearch, setMessageSearch] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [showMobileRail, setShowMobileRail] = useState(false);
  const [showContextDrawer, setShowContextDrawer] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('pinned');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('spx_chat_sound') !== 'off';
    } catch {
      return true;
    }
  });

  // Interactive message states
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [emojiPickerMsgId, setEmojiPickerMsgId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [unseenNewCount, setUnseenNewCount] = useState(0);
  const [typingUsers, setTypingUsers] = useState<Array<{ uid: string; name: string }>>([]);

  // Composer state
  const [draftText, setDraftText] = useState('');
  const [isP0Blocker, setIsP0Blocker] = useState(false);
  const [sendP0ToTelegram, setSendP0ToTelegram] = useState(true);
  const [selectedProducts, setSelectedProducts] = useState<ChatProductAttachment[]>([]);
  const [linkedTasks, setLinkedTasks] = useState<ChatTaskAttachment[]>([]);
  const [linkedReports, setLinkedReports] = useState<ChatReportAttachment[]>([]);
  const [pendingFiles, setPendingFiles] = useState<ChatFileAttachment[]>([]);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [showProductMenu, setShowProductMenu] = useState(false);
  const [showTemplateMenu, setShowTemplateMenu] = useState(false);
  const [showComposerEmoji, setShowComposerEmoji] = useState(false);

  // Voice Note recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [isUploadingVoice, setIsUploadingVoice] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingStartMsRef = useRef<number>(0);
  const cancelRecordingFlagRef = useRef<boolean>(false);

  // Autocomplete (@ / #) state
  const [acMode, setAcMode] = useState<'@' | '#' | null>(null);
  const [acQuery, setAcQuery] = useState('');
  const [acStartIndex, setAcStartIndex] = useState<number>(0);
  const [acIndex, setAcIndex] = useState(0);

  // Lightbox & Create Task modal state
  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    name: string;
    webViewLink?: string;
  } | null>(null);
  const [taskModalMsg, setTaskModalMsg] = useState<ChatMessage | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskOutput, setNewTaskOutput] = useState('');
  const [newTaskProductId, setNewTaskProductId] = useState('spx_smart_switch');
  const [newTaskAssignee, setNewTaskAssignee] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState<'High' | 'Medium' | 'Low'>('High');
  const [newTaskDueDate, setNewTaskDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    return d.toISOString().slice(0, 10);
  });
  const [isCreatingTask, setIsCreatingTask] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const feedScrollRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const firstSnapshotRef = useRef(true);
  const handledRefKeyRef = useRef<string | null>(null);
  const lastTypingEmitRef = useRef<number>(0);
  const typingClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isNearBottomRef = useRef(true);

  const scrollToBottom = useCallback((smooth = true) => {
    messagesEndRef.current?.scrollIntoView({
      behavior: smooth ? 'smooth' : 'auto',
      block: 'end',
    });
    setUnseenNewCount(0);
  }, []);

  const jumpToMessage = useCallback((msgId: string) => {
    setFeedFilter('all');
    setMessageSearch('');
    setTimeout(() => {
      const el = msgRefs.current[msgId];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHighlightedMsgId(msgId);
        setTimeout(() => setHighlightedMsgId((cur) => (cur === msgId ? null : cur)), 2400);
      } else {
        setVisibleCount((c) => c + 100);
        setTimeout(() => {
          const retryEl = msgRefs.current[msgId];
          if (retryEl) {
            retryEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            setHighlightedMsgId(msgId);
            setTimeout(() => setHighlightedMsgId((cur) => (cur === msgId ? null : cur)), 2400);
          }
        }, 120);
      }
    }, 50);
  }, []);

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('spx_chat_sound', next ? 'on' : 'off');
      } catch {
        // ignore storage error
      }
      toast(next ? 'Chat sounds enabled 🔊' : 'Chat sounds muted 🔇', { duration: 1800 });
      return next;
    });
  };

  // Handle deep-link query params (?thread=...&refType=task|report|product&refId=...&msgId=...)
  useEffect(() => {
    const paramThread = searchParams.get('thread');
    if (paramThread && paramThread !== activeThreadId) {
      setActiveThreadId(paramThread);
    }

    const msgIdParam = searchParams.get('msgId');
    if (msgIdParam && !loadingMessages && messages.some((m) => m.id === msgIdParam)) {
      jumpToMessage(msgIdParam);
      const next = new URLSearchParams(searchParams);
      next.delete('msgId');
      setSearchParams(next, { replace: true });
    }

    const refType = searchParams.get('refType');
    const refId = searchParams.get('refId');
    if (!refType || !refId) return;

    const key = `${refType}:${refId}`;
    if (handledRefKeyRef.current === key) return;

    if (refType === 'task' && tasks.length > 0) {
      const t = tasks.find((item: any) => item.id === refId);
      if (t) {
        handledRefKeyRef.current = key;
        const assignee = resolveChatUser(users, t.assignedTo);
        const phase = phases.find((p: any) => p.id === t.phaseId);
        const taskAtt: ChatTaskAttachment = {
          kind: 'task',
          id: t.id,
          title: t.title,
          status: t.status,
          priority: t.priority,
          assignedToName: assignee?.name,
          productId: t.productId || phase?.productId,
        };
        setLinkedTasks((prev) => (prev.some((x) => x.id === t.id) ? prev : [...prev, taskAtt]));
        const matchedProd = matchProductByTagOrId(t.productId || phase?.productId);
        if (matchedProd) {
          setSelectedProducts((prev) =>
            prev.some((p) => p.id === matchedProd.id)
              ? prev
              : [
                  ...prev,
                  {
                    kind: 'product',
                    id: matchedProd.id,
                    tag: matchedProd.tag,
                    name: matchedProd.shortName,
                  },
                ]
          );
        }
        setActiveThreadId(paramThread || LAB_FEED_THREAD_ID);
        textareaRef.current?.focus();
      }
    } else if (refType === 'report' && dailyReports.length > 0) {
      const r = dailyReports.find((item: any) => item.id === refId);
      if (r) {
        handledRefKeyRef.current = key;
        const author = resolveChatUser(users, r.uid || r.userId);
        const reportAtt: ChatReportAttachment = {
          kind: 'report',
          id: r.id,
          date: r.date || '',
          userName: r.userName || author?.name || 'Engineer',
          productTag: r.productTag,
          snippet: String(r.accomplishments || r.tasksCompleted || '').slice(0, 140),
        };
        setLinkedReports((prev) => (prev.some((x) => x.id === r.id) ? prev : [...prev, reportAtt]));
        const matchedProd = matchProductByTagOrId(r.productTag);
        if (matchedProd) {
          setSelectedProducts((prev) =>
            prev.some((p) => p.id === matchedProd.id)
              ? prev
              : [
                  ...prev,
                  {
                    kind: 'product',
                    id: matchedProd.id,
                    tag: matchedProd.tag,
                    name: matchedProd.shortName,
                  },
                ]
          );
        }
        setActiveThreadId(paramThread || LAB_FEED_THREAD_ID);
        textareaRef.current?.focus();
      }
    } else if (refType === 'product') {
      const matchedProd = matchProductByTagOrId(refId);
      if (matchedProd) {
        handledRefKeyRef.current = key;
        setSelectedProducts((prev) =>
          prev.some((p) => p.id === matchedProd.id)
            ? prev
            : [
                ...prev,
                {
                  kind: 'product',
                  id: matchedProd.id,
                  tag: matchedProd.tag,
                  name: matchedProd.shortName,
                },
              ]
        );
        setActiveThreadId(LAB_FEED_THREAD_ID);
        textareaRef.current?.focus();
      }
    }
  }, [
    searchParams,
    tasks,
    dailyReports,
    phases,
    users,
    activeThreadId,
    loadingMessages,
    messages,
    jumpToMessage,
    setSearchParams,
  ]);

  // Real-time messages listener ONLY for activeThreadId
  useEffect(() => {
    if (!activeThreadId) return;
    setLoadingMessages(true);
    firstSnapshotRef.current = true;
    setVisibleCount(60);
    setUnseenNewCount(0);
    setEmojiPickerMsgId(null);

    const q = query(collection(db, 'messages'), where('threadId', '==', activeThreadId));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: ChatMessage[] = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) }) as ChatMessage)
          .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));

        if (!firstSnapshotRef.current) {
          const added = snap.docChanges().filter((c) => c.type === 'added');
          const incomingOthers = added.filter((c) => c.doc.data().createdBy !== myUid);
          if (incomingOthers.length > 0) {
            if (soundEnabled) playMessageReceivedSound();
            if (!isNearBottomRef.current) {
              setUnseenNewCount((n) => n + incomingOthers.length);
            }
          }
        }
        firstSnapshotRef.current = false;
        setMessages(list);
        setLoadingMessages(false);
      },
      (err) => {
        console.error('TeamChat listener error:', err);
        toast.error('Failed to load messages. Please refresh.');
        setLoadingMessages(false);
      }
    );

    return () => unsub();
  }, [activeThreadId, myUid, soundEnabled]);

  // Real-time typing indicator listener for activeThreadId
  useEffect(() => {
    if (!activeThreadId || !myUid) return;
    const qTyping = query(collection(db, 'typing'), where('threadId', '==', activeThreadId));
    const unsub = onSnapshot(
      qTyping,
      (snap) => {
        const now = Date.now();
        const active: Array<{ uid: string; name: string }> = [];
        snap.docs.forEach((d) => {
          const data = d.data();
          if (data.uid && data.uid !== myUid && data.isTyping) {
            const ts = typeof data.updatedAtMs === 'number' ? data.updatedAtMs : 0;
            if (now - ts < 7000) {
              active.push({ uid: data.uid, name: data.name || 'Engineer' });
            }
          }
        });
        setTypingUsers(active);
      },
      () => {
        // Silent fallback if typing collection unavailable
      }
    );
    return () => unsub();
  }, [activeThreadId, myUid]);

  // Periodically prune stale typing indicators locally every 3s
  useEffect(() => {
    if (typingUsers.length === 0) return;
    const id = setInterval(() => {
      setTypingUsers((prev) => (prev.length > 0 ? [...prev] : prev));
    }, 3500);
    return () => clearInterval(id);
  }, [typingUsers.length]);

  const clearMyTyping = useCallback(() => {
    if (!myUid || !activeThreadId) return;
    if (typingClearTimerRef.current) {
      clearTimeout(typingClearTimerRef.current);
      typingClearTimerRef.current = null;
    }
    setDoc(
      doc(db, 'typing', `${activeThreadId}_${myUid}`),
      { threadId: activeThreadId, uid: myUid, name: myName, isTyping: false, updatedAtMs: Date.now() },
      { merge: true }
    ).catch(() => {});
  }, [activeThreadId, myUid, myName]);

  const emitMyTyping = useCallback(() => {
    if (!myUid || !activeThreadId) return;
    const now = Date.now();
    if (now - lastTypingEmitRef.current > 2500) {
      lastTypingEmitRef.current = now;
      setDoc(
        doc(db, 'typing', `${activeThreadId}_${myUid}`),
        { threadId: activeThreadId, uid: myUid, name: myName, isTyping: true, updatedAtMs: now },
        { merge: true }
      ).catch(() => {});
    }
    if (typingClearTimerRef.current) clearTimeout(typingClearTimerRef.current);
    typingClearTimerRef.current = setTimeout(() => {
      clearMyTyping();
    }, 4000);
  }, [activeThreadId, myUid, myName, clearMyTyping]);

  useEffect(() => {
    return () => clearMyTyping();
  }, [clearMyTyping]);

  // Auto-scroll when near bottom or switching threads
  useEffect(() => {
    if (!loadingMessages && isNearBottomRef.current) {
      scrollToBottom(true);
    }
  }, [messages.length, activeThreadId, loadingMessages, scrollToBottom]);

  const handleFeedScroll = () => {
    const el = feedScrollRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distFromBottom < 110;
    isNearBottomRef.current = near;
    setIsNearBottom(near);
    if (near) setUnseenNewCount(0);
  };

  const isDm = isDmThreadId(activeThreadId);
  const dmPeerId = useMemo(
    () => (isDm ? parseDmPeerId(activeThreadId, myUid) : null),
    [isDm, activeThreadId, myUid]
  );
  const dmPeer = useMemo(() => resolveChatUser(users, dmPeerId), [users, dmPeerId]);

  // Live filter counts & drawer collections
  const pinnedMessages = useMemo(() => messages.filter((m) => m.pinned), [messages]);
  const p0Messages = useMemo(() => messages.filter((m) => isMessageP0(m)), [messages]);
  const sharedFiles = useMemo(() => {
    const list: Array<{ file: ChatFileAttachment; msg: ChatMessage; senderName: string }> = [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      const s = resolveChatUser(users, m.createdBy);
      const sName = s?.name || s?.email || 'Engineer';
      for (const a of m.attachments || []) {
        if (a.kind === 'file') {
          list.push({ file: a, msg: m, senderName: sName });
        }
      }
    }
    return list;
  }, [messages, users]);

  const filterCounts = useMemo(() => {
    const counts: Record<FeedFilter, number> = {
      all: messages.length,
      blockers: 0,
      files: 0,
      pinned: 0,
      mentions: 0,
      spx_smart_switch: 0,
      spx_home: 0,
      spx_core_rcu: 0,
      spx_ir_controller: 0,
    };
    const myFirst = myName.split(' ')[0].toLowerCase();
    for (const m of messages) {
      if (isMessageP0(m)) counts.blockers += 1;
      if (m.attachments?.some((a) => a.kind === 'file')) counts.files += 1;
      if (m.pinned) counts.pinned += 1;
      if (
        m.mentions?.includes(myUid) ||
        (myFirst.length >= 3 && (m.text || '').toLowerCase().includes(`@${myFirst}`))
      ) {
        counts.mentions += 1;
      }
      for (const pid of getMessageProductIds(m)) {
        if (pid in counts) counts[pid as FeedFilter] += 1;
      }
    }
    return counts;
  }, [messages, myUid, myName]);

  // Filtered messages
  const filteredMessages = useMemo(() => {
    const q = messageSearch.trim().toLowerCase();
    return messages.filter((msg) => {
      if (!isDm) {
        if (feedFilter === 'blockers' && !isMessageP0(msg)) return false;
        if (feedFilter === 'files' && !msg.attachments?.some((a) => a.kind === 'file')) return false;
        if (feedFilter === 'pinned' && !msg.pinned) return false;
        if (
          feedFilter === 'mentions' &&
          !(
            msg.mentions?.includes(myUid) ||
            (msg.text || '').toLowerCase().includes(`@${myName.split(' ')[0].toLowerCase()}`)
          )
        ) {
          return false;
        }
        if (
          feedFilter === 'spx_smart_switch' ||
          feedFilter === 'spx_home' ||
          feedFilter === 'spx_core_rcu' ||
          feedFilter === 'spx_ir_controller'
        ) {
          if (!getMessageProductIds(msg).includes(feedFilter)) return false;
        }
      }

      if (q) {
        const sender = resolveChatUser(users, msg.createdBy);
        const hay = [
          msg.text,
          sender?.name,
          ...(msg.attachments || []).map(
            (a: any) => `${a.name || ''} ${a.title || ''} ${a.userName || ''} ${a.tag || ''}`
          ),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [messages, feedFilter, messageSearch, isDm, myUid, myName, users]);

  const displayedMessages = useMemo(() => {
    if (filteredMessages.length <= visibleCount) return filteredMessages;
    return filteredMessages.slice(filteredMessages.length - visibleCount);
  }, [filteredMessages, visibleCount]);

  // Autocomplete items
  const autocompleteItems = useMemo<AutocompleteItem[]>(() => {
    if (!acMode) return [];
    const q = acQuery.trim().toLowerCase();

    if (acMode === '@') {
      const items: AutocompleteItem[] = [];
      if (!isDm && (!q || 'everyone'.includes(q) || 'all'.includes(q) || 'team'.includes(q))) {
        items.push({
          type: 'everyone',
          id: 'everyone',
          label: 'Everyone',
          subtitle: `Notify all ${activeMembers.length} active engineers`,
        });
      }
      activeMembers
        .filter((u) => u.uid !== myUid)
        .filter(
          (u) =>
            !q ||
            String(u.name || '').toLowerCase().includes(q) ||
            String(u.role || '').toLowerCase().includes(q)
        )
        .slice(0, 8)
        .forEach((u) => {
          items.push({
            type: 'user',
            id: u.uid,
            label: u.name || u.email,
            subtitle: u.role || 'Engineer',
            user: u,
          });
        });
      return items;
    }

    const items: AutocompleteItem[] = [];
    CHAT_PRODUCTS.filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.tag.toLowerCase().includes(q) ||
        p.shortName.toLowerCase().includes(q)
    ).forEach((p) => {
      items.push({
        type: 'product',
        id: p.id,
        label: `#${p.tag}`,
        subtitle: p.name,
        product: p,
      });
    });

    tasks
      .filter((t: any) => String(t.status || '').toLowerCase() !== 'completed')
      .filter((t: any) => !q || String(t.title || '').toLowerCase().includes(q))
      .slice(0, 6)
      .forEach((t: any) => {
        const assignee = resolveChatUser(users, t.assignedTo);
        items.push({
          type: 'task',
          id: t.id,
          label: t.title,
          subtitle: `Task • ${t.status || 'Open'}${assignee?.name ? ` • ${assignee.name}` : ''}`,
          task: t,
        });
      });

    [...dailyReports]
      .sort((a: any, b: any) => String(b.date || '').localeCompare(String(a.date || '')))
      .filter((r: any) => {
        if (!q) return true;
        return (
          String(r.userName || '').toLowerCase().includes(q) ||
          String(r.date || '').includes(q) ||
          String(r.accomplishments || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 5)
      .forEach((r: any) => {
        const author = resolveChatUser(users, r.uid || r.userId);
        items.push({
          type: 'report',
          id: r.id,
          label: `${r.userName || author?.name || 'Engineer'} (${r.date || 'Report'})`,
          subtitle: `Report • ${String(r.accomplishments || '').slice(0, 60)}`,
          report: r,
        });
      });

    return items;
  }, [acMode, acQuery, isDm, activeMembers, myUid, tasks, dailyReports, users]);

  useEffect(() => {
    setAcIndex(0);
  }, [acMode, acQuery]);

  const handleDraftChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    const caret = e.target.selectionStart ?? val.length;
    setDraftText(val);
    if (val.trim()) emitMyTyping();
    else clearMyTyping();

    const textBeforeCaret = val.slice(0, caret);
    const match = textBeforeCaret.match(/(?:^|\s)([@#])([^\s@#]{0,30})$/);
    if (match) {
      setAcMode(match[1] as '@' | '#');
      setAcQuery(match[2] || '');
      setAcStartIndex(caret - match[2].length - 1);
    } else {
      setAcMode(null);
      setAcQuery('');
    }
  };

  const applyAutocompleteItem = (item: AutocompleteItem) => {
    const caret = textareaRef.current?.selectionStart ?? draftText.length;
    const before = draftText.slice(0, acStartIndex);
    const after = draftText.slice(caret);

    if (item.type === 'everyone') {
      setDraftText(`${before}@Everyone ${after}`);
    } else if (item.type === 'user') {
      setDraftText(`${before}@${item.label} ${after}`);
    } else if (item.type === 'product') {
      setDraftText(`${before}#${item.product.tag} ${after}`);
      setSelectedProducts((prev) =>
        prev.some((p) => p.id === item.product.id)
          ? prev
          : [
              ...prev,
              {
                kind: 'product',
                id: item.product.id,
                tag: item.product.tag,
                name: item.product.shortName,
              },
            ]
      );
    } else if (item.type === 'task') {
      setDraftText(`${before}${after}`.trimStart());
      const assignee = resolveChatUser(users, item.task.assignedTo);
      const phase = phases.find((p: any) => p.id === item.task.phaseId);
      setLinkedTasks((prev) =>
        prev.some((x) => x.id === item.task.id)
          ? prev
          : [
              ...prev,
              {
                kind: 'task',
                id: item.task.id,
                title: item.task.title,
                status: item.task.status,
                priority: item.task.priority,
                assignedToName: assignee?.name,
                productId: item.task.productId || phase?.productId,
              },
            ]
      );
    } else if (item.type === 'report') {
      setDraftText(`${before}${after}`.trimStart());
      const author = resolveChatUser(users, item.report.uid || item.report.userId);
      setLinkedReports((prev) =>
        prev.some((x) => x.id === item.report.id)
          ? prev
          : [
              ...prev,
              {
                kind: 'report',
                id: item.report.id,
                date: item.report.date || '',
                userName: item.report.userName || author?.name || 'Engineer',
                productTag: item.report.productTag,
                snippet: String(item.report.accomplishments || '').slice(0, 140),
              },
            ]
      );
    }

    setAcMode(null);
    setAcQuery('');
    setTimeout(() => textareaRef.current?.focus(), 0);
  };

  const triggerToolbarToken = (symbol: '@' | '#') => {
    const el = textareaRef.current;
    const prefix = draftText.length > 0 && !draftText.endsWith(' ') ? ' ' : '';
    const next = `${draftText}${prefix}${symbol}`;
    setDraftText(next);
    setAcMode(symbol);
    setAcQuery('');
    setAcStartIndex(next.length - 1);
    setTimeout(() => {
      if (el) {
        el.focus();
        el.selectionStart = el.selectionEnd = next.length;
      }
    }, 0);
  };

  const applyQuickTemplate = (tpl: (typeof QUICK_TEMPLATES)[number]) => {
    setDraftText(tpl.text);
    setIsP0Blocker(tpl.p0 && !isDm);
    setShowTemplateMenu(false);
    setTimeout(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.selectionStart = el.selectionEnd = tpl.text.length;
      }
    }, 0);
  };

  const handleUploadFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;

    const currentTotal =
      pendingFiles.length +
      selectedProducts.length +
      linkedTasks.length +
      linkedReports.length +
      (isP0Blocker ? 1 : 0);
    if (currentTotal + list.length > 10) {
      toast.error('Maximum 10 attachments/references per message.');
      return;
    }

    setUploadingCount((c) => c + list.length);
    for (const file of list) {
      try {
        setUploadProgress(15);
        const uploaded = await uploadChatAttachmentToDrive(file, file.name, (p) =>
          setUploadProgress(p)
        );
        setPendingFiles((prev) => [...prev, uploaded]);
        toast.success(`Uploaded ${file.name}`);
      } catch (err: any) {
        console.error('Chat file upload error:', err);
        toast.error(`Failed to upload ${file.name}: ${err?.message || 'Upload error'}`);
      } finally {
        setUploadingCount((c) => Math.max(0, c - 1));
        setUploadProgress(0);
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].kind === 'file') {
        const f = items[i].getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      handleUploadFiles(pastedFiles);
    }
  };

  const handleSendMessage = async () => {
    if (!myUid || isSending || uploadingCount > 0) return;
    const trimmed = draftText.trim();
    const hasAttachments =
      pendingFiles.length > 0 ||
      selectedProducts.length > 0 ||
      linkedTasks.length > 0 ||
      linkedReports.length > 0;

    if (!trimmed && !hasAttachments) return;

    const autoProductMap = new Map<string, ChatProductAttachment>();
    selectedProducts.forEach((p) => autoProductMap.set(p.id, p));
    const hashMatches = trimmed.match(/#[A-Za-z0-9_-]+/g) || [];
    for (const token of hashMatches) {
      const matched = matchProductByTagOrId(token);
      if (matched && !autoProductMap.has(matched.id)) {
        autoProductMap.set(matched.id, {
          kind: 'product',
          id: matched.id,
          tag: matched.tag,
          name: matched.shortName,
        });
      }
    }

    const attachments: ChatAttachment[] = [
      ...(isP0Blocker ? [{ kind: 'blocker' as const, severity: 'P0' as const }] : []),
      ...Array.from(autoProductMap.values()),
      ...linkedTasks,
      ...linkedReports,
      ...pendingFiles,
    ].slice(0, 10);

    const { uids: mentionedUids, everyone } = extractMentionedUidsFromText(trimmed, users, myUid);
    const finalText =
      isP0Blocker && !/^\[?\s*P0\s*\]?/i.test(trimmed)
        ? `[P0] ${trimmed}`
        : trimmed ||
          (pendingFiles.length > 0 ? `Shared ${pendingFiles.length} file(s)` : 'Shared reference');

    const payload: Record<string, any> = {
      text: finalText.slice(0, 10000),
      createdBy: myUid,
      createdAt: new Date().toISOString(),
      threadId: activeThreadId,
      pinned: false,
      reactions: {},
      mentions: mentionedUids,
      read: false,
    };
    if (attachments.length > 0) payload.attachments = attachments;
    if (replyTo?.id) payload.parentId = replyTo.id;

    try {
      setIsSending(true);
      clearMyTyping();
      const docRef = await addDoc(collection(db, 'messages'), stripUndefinedDeep(payload));
      if (soundEnabled) playMessageSentSound();

      setDraftText('');
      setIsP0Blocker(false);
      setSelectedProducts([]);
      setLinkedTasks([]);
      setLinkedReports([]);
      setPendingFiles([]);
      setReplyTo(null);
      setAcMode(null);
      isNearBottomRef.current = true;
      setIsNearBottom(true);

      if (searchParams.get('refId')) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('refType');
        nextParams.delete('refId');
        setSearchParams(nextParams, { replace: true });
        handledRefKeyRef.current = null;
      }

      const notifyTargets = new Set<string>(mentionedUids);
      if (isDm && dmPeerId && dmPeerId !== myUid) notifyTargets.add(dmPeerId);
      if (isP0Blocker && !isDm) {
        activeMembers
          .filter((u) => u.role === 'admin' && u.uid !== myUid)
          .forEach((u) => notifyTargets.add(u.uid));
      }

      if (notifyTargets.size > 0) {
        const title = isP0Blocker
          ? `🚨 [P0 Blocker] ${myName} in #Lab Feed`
          : isDm
            ? `💬 Direct message from ${myName}`
            : everyone
              ? `📣 ${myName} mentioned @Everyone in #Lab Feed`
              : `💬 ${myName} mentioned you in #Lab Feed`;

        dispatchMentionNotifications({
          recipientUids: Array.from(notifyTargets),
          users,
          senderUid: myUid,
          senderName: myName,
          title,
          message: finalText,
          url: `/chat?thread=${encodeURIComponent(activeThreadId)}&msgId=${encodeURIComponent(docRef.id)}`,
          type: isP0Blocker ? 'p0_blocker' : isDm ? 'chat_dm' : 'mention',
        });
      }

      if (isP0Blocker && sendP0ToTelegram && !isDm) {
        const tgRes = await notifyTelegramP0ChatBlocker({
          senderName: myName,
          senderRole: profile?.role,
          text: finalText,
          productTags: Array.from(autoProductMap.values()).map((p) => p.name),
          linkedTaskTitle: linkedTasks[0]?.title,
          threadId: activeThreadId,
        });
        if (tgRes.sent) {
          toast.success('P0 Blocker posted & sent to Telegram 🚨');
        }
      }
    } catch (err: any) {
      console.error('Failed to send message:', err);
      toast.error(err?.message || 'Could not send message.');
    } finally {
      setIsSending(false);
    }
  };

  const handleSaveEdit = async (msg: ChatMessage) => {
    const trimmed = editingText.trim();
    if (!trimmed || trimmed === msg.text) {
      setEditingMsgId(null);
      return;
    }
    try {
      await updateDoc(doc(db, 'messages', msg.id), {
        text: trimmed.slice(0, 10000),
        editedAt: new Date().toISOString(),
      });
      setEditingMsgId(null);
      toast.success('Message updated');
    } catch (err) {
      console.error('Edit failed:', err);
      toast.error('Could not edit message');
    }
  };

  const normalizeReactionsToEmojiMap = (
    raw?: Record<string, string[]>
  ): Array<[string, string[]]> => {
    const byEmoji: Record<string, Set<string>> = {};
    for (const [key, list] of Object.entries(raw || {})) {
      if (!Array.isArray(list) || list.length === 0) continue;
      // New secure Firestore schema: reactions[uid] = [emoji1, emoji2, ...]
      if (/^[a-zA-Z0-9_-]{12,}$/.test(key)) {
        for (const em of list) {
          if (!em) continue;
          if (!byEmoji[em]) byEmoji[em] = new Set();
          byEmoji[em].add(key);
        }
      } else {
        // Legacy schema: reactions[emoji] = [uid1, uid2, ...]
        if (!byEmoji[key]) byEmoji[key] = new Set();
        for (const u of list) {
          if (u) byEmoji[key].add(u);
        }
      }
    }
    return Object.entries(byEmoji).map(([em, set]) => [em, Array.from(set)]);
  };

  const handleToggleReaction = async (msg: ChatMessage, emoji: string) => {
    if (!myUid) return;
    setEmojiPickerMsgId(null);
    const current = { ...(msg.reactions || {}) };
    const myEmojis = Array.isArray(current[myUid]) ? [...current[myUid]] : [];
    const idx = myEmojis.indexOf(emoji);
    const adding = idx < 0;
    if (idx >= 0) myEmojis.splice(idx, 1);
    else if (myEmojis.length < 10) myEmojis.push(emoji);

    if (myEmojis.length === 0) delete current[myUid];
    else current[myUid] = myEmojis;

    if (adding && soundEnabled) playReactionSound();

    try {
      await updateDoc(doc(db, 'messages', msg.id), { reactions: current });
    } catch (err) {
      console.error('Reaction update failed:', err);
      toast.error('Could not update reaction');
    }
  };

  const insertComposerEmoji = (emoji: string) => {
    const el = textareaRef.current;
    if (!el) {
      setDraftText((prev) => `${prev}${emoji}`);
      setShowComposerEmoji(false);
      return;
    }
    const start = el.selectionStart ?? draftText.length;
    const end = el.selectionEnd ?? draftText.length;
    const next = `${draftText.slice(0, start)}${emoji}${draftText.slice(end)}`;
    setDraftText(next);
    setShowComposerEmoji(false);
    setTimeout(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = start + emoji.length;
    }, 0);
  };

  const cleanupVoiceStream = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  };

  useEffect(() => {
    return () => cleanupVoiceStream();
  }, []);

  const startVoiceRecording = async () => {
    if (isRecording || isUploadingVoice) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast.error('Voice recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';

      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      cancelRecordingFlagRef.current = false;
      recordingStartMsRef.current = Date.now();
      setRecordingSec(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const wasCancelled = cancelRecordingFlagRef.current;
        const elapsedSec = Math.max(1, Math.round((Date.now() - recordingStartMsRef.current) / 1000));
        const mimeType = recorder.mimeType || 'audio/webm';
        const chunks = [...audioChunksRef.current];
        cleanupVoiceStream();
        setIsRecording(false);
        setRecordingSec(0);

        if (wasCancelled || chunks.length === 0 || !myUid) return;

        const blob = new Blob(chunks, { type: mimeType });
        const ext = mimeType.includes('mp4') ? 'm4a' : 'webm';
        const filename = `voice-note-${new Date().toISOString().replace(/[:.]/g, '-')}.${ext}`;

        try {
          setIsUploadingVoice(true);
          const uploaded = await uploadChatAttachmentToDrive(blob, filename);
          const voiceAtt: ChatFileAttachment = {
            ...uploaded,
            mimeType: mimeType.split(';')[0] || 'audio/webm',
            durationSec: elapsedSec,
          };

          const m = Math.floor(elapsedSec / 60);
          const s = elapsedSec % 60;
          const durLabel = `${m}:${String(s).padStart(2, '0')}`;

          const payload: Record<string, any> = {
            text: `🎙️ Voice note (${durLabel})`,
            createdBy: myUid,
            createdAt: new Date().toISOString(),
            threadId: activeThreadId,
            attachments: [
              ...selectedProducts,
              voiceAtt,
            ].slice(0, 10),
            pinned: false,
            reactions: {},
            mentions: [],
            read: false,
          };
          if (replyTo?.id) payload.parentId = replyTo.id;

          const docRef = await addDoc(collection(db, 'messages'), stripUndefinedDeep(payload));
          if (soundEnabled) playMessageSentSound();
          setReplyTo(null);
          setSelectedProducts([]);

          if (isDm && dmPeerId && dmPeerId !== myUid) {
            dispatchMentionNotifications({
              recipientUids: [dmPeerId],
              users,
              senderUid: myUid,
              senderName: myName,
              title: `🎙️ Voice note from ${myName}`,
              message: `Voice note (${durLabel})`,
              url: `/chat?thread=${encodeURIComponent(activeThreadId)}&msgId=${encodeURIComponent(docRef.id)}`,
              type: 'chat_dm',
            });
          }
        } catch (err: any) {
          console.error('Voice note upload failed:', err);
          toast.error(err?.message || 'Failed to send voice note');
        } finally {
          setIsUploadingVoice(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
      recordingTimerRef.current = setInterval(() => {
        setRecordingSec(Math.round((Date.now() - recordingStartMsRef.current) / 1000));
      }, 500);
    } catch (err: any) {
      cleanupVoiceStream();
      toast.error(
        err?.name === 'NotAllowedError'
          ? 'Microphone permission denied. Please allow mic access.'
          : 'Could not start microphone recording.'
      );
    }
  };

  const cancelVoiceRecording = () => {
    cancelRecordingFlagRef.current = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupVoiceStream();
      setIsRecording(false);
      setRecordingSec(0);
    }
  };

  const stopAndSendVoiceRecording = () => {
    cancelRecordingFlagRef.current = false;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleTogglePin = async (msg: ChatMessage) => {
    if (!isAdmin && msg.createdBy !== myUid) return;
    try {
      await updateDoc(doc(db, 'messages', msg.id), { pinned: !msg.pinned });
      toast.success(msg.pinned ? 'Message unpinned' : 'Message pinned 📌');
    } catch (err) {
      console.error('Pin update failed:', err);
      toast.error('Could not update pin');
    }
  };

  const handleCopyMessageLink = (msg: ChatMessage) => {
    const url = `${window.location.origin}/chat?thread=${encodeURIComponent(activeThreadId)}&msgId=${encodeURIComponent(msg.id)}`;
    navigator.clipboard?.writeText(url).then(
      () => toast.success('Message link copied 🔗'),
      () => toast.error('Could not copy link')
    );
  };

  const handleDeleteMessage = async (msg: ChatMessage) => {
    if (!isAdmin && msg.createdBy !== myUid) return;
    if (!window.confirm('Delete this message permanently?')) return;
    try {
      await deleteDoc(doc(db, 'messages', msg.id));
      toast.success('Message deleted');
    } catch (err) {
      console.error('Delete message failed:', err);
      toast.error('Could not delete message');
    }
  };

  const openCreateTaskFromMessage = (msg: ChatMessage) => {
    const cleanText = (msg.text || '').replace(/^\[?\s*P0\s*\]?\s*/i, '').trim();
    const firstLine = cleanText.split('\n')[0].slice(0, 95);
    const prodIds = getMessageProductIds(msg);
    setTaskModalMsg(msg);
    setNewTaskTitle(firstLine || 'Follow up on chat issue');
    setNewTaskOutput(cleanText);
    setNewTaskProductId(prodIds[0] || 'spx_smart_switch');
    setNewTaskAssignee(msg.mentions?.[0] || msg.createdBy || myUid);
    setNewTaskPriority(isMessageP0(msg) ? 'High' : 'Medium');
  };

  const handleCreateTaskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim() || !myUid) return;

    const matchingPhase =
      phases.find((p: any) => p.productId === newTaskProductId && p.status === 'In Progress') ||
      phases.find((p: any) => p.productId === newTaskProductId) ||
      phases[0];

    try {
      setIsCreatingTask(true);
      const taskRef = await addDoc(collection(db, 'tasks'), {
        title: newTaskTitle.trim(),
        expectedOutput: newTaskOutput.trim() || newTaskTitle.trim(),
        productId: newTaskProductId,
        phaseId: matchingPhase?.id || '',
        assignedTo: newTaskAssignee || myUid,
        status: 'Pending',
        priority: newTaskPriority,
        dueDate: newTaskDueDate,
        createdBy: myUid,
        createdAt: new Date().toISOString(),
      });

      if (newTaskAssignee && newTaskAssignee !== myUid) {
        dispatchMentionNotifications({
          recipientUids: [newTaskAssignee],
          users,
          senderUid: myUid,
          senderName: myName,
          title: '📋 New Task Created from Chat',
          message: newTaskTitle.trim(),
          url: `/tasks?taskId=${taskRef.id}`,
          type: 'task_comment',
        });
      }

      toast.success('Task created and linked!');
      setTaskModalMsg(null);
    } catch (err: any) {
      console.error('Failed to create task from chat:', err);
      toast.error(err?.message || 'Failed to create task');
    } finally {
      setIsCreatingTask(false);
    }
  };

  const renderMessageText = (text: string) => {
    const parts = text.split(/(\[P0\]|@[A-Za-z0-9_]+(?:\s+[A-Za-z0-9_]+)?|#[A-Za-z0-9_-]+)/g);
    return parts.map((part, idx) => {
      if (!part) return null;
      if (/^\[P0\]$/i.test(part)) {
        return (
          <span
            key={idx}
            className="inline-flex items-center px-1.5 py-0.5 mr-1 rounded text-[10px] font-black uppercase bg-rose-600 text-white align-middle"
          >
            P0
          </span>
        );
      }
      if (part.startsWith('@')) {
        const isMe =
          part.toLowerCase().includes(myName.split(' ')[0].toLowerCase()) ||
          /^@(everyone|all|team)$/i.test(part);
        return (
          <span
            key={idx}
            className={cn(
              'inline-block px-1.5 py-0.2 rounded-md font-bold text-[12.5px]',
              isMe
                ? 'bg-amber-100 text-amber-900 border border-amber-300/80'
                : 'bg-sky-50 text-[#116b96] border border-sky-200/80'
            )}
          >
            {part}
          </span>
        );
      }
      if (part.startsWith('#')) {
        const matchedProd = matchProductByTagOrId(part);
        if (matchedProd) {
          return (
            <button
              key={idx}
              type="button"
              onClick={() => {
                if (!isDm) setFeedFilter(matchedProd.id as FeedFilter);
              }}
              className={cn(
                'inline-flex items-center px-1.5 py-0.2 rounded-md text-[11.5px] font-bold border cursor-pointer hover:opacity-80 transition-opacity',
                matchedProd.badgeClass
              )}
            >
              {part}
            </button>
          );
        }
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  };

  const switchThread = (threadId: string) => {
    clearMyTyping();
    setActiveThreadId(threadId);
    setShowMobileRail(false);
    setMobileView('chat');
    setActiveActionMsgId(null);
    setShowMobileTools(false);
    setFeedFilter('all');
    setEditingMsgId(null);
    markThreadRead(threadId);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('thread', threadId);
    nextParams.delete('msgId');
    setSearchParams(nextParams, { replace: true });
  };

  // Mark active thread read locally + send ✓✓ Firestore read receipts for incoming messages
  useEffect(() => {
    if (!myUid || !activeThreadId || loadingMessages) return;
    if (mobileView !== 'chat' && typeof window !== 'undefined' && window.innerWidth < 768) return;

    const latestTs = messages.length > 0 ? messages[messages.length - 1].createdAt : undefined;
    markThreadRead(activeThreadId, latestTs);

    const unreadFromOthers = messages
      .filter((m) => m.createdBy !== myUid && m.read !== true)
      .slice(-15);

    if (unreadFromOthers.length > 0) {
      Promise.allSettled(
        unreadFromOthers.map((m) => updateDoc(doc(db, 'messages', m.id), { read: true }))
      );
    }
  }, [activeThreadId, messages, loadingMessages, myUid, markThreadRead, mobileView]);

  const filteredDmMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return dmMembers;
    return dmMembers.filter(
      (u) =>
        String(u.name || '').toLowerCase().includes(q) ||
        String(u.role || '').toLowerCase().includes(q)
    );
  }, [dmMembers, memberSearch]);

  const activeProductsForTaskModal = useMemo(() => {
    const active = products.filter((p: any) => p.status !== 'On Hold');
    return active.length > 0 ? active : CHAT_PRODUCTS.map((p) => ({ id: p.id, name: p.name }));
  }, [products]);

  const labFeedUnread = unreadByThread[LAB_FEED_THREAD_ID] || 0;
  const labFeedLastMsg = lastMessageByThread[LAB_FEED_THREAD_ID];
  const otherUnreadCount = Math.max(0, totalUnread - (unreadByThread[activeThreadId] || 0));

  return (
    <div className="h-[calc(100dvh-7.1rem)] lg:h-[calc(100vh-7.25rem)] min-h-[480px] flex bg-white rounded-none lg:rounded-2xl border-0 lg:border border-slate-200/90 shadow-none lg:shadow-sm overflow-hidden relative">
      {/* Left Channel + DM Rail (Full-screen list view on mobile when mobileView === 'list') */}
      <aside
        className={cn(
          'shrink-0 bg-[#070D19] text-slate-200 flex-col border-r border-slate-800/90 z-30',
          'w-full md:w-64 lg:w-72',
          mobileView === 'list' ? 'flex' : 'hidden md:flex'
        )}
      >
        <div className="px-4 py-3.5 border-b border-slate-800/80 flex items-center justify-between bg-gradient-to-r from-[#0B1426] to-[#070D19]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#2098D0]/20 border border-[#2098D0]/40 flex items-center justify-center text-[#38BDF8] shadow-inner">
              <MessageSquare className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-xs font-extrabold text-white tracking-tight">SPX Team Chat</h1>
              <p className="text-[10px] text-emerald-400 font-semibold flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                {onlineCount} online • {activeMembers.length} active
              </p>
            </div>
          </div>
          {totalUnread > 0 && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500 text-white">
              {totalUnread > 99 ? '99+' : totalUnread} unread
            </span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-5">
          {/* Main Channel */}
          <div>
            <p className="px-2.5 text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-1.5">
              Main Channel
            </p>
            <button
              type="button"
              onClick={() => switchThread(LAB_FEED_THREAD_ID)}
              className={cn(
                'w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-left transition-all cursor-pointer group',
                activeThreadId === LAB_FEED_THREAD_ID
                  ? 'bg-gradient-to-r from-[#2098D0]/25 to-[#2098D0]/10 text-white border border-[#2098D0]/45 shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800/70 border border-transparent'
              )}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div
                  className={cn(
                    'w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors',
                    activeThreadId === LAB_FEED_THREAD_ID
                      ? 'bg-[#2098D0] text-white'
                      : 'bg-slate-800 text-[#38BDF8]'
                  )}
                >
                  <Hash className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-xs font-bold truncate">Lab Feed</p>
                    {labFeedLastMsg?.createdAt && (
                      <span className="text-[9px] text-slate-400 shrink-0">
                        {formatChatTime(labFeedLastMsg.createdAt)}
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-400 truncate">
                    {labFeedLastMsg?.text ? labFeedLastMsg.text.slice(0, 42) : 'All products • P0 • Files'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {labFeedUnread > 0 && (
                  <span className="min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-black bg-rose-500 text-white inline-flex items-center justify-center">
                    {labFeedUnread > 99 ? '99+' : labFeedUnread}
                  </span>
                )}
                {activeThreadId === LAB_FEED_THREAD_ID && filterCounts.blockers > 0 && labFeedUnread === 0 && (
                  <span className="px-1.5 py-0.5 rounded-full text-[9px] font-black bg-rose-500/90 text-white">
                    {filterCounts.blockers} P0
                  </span>
                )}
              </div>
            </button>

            {/* Quick Product Shortcuts */}
            <div className="mt-2 px-1 flex flex-wrap gap-1">
              {CHAT_PRODUCTS.map((p) => {
                const isSelected = activeThreadId === LAB_FEED_THREAD_ID && feedFilter === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      if (activeThreadId !== LAB_FEED_THREAD_ID) switchThread(LAB_FEED_THREAD_ID);
                      else setMobileView('chat');
                      setFeedFilter(isSelected ? 'all' : (p.id as FeedFilter));
                    }}
                    className={cn(
                      'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold transition-all cursor-pointer border',
                      isSelected
                        ? 'bg-[#2098D0]/25 text-[#5CC2F2] border-[#2098D0]/50'
                        : 'bg-slate-900/80 text-slate-400 border-slate-800 hover:text-slate-200 hover:border-slate-700'
                    )}
                  >
                    <span className={cn('w-1.5 h-1.5 rounded-full', p.dotClass)} />
                    {p.shortName}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Direct Messages */}
          <div>
            <div className="px-2.5 flex items-center justify-between mb-2">
              <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
                Direct Messages
              </p>
              <span className="text-[10px] text-slate-500 font-semibold">{dmMembers.length}</span>
            </div>

            <div className="relative mb-2 px-1">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Find engineer..."
                className="w-full pl-8 pr-2.5 py-2 md:py-1.5 rounded-lg bg-slate-900/90 border border-slate-800 text-xs md:text-[11px] text-slate-200 placeholder-slate-500 focus:outline-none focus:border-[#2098D0] transition-colors"
              />
            </div>

            <div className="space-y-1 md:space-y-0.5">
              {filteredDmMembers.map((member) => {
                const dmId = buildDmThreadId(myUid, member.uid);
                const isActive = activeThreadId === dmId;
                const online = isUserRecentlyOnline(member.lastSeen);
                const dmUnread = unreadByThread[dmId] || 0;
                const dmLast = lastMessageByThread[dmId];
                return (
                  <button
                    key={member.uid}
                    type="button"
                    onClick={() => switchThread(dmId)}
                    className={cn(
                      'w-full flex items-center gap-2.5 px-2.5 py-2.5 md:py-2 rounded-xl text-left transition-all cursor-pointer',
                      isActive
                        ? 'bg-[#2098D0]/20 text-white border border-[#2098D0]/40'
                        : dmUnread > 0
                          ? 'bg-slate-800/60 text-white border border-slate-700/80'
                          : 'text-slate-300 hover:bg-slate-800/70 border border-transparent'
                    )}
                  >
                    <div className="relative shrink-0">
                      <UserAvatar user={member} sizeClass="w-9 h-9 md:w-8 md:h-8" textClass="text-[11px]" />
                      <span
                        className={cn(
                          'w-2.5 h-2.5 rounded-full border-2 border-[#070D19] absolute -bottom-0.5 -right-0.5',
                          online ? 'bg-emerald-400' : 'bg-slate-600'
                        )}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p className={cn('text-xs truncate', dmUnread > 0 ? 'font-extrabold text-white' : 'font-semibold')}>
                            {member.name || member.email}
                          </p>
                          {member.workMode && (
                            <span
                              className={cn(
                                'px-1.5 py-0.2 rounded text-[8px] font-extrabold uppercase shrink-0 border',
                                member.workMode === 'In Lab'
                                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                                  : member.workMode === 'Testing'
                                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                                    : member.workMode === 'Deep Focus'
                                      ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30'
                                      : 'bg-sky-500/20 text-sky-300 border-sky-500/30'
                              )}
                            >
                              {member.workMode === 'Testing' ? 'Testing' : member.workMode}
                            </span>
                          )}
                        </div>
                        {dmLast?.createdAt && (
                          <span className="text-[9px] text-slate-400 shrink-0">
                            {formatChatTime(dmLast.createdAt)}
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-400 truncate flex items-center gap-1">
                        {dmLast?.text ? (
                          <span className="truncate">
                            {dmLast.createdBy === myUid ? 'You: ' : ''}
                            {dmLast.text}
                          </span>
                        ) : (
                          <>
                            <span className="capitalize">{member.role || 'Engineer'}</span>
                            {online && <span className="text-emerald-400">• online</span>}
                          </>
                        )}
                      </p>
                    </div>
                    {dmUnread > 0 && (
                      <span className="min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-black bg-[#2098D0] text-white inline-flex items-center justify-center shrink-0">
                        {dmUnread > 99 ? '99+' : dmUnread}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </aside>

      {/* Center Conversation Workspace (hidden on mobile when viewing chats list) */}
      <div
        style={{
          backgroundImage: isDarkChat
            ? 'radial-gradient(rgba(148,163,184,0.12) 1px, transparent 1px)'
            : 'radial-gradient(rgba(100,116,139,0.14) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
        className={cn(
          'flex-1 flex-col min-w-0 relative transition-colors duration-200',
          isDarkChat ? 'bg-[#080F1E]' : 'bg-[#F4F7FB]',
          mobileView === 'chat' ? 'flex' : 'hidden md:flex'
        )}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingOver(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setIsDraggingOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingOver(false);
          if (e.dataTransfer.files?.length) handleUploadFiles(e.dataTransfer.files);
        }}
      >
        {/* Drag Overlay */}
        <AnimatePresence>
          {isDraggingOver && (
            <motion.div
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              className="absolute inset-3 z-30 rounded-2xl border-2 border-dashed border-[#2098D0] bg-sky-50/95 backdrop-blur-xs flex flex-col items-center justify-center gap-2 pointer-events-none shadow-lg"
            >
              <div className="w-12 h-12 rounded-2xl bg-[#2098D0]/15 text-[#2098D0] flex items-center justify-center">
                <Paperclip className="w-6 h-6" />
              </div>
              <p className="text-sm font-extrabold text-slate-900">
                Drop files to upload to Google Drive (Chat Attachments)
              </p>
              <p className="text-xs text-slate-500">Images, PDFs, Gerber, Excel, Logs supported</p>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Slim Glass Top Header */}
        <header
          className={cn(
            'px-3 sm:px-4 py-2 backdrop-blur-md border-b flex items-center justify-between gap-2 shrink-0 transition-colors',
            isDarkChat
              ? 'bg-[#0B1324]/92 border-slate-800/90'
              : 'bg-white/92 border-slate-200/80'
          )}
        >
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileView('list')}
              className={cn(
                'relative inline-flex items-center justify-center p-2 rounded-xl border md:hidden cursor-pointer active:scale-95',
                isDarkChat
                  ? 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              )}
              aria-label="Back to chats list"
            >
              <ArrowLeft className="w-4 h-4" />
              {otherUnreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center">
                  {otherUnreadCount > 9 ? '9+' : otherUnreadCount}
                </span>
              )}
            </button>

            {isDm ? (
              <button
                type="button"
                onClick={() => dmPeer && setProfileModalMember(dmPeer)}
                className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer hover:opacity-90"
              >
                <div className="relative">
                  <UserAvatar user={dmPeer} sizeClass="w-8 h-8" textClass="text-[11px]" />
                  <span
                    className={cn(
                      'w-2.5 h-2.5 rounded-full border-2 absolute -bottom-0.5 -right-0.5',
                      isDarkChat ? 'border-[#0B1324]' : 'border-white',
                      isUserRecentlyOnline(dmPeer?.lastSeen) ? 'bg-emerald-500' : 'bg-slate-400'
                    )}
                  />
                </div>
                <div className="min-w-0">
                  <h2 className={cn('text-sm font-extrabold truncate', isDarkChat ? 'text-white' : 'text-slate-900')}>
                    {dmPeer?.name || dmPeer?.email || 'Direct Message'}
                  </h2>
                  <p className={cn('text-[10.5px] capitalize truncate', isDarkChat ? 'text-slate-400' : 'text-slate-500')}>
                    {isUserRecentlyOnline(dmPeer?.lastSeen) ? '● Online' : 'Offline'} • {dmPeer?.role || 'Team Member'}
                  </p>
                </div>
              </button>
            ) : (
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#2098D0]/25 to-sky-500/15 border border-[#2098D0]/35 flex items-center justify-center text-[#38BDF8] shrink-0">
                  <Hash className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className={cn('text-sm font-extrabold truncate', isDarkChat ? 'text-white' : 'text-slate-900')}>
                      Lab Feed
                    </h2>
                    <span
                      className={cn(
                        'hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold',
                        isDarkChat ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                      )}
                    >
                      {activeMembers.length} members
                    </span>
                  </div>
                  <p className={cn('text-[10.5px] truncate', isDarkChat ? 'text-slate-400' : 'text-slate-500')}>
                    @ mention • # products &amp; tasks • ``` code
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <AnimatePresence initial={false}>
              {showSearchBar ? (
                <motion.div
                  initial={{ width: 0, opacity: 0 }}
                  animate={{ width: 170, opacity: 1 }}
                  exit={{ width: 0, opacity: 0 }}
                  className="relative overflow-hidden"
                >
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    autoFocus
                    value={messageSearch}
                    onChange={(e) => setMessageSearch(e.target.value)}
                    placeholder="Search..."
                    className={cn(
                      'w-full pl-8 pr-7 py-1.5 rounded-xl border text-xs focus:outline-none',
                      isDarkChat
                        ? 'bg-slate-900 border-slate-700 text-slate-100 placeholder-slate-500 focus:border-[#2098D0]'
                        : 'bg-slate-50 border-slate-200 text-slate-800 focus:bg-white focus:border-[#2098D0]'
                    )}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setMessageSearch('');
                      setShowSearchBar(false);
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </motion.div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowSearchBar(true)}
                  className={cn(
                    'p-1.5 rounded-xl border transition-colors cursor-pointer',
                    isDarkChat
                      ? 'bg-slate-900/80 text-slate-300 border-slate-700 hover:bg-slate-800'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  )}
                  title="Search chat"
                >
                  <Search className="w-4 h-4" />
                </button>
              )}
            </AnimatePresence>

            <button
              type="button"
              onClick={toggleChatTheme}
              className={cn(
                'p-1.5 rounded-xl border transition-colors cursor-pointer',
                isDarkChat
                  ? 'bg-slate-900/80 text-amber-300 border-slate-700 hover:bg-slate-800'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              )}
              title={isDarkChat ? 'Switch to Light Chat' : 'Switch to Dark Chat'}
            >
              {isDarkChat ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={toggleSound}
              className={cn(
                'p-1.5 rounded-xl border transition-colors cursor-pointer',
                isDarkChat
                  ? soundEnabled
                    ? 'bg-slate-900/80 text-slate-300 border-slate-700 hover:bg-slate-800'
                    : 'bg-slate-900/40 text-slate-500 border-slate-800'
                  : soundEnabled
                    ? 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    : 'bg-slate-100 text-slate-400 border-slate-200'
              )}
              title={soundEnabled ? 'Mute chat sound' : 'Unmute chat sound'}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => {
                setShowContextDrawer((v) => !v);
                if (!showContextDrawer) {
                  setDrawerTab(pinnedMessages.length > 0 ? 'pinned' : sharedFiles.length > 0 ? 'media' : 'issues');
                }
              }}
              className={cn(
                'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer',
                showContextDrawer
                  ? 'bg-[#2098D0] text-white border-[#2098D0]'
                  : isDarkChat
                    ? 'bg-slate-900/80 text-slate-200 border-slate-700 hover:bg-slate-800'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              )}
              title="Toggle Pinned, Media & P0 Panel"
            >
              <Info className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Hub</span>
              {(pinnedMessages.length > 0 || sharedFiles.length > 0) && (
                <span
                  className={cn(
                    'px-1.5 py-0.2 rounded-full text-[10px]',
                    showContextDrawer
                      ? 'bg-white/20 text-white'
                      : isDarkChat
                        ? 'bg-sky-500/20 text-sky-300'
                        : 'bg-sky-50 text-[#116b96]'
                  )}
                >
                  {pinnedMessages.length + sharedFiles.length}
                </span>
              )}
            </button>
          </div>
        </header>

        {/* Floating Pinned Message Bar */}
        {pinnedMessages.length > 0 && (
          <div
            className={cn(
              'px-3 sm:px-4 py-1.5 border-b flex items-center justify-between gap-2 shrink-0 text-xs transition-colors',
              isDarkChat
                ? 'bg-amber-950/40 border-amber-500/25 text-amber-200'
                : 'bg-amber-50/90 border-amber-200/80 text-amber-950'
            )}
          >
            <button
              type="button"
              onClick={() => {
                const target = pinnedMessages[pinnedBannerIndex % pinnedMessages.length];
                if (target) jumpToMessage(target.id);
                if (pinnedMessages.length > 1) {
                  setPinnedBannerIndex((i) => (i + 1) % pinnedMessages.length);
                }
              }}
              className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer hover:opacity-85"
            >
              <Pin className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="text-[10px] font-black uppercase tracking-wider px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-600 dark:text-amber-300 shrink-0">
                Pinned {pinnedMessages.length > 1 ? `${(pinnedBannerIndex % pinnedMessages.length) + 1}/${pinnedMessages.length}` : ''}
              </span>
              <span className="text-[11.5px] font-semibold truncate">
                {pinnedMessages[pinnedBannerIndex % pinnedMessages.length]?.text}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setDrawerTab('pinned');
                setShowContextDrawer(true);
              }}
              className="text-[10px] font-bold underline shrink-0 cursor-pointer opacity-80 hover:opacity-100"
            >
              All ({pinnedMessages.length})
            </button>
          </div>
        )}

        {/* Interactive Filter Pills with Live Counts */}
        {!isDm && (
          <div
            className={cn(
              'px-3 sm:px-4 py-1.5 backdrop-blur-xs border-b flex items-center gap-1.5 overflow-x-auto shrink-0 transition-colors',
              isDarkChat
                ? 'bg-[#0B1324]/75 border-slate-800/80'
                : 'bg-white/80 border-slate-200/70'
            )}
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'blockers', label: '🔴 P0' },
                ...CHAT_PRODUCTS.map((p) => ({ id: p.id, label: p.shortName })),
                { id: 'files', label: '📎 Files' },
                { id: 'mentions', label: '@Me' },
                { id: 'pinned', label: '📌 Pinned' },
              ] as Array<{ id: FeedFilter; label: string }>
            ).map((pill) => {
              const count = filterCounts[pill.id];
              const active = feedFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setFeedFilter(pill.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap transition-all border cursor-pointer active:scale-95',
                    active
                      ? pill.id === 'blockers'
                        ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                        : isDarkChat
                          ? 'bg-[#2098D0] text-white border-[#2098D0]'
                          : 'bg-[#070D19] text-white border-[#070D19] shadow-xs'
                      : isDarkChat
                        ? 'bg-slate-900/80 text-slate-300 border-slate-800 hover:bg-slate-800'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  )}
                >
                  <span>{pill.label}</span>
                  {count > 0 && pill.id !== 'all' && (
                    <span
                      className={cn(
                        'px-1.5 py-0.2 rounded-full text-[9px] font-extrabold tabular-nums',
                        active
                          ? 'bg-white/20 text-white'
                          : pill.id === 'blockers'
                            ? 'bg-rose-500/20 text-rose-500'
                            : isDarkChat
                              ? 'bg-slate-800 text-slate-300'
                              : 'bg-slate-200/80 text-slate-700'
                      )}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Messages Feed */}
        <div
          ref={feedScrollRef}
          onScroll={handleFeedScroll}
          className="flex-1 overflow-y-auto px-4 py-4 space-y-2.5 relative"
        >
          {loadingMessages ? (
            <div className="flex flex-col items-center justify-center py-20 gap-2.5 text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin text-[#2098D0]" />
              <span className="text-xs font-semibold">Loading conversation...</span>
            </div>
          ) : displayedMessages.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 text-center max-w-md mx-auto">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-sky-100 to-indigo-50 border border-sky-200/80 flex items-center justify-center text-[#2098D0] mb-3 shadow-xs">
                <MessageSquare className="w-7 h-7" />
              </div>
              <p className="text-sm font-extrabold text-slate-800">
                {feedFilter !== 'all' || messageSearch
                  ? 'No messages match this filter'
                  : isDm
                    ? `Start a direct conversation with ${dmPeer?.name || 'your teammate'}`
                    : 'Welcome to #Lab Feed'}
              </p>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                {feedFilter !== 'all' || messageSearch
                  ? 'Try clearing the filter or search query.'
                  : 'Kick off a discussion with a template below, or type @ to mention an engineer and # to tag a product, task, or report.'}
              </p>

              {feedFilter === 'all' && !messageSearch && !isDm && (
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {QUICK_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => applyQuickTemplate(tpl)}
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-sky-50 border border-slate-200 hover:border-sky-300 text-xs font-bold text-slate-700 hover:text-[#116b96] shadow-2xs transition-all cursor-pointer active:scale-95"
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <>
              {filteredMessages.length > displayedMessages.length && (
                <div className="flex justify-center pb-2">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((c) => c + 50)}
                    className="px-3.5 py-1.5 rounded-full text-[11px] font-bold bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer shadow-2xs transition-all active:scale-95"
                  >
                    Load older messages ({filteredMessages.length - displayedMessages.length} more)
                  </button>
                </div>
              )}

              {displayedMessages.map((msg, idx) => {
                const prevMsg = idx > 0 ? displayedMessages[idx - 1] : null;
                const msgDate = msg.createdAt ? new Date(msg.createdAt) : null;
                const prevDate = prevMsg?.createdAt ? new Date(prevMsg.createdAt) : null;
                const showDateDivider =
                  msgDate && (!prevDate || !isSameDay(msgDate, prevDate));

                const sender = resolveChatUser(users, msg.createdBy);
                const senderName = sender?.name || sender?.email || 'Engineer';
                const isMine = msg.createdBy === myUid;
                const p0 = isMessageP0(msg);
                const isGrouped =
                  !showDateDivider &&
                  !p0 &&
                  !msg.parentId &&
                  !msg.pinned &&
                  prevMsg &&
                  !isMessageP0(prevMsg) &&
                  prevMsg.createdBy === msg.createdBy &&
                  msgDate &&
                  prevDate &&
                  msgDate.getTime() - prevDate.getTime() < 5 * 60 * 1000;

                const parentMsg = msg.parentId
                  ? messages.find((m) => m.id === msg.parentId)
                  : undefined;
                const parentSender = parentMsg
                  ? resolveChatUser(users, parentMsg.createdBy)
                  : undefined;

                const productAtts = (msg.attachments || []).filter(
                  (a): a is ChatProductAttachment => a.kind === 'product'
                );
                const taskAtts = (msg.attachments || []).filter(
                  (a): a is ChatTaskAttachment => a.kind === 'task'
                );
                const reportAtts = (msg.attachments || []).filter(
                  (a): a is ChatReportAttachment => a.kind === 'report'
                );
                const fileAtts = (msg.attachments || []).filter(
                  (a): a is ChatFileAttachment => a.kind === 'file'
                );
                const reactionEntries = normalizeReactionsToEmojiMap(msg.reactions);
                const isHighlighted = highlightedMsgId === msg.id;

                return (
                  <React.Fragment key={msg.id}>
                    {showDateDivider && (
                      <div className="flex items-center gap-3 py-2.5">
                        <div className={cn('flex-1 h-px', isDarkChat ? 'bg-slate-800' : 'bg-slate-200/80')} />
                        <span
                          className={cn(
                            'px-3 py-0.5 rounded-full border text-[10px] font-extrabold shadow-2xs',
                            isDarkChat
                              ? 'bg-[#0F172A] border-slate-700 text-slate-400'
                              : 'bg-white border-slate-200/90 text-slate-500'
                          )}
                        >
                          {formatDayDivider(msg.createdAt)}
                        </span>
                        <div className={cn('flex-1 h-px', isDarkChat ? 'bg-slate-800' : 'bg-slate-200/80')} />
                      </div>
                    )}

                    <motion.div
                      ref={(el) => {
                        msgRefs.current[msg.id] = el;
                      }}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.16 }}
                      className={cn(
                        'flex items-end gap-2',
                        isMine ? 'justify-end' : 'justify-start',
                        isGrouped ? 'mt-0.5' : 'mt-2'
                      )}
                    >
                      {/* Teammate Avatar on Left */}
                      {!isMine && (
                        <div className="w-8 shrink-0 flex justify-center self-end mb-0.5">
                          {!isGrouped && (
                            <button
                              type="button"
                              onClick={() => sender && setProfileModalMember(sender)}
                              className="cursor-pointer hover:scale-105 transition-transform"
                              title={`View ${senderName}'s profile`}
                            >
                              <UserAvatar
                                user={sender || { name: senderName }}
                                sizeClass="w-8 h-8"
                                textClass="text-[11px]"
                              />
                            </button>
                          )}
                        </div>
                      )}

                      {/* Chat Bubble */}
                      <div
                        onClick={() =>
                          setActiveActionMsgId((cur) => (cur === msg.id ? null : msg.id))
                        }
                        className={cn(
                          'group relative max-w-[86%] sm:max-w-[74%] transition-all border',
                          isMine
                            ? 'rounded-2xl rounded-br-sm'
                            : 'rounded-2xl rounded-bl-sm',
                          isGrouped ? 'px-3 py-2' : 'px-3.5 py-2.5',
                          isHighlighted && 'ring-2 ring-[#2098D0] shadow-md',
                          p0
                            ? isDarkChat
                              ? 'bg-rose-950/65 border-rose-500/60 border-l-4 border-l-rose-500 text-rose-50 shadow-sm'
                              : 'bg-rose-50/95 border-rose-300 border-l-4 border-l-rose-600 shadow-xs'
                            : msg.pinned
                              ? isDarkChat
                                ? 'bg-amber-950/40 border-amber-500/40 shadow-xs'
                                : 'bg-amber-50/85 border-amber-200/90 shadow-xs'
                              : isMine
                                ? isDarkChat
                                  ? 'bg-[#12334D] border-[#1F537A] shadow-sm'
                                  : 'bg-[#E7F4FC] border-[#BBE0F5] shadow-2xs'
                                : isDarkChat
                                  ? 'bg-[#111A2E] border-slate-800 shadow-sm'
                                  : 'bg-white border-slate-200/90 shadow-2xs'
                        )}
                      >
                      {/* Hover & Mobile-Tap Quick Action Bar */}
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className={cn(
                          'transition-all absolute -top-4 flex items-center gap-0.5 bg-white border border-slate-200 rounded-xl shadow-lg px-1.5 py-0.5 z-20',
                          isMine ? 'right-2' : 'left-2',
                          activeActionMsgId === msg.id
                            ? 'opacity-100 pointer-events-auto'
                            : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto'
                        )}
                      >
                        {QUICK_REACTIONS.slice(0, 4).map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => handleToggleReaction(msg, emoji)}
                            className="p-1 hover:bg-slate-100 hover:scale-125 rounded-lg text-xs transition-transform cursor-pointer"
                            title={`React ${emoji}`}
                          >
                            {emoji}
                          </button>
                        ))}
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() =>
                              setEmojiPickerMsgId((cur) => (cur === msg.id ? null : msg.id))
                            }
                            className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
                            title="More reactions"
                          >
                            <SmilePlus className="w-3.5 h-3.5" />
                          </button>
                          {emojiPickerMsgId === msg.id && (
                            <motion.div
                              initial={{ opacity: 0, scale: 0.92, y: -4 }}
                              animate={{ opacity: 1, scale: 1, y: 0 }}
                              className="absolute right-0 top-full mt-1.5 bg-white border border-slate-200 rounded-2xl shadow-2xl p-2.5 z-30 w-64 space-y-2"
                            >
                              {EMOJI_GROUPS.map((grp) => (
                                <div key={grp.label}>
                                  <p className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400 px-1 mb-1">
                                    {grp.label}
                                  </p>
                                  <div className="grid grid-cols-5 gap-1">
                                    {grp.emojis.map((emoji) => (
                                      <button
                                        key={emoji}
                                        type="button"
                                        onClick={() => handleToggleReaction(msg, emoji)}
                                        className="p-1.5 hover:bg-sky-50 hover:scale-125 active:scale-95 rounded-lg text-base transition-transform cursor-pointer flex items-center justify-center"
                                      >
                                        {emoji}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              ))}
                            </motion.div>
                          )}
                        </div>
                        <div className="w-px h-3.5 bg-slate-200 mx-0.5" />
                        <button
                          type="button"
                          onClick={() => {
                            setReplyTo(msg);
                            textareaRef.current?.focus();
                          }}
                          className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
                          title="Reply"
                        >
                          <Reply className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openCreateTaskFromMessage(msg)}
                          className="p-1 text-slate-500 hover:text-[#2098D0] hover:bg-sky-50 rounded-lg cursor-pointer"
                          title="Convert to Task"
                        >
                          <CheckSquare className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopyMessageLink(msg)}
                          className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
                          title="Copy link to message"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        {isMine && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMsgId(msg.id);
                              setEditingText(msg.text || '');
                            }}
                            className="p-1 text-slate-500 hover:text-[#2098D0] hover:bg-sky-50 rounded-lg cursor-pointer"
                            title="Edit message"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {(isAdmin || isMine) && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleTogglePin(msg)}
                              className={cn(
                                'p-1 rounded-lg cursor-pointer',
                                msg.pinned
                                  ? 'text-amber-600 bg-amber-50'
                                  : 'text-slate-500 hover:text-amber-600 hover:bg-amber-50'
                              )}
                              title={msg.pinned ? 'Unpin' : 'Pin decision'}
                            >
                              <Pin className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteMessage(msg)}
                              className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                              title="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="min-w-0">
                          {!isGrouped && (!isMine || p0 || msg.pinned) && (
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1">
                              {!isMine && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (sender) setProfileModalMember(sender);
                                  }}
                                  className={cn(
                                    'text-xs font-extrabold hover:underline cursor-pointer',
                                    isDarkChat ? 'text-[#5CC2F2]' : 'text-[#0F172A]'
                                  )}
                                >
                                  {senderName}
                                </button>
                              )}
                              {!isMine && sender?.role && (
                                <span
                                  className={cn(
                                    'text-[9.5px] font-bold uppercase px-1.5 py-0.2 rounded',
                                    isDarkChat ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'
                                  )}
                                >
                                  {sender.role}
                                </span>
                              )}
                              {p0 && (
                                <span className="inline-flex items-center gap-1 text-[9.5px] font-black uppercase px-2 py-0.5 rounded-full bg-rose-600 text-white shadow-2xs">
                                  <AlertTriangle className="w-2.5 h-2.5" />
                                  P0 Blocker
                                </span>
                              )}
                              {msg.pinned && (
                                <span className="inline-flex items-center gap-1 text-[9.5px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800">
                                  <Pin className="w-2.5 h-2.5" />
                                  Pinned
                                </span>
                              )}
                            </div>
                          )}

                          {/* Clickable Quoted Reply Preview */}
                          {parentMsg && (
                            <button
                              type="button"
                              onClick={() => jumpToMessage(parentMsg.id)}
                              className="mt-1.5 mb-2 w-full text-left pl-2.5 pr-2 py-1.5 border-l-2 border-[#2098D0] bg-slate-100/80 hover:bg-sky-50 rounded-r-lg text-[11px] text-slate-600 transition-colors cursor-pointer"
                            >
                              <span className="font-bold text-slate-800 mr-1.5">
                                ↩ {parentSender?.name || 'Engineer'}:
                              </span>
                              <span className="line-clamp-1">{parentMsg.text}</span>
                            </button>
                          )}

                          {/* Product Pills */}
                          {productAtts.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                              {productAtts.map((prod) => {
                                const def = matchProductByTagOrId(prod.id);
                                return (
                                  <button
                                    key={prod.id}
                                    type="button"
                                    onClick={() => {
                                      if (!isDm) setFeedFilter(prod.id as FeedFilter);
                                    }}
                                    className={cn(
                                      'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold border cursor-pointer hover:opacity-80 active:scale-95 transition-all',
                                      def?.badgeClass ||
                                        'bg-slate-100 text-slate-700 border-slate-200'
                                    )}
                                  >
                                    <Package className="w-2.5 h-2.5" />
                                    {prod.name}
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {/* Message Body or Inline Editor */}
                          {editingMsgId === msg.id ? (
                            <div className="mt-1.5 space-y-1.5">
                              <textarea
                                rows={2}
                                autoFocus
                                value={editingText}
                                onChange={(e) => setEditingText(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault();
                                    handleSaveEdit(msg);
                                  } else if (e.key === 'Escape') {
                                    setEditingMsgId(null);
                                  }
                                }}
                                className="w-full rounded-xl border border-[#2098D0] px-3 py-2 text-xs text-slate-800 focus:outline-none bg-white"
                              />
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleSaveEdit(msg)}
                                  className="px-2.5 py-1 rounded-lg bg-[#2098D0] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Check className="w-3 h-3" /> Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingMsgId(null)}
                                  className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-bold cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            msg.text && (
                              <ChatMessageContent
                                text={msg.text}
                                myFirstName={myName.split(' ')[0].toLowerCase()}
                                isDark={isDarkChat}
                                onProductClick={(pid) => {
                                  if (!isDm) setFeedFilter(pid as FeedFilter);
                                }}
                              />
                            )
                          )}

                          {/* Linked Task Cards */}
                          {taskAtts.length > 0 && (
                            <div className="mt-2.5 space-y-1.5">
                              {taskAtts.map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  onClick={() =>
                                    navigate(`/tasks?taskId=${encodeURIComponent(t.id)}`)
                                  }
                                  className="w-full sm:w-auto sm:min-w-[280px] max-w-md flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-50 hover:bg-sky-50/70 border border-slate-200/90 hover:border-sky-300 text-left transition-all cursor-pointer group/card"
                                >
                                  <div className="flex items-start gap-2.5 min-w-0">
                                    <div className="w-7 h-7 rounded-lg bg-[#2098D0]/15 text-[#2098D0] flex items-center justify-center shrink-0 mt-0.5">
                                      <CheckSquare className="w-3.5 h-3.5" />
                                    </div>
                                    <div className="min-w-0">
                                      <p className="text-xs font-bold text-slate-900 truncate group-hover/card:text-[#116b96]">
                                        {t.title}
                                      </p>
                                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px] font-semibold text-slate-500">
                                        <span>{t.status || 'Open'}</span>
                                        {t.priority && (
                                          <>
                                            <span>•</span>
                                            <span
                                              className={
                                                t.priority === 'High' || t.priority === 'Critical'
                                                  ? 'text-rose-600 font-bold'
                                                  : ''
                                              }
                                            >
                                              {t.priority}
                                            </span>
                                          </>
                                        )}
                                        {t.assignedToName && (
                                          <>
                                            <span>•</span>
                                            <span>{t.assignedToName}</span>
                                          </>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                  <ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover/card:text-[#2098D0] shrink-0" />
                                </button>
                              ))}
                            </div>
                          )}

                          {/* Linked Daily Report Cards */}
                          {reportAtts.length > 0 && (
                            <div className="mt-2.5 space-y-1.5">
                              {reportAtts.map((r) => (
                                <button
                                  key={r.id}
                                  type="button"
                                  onClick={() => navigate('/reports')}
                                  className="w-full sm:w-auto sm:min-w-[280px] max-w-md flex items-center justify-between gap-3 p-2.5 rounded-xl bg-indigo-50/45 hover:bg-indigo-50 border border-indigo-200/80 text-left transition-all cursor-pointer"
                                >
                                  <div className="flex items-start gap-2.5 min-w-0">
                                    <div className="w-7 h-7 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0 mt-0.5">
                                      <FileText className="w-3.5 h-3.5" />
                                    </div>
                                    <div className="min-w-0">
                                      <p className="text-xs font-bold text-slate-900 truncate">
                                        Daily Report • {r.userName} ({r.date})
                                      </p>
                                      {r.snippet && (
                                        <p className="text-[11px] text-slate-600 line-clamp-1 mt-0.5">
                                          {r.snippet}
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                  <ExternalLink className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                                </button>
                              ))}
                            </div>
                          )}

                          {/* File & Image Attachments */}
                          {fileAtts.length > 0 && (
                            <div className="mt-2.5 flex flex-wrap gap-2.5">
                              {fileAtts.map((f) => {
                                const isAudio =
                                  f.mimeType?.startsWith('audio/') ||
                                  /\.(webm|m4a|mp3|ogg|wav)$/i.test(f.name || '');
                                if (isAudio && (f.url || f.webViewLink)) {
                                  return (
                                    <VoiceMessagePlayer
                                      key={f.id}
                                      src={f.url || f.webViewLink || ''}
                                      name={f.name}
                                      durationSec={f.durationSec}
                                      isMine={isMine}
                                    />
                                  );
                                }

                                const isImage =
                                  f.mimeType?.startsWith('image/') ||
                                  /\.(png|jpe?g|gif|webp)$/i.test(f.name || '');
                                const imgSrc = f.previewUrl || f.url;
                                if (isImage && imgSrc) {
                                  return (
                                    <div
                                      key={f.id}
                                      className="group/img relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100 max-w-[260px] shadow-2xs"
                                    >
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setLightboxImage({
                                            url: imgSrc,
                                            name: f.name,
                                            webViewLink: f.webViewLink,
                                          })
                                        }
                                        className="block cursor-zoom-in overflow-hidden"
                                      >
                                        <img
                                          src={imgSrc}
                                          alt={f.name}
                                          loading="lazy"
                                          className="max-h-48 w-auto object-cover group-hover/img:scale-[1.02] transition-transform duration-200"
                                        />
                                      </button>
                                      <div className="px-2.5 py-1.5 bg-white/95 border-t border-slate-200/80 flex items-center justify-between gap-2">
                                        <span className="text-[10px] font-semibold text-slate-600 truncate">
                                          {f.name}
                                        </span>
                                        <a
                                          href={imgSrc}
                                          download={f.name}
                                          className="text-slate-400 hover:text-[#2098D0]"
                                          title="Download"
                                        >
                                          <Download className="w-3.5 h-3.5" />
                                        </a>
                                      </div>
                                    </div>
                                  );
                                }

                                return (
                                  <a
                                    key={f.id}
                                    href={f.webViewLink || f.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-2.5 px-3 py-2 rounded-xl bg-slate-50 hover:bg-sky-50/70 border border-slate-200/90 hover:border-sky-300 max-w-xs transition-all"
                                  >
                                    <Paperclip className="w-4 h-4 text-[#2098D0] shrink-0" />
                                    <div className="min-w-0">
                                      <p className="text-xs font-bold text-slate-800 truncate">
                                        {f.name}
                                      </p>
                                      <p className="text-[10px] text-slate-500">
                                        {f.size ? formatFileSize(f.size) : 'Google Drive file'}
                                      </p>
                                    </div>
                                    <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  </a>
                                );
                              })}
                            </div>
                          )}

                          {/* Interactive Reactions Row */}
                          {reactionEntries.length > 0 && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="flex flex-wrap items-center gap-1.5 mt-2"
                            >
                              {reactionEntries.map(([emoji, uids]) => {
                                const reacted = uids.includes(myUid);
                                const reactorNames = uids
                                  .map((id) => resolveChatUser(users, id)?.name || 'Engineer')
                                  .join(', ');
                                return (
                                  <motion.button
                                    key={emoji}
                                    initial={{ scale: 0.75, opacity: 0 }}
                                    animate={{ scale: 1, opacity: 1 }}
                                    whileHover={{ scale: 1.08 }}
                                    whileTap={{ scale: 0.88 }}
                                    transition={{ type: 'spring', stiffness: 500, damping: 24 }}
                                    type="button"
                                    title={reactorNames}
                                    onClick={() => handleToggleReaction(msg, emoji)}
                                    className={cn(
                                      'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border transition-colors cursor-pointer',
                                      reacted
                                        ? 'bg-sky-50 text-[#116b96] border-sky-300 shadow-2xs'
                                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                                    )}
                                  >
                                    <span className="text-sm leading-none">{emoji}</span>
                                    <span className="tabular-nums text-[11px]">{uids.length}</span>
                                  </motion.button>
                                );
                              })}
                              <button
                                type="button"
                                onClick={() =>
                                  setEmojiPickerMsgId((cur) => (cur === msg.id ? null : msg.id))
                                }
                                className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-slate-50 hover:bg-sky-50 border border-slate-200 hover:border-sky-300 text-slate-400 hover:text-[#2098D0] transition-colors cursor-pointer"
                                title="Add reaction"
                              >
                                <SmilePlus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                          {/* Bubble Footer: Timestamp + Edited + Read Receipt ✓✓ */}
                          <div className="flex items-center justify-end gap-1.5 mt-1 select-none">
                            {msg.editedAt && (
                              <span className={cn('text-[9.5px] italic', isDarkChat ? 'text-slate-400' : 'text-slate-400')}>
                                edited
                              </span>
                            )}
                            <span
                              className={cn(
                                'text-[10px] font-medium tabular-nums',
                                isDarkChat ? 'text-slate-400' : 'text-slate-400'
                              )}
                            >
                              {formatChatTime(msg.createdAt)}
                            </span>
                            {isMine && (
                              <span
                                title={msg.read ? 'Seen' : 'Sent'}
                                className={msg.read ? 'text-[#2098D0]' : 'text-slate-400'}
                              >
                                {msg.read ? (
                                  <CheckCheck className="w-3.5 h-3.5" />
                                ) : (
                                  <Check className="w-3 h-3" />
                                )}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      </div>
                    </motion.div>
                  </React.Fragment>
                );
              })}
              <div ref={messagesEndRef} />
            </>
          )}
        </div>

        {/* Floating Jump-to-Latest Pill when scrolled up */}
        <AnimatePresence>
          {!isNearBottom && (
            <motion.button
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              type="button"
              onClick={() => scrollToBottom(true)}
              className="absolute bottom-36 right-5 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#070D19] text-white text-xs font-bold shadow-lg hover:bg-slate-800 cursor-pointer border border-slate-700"
            >
              <ArrowDown className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>
                {unseenNewCount > 0 ? `${unseenNewCount} new message${unseenNewCount > 1 ? 's' : ''}` : 'Jump to latest'}
              </span>
            </motion.button>
          )}
        </AnimatePresence>

        {/* Live Typing Indicator Bar */}
        <AnimatePresence>
          {typingUsers.length > 0 && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="px-4 py-1 bg-slate-50/95 border-t border-slate-100 flex items-center gap-2 text-[11px] font-semibold text-slate-500"
            >
              <span className="inline-flex gap-0.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#2098D0] animate-bounce [animation-delay:-0.2s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#2098D0] animate-bounce [animation-delay:-0.1s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#2098D0] animate-bounce" />
              </span>
              <span>
                {typingUsers.map((t) => t.name).join(', ')}{' '}
                {typingUsers.length === 1 ? 'is' : 'are'} typing...
              </span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Floating Pill Composer */}
        <div
          className={cn(
            'px-2.5 sm:px-4 py-2.5 shrink-0 relative transition-colors',
            isDarkChat ? 'bg-[#080F1E]/95' : 'bg-transparent'
          )}
        >
          {/* Floating @ / # Autocomplete Popover */}
          <AnimatePresence>
            {acMode && autocompleteItems.length > 0 && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                className="absolute bottom-full left-4 right-4 sm:right-auto sm:w-96 mb-2 bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden z-30"
              >
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-100 flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                  <span>
                    {acMode === '@' ? 'Mention Engineer' : 'Tag Product, Task or Report'}
                  </span>
                  <span className="font-mono">↑↓ Enter</span>
                </div>
                <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                  {autocompleteItems.map((item, i) => (
                    <button
                      key={`${item.type}-${item.id}`}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applyAutocompleteItem(item);
                      }}
                      className={cn(
                        'w-full px-3 py-2 flex items-center gap-2.5 text-left transition-colors cursor-pointer',
                        i === acIndex ? 'bg-sky-50' : 'hover:bg-slate-50'
                      )}
                    >
                      {item.type === 'everyone' && (
                        <div className="w-7 h-7 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                          <Users className="w-3.5 h-3.5" />
                        </div>
                      )}
                      {item.type === 'user' && (
                        <UserAvatar user={item.user} sizeClass="w-7 h-7" textClass="text-[10px]" />
                      )}
                      {item.type === 'product' && (
                        <div className="w-7 h-7 rounded-lg bg-sky-100 text-[#2098D0] flex items-center justify-center shrink-0">
                          <Package className="w-3.5 h-3.5" />
                        </div>
                      )}
                      {item.type === 'task' && (
                        <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                          <CheckSquare className="w-3.5 h-3.5" />
                        </div>
                      )}
                      {item.type === 'report' && (
                        <div className="w-7 h-7 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                          <FileText className="w-3.5 h-3.5" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-slate-900 truncate">{item.label}</p>
                        <p className="text-[10px] text-slate-500 truncate capitalize">
                          {item.subtitle}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Reply Banner */}
          {replyTo && (
            <div className="mb-2 px-3 py-1.5 rounded-xl bg-sky-50/70 border border-sky-200/90 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Reply className="w-3.5 h-3.5 text-[#2098D0] shrink-0" />
                <span className="font-bold text-slate-800 shrink-0">
                  Replying to {resolveChatUser(users, replyTo.createdBy)?.name || 'Engineer'}:
                </span>
                <span className="text-slate-600 truncate">{replyTo.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setReplyTo(null)}
                className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Active Chips + Inline Thumbnail Preview Tray */}
          {(selectedProducts.length > 0 ||
            linkedTasks.length > 0 ||
            linkedReports.length > 0 ||
            pendingFiles.length > 0 ||
            uploadingCount > 0) && (
            <div className="flex flex-wrap items-center gap-2 mb-2.5">
              {selectedProducts.map((p) => (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-sky-50 text-sky-800 border border-sky-200 text-[11px] font-bold"
                >
                  <Package className="w-3 h-3" />
                  {p.name}
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedProducts((prev) => prev.filter((x) => x.id !== p.id))
                    }
                    className="hover:text-rose-600 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
              {linkedTasks.map((t) => (
                <span
                  key={t.id}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold max-w-[240px]"
                >
                  <CheckSquare className="w-3 h-3 shrink-0" />
                  <span className="truncate">{t.title}</span>
                  <button
                    type="button"
                    onClick={() => setLinkedTasks((prev) => prev.filter((x) => x.id !== t.id))}
                    className="hover:text-rose-600 cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
              {linkedReports.map((r) => (
                <span
                  key={r.id}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-bold"
                >
                  <FileText className="w-3 h-3" />
                  {r.userName} ({r.date})
                  <button
                    type="button"
                    onClick={() => setLinkedReports((prev) => prev.filter((x) => x.id !== r.id))}
                    className="hover:text-rose-600 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
              {pendingFiles.map((f) => {
                const isImg = f.mimeType?.startsWith('image/') && (f.previewUrl || f.url);
                if (isImg) {
                  return (
                    <div
                      key={f.id}
                      className="relative group/thumb w-14 h-14 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 shadow-2xs"
                    >
                      <img
                        src={f.previewUrl || f.url}
                        alt={f.name}
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => setPendingFiles((prev) => prev.filter((x) => x.id !== f.id))}
                        className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-slate-900/80 text-white flex items-center justify-center hover:bg-rose-600 cursor-pointer"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  );
                }
                return (
                  <span
                    key={f.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 border border-slate-200 text-[11px] font-semibold max-w-[220px]"
                  >
                    <Paperclip className="w-3 h-3 text-[#2098D0] shrink-0" />
                    <span className="truncate">{f.name}</span>
                    <button
                      type="button"
                      onClick={() => setPendingFiles((prev) => prev.filter((x) => x.id !== f.id))}
                      className="hover:text-rose-600 cursor-pointer shrink-0"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                );
              })}
              {uploadingCount > 0 && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-50 text-[#2098D0] border border-sky-200 text-[11px] font-bold">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Uploading to Drive... {uploadProgress > 0 ? `${uploadProgress}%` : ''}
                </span>
              )}
            </div>
          )}

          {/* Expandable Engineering Tools Tray (toggled via ⚡ button inside the floating pill) */}
          <div
            className={cn(
              'flex-wrap items-center justify-between gap-2 mb-2 px-2 py-1.5 rounded-xl border',
              isDarkChat
                ? 'bg-[#0F172A] border-slate-800'
                : 'bg-white/95 border-slate-200/90 shadow-xs',
              showToolsPopover || showMobileTools || isP0Blocker ? 'flex' : 'hidden'
            )}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {!isDm && (
                <>
                  <button
                    type="button"
                    onClick={() => setIsP0Blocker((v) => !v)}
                    className={cn(
                      'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer active:scale-95',
                      isP0Blocker
                        ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-rose-50 hover:text-rose-700'
                    )}
                  >
                    <AlertTriangle className="w-3 h-3" />
                    P0 Blocker
                  </button>

                  {isP0Blocker && (
                    <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-rose-50 border border-rose-200 text-[10px] font-bold text-rose-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={sendP0ToTelegram}
                        onChange={(e) => setSendP0ToTelegram(e.target.checked)}
                        className="rounded text-rose-600"
                      />
                      Alert Telegram
                    </label>
                  )}

                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        setShowProductMenu((v) => !v);
                        setShowTemplateMenu(false);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100 cursor-pointer active:scale-95"
                    >
                      <Package className="w-3 h-3 text-[#2098D0]" />
                      + Product
                    </button>
                    {showProductMenu && (
                      <div className="absolute bottom-full left-0 mb-1.5 w-48 bg-white rounded-xl shadow-xl border border-slate-200 p-1 z-30">
                        {CHAT_PRODUCTS.map((p) => {
                          const selected = selectedProducts.some((x) => x.id === p.id);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                setSelectedProducts((prev) =>
                                  selected
                                    ? prev.filter((x) => x.id !== p.id)
                                    : [
                                        ...prev,
                                        {
                                          kind: 'product',
                                          id: p.id,
                                          tag: p.tag,
                                          name: p.shortName,
                                        },
                                      ]
                                );
                                setShowProductMenu(false);
                              }}
                              className={cn(
                                'w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer',
                                selected
                                  ? 'bg-sky-50 text-[#116b96]'
                                  : 'text-slate-700 hover:bg-slate-50'
                              )}
                            >
                              <span className="flex items-center gap-2">
                                <span className={cn('w-2 h-2 rounded-full', p.dotClass)} />
                                {p.shortName}
                              </span>
                              {selected && <span className="text-[10px] font-bold">✓</span>}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}

              <button
                type="button"
                onClick={() => triggerToolbarToken('@')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100 cursor-pointer active:scale-95"
              >
                <AtSign className="w-3 h-3 text-[#2098D0]" />
                Mention
              </button>

              <button
                type="button"
                onClick={() => triggerToolbarToken('#')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100 cursor-pointer active:scale-95"
              >
                <Hash className="w-3 h-3 text-[#2098D0]" />
                Link Task / Report
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingCount > 0}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100 cursor-pointer disabled:opacity-50 active:scale-95"
              >
                <Paperclip className="w-3 h-3 text-[#2098D0]" />
                Attach
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowComposerEmoji((v) => !v);
                    setShowProductMenu(false);
                    setShowTemplateMenu(false);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100 cursor-pointer active:scale-95"
                  title="Insert emoji"
                >
                  <Smile className="w-3 h-3 text-amber-500" />
                  Emoji
                </button>
                {showComposerEmoji && (
                  <div className="absolute bottom-full left-0 mb-1.5 w-64 bg-white rounded-2xl shadow-2xl border border-slate-200 p-2.5 z-30 space-y-2">
                    {EMOJI_GROUPS.map((grp) => (
                      <div key={grp.label}>
                        <p className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400 px-1 mb-1">
                          {grp.label}
                        </p>
                        <div className="grid grid-cols-5 gap-1">
                          {grp.emojis.map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => insertComposerEmoji(emoji)}
                              className="p-1.5 hover:bg-sky-50 hover:scale-125 rounded-lg text-base transition-transform cursor-pointer flex items-center justify-center"
                            >
                              {emoji}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowTemplateMenu((v) => !v);
                    setShowProductMenu(false);
                    setShowComposerEmoji(false);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100 cursor-pointer active:scale-95"
                  title="Quick engineering message templates"
                >
                  <Sparkles className="w-3 h-3 text-amber-500" />
                  Templates
                </button>
                {showTemplateMenu && (
                  <div className="absolute bottom-full left-0 mb-1.5 w-52 bg-white rounded-xl shadow-xl border border-slate-200 p-1 z-30">
                    {QUICK_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => applyQuickTemplate(tpl)}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-700 hover:bg-sky-50 hover:text-[#116b96] cursor-pointer"
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    handleUploadFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />
            </div>

            <span className="hidden xl:inline text-[10px] text-slate-400 font-medium">
              Enter send • Shift+Enter newline • Ctrl+V paste image
            </span>
          </div>

          {/* Voice Recording Active Strip OR Textarea + Mic + Send */}
          {isRecording ? (
            <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-rose-50 border border-rose-300 shadow-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-600 animate-ping shrink-0" />
                <span className="text-xs font-extrabold text-rose-700 tabular-nums shrink-0">
                  {Math.floor(recordingSec / 60)}:{String(recordingSec % 60).padStart(2, '0')}
                </span>
                <div className="flex items-center gap-1 h-5">
                  {[40, 80, 55, 100, 65, 90, 45, 75].map((h, i) => (
                    <span
                      key={i}
                      style={{ height: `${h}%`, animationDelay: `${i * 90}ms` }}
                      className="w-1 rounded-full bg-rose-500 animate-pulse"
                    />
                  ))}
                </div>
                <span className="hidden sm:inline text-[11px] font-semibold text-rose-600 truncate">
                  Recording voice note...
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={cancelVoiceRecording}
                  className="p-2 rounded-xl bg-white border border-rose-200 text-rose-600 hover:bg-rose-100 cursor-pointer active:scale-95"
                  title="Cancel recording"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <motion.button
                  whileTap={{ scale: 0.94 }}
                  type="button"
                  onClick={stopAndSendVoiceRecording}
                  className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send Voice</span>
                </motion.button>
              </div>
            </div>
          ) : isUploadingVoice ? (
            <div className="flex items-center justify-center gap-2 py-3 rounded-xl bg-sky-50 border border-sky-200 text-xs font-bold text-[#116b96]">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Uploading voice note to Google Drive...</span>
            </div>
          ) : (
          <div
            className={cn(
              'flex items-end gap-1.5 rounded-2xl border p-1.5 shadow-md transition-all',
              isP0Blocker
                ? isDarkChat
                  ? 'bg-rose-950/60 border-rose-500/60'
                  : 'bg-rose-50/90 border-rose-300'
                : isDarkChat
                  ? 'bg-[#111A2E] border-slate-700/90 focus-within:border-[#2098D0]'
                  : 'bg-white border-slate-200/95 focus-within:border-[#2098D0]'
            )}
          >
            <button
              type="button"
              onClick={() => {
                setShowToolsPopover((v) => !v);
                setShowMobileTools((v) => !v);
                setShowComposerEmoji(false);
              }}
              className={cn(
                'h-10 w-10 rounded-xl flex items-center justify-center shrink-0 transition-all cursor-pointer active:scale-95',
                showToolsPopover || isP0Blocker
                  ? 'bg-[#2098D0] text-white shadow-xs'
                  : isDarkChat
                    ? 'text-slate-300 hover:bg-slate-800'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
              )}
              aria-label="Toggle engineering tools"
              title="Tools: P0 Blocker, Product, @Mention, #Task, Templates"
            >
              {showToolsPopover ? <X className="w-4 h-4" /> : <Zap className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowToolsPopover(true);
                setShowComposerEmoji((v) => !v);
              }}
              className={cn(
                'hidden sm:flex h-10 w-9 rounded-xl items-center justify-center shrink-0 transition-colors cursor-pointer',
                isDarkChat
                  ? 'text-slate-300 hover:bg-slate-800 hover:text-amber-300'
                  : 'text-slate-500 hover:bg-slate-100 hover:text-amber-500'
              )}
              title="Insert emoji"
            >
              <Smile className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingCount > 0}
              className={cn(
                'h-10 w-9 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-40',
                isDarkChat
                  ? 'text-slate-300 hover:bg-slate-800 hover:text-[#38BDF8]'
                  : 'text-slate-500 hover:bg-slate-100 hover:text-[#2098D0]'
              )}
              title="Attach file or image (Drive)"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <textarea
              ref={textareaRef}
              dir="auto"
              rows={1}
              value={draftText}
              onChange={handleDraftChange}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (acMode && autocompleteItems.length > 0) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setAcIndex((i) => (i + 1) % autocompleteItems.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setAcIndex(
                      (i) => (i - 1 + autocompleteItems.length) % autocompleteItems.length
                    );
                    return;
                  }
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    applyAutocompleteItem(autocompleteItems[acIndex]);
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setAcMode(null);
                    return;
                  }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSendMessage();
                }
              }}
              placeholder={
                isDm
                  ? `Message ${dmPeer?.name || 'teammate'}...`
                  : 'Write a message... (@ mention, # product/task, ``` code)'
              }
              className={cn(
                'flex-1 min-h-[40px] max-h-32 px-2 py-2 text-sm resize-none focus:outline-none bg-transparent',
                isDarkChat
                  ? 'text-slate-100 placeholder-slate-500'
                  : 'text-slate-800 placeholder-slate-400'
              )}
            />
            <motion.button
              whileTap={{ scale: 0.9 }}
              type="button"
              onClick={startVoiceRecording}
              disabled={isSending || uploadingCount > 0}
              className={cn(
                'h-10 w-10 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-40',
                isDarkChat
                  ? 'text-slate-300 hover:bg-rose-500/20 hover:text-rose-400'
                  : 'text-slate-500 hover:bg-rose-50 hover:text-rose-600'
              )}
              title="Record Voice Note"
              aria-label="Record Voice Note"
            >
              <Mic className="w-4 h-4" />
            </motion.button>
            <motion.button
              whileTap={{ scale: 0.94 }}
              type="button"
              onClick={handleSendMessage}
              disabled={
                isSending ||
                uploadingCount > 0 ||
                (!draftText.trim() &&
                  pendingFiles.length === 0 &&
                  selectedProducts.length === 0 &&
                  linkedTasks.length === 0 &&
                  linkedReports.length === 0)
              }
              className={cn(
                'h-10 px-3.5 rounded-xl font-bold text-xs text-white flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0 shadow-xs',
                isP0Blocker
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-[#2098D0] hover:bg-[#1982b4]'
              )}
            >
              {isSending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              <span className="hidden sm:inline">{isP0Blocker ? 'Send P0' : 'Send'}</span>
            </motion.button>
          </div>
          )}
        </div>
      </div>

      {/* Interactive Right Context Drawer (Desktop side panel + Mobile slide-over sheet) */}
      <AnimatePresence>
        {showContextDrawer && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowContextDrawer(false)}
              className="fixed inset-0 bg-slate-950/45 backdrop-blur-[1px] z-30 lg:hidden"
            />
            <motion.aside
              initial={{ x: 40, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 40, opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-y-0 right-0 w-[85vw] max-w-[320px] lg:static lg:w-[300px] z-40 flex flex-col border-l border-slate-200/90 bg-white overflow-hidden shrink-0 shadow-2xl lg:shadow-none"
            >
            <div className="px-4 py-3 border-b border-slate-200/80 flex items-center justify-between">
              <h3 className="text-xs font-extrabold text-slate-900">Channel Hub</h3>
              <button
                type="button"
                onClick={() => setShowContextDrawer(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="px-3 py-2 border-b border-slate-100 grid grid-cols-3 gap-1 bg-slate-50/70">
              {(
                [
                  { id: 'pinned', label: `Pinned (${pinnedMessages.length})` },
                  { id: 'media', label: `Files (${sharedFiles.length})` },
                  { id: 'issues', label: `P0 (${p0Messages.length})` },
                ] as Array<{ id: DrawerTab; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDrawerTab(tab.id)}
                  className={cn(
                    'py-1.5 px-1.5 rounded-lg text-[10px] font-bold transition-all cursor-pointer truncate',
                    drawerTab === tab.id
                      ? 'bg-white text-slate-900 shadow-2xs border border-slate-200/80'
                      : 'text-slate-500 hover:text-slate-800'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {drawerTab === 'pinned' && (
                <>
                  {pinnedMessages.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-10">
                      No pinned decisions yet. Hover any message and click 📌 to pin it.
                    </p>
                  ) : (
                    pinnedMessages.map((m) => {
                      const s = resolveChatUser(users, m.createdBy);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => jumpToMessage(m.id)}
                          className="w-full text-left p-2.5 rounded-xl bg-amber-50/60 hover:bg-amber-50 border border-amber-200/80 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between text-[10px] font-bold text-amber-900 mb-1">
                            <span>{s?.name || 'Engineer'}</span>
                            <span className="font-normal text-amber-700">
                              {formatChatTime(m.createdAt)}
                            </span>
                          </div>
                          <p className="text-xs text-slate-700 line-clamp-3">{m.text}</p>
                        </button>
                      );
                    })
                  )}
                </>
              )}

              {drawerTab === 'media' && (
                <>
                  {sharedFiles.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-10">
                      No files shared yet. Drag &amp; drop or paste a screenshot with Ctrl+V.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {sharedFiles.map(({ file, msg, senderName }) => {
                        const isImg =
                          file.mimeType?.startsWith('image/') ||
                          /\.(png|jpe?g|gif|webp)$/i.test(file.name || '');
                        const src = file.previewUrl || file.url;
                        return isImg && src ? (
                          <div
                            key={`${msg.id}-${file.id}`}
                            className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxImage({
                                  url: src,
                                  name: file.name,
                                  webViewLink: file.webViewLink,
                                })
                              }
                              className="block w-full cursor-zoom-in"
                            >
                              <img
                                src={src}
                                alt={file.name}
                                loading="lazy"
                                className="w-full h-28 object-cover"
                              />
                            </button>
                            <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 bg-white">
                              <div className="min-w-0">
                                <p className="text-[11px] font-bold text-slate-800 truncate">
                                  {file.name}
                                </p>
                                <p className="text-[10px] text-slate-400 truncate">
                                  by {senderName}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => jumpToMessage(msg.id)}
                                className="text-[10px] font-bold text-[#2098D0] hover:underline shrink-0 cursor-pointer"
                              >
                                Jump
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div
                            key={`${msg.id}-${file.id}`}
                            className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2"
                          >
                            <a
                              href={file.webViewLink || file.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-2 min-w-0"
                            >
                              <Paperclip className="w-3.5 h-3.5 text-[#2098D0] shrink-0" />
                              <div className="min-w-0">
                                <p className="text-[11px] font-bold text-slate-800 truncate">
                                  {file.name}
                                </p>
                                <p className="text-[10px] text-slate-400">
                                  {senderName}
                                  {file.size ? ` • ${formatFileSize(file.size)}` : ''}
                                </p>
                              </div>
                            </a>
                            <button
                              type="button"
                              onClick={() => jumpToMessage(msg.id)}
                              className="text-[10px] font-bold text-[#2098D0] hover:underline shrink-0 cursor-pointer"
                            >
                              Jump
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {drawerTab === 'issues' && (
                <>
                  {p0Messages.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-10">
                      Zero P0 blockers reported in this thread.
                    </p>
                  ) : (
                    p0Messages.map((m) => {
                      const s = resolveChatUser(users, m.createdBy);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => jumpToMessage(m.id)}
                          className="w-full text-left p-2.5 rounded-xl bg-rose-50/70 hover:bg-rose-50 border border-rose-200 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between text-[10px] font-bold text-rose-800 mb-1">
                            <span>🔴 {s?.name || 'Engineer'}</span>
                            <span className="font-normal text-rose-600">
                              {formatChatTime(m.createdAt)}
                            </span>
                          </div>
                          <p className="text-xs text-slate-700 line-clamp-3">{m.text}</p>
                        </button>
                      );
                    })
                  )}
                </>
              )}
            </div>
          </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Quick Engineer Profile Card Modal */}
      <AnimatePresence>
        {profileModalMember && (
          <QuickProfileModal
            member={profileModalMember}
            isOnline={isUserRecentlyOnline(profileModalMember.lastSeen)}
            isSelf={(profileModalMember.uid || profileModalMember.id) === myUid}
            openTasks={tasks.filter(
              (t: any) =>
                String(t.status || '').toLowerCase() !== 'completed' &&
                (t.assignedTo === (profileModalMember.uid || profileModalMember.id) ||
                  (profileModalMember.legacyUid && t.assignedTo === profileModalMember.legacyUid))
            )}
            onClose={() => setProfileModalMember(null)}
            onStartDm={(uid) => switchThread(buildDmThreadId(myUid, uid))}
            onOpenTask={(taskId) => navigate(`/tasks?taskId=${encodeURIComponent(taskId)}`)}
          />
        )}
      </AnimatePresence>

      {/* Image Lightbox */}
      <AnimatePresence>
        {lightboxImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex flex-col items-center justify-center p-4"
            onClick={() => setLightboxImage(null)}
          >
            <motion.div
              initial={{ scale: 0.96 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0.96 }}
              className="max-w-4xl w-full flex flex-col items-center gap-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-full flex items-center justify-between text-white">
                <span className="text-xs font-bold truncate">{lightboxImage.name}</span>
                <div className="flex items-center gap-2">
                  <a
                    href={lightboxImage.url}
                    download={lightboxImage.name}
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold inline-flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" /> Download
                  </a>
                  {lightboxImage.webViewLink && (
                    <a
                      href={lightboxImage.webViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Drive
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setLightboxImage(null)}
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <img
                src={lightboxImage.url}
                alt={lightboxImage.name}
                className="max-h-[80vh] w-auto rounded-xl shadow-2xl border border-white/10"
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Create Task from Chat Message Modal */}
      <AnimatePresence>
        {taskModalMsg && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setTaskModalMsg(null)}
          >
            <motion.form
              initial={{ scale: 0.96, y: 8 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.96, y: 8 }}
              onSubmit={handleCreateTaskSubmit}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
            >
              <div className="px-5 py-3.5 bg-[#070D19] text-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Plus className="w-4 h-4 text-[#38BDF8]" />
                  <h3 className="text-sm font-extrabold">Convert Message to Task</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setTaskModalMsg(null)}
                  className="p-1 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-3.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Task Title
                  </label>
                  <input
                    type="text"
                    required
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold focus:outline-none focus:border-[#2098D0]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Product
                    </label>
                    <select
                      value={newTaskProductId}
                      onChange={(e) => setNewTaskProductId(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white"
                    >
                      {activeProductsForTaskModal.map((p: any) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Assignee
                    </label>
                    <select
                      value={newTaskAssignee}
                      onChange={(e) => setNewTaskAssignee(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white"
                    >
                      {activeMembers.map((u) => (
                        <option key={u.uid} value={u.uid}>
                          {u.name || u.email}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Priority
                    </label>
                    <select
                      value={newTaskPriority}
                      onChange={(e) =>
                        setNewTaskPriority(e.target.value as 'High' | 'Medium' | 'Low')
                      }
                      className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white"
                    >
                      <option value="High">High</option>
                      <option value="Medium">Medium</option>
                      <option value="Low">Low</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Due Date
                    </label>
                    <input
                      type="date"
                      value={newTaskDueDate}
                      onChange={(e) => setNewTaskDueDate(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Expected Output / Context
                  </label>
                  <textarea
                    rows={3}
                    value={newTaskOutput}
                    onChange={(e) => setNewTaskOutput(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs resize-none focus:outline-none focus:border-[#2098D0]"
                  />
                </div>
              </div>

              <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTaskModalMsg(null)}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200/70 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isCreatingTask || !newTaskTitle.trim()}
                  className="px-4 py-1.5 rounded-xl text-xs font-bold text-white bg-[#2098D0] hover:bg-[#1982b4] disabled:opacity-50 cursor-pointer inline-flex items-center gap-1.5"
                >
                  {isCreatingTask && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Create Task
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
