import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  AtSign,
  CheckSquare,
  Download,
  ExternalLink,
  FileText,
  Hash,
  Image as ImageIcon,
  Loader2,
  Menu,
  MessageSquare,
  Package,
  Paperclip,
  Pin,
  Plus,
  Reply,
  Search,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { format, isToday, isYesterday } from 'date-fns';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useAppData } from '../contexts/AppDataContext';
import UserAvatar from '../components/ui/UserAvatar';
import { cn } from '../lib/utils';
import { formatFileSize } from '../lib/fileIcons';
import { playNotificationSound } from '../lib/sound';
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

type AutocompleteItem =
  | { type: 'everyone'; id: string; label: string; subtitle: string }
  | { type: 'user'; id: string; label: string; subtitle: string; user: any }
  | { type: 'product'; id: string; label: string; subtitle: string; product: (typeof CHAT_PRODUCTS)[number] }
  | { type: 'task'; id: string; label: string; subtitle: string; task: any }
  | { type: 'report'; id: string; label: string; subtitle: string; report: any };

function formatChatTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  if (isToday(d)) return format(d, 'h:mm a');
  if (isYesterday(d)) return `Yesterday ${format(d, 'h:mm a')}`;
  return format(d, 'MMM d, h:mm a');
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
  const dmMembers = useMemo(
    () => activeMembers.filter((u) => u.uid !== myUid),
    [activeMembers, myUid]
  );

  // Thread & UI state
  const [activeThreadId, setActiveThreadId] = useState<string>(
    () => searchParams.get('thread') || LAB_FEED_THREAD_ID
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(true);
  const [visibleCount, setVisibleCount] = useState(60);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [messageSearch, setMessageSearch] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [showMobileRail, setShowMobileRail] = useState(false);
  const [showPinnedOnlyBanner, setShowPinnedOnlyBanner] = useState(false);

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

  // Autocomplete (@ / #) state
  const [acMode, setAcMode] = useState<'@' | '#' | null>(null);
  const [acQuery, setAcQuery] = useState('');
  const [acStartIndex, setAcStartIndex] = useState<number>(0);
  const [acIndex, setAcIndex] = useState(0);

  // Lightbox & Create Task modal state
  const [lightboxImage, setLightboxImage] = useState<{ url: string; name: string; webViewLink?: string } | null>(null);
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
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const firstSnapshotRef = useRef(true);
  const handledRefKeyRef = useRef<string | null>(null);

  // Handle incoming deep-link query params (?thread=...&refType=task|report|product&refId=...)
  useEffect(() => {
    const paramThread = searchParams.get('thread');
    if (paramThread && paramThread !== activeThreadId) {
      setActiveThreadId(paramThread);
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
              : [...prev, { kind: 'product', id: matchedProd.id, tag: matchedProd.tag, name: matchedProd.shortName }]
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
              : [...prev, { kind: 'product', id: matchedProd.id, tag: matchedProd.tag, name: matchedProd.shortName }]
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
            : [...prev, { kind: 'product', id: matchedProd.id, tag: matchedProd.tag, name: matchedProd.shortName }]
        );
        setActiveThreadId(LAB_FEED_THREAD_ID);
        textareaRef.current?.focus();
      }
    }
  }, [searchParams, tasks, dailyReports, phases, users, activeThreadId]);

  // Single lightweight Firestore real-time subscription ONLY for the currently active thread
  useEffect(() => {
    if (!activeThreadId) return;
    setLoadingMessages(true);
    firstSnapshotRef.current = true;
    setVisibleCount(60);

    const q = query(collection(db, 'messages'), where('threadId', '==', activeThreadId));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: ChatMessage[] = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) }) as ChatMessage)
          .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));

        if (!firstSnapshotRef.current) {
          const added = snap.docChanges().filter((c) => c.type === 'added');
          const incomingFromOther = added.some((c) => c.doc.data().createdBy !== myUid);
          if (incomingFromOther) {
            playNotificationSound();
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
  }, [activeThreadId, myUid]);

  // Scroll to bottom when active thread switches or a new message arrives at the bottom
  useEffect(() => {
    if (!loadingMessages && messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, activeThreadId, loadingMessages]);

  const isDm = isDmThreadId(activeThreadId);
  const dmPeerId = useMemo(
    () => (isDm ? parseDmPeerId(activeThreadId, myUid) : null),
    [isDm, activeThreadId, myUid]
  );
  const dmPeer = useMemo(() => resolveChatUser(users, dmPeerId), [users, dmPeerId]);

  const pinnedMessages = useMemo(
    () => messages.filter((m) => m.pinned),
    [messages]
  );

  // Filter & search messages
  const filteredMessages = useMemo(() => {
    const q = messageSearch.trim().toLowerCase();
    return messages.filter((msg) => {
      if (showPinnedOnlyBanner && !msg.pinned) return false;
      if (!isDm) {
        if (feedFilter === 'blockers' && !isMessageP0(msg)) return false;
        if (feedFilter === 'files' && !msg.attachments?.some((a) => a.kind === 'file')) return false;
        if (feedFilter === 'pinned' && !msg.pinned) return false;
        if (
          feedFilter === 'mentions' &&
          !(msg.mentions?.includes(myUid) || (msg.text || '').toLowerCase().includes(`@${myName.toLowerCase()}`))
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
          ...(msg.attachments || []).map((a: any) => `${a.name || ''} ${a.title || ''} ${a.userName || ''} ${a.tag || ''}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [messages, feedFilter, messageSearch, isDm, showPinnedOnlyBanner, myUid, myName, users]);

  const displayedMessages = useMemo(() => {
    if (filteredMessages.length <= visibleCount) return filteredMessages;
    return filteredMessages.slice(filteredMessages.length - visibleCount);
  }, [filteredMessages, visibleCount]);

  // Autocomplete items calculation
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
        .filter((u) => !q || String(u.name || '').toLowerCase().includes(q) || String(u.role || '').toLowerCase().includes(q))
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

    // '#' mode: Products + Active Tasks + Recent Reports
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

    // Detect active @ or # trigger right before cursor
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
      const next = `${before}@Everyone ${after}`;
      setDraftText(next);
    } else if (item.type === 'user') {
      const next = `${before}@${item.label} ${after}`;
      setDraftText(next);
    } else if (item.type === 'product') {
      const next = `${before}#${item.product.tag} ${after}`;
      setDraftText(next);
      setSelectedProducts((prev) =>
        prev.some((p) => p.id === item.product.id)
          ? prev
          : [...prev, { kind: 'product', id: item.product.id, tag: item.product.tag, name: item.product.shortName }]
      );
    } else if (item.type === 'task') {
      const next = `${before}${after}`.trimStart();
      setDraftText(next);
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
      const next = `${before}${after}`.trimStart();
      setDraftText(next);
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

    // Auto-extract any #Product tags typed directly in text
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
    const finalText = isP0Blocker && !/^\[?\s*P0\s*\]?/i.test(trimmed)
      ? `[P0] ${trimmed}`
      : trimmed || (pendingFiles.length > 0 ? `Shared ${pendingFiles.length} file(s)` : 'Shared reference');

    // Strictly conform to firestore.rules isValidMessageCreate allowed keys!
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
    if (attachments.length > 0) {
      payload.attachments = attachments;
    }
    if (replyTo?.id) {
      payload.parentId = replyTo.id;
    }

    try {
      setIsSending(true);
      await addDoc(collection(db, 'messages'), payload);

      // Reset composer immediately
      setDraftText('');
      setIsP0Blocker(false);
      setSelectedProducts([]);
      setLinkedTasks([]);
      setLinkedReports([]);
      setPendingFiles([]);
      setReplyTo(null);
      setAcMode(null);
      if (searchParams.get('refId')) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('refType');
        nextParams.delete('refId');
        setSearchParams(nextParams, { replace: true });
        handledRefKeyRef.current = null;
      }

      // 1. Dispatch @Mention or DM notifications (in-app + Web Push)
      const notifyTargets = new Set<string>(mentionedUids);
      if (isDm && dmPeerId && dmPeerId !== myUid) {
        notifyTargets.add(dmPeerId);
      }
      if (isP0Blocker && !isDm) {
        // Also notify admins on P0 blockers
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
          url: `/chat?thread=${encodeURIComponent(activeThreadId)}`,
          type: isP0Blocker ? 'p0_blocker' : isDm ? 'chat_dm' : 'mention',
        });
      }

      // 2. Optional instant Telegram alert on P0 Blocker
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

  const handleToggleReaction = async (msg: ChatMessage, emoji: string) => {
    if (!myUid) return;
    const current = { ...(msg.reactions || {}) };
    const existingList = Array.isArray(current[emoji]) ? [...current[emoji]] : [];
    const idx = existingList.indexOf(myUid);
    if (idx >= 0) {
      existingList.splice(idx, 1);
    } else {
      existingList.push(myUid);
    }
    if (existingList.length === 0) {
      delete current[emoji];
    } else {
      current[emoji] = existingList;
    }

    try {
      await updateDoc(doc(db, 'messages', msg.id), { reactions: current });
    } catch (err) {
      console.error('Reaction update failed:', err);
      toast.error('Could not update reaction');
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
          title: `📋 New Task Created from Chat`,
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
        const isMe = part.toLowerCase().includes(myName.split(' ')[0].toLowerCase()) || /^@(everyone|all|team)$/i.test(part);
        return (
          <span
            key={idx}
            className={cn(
              'inline-block px-1.5 py-0.2 rounded font-bold text-[12.5px]',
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
                'inline-flex items-center px-1.5 py-0.2 rounded text-[11.5px] font-bold border cursor-pointer hover:opacity-80',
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
    setActiveThreadId(threadId);
    setShowMobileRail(false);
    setShowPinnedOnlyBanner(false);
    setFeedFilter('all');
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('thread', threadId);
    setSearchParams(nextParams, { replace: true });
  };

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
    return active.length > 0
      ? active
      : CHAT_PRODUCTS.map((p) => ({ id: p.id, name: p.name }));
  }, [products]);

  return (
    <div className="h-[calc(100vh-7.5rem)] min-h-[540px] flex bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden relative">
      {/* Mobile Sidebar Backdrop */}
      {showMobileRail && (
        <div
          className="fixed inset-0 bg-slate-900/40 z-30 md:hidden"
          onClick={() => setShowMobileRail(false)}
        />
      )}

      {/* Left Channel + DM Rail */}
      <aside
        className={cn(
          'w-64 lg:w-72 shrink-0 bg-[#0B1221] text-slate-200 flex flex-col border-r border-slate-800/90 transition-transform duration-200 z-40',
          'fixed inset-y-0 left-0 md:static md:translate-x-0',
          showMobileRail ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="px-4 py-3.5 border-b border-slate-800/90 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[#2098D0]/20 border border-[#2098D0]/40 flex items-center justify-center text-[#38BDF8]">
              <MessageSquare className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-xs font-extrabold text-white tracking-tight">SPX Team Chat</h1>
              <p className="text-[10px] text-slate-400">
                {activeMembers.length} active engineers
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowMobileRail(false)}
            className="p-1 text-slate-400 hover:text-white md:hidden"
          >
            <X className="w-4 h-4" />
          </button>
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
                'w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-left transition-all cursor-pointer',
                activeThreadId === LAB_FEED_THREAD_ID
                  ? 'bg-[#2098D0]/20 text-white border border-[#2098D0]/40 shadow-xs'
                  : 'text-slate-300 hover:bg-slate-800/70 border border-transparent'
              )}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Hash className="w-4 h-4 text-[#38BDF8] shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate">Lab Feed</p>
                  <p className="text-[10px] text-slate-400 truncate">
                    All products • Blockers • Files
                  </p>
                </div>
              </div>
            </button>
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
                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800 text-[11px] text-slate-200 placeholder-slate-500 focus:outline-none focus:border-[#2098D0]"
              />
            </div>

            <div className="space-y-0.5">
              {filteredDmMembers.map((member) => {
                const dmId = buildDmThreadId(myUid, member.uid);
                const isActive = activeThreadId === dmId;
                const online = isUserRecentlyOnline(member.lastSeen);
                return (
                  <button
                    key={member.uid}
                    type="button"
                    onClick={() => switchThread(dmId)}
                    className={cn(
                      'w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition-all cursor-pointer',
                      isActive
                        ? 'bg-[#2098D0]/20 text-white border border-[#2098D0]/40'
                        : 'text-slate-300 hover:bg-slate-800/70 border border-transparent'
                    )}
                  >
                    <div className="relative shrink-0">
                      <UserAvatar user={member} sizeClass="w-8 h-8" textClass="text-[11px]" />
                      <span
                        className={cn(
                          'w-2.5 h-2.5 rounded-full border-2 border-[#0B1221] absolute -bottom-0.5 -right-0.5',
                          online ? 'bg-emerald-400' : 'bg-slate-600'
                        )}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold truncate">{member.name || member.email}</p>
                      <p className="text-[10px] text-slate-400 capitalize truncate">
                        {member.role || 'Engineer'}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </aside>

      {/* Main Conversation Pane */}
      <div
        className="flex-1 flex flex-col min-w-0 bg-slate-50/40 relative"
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
          if (e.dataTransfer.files?.length) {
            handleUploadFiles(e.dataTransfer.files);
          }
        }}
      >
        {/* Drag Overlay */}
        {isDraggingOver && (
          <div className="absolute inset-3 z-30 rounded-2xl border-2 border-dashed border-[#2098D0] bg-sky-50/95 backdrop-blur-xs flex flex-col items-center justify-center gap-2 pointer-events-none">
            <Paperclip className="w-8 h-8 text-[#2098D0]" />
            <p className="text-sm font-extrabold text-slate-900">
              Drop files to upload to Google Drive (Chat Attachments)
            </p>
            <p className="text-xs text-slate-500">Images, PDFs, Gerber, Excel, Logs supported</p>
          </div>
        )}

        {/* Top Header */}
        <header className="px-4 py-3 bg-white border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setShowMobileRail(true)}
              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 md:hidden"
              aria-label="Open channels"
            >
              <Menu className="w-4 h-4" />
            </button>

            {isDm ? (
              <div className="flex items-center gap-2.5 min-w-0">
                <UserAvatar user={dmPeer} sizeClass="w-8 h-8" textClass="text-[11px]" />
                <div className="min-w-0">
                  <h2 className="text-sm font-extrabold text-slate-900 truncate">
                    {dmPeer?.name || dmPeer?.email || 'Direct Message'}
                  </h2>
                  <p className="text-[11px] text-slate-500 capitalize truncate">
                    Private DM • {dmPeer?.role || 'Team Member'}
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-sky-50 border border-sky-200/80 flex items-center justify-center text-[#2098D0] shrink-0">
                  <Hash className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-extrabold text-slate-900 truncate">Lab Feed</h2>
                  <p className="text-[11px] text-slate-500 truncate">
                    Use <span className="font-mono font-bold text-slate-700">@</span> to mention engineers &amp;{' '}
                    <span className="font-mono font-bold text-slate-700">#</span> to tag products, tasks, or reports
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={messageSearch}
                onChange={(e) => setMessageSearch(e.target.value)}
                placeholder="Search chat..."
                className="w-36 sm:w-48 pl-8 pr-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 focus:bg-white focus:outline-none focus:border-[#2098D0]"
              />
            </div>

            {pinnedMessages.length > 0 && (
              <button
                type="button"
                onClick={() => setShowPinnedOnlyBanner((v) => !v)}
                className={cn(
                  'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer',
                  showPinnedOnlyBanner
                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                )}
                title="Filter pinned messages"
              >
                <Pin className="w-3.5 h-3.5" />
                <span>{pinnedMessages.length}</span>
              </button>
            )}
          </div>
        </header>

        {/* Instant Product & Blocker Filter Bar (only for # Lab Feed) */}
        {!isDm && (
          <div className="px-4 py-2 bg-white/90 border-b border-slate-200/70 flex items-center gap-1.5 overflow-x-auto shrink-0">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'blockers', label: '🔴 P0 Blockers' },
                ...CHAT_PRODUCTS.map((p) => ({ id: p.id, label: p.shortName })),
                { id: 'files', label: '📎 Files' },
                { id: 'mentions', label: '@Mentions' },
                { id: 'pinned', label: '📌 Pinned' },
              ] as Array<{ id: FeedFilter; label: string }>
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  setFeedFilter(pill.id);
                  setShowPinnedOnlyBanner(false);
                }}
                className={cn(
                  'px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap transition-all border cursor-pointer',
                  feedFilter === pill.id
                    ? pill.id === 'blockers'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-[#0B1221] text-white border-[#0B1221]'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                )}
              >
                {pill.label}
              </button>
            ))}
          </div>
        )}

        {/* Messages Feed */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
          {loadingMessages ? (
            <div className="flex flex-col items-center justify-center py-20 gap-2 text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin text-[#2098D0]" />
              <span className="text-xs font-semibold">Loading conversation...</span>
            </div>
          ) : displayedMessages.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center max-w-sm mx-auto">
              <div className="w-12 h-12 rounded-2xl bg-sky-50 border border-sky-200/80 flex items-center justify-center text-[#2098D0] mb-3">
                <MessageSquare className="w-6 h-6" />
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
                  : 'Mention engineers with @, tag products or tasks with #, paste screenshots with Ctrl+V, or flag urgent P0 blockers.'}
              </p>
            </div>
          ) : (
            <>
              {filteredMessages.length > displayedMessages.length && (
                <div className="flex justify-center pb-2">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((c) => c + 50)}
                    className="px-3 py-1 rounded-full text-[11px] font-bold bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer shadow-2xs"
                  >
                    Load older messages ({filteredMessages.length - displayedMessages.length} more)
                  </button>
                </div>
              )}

              {displayedMessages.map((msg) => {
                const sender = resolveChatUser(users, msg.createdBy);
                const senderName = sender?.name || sender?.email || 'Engineer';
                const isMine = msg.createdBy === myUid;
                const p0 = isMessageP0(msg);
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
                const reactionEntries = Object.entries(msg.reactions || {}).filter(
                  ([, uids]) => Array.isArray(uids) && uids.length > 0
                );

                return (
                  <div
                    key={msg.id}
                    className={cn(
                      'group relative rounded-2xl p-3.5 transition-all border',
                      p0
                        ? 'bg-rose-50/70 border-rose-300/90 border-l-4 border-l-rose-600'
                        : msg.pinned
                          ? 'bg-amber-50/50 border-amber-200/90'
                          : isMine
                            ? 'bg-white border-sky-200/80 shadow-2xs'
                            : 'bg-white border-slate-200/80 shadow-2xs'
                    )}
                  >
                    {/* Hover Quick Action Bar */}
                    <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity absolute -top-3 right-3 flex items-center gap-0.5 bg-white border border-slate-200 rounded-xl shadow-md px-1.5 py-0.5 z-10">
                      {QUICK_REACTIONS.slice(0, 4).map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => handleToggleReaction(msg, emoji)}
                          className="p-1 hover:bg-slate-100 rounded-lg text-xs cursor-pointer"
                          title={`React ${emoji}`}
                        >
                          {emoji}
                        </button>
                      ))}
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
                        title="Create Task from message"
                      >
                        <CheckSquare className="w-3.5 h-3.5" />
                      </button>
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

                    <div className="flex items-start gap-3">
                      <UserAvatar user={sender || { name: senderName }} sizeClass="w-8 h-8" textClass="text-[11px]" />
                      <div className="flex-1 min-w-0">
                        {/* Header row */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-xs font-extrabold text-slate-900">
                            {senderName}
                          </span>
                          {sender?.role && (
                            <span className="text-[10px] font-bold uppercase px-1.5 py-0.2 rounded bg-slate-100 text-slate-500">
                              {sender.role}
                            </span>
                          )}
                          <span className="text-[10px] text-slate-400 font-medium">
                            {formatChatTime(msg.createdAt)}
                          </span>
                          {p0 && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-rose-600 text-white">
                              <AlertTriangle className="w-2.5 h-2.5" />
                              P0 Blocker
                            </span>
                          )}
                          {msg.pinned && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800">
                              <Pin className="w-2.5 h-2.5" />
                              Pinned
                            </span>
                          )}
                        </div>

                        {/* Quoted Reply Preview */}
                        {parentMsg && (
                          <div className="mt-1.5 mb-2 pl-2.5 py-1 border-l-2 border-slate-300 bg-slate-100/70 rounded-r-lg text-[11px] text-slate-600">
                            <span className="font-bold text-slate-800 mr-1.5">
                              {parentSender?.name || 'Engineer'}:
                            </span>
                            <span className="line-clamp-1">{parentMsg.text}</span>
                          </div>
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
                                    'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold border cursor-pointer hover:opacity-80',
                                    def?.badgeClass || 'bg-slate-100 text-slate-700 border-slate-200'
                                  )}
                                >
                                  <Package className="w-2.5 h-2.5" />
                                  {prod.name}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* Message Body */}
                        {msg.text && (
                          <p className="mt-1.5 text-[13px] text-slate-800 whitespace-pre-wrap leading-relaxed break-words">
                            {renderMessageText(msg.text)}
                          </p>
                        )}

                        {/* Linked Task Cards */}
                        {taskAtts.length > 0 && (
                          <div className="mt-2.5 space-y-1.5">
                            {taskAtts.map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => navigate(`/tasks?taskId=${encodeURIComponent(t.id)}`)}
                                className="w-full sm:w-auto sm:min-w-[280px] max-w-md flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-50 hover:bg-sky-50/70 border border-slate-200/90 hover:border-sky-300 text-left transition-colors cursor-pointer"
                              >
                                <div className="flex items-start gap-2.5 min-w-0">
                                  <div className="w-7 h-7 rounded-lg bg-[#2098D0]/15 text-[#2098D0] flex items-center justify-center shrink-0 mt-0.5">
                                    <CheckSquare className="w-3.5 h-3.5" />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-xs font-bold text-slate-900 truncate">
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
                                <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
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
                                className="w-full sm:w-auto sm:min-w-[280px] max-w-md flex items-center justify-between gap-3 p-2.5 rounded-xl bg-indigo-50/40 hover:bg-indigo-50 border border-indigo-200/80 text-left transition-colors cursor-pointer"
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
                              const isImage =
                                f.mimeType?.startsWith('image/') ||
                                /\.(png|jpe?g|gif|webp)$/i.test(f.name || '');
                              const imgSrc = f.previewUrl || f.url;
                              if (isImage && imgSrc) {
                                return (
                                  <div
                                    key={f.id}
                                    className="group/img relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100 max-w-[260px]"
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
                                      className="block cursor-zoom-in"
                                    >
                                      <img
                                        src={imgSrc}
                                        alt={f.name}
                                        loading="lazy"
                                        className="max-h-48 w-auto object-cover"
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
                                  className="inline-flex items-center gap-2.5 px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200/90 max-w-xs transition-colors"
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

                        {/* Reactions Row */}
                        {reactionEntries.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 mt-2">
                            {reactionEntries.map(([emoji, uids]) => {
                              const reacted = uids.includes(myUid);
                              return (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() => handleToggleReaction(msg, emoji)}
                                  className={cn(
                                    'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border transition-colors cursor-pointer',
                                    reacted
                                      ? 'bg-sky-50 text-[#116b96] border-sky-300'
                                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                                  )}
                                >
                                  <span>{emoji}</span>
                                  <span>{uids.length}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </>
          )}
        </div>

        {/* Smart Composer */}
        <div className="bg-white border-t border-slate-200/90 px-4 py-3 shrink-0 relative">
          {/* Floating @ / # Autocomplete Popover */}
          {acMode && autocompleteItems.length > 0 && (
            <div className="absolute bottom-full left-4 right-4 sm:right-auto sm:w-96 mb-2 bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden z-30">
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
            </div>
          )}

          {/* Reply Banner */}
          {replyTo && (
            <div className="mb-2 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Reply className="w-3.5 h-3.5 text-[#2098D0] shrink-0" />
                <span className="font-bold text-slate-700 shrink-0">
                  Replying to {resolveChatUser(users, replyTo.createdBy)?.name || 'Engineer'}:
                </span>
                <span className="text-slate-500 truncate">{replyTo.text}</span>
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

          {/* Active Chips Tray (Products, Tasks, Reports, Files) */}
          {(selectedProducts.length > 0 ||
            linkedTasks.length > 0 ||
            linkedReports.length > 0 ||
            pendingFiles.length > 0 ||
            uploadingCount > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 mb-2">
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
              {pendingFiles.map((f) => (
                <span
                  key={f.id}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-100 text-slate-800 border border-slate-200 text-[11px] font-semibold max-w-[220px]"
                >
                  {f.mimeType?.startsWith('image/') ? (
                    <ImageIcon className="w-3 h-3 text-[#2098D0] shrink-0" />
                  ) : (
                    <Paperclip className="w-3 h-3 text-slate-500 shrink-0" />
                  )}
                  <span className="truncate">{f.name}</span>
                  <button
                    type="button"
                    onClick={() => setPendingFiles((prev) => prev.filter((x) => x.id !== f.id))}
                    className="hover:text-rose-600 cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
              {uploadingCount > 0 && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-50 text-[#2098D0] border border-sky-200 text-[11px] font-bold">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Uploading to Drive... {uploadProgress > 0 ? `${uploadProgress}%` : ''}
                </span>
              )}
            </div>
          )}

          {/* Quick Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {!isDm && (
                <>
                  <button
                    type="button"
                    onClick={() => setIsP0Blocker((v) => !v)}
                    className={cn(
                      'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer',
                      isP0Blocker
                        ? 'bg-rose-600 text-white border-rose-600'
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
                      onClick={() => setShowProductMenu((v) => !v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100 cursor-pointer"
                    >
                      <Package className="w-3 h-3 text-[#2098D0]" />
                      + Product
                    </button>
                    {showProductMenu && (
                      <div className="absolute bottom-full left-0 mb-1.5 w-48 bg-white rounded-xl shadow-lg border border-slate-200 p-1 z-30">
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
                                    : [...prev, { kind: 'product', id: p.id, tag: p.tag, name: p.shortName }]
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
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100 cursor-pointer"
              >
                <AtSign className="w-3 h-3 text-[#2098D0]" />
                Mention
              </button>

              <button
                type="button"
                onClick={() => triggerToolbarToken('#')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100 cursor-pointer"
              >
                <Hash className="w-3 h-3 text-[#2098D0]" />
                Link Task / Report
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingCount > 0}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
              >
                <Paperclip className="w-3 h-3 text-[#2098D0]" />
                Attach File
              </button>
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

            <span className="hidden lg:inline text-[10px] text-slate-400 font-medium">
              Enter to send • Shift+Enter newline • Ctrl+V paste image
            </span>
          </div>

          {/* Textarea + Send */}
          <div className="flex items-end gap-2">
            <textarea
              ref={textareaRef}
              rows={2}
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
                    setAcIndex((i) => (i - 1 + autocompleteItems.length) % autocompleteItems.length);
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
                  ? `Message ${dmPeer?.name || 'teammate'}... (Ctrl+V to paste screenshots)`
                  : 'Message #Lab Feed... type @ to mention, # to tag a product/task/report'
              }
              className={cn(
                'flex-1 rounded-xl border px-3.5 py-2.5 text-sm text-slate-800 placeholder-slate-400 resize-none focus:outline-none transition-colors',
                isP0Blocker
                  ? 'border-rose-300 bg-rose-50/40 focus:border-rose-500'
                  : 'border-slate-200 bg-slate-50/70 focus:bg-white focus:border-[#2098D0]'
              )}
            />
            <button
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
                'h-[54px] px-4 rounded-xl font-bold text-xs text-white flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0',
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
            </button>
          </div>
        </div>
      </div>

      {/* Image Lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex flex-col items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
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
          </div>
        </div>
      )}

      {/* Create Task from Chat Message Modal */}
      {taskModalMsg && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setTaskModalMsg(null)}
        >
          <form
            onSubmit={handleCreateTaskSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-[#0B1221] text-white flex items-center justify-between">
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
          </form>
        </div>
      )}
    </div>
  );
}
