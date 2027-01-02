import { addDoc, collection } from 'firebase/firestore';
import { db } from '../firebase';
import { uploadToDrive } from './drive';
import { getDriveAuthHeadersAsync } from './googleAuth';

export const LAB_FEED_THREAD_ID = 'lab_feed';

export interface ChatProductDef {
  id: string;
  tag: string;
  name: string;
  shortName: string;
  badgeClass: string;
  dotClass: string;
}

export const CHAT_PRODUCTS: ChatProductDef[] = [
  {
    id: 'spx_smart_switch',
    tag: 'SmartSwitch',
    name: 'SPX Smart Switch',
    shortName: 'Smart Switch',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
    dotClass: 'bg-sky-500',
  },
  {
    id: 'spx_home',
    tag: 'SPXHome',
    name: 'SPX Home',
    shortName: 'SPX Home',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    dotClass: 'bg-indigo-500',
  },
  {
    id: 'spx_core_rcu',
    tag: 'SPXCore',
    name: 'SPX Core',
    shortName: 'SPX Core',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  {
    id: 'spx_ir_controller',
    tag: 'SPXIR',
    name: 'SPX IR',
    shortName: 'SPX IR',
    badgeClass: 'bg-violet-50 text-violet-700 border-violet-200',
    dotClass: 'bg-violet-500',
  },
];

export const QUICK_REACTIONS = ['✅', '👀', '👍', '🔥', '🙏'] as const;

export interface ChatFileAttachment {
  kind: 'file';
  id: string;
  name: string;
  mimeType: string;
  size?: number;
  url: string;
  previewUrl?: string;
  webViewLink?: string;
  source?: string;
  durationSec?: number;
}

export interface ChatProductAttachment {
  kind: 'product';
  id: string;
  tag: string;
  name: string;
}

export interface ChatTaskAttachment {
  kind: 'task';
  id: string;
  title: string;
  status?: string;
  priority?: string;
  assignedToName?: string;
  productId?: string;
}

export interface ChatReportAttachment {
  kind: 'report';
  id: string;
  date: string;
  userName: string;
  productTag?: string;
  snippet?: string;
}

export interface ChatBlockerAttachment {
  kind: 'blocker';
  severity: 'P0' | 'P1';
}

export type ChatAttachment =
  | ChatFileAttachment
  | ChatProductAttachment
  | ChatTaskAttachment
  | ChatReportAttachment
  | ChatBlockerAttachment;

export interface ChatMessage {
  id: string;
  text: string;
  createdBy: string;
  createdAt: string;
  threadId: string;
  attachments?: ChatAttachment[];
  parentId?: string;
  pinned?: boolean;
  reactions?: Record<string, string[]>;
  mentions?: string[];
  read?: boolean;
  editedAt?: string;
}

export function buildDmThreadId(uidA: string, uidB: string): string {
  const sorted = [uidA.trim(), uidB.trim()].sort();
  return `dm_${sorted[0]}_${sorted[1]}`;
}

export function isDmThreadId(threadId: string): boolean {
  return threadId.startsWith('dm_');
}

export function parseDmPeerId(threadId: string, myUid: string): string | null {
  if (!threadId.startsWith('dm_')) return null;
  const rest = threadId.slice(3);
  if (rest.startsWith(`${myUid}_`)) {
    return rest.slice(myUid.length + 1);
  }
  if (rest.endsWith(`_${myUid}`)) {
    return rest.slice(0, rest.length - myUid.length - 1);
  }
  return null;
}

export function filterActiveChatUsers(users: any[]): any[] {
  const legacyIds = new Set<string>();
  for (const u of users) {
    if (u?.legacyUid && typeof u.legacyUid === 'string') {
      legacyIds.add(u.legacyUid);
    }
  }
  const seenEmails = new Set<string>();
  const result: any[] = [];
  for (const u of users) {
    if (!u) continue;
    const uid = u.uid || u.id;
    if (!uid || legacyIds.has(uid)) continue;
    if (u.isBlocked === true) continue;
    const email = String(u.email || '').trim().toLowerCase();
    if (email === 'design@smartpyramids.lab') continue;
    if (email) {
      if (seenEmails.has(email)) continue;
      seenEmails.add(email);
    }
    result.push({ ...u, uid });
  }
  return result.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}

export function resolveChatUser(users: any[], uid?: string | null): any | undefined {
  if (!uid) return undefined;
  return users.find(
    (u) =>
      u.uid === uid ||
      u.id === uid ||
      u.legacyUid === uid ||
      (Array.isArray(u.aliasIds) && u.aliasIds.includes(uid))
  );
}

export function extractMentionedUidsFromText(
  text: string,
  users: any[],
  excludeUid?: string
): { uids: string[]; everyone: boolean } {
  const active = filterActiveChatUsers(users);
  const lower = text.toLowerCase();
  const everyone = /@(everyone|all|team)\b/i.test(text);

  if (everyone) {
    return {
      everyone: true,
      uids: active.map((u) => u.uid).filter((id) => id && id !== excludeUid).slice(0, 20),
    };
  }

  const found = new Set<string>();
  for (const u of active) {
    if (!u.uid || u.uid === excludeUid) continue;
    const fullName = String(u.name || '').trim();
    if (!fullName) continue;
    const firstName = fullName.split(/\s+/)[0];
    const fullPattern = `@${fullName.toLowerCase()}`;
    const firstPattern = firstName.length >= 3 ? `@${firstName.toLowerCase()}` : '';
    if (
      lower.includes(fullPattern) ||
      (firstPattern && new RegExp(`${firstPattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9_])`, 'i').test(text))
    ) {
      found.add(u.uid);
    }
  }

  return { everyone: false, uids: Array.from(found).slice(0, 20) };
}

export function buildDiscussInChatUrl(params: {
  refType: 'task' | 'report' | 'product';
  refId: string;
  threadId?: string;
}): string {
  const sp = new URLSearchParams();
  if (params.threadId) sp.set('thread', params.threadId);
  sp.set('refType', params.refType);
  sp.set('refId', params.refId);
  return `/chat?${sp.toString()}`;
}

let cachedChatAttachmentsFolderId: string | null = null;

async function ensureChatAttachmentsFolderId(): Promise<string | undefined> {
  if (cachedChatAttachmentsFolderId) return cachedChatAttachmentsFolderId;
  try {
    const headers = await getDriveAuthHeadersAsync({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/drive/ensure-folder', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({ name: 'Chat Attachments' }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.id && !String(data.id).startsWith('local-')) {
        cachedChatAttachmentsFolderId = data.id;
        return data.id;
      }
    }
  } catch (err) {
    console.warn('Could not ensure Chat Attachments Drive folder:', err);
  }
  return undefined;
}

export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, any>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

export async function uploadChatAttachmentToDrive(
  file: File | Blob,
  explicitName?: string,
  onProgress?: (pct: number) => void
): Promise<ChatFileAttachment> {
  const filename =
    explicitName ||
    (file instanceof File && file.name
      ? file.name
      : `screenshot-${new Date().toISOString().replace(/[:.]/g, '-')}.png`);
  const mimeType = (file as File).type || 'application/octet-stream';
  const folderId = await ensureChatAttachmentsFolderId();
  const uploaded = await uploadToDrive(file, filename, folderId, onProgress);

  const fileId = String(uploaded?.id || `local-${Date.now()}`);
  const isDriveFile = Boolean(uploaded?.id && !fileId.startsWith('local-'));
  const proxyUrl = isDriveFile ? `/api/drive/files/${fileId}/content` : uploaded?.url || '';
  const webViewLink = uploaded?.webViewLink || uploaded?.url || proxyUrl;

  const attachment: ChatFileAttachment = {
    kind: 'file',
    id: fileId,
    name: filename,
    mimeType,
    size: Number(file.size || 0),
    url: proxyUrl || webViewLink,
    webViewLink,
    source: uploaded?.source || (isDriveFile ? 'google-drive' : 'workspace-local'),
  };
  if (mimeType.startsWith('image/') && proxyUrl) {
    attachment.previewUrl = proxyUrl;
  }
  return attachment;
}

export async function dispatchMentionNotifications(params: {
  recipientUids: string[];
  users: any[];
  senderUid: string;
  senderName: string;
  title: string;
  message: string;
  url: string;
  type: 'mention' | 'chat_dm' | 'p0_blocker' | 'task_comment' | 'report_comment';
}) {
  const uniqueUids = Array.from(
    new Set(params.recipientUids.filter((id) => id && id !== params.senderUid))
  ).slice(0, 20);
  if (uniqueUids.length === 0) return;

  const nowIso = new Date().toISOString();
  const snippet = params.message.slice(0, 180);

  // 1. Write in-app notifications in parallel (best-effort)
  await Promise.allSettled(
    uniqueUids.map((uid) => {
      const targetUser = resolveChatUser(params.users, uid);
      return addDoc(collection(db, 'notifications'), {
        recipientId: uid,
        recipientEmail: targetUser?.email || '',
        title: params.title,
        message: snippet,
        type: params.type,
        url: params.url,
        read: false,
        createdAt: nowIso,
        senderId: params.senderUid,
        senderName: params.senderName,
      });
    })
  );

  // 2. Trigger Web Push notifications (best-effort)
  try {
    await fetch('/api/push/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userIds: uniqueUids,
        title: params.title,
        body: snippet,
        url: params.url,
      }),
    });
  } catch {
    // Non-blocking push
  }
}

export async function notifyTelegramP0ChatBlocker(params: {
  senderName: string;
  senderRole?: string;
  text: string;
  productTags?: string[];
  linkedTaskTitle?: string;
  threadId?: string;
}): Promise<{ sent: boolean; error?: string }> {
  try {
    const res = await fetch('/api/chat/notify-p0', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = await res.json().catch(() => ({}));
    return { sent: Boolean(res.ok && data?.success), error: data?.error };
  } catch (err: any) {
    return { sent: false, error: err?.message || 'Network error' };
  }
}

export function matchProductByTagOrId(input?: string | null): ChatProductDef | undefined {
  if (!input) return undefined;
  const norm = input.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '');
  return CHAT_PRODUCTS.find(
    (p) =>
      p.id.toLowerCase() === norm ||
      p.tag.toLowerCase() === norm ||
      p.name.toLowerCase().replace(/\s+/g, '') === norm ||
      p.shortName.toLowerCase().replace(/\s+/g, '') === norm ||
      (norm.includes('switch') && p.id === 'spx_smart_switch') ||
      (norm.includes('home') && p.id === 'spx_home') ||
      (norm.includes('core') && p.id === 'spx_core_rcu') ||
      ((norm === 'ir' || norm === 'spxir' || norm.includes('ircontroller')) && p.id === 'spx_ir_controller')
  );
}
