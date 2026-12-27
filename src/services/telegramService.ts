/**
 * Telegram Bot API Service
 * Comprehensive interface to Telegram Bot API with bidirectional app controller,
 * automated webhooks, task backlog management, report approvals, and AI summaries.
 * Smart Pyramids Lab • IoT Hardware & Sprint Management
 */

import fs from 'fs';
import path from 'path';
import { Firestore } from '@google-cloud/firestore';
import { getServerGeminiClient } from '../lib/serverGemini';
import { getCairoDateString } from '../utils/dateHelpers';
import type {
  LabEventPriority,
  LabWebhookPayload,
  LabWebhookAuditLog,
  TelegramConfig,
  TaskItem,
  DailyReportItem,
} from '../types';

export type {
  LabEventPriority,
  LabWebhookPayload,
  LabWebhookAuditLog,
  TelegramConfig,
  TaskItem,
  DailyReportItem,
};

export interface TelegramBotInfo {
  id: number;
  is_bot: boolean;
  first_name: string;
  username?: string;
  can_join_groups?: boolean;
  can_read_all_group_messages?: boolean;
  supports_inline_queries?: boolean;
}

export interface TelegramChatInfo {
  id: number | string;
  title?: string;
  username?: string;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  description?: string;
}

export interface TelegramWebhookInfo {
  url: string;
  has_custom_certificate: boolean;
  pending_update_count: number;
  last_error_date?: number;
  last_error_message?: string;
  max_connections?: number;
  allowed_updates?: string[];
}



export interface UserItem {
  uid?: string;
  id?: string;
  name?: string;
  displayName?: string;
  email?: string;
  role?: string;
  department?: string;
}

export interface BroadcastResult {
  success: boolean;
  channelId?: string;
  messageIds?: number[];
  partsCount?: number;
  tasksCount?: {
    total: number;
    overdue: number;
    dueToday: number;
    inProgress: number;
    completedToday: number;
  };
  reportsCount?: number;
  dateStr?: string;
  error?: string;
}

export interface TelegramAuditLog {
  id?: string;
  timestamp: string;
  action: string;
  user: string;
  userId?: number | string;
  command?: string;
  details: string;
  status: 'success' | 'warning' | 'error';
}

// ---------------------------------------------------------------------------
// Configuration & Storage Utilities
// ---------------------------------------------------------------------------

const CONFIG_FILE_PATH = path.join(process.cwd(), 'telegram-config.json');
const AUDIT_LOG_FILE_PATH = path.join(process.cwd(), 'telegram-audit-logs.json');

const firebaseAppletConfig = (() => {
  try {
    const p = path.join(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf-8'));
  } catch {}
  return {};
})();

const firestore = new Firestore({
  projectId: firebaseAppletConfig.projectId || undefined,
  databaseId: firebaseAppletConfig.firestoreDatabaseId || 'ai-studio-364d47fd-c84d-43e9-a7c8-f51f097acd7d'
});

/**
 * Retrieves the current Telegram configuration from Firestore with local file fallback.
 * Checks both systemSettings/telegram and settings/telegram_config for persistence.
 */
export async function getTelegramConfig(): Promise<TelegramConfig> {
  let config: TelegramConfig = {
    botToken: process.env.TELEGRAM_BOT_TOKEN || '',
    channelId: process.env.TELEGRAM_CHANNEL_ID || process.env.TELEGRAM_CHAT_ID || '',
    chatId: process.env.TELEGRAM_CHAT_ID || '',
    enabled: true,
    scheduleHour: 20, // 8:00 PM Cairo Time
    scheduleMinute: 0,
    includeAiSummary: true,
    includeOverdueTasks: true,
    includeCompletedToday: true,
    notifyOnSingleSubmission: true,
    language: 'en',
    webhookActive: false,
    lastStatus: 'idle',
    labWebhookUrl: 'https://smartpyramids.com/api/public/lab-webhook',
    labWebhookEnabled: true
  };

  // 1. Read from local JSON file
  if (fs.existsSync(CONFIG_FILE_PATH)) {
    try {
      const fileData = JSON.parse(fs.readFileSync(CONFIG_FILE_PATH, 'utf-8'));
      config = { ...config, ...fileData };
      if (!config.channelId && config.chatId) {
        config.channelId = config.chatId;
      }
    } catch (err) {
      console.warn('Error reading local telegram-config.json:', err);
    }
  }

  // 2. Read from Cloud Firestore (checks systemSettings/telegram first, then settings/telegram_config)
  try {
    let docSnap = await firestore.collection('systemSettings').doc('telegram').get();
    if (!docSnap.exists) {
      docSnap = await firestore.collection('settings').doc('telegram_config').get();
    }
    if (docSnap.exists) {
      const data = docSnap.data() as Partial<TelegramConfig>;
      config = { ...config, ...data };
      if (!config.channelId && config.chatId) {
        config.channelId = config.chatId;
      }
      if (!config.chatId && config.channelId) {
        config.chatId = config.channelId;
      }
    }
  } catch (err) {
    // Non-fatal if offline
  }

  return config;
}

/**
 * Saves and updates Telegram configuration both locally and in Firestore persistently.
 * Synchronizes to systemSettings/telegram and settings/telegram_config.
 */
export async function saveTelegramConfig(newConfig: Partial<TelegramConfig>): Promise<TelegramConfig> {
  const current = await getTelegramConfig();
  const merged: TelegramConfig = {
    ...current,
    ...newConfig,
    ...(newConfig.channelId && !newConfig.chatId ? { chatId: newConfig.channelId } : {}),
    ...(newConfig.chatId && !newConfig.channelId ? { channelId: newConfig.chatId } : {})
  };

  try {
    fs.writeFileSync(CONFIG_FILE_PATH, JSON.stringify(merged, null, 2));
  } catch (err) {
    console.error('Error writing telegram-config.json:', err);
  }

  try {
    await Promise.all([
      firestore.collection('systemSettings').doc('telegram').set(merged, { merge: true }),
      firestore.collection('settings').doc('telegram_config').set(merged, { merge: true })
    ]);
  } catch (err) {
    console.warn('Could not persist telegram_config to Firestore:', err);
  }

  return merged;
}

/**
 * Records an audit log entry into Firestore and local JSON backup.
 */
export async function recordTelegramAuditLog(log: Omit<TelegramAuditLog, 'id'>): Promise<void> {
  const entry: TelegramAuditLog = {
    ...log,
    id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    timestamp: log.timestamp || new Date().toISOString()
  };

  try {
    await firestore.collection('telegramAuditLogs').add(entry);
  } catch (err) {
    // Continue to local fallback
  }

  try {
    let logs: TelegramAuditLog[] = [];
    if (fs.existsSync(AUDIT_LOG_FILE_PATH)) {
      try {
        logs = JSON.parse(fs.readFileSync(AUDIT_LOG_FILE_PATH, 'utf-8'));
      } catch (e) {
        logs = [];
      }
    }
    logs.unshift(entry);
    if (logs.length > 50) logs = logs.slice(0, 50);
    fs.writeFileSync(AUDIT_LOG_FILE_PATH, JSON.stringify(logs, null, 2));
  } catch (e) {
    // Ignore local write failure
  }
}

/**
 * Fetches recent Telegram audit logs.
 */
export async function getTelegramAuditLogs(limitCount = 20): Promise<TelegramAuditLog[]> {
  try {
    const snap = await firestore.collection('telegramAuditLogs').orderBy('timestamp', 'desc').limit(limitCount).get();
    const list: TelegramAuditLog[] = [];
    snap.forEach((doc) => list.push({ id: doc.id, ...(doc.data() as any) }));
    if (list.length > 0) return list;
  } catch (e) {
    // Fallback to local file
  }

  try {
    if (fs.existsSync(AUDIT_LOG_FILE_PATH)) {
      const logs = JSON.parse(fs.readFileSync(AUDIT_LOG_FILE_PATH, 'utf-8'));
      return logs.slice(0, limitCount);
    }
  } catch (e) {}

  return [];
}

// ---------------------------------------------------------------------------
// Telegram Bot API Interface Methods
// ---------------------------------------------------------------------------

/**
 * Validates the bot token and returns basic bot profile details.
 */
export async function getMe(botToken: string): Promise<TelegramBotInfo> {
  if (!botToken || !botToken.trim()) {
    throw new Error('Telegram Bot Token is required.');
  }

  const url = `https://api.telegram.org/bot${botToken.trim()}/getMe`;
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));

  if (!res.ok || !data.ok) {
    throw new Error(data.description || `HTTP ${res.status}: Failed to authenticate bot token`);
  }

  return data.result as TelegramBotInfo;
}

/**
 * Retrieves chat or channel metadata from Telegram.
 */
export async function getChat(botToken: string, chatId: string | number): Promise<TelegramChatInfo> {
  if (!botToken || !chatId) {
    throw new Error('Bot token and chatId are required.');
  }

  const url = `https://api.telegram.org/bot${botToken.trim()}/getChat`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: String(chatId).trim() })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.description || `HTTP ${res.status}: Failed to get chat metadata`);
  }

  return data.result as TelegramChatInfo;
}

/**
 * Sends a single text message to a specified Telegram chat or channel.
 */
export async function sendMessage(
  botToken: string,
  chatId: string | number,
  text: string,
  options: {
    parseMode?: 'HTML' | 'Markdown' | 'MarkdownV2';
    disableWebPagePreview?: boolean;
    disableNotification?: boolean;
    replyMarkup?: any;
  } = {}
): Promise<any> {
  if (!botToken || !chatId) {
    throw new Error('Telegram Bot Token and Chat/Channel ID must be provided.');
  }

  const payload: any = {
    chat_id: String(chatId).trim(),
    text,
    parse_mode: options.parseMode || 'HTML',
    disable_web_page_preview: options.disableWebPagePreview ?? true,
    disable_notification: options.disableNotification ?? false
  };

  if (options.replyMarkup) {
    payload.reply_markup = options.replyMarkup;
  }

  const url = `https://api.telegram.org/bot${botToken.trim()}/sendMessage`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.description || `HTTP ${res.status}: Telegram API error`);
  }

  return data.result;
}

/**
 * Sends a message with interactive inline buttons.
 */
export async function sendMessageWithKeyboard(
  botToken: string,
  chatId: string | number,
  text: string,
  inlineKeyboard?: any[][],
  options: {
    parseMode?: 'HTML' | 'Markdown' | 'MarkdownV2';
    disableWebPagePreview?: boolean;
  } = {}
): Promise<any> {
  return sendMessage(botToken, chatId, text, {
    ...options,
    replyMarkup: inlineKeyboard && inlineKeyboard.length > 0 ? { inline_keyboard: inlineKeyboard } : undefined
  });
}

/**
 * Answers an incoming callback query from an inline keyboard button.
 */
export async function answerCallbackQuery(
  botToken: string,
  callbackQueryId: string,
  text?: string,
  showAlert = false
): Promise<any> {
  const payload: any = { callback_query_id: callbackQueryId };
  if (text) payload.text = text;
  if (showAlert) payload.show_alert = true;

  const res = await fetch(`https://api.telegram.org/bot${botToken.trim()}/answerCallbackQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return res.json().catch(() => ({}));
}

/**
 * Edits the text of an existing message in Telegram (e.g. updating approval status).
 */
export async function editMessageText(
  botToken: string,
  chatId: string | number,
  messageId: number,
  text: string,
  options: {
    inlineKeyboard?: any[][];
    parseMode?: 'HTML' | 'Markdown';
  } = {}
): Promise<any> {
  const payload: any = {
    chat_id: String(chatId).trim(),
    message_id: messageId,
    text,
    parse_mode: options.parseMode || 'HTML'
  };
  if (options.inlineKeyboard) {
    payload.reply_markup = { inline_keyboard: options.inlineKeyboard };
  }

  const res = await fetch(`https://api.telegram.org/bot${botToken.trim()}/editMessageText`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return res.json().catch(() => ({}));
}

/**
 * Splits and sends long text messages (exceeding Telegram's 4096 character limit)
 * into ordered consecutive parts without clipping HTML tags or lines.
 */
export async function sendChunkedMessages(
  botToken: string,
  chatId: string | number,
  fullText: string,
  options: { parseMode?: 'HTML' | 'Markdown' } = {}
): Promise<any[]> {
  const MAX_CHUNK_LENGTH = 3800; // Safe threshold below 4096

  if (fullText.length <= MAX_CHUNK_LENGTH) {
    return [await sendMessage(botToken, chatId, fullText, options)];
  }

  const paragraphs = fullText.split('\n\n');
  const chunks: string[] = [];
  let currentChunk = '';

  for (const p of paragraphs) {
    if ((currentChunk + '\n\n' + p).length > MAX_CHUNK_LENGTH) {
      if (currentChunk.trim()) {
        chunks.push(currentChunk.trim());
      }
      currentChunk = p;
    } else {
      currentChunk = currentChunk ? currentChunk + '\n\n' + p : p;
    }
  }
  if (currentChunk.trim()) {
    chunks.push(currentChunk.trim());
  }

  const results: any[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const prefix = chunks.length > 1 ? `<i>[Part ${i + 1} of ${chunks.length}]</i>\n\n` : '';
    const chunkMessage = prefix + chunks[i];
    const res = await sendMessage(botToken, chatId, chunkMessage, options);
    results.push(res);

    // Sleep briefly between messages to comply with Telegram rate limits
    if (i < chunks.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
  }

  return results;
}

/**
 * Registers an automated Telegram Webhook URL with optional secret token.
 */
export async function setWebhook(
  botToken: string,
  webhookUrl: string,
  secretToken?: string
): Promise<{ ok: boolean; description?: string; result?: boolean }> {
  if (!botToken || !webhookUrl) {
    throw new Error('Bot token and webhook URL are required');
  }

  const payload: any = {
    url: webhookUrl.trim(),
    drop_pending_updates: false,
    allowed_updates: ['message', 'callback_query']
  };
  if (secretToken) {
    payload.secret_token = secretToken.trim();
  }

  const res = await fetch(`https://api.telegram.org/bot${botToken.trim()}/setWebhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.description || `HTTP ${res.status}: Failed to register webhook`);
  }

  await saveTelegramConfig({
    webhookUrl: webhookUrl.trim(),
    webhookActive: true,
    webhookSecret: secretToken || '',
    lastWebhookSync: new Date().toISOString()
  });

  return data;
}

/**
 * Retrieves current Webhook status and health info from Telegram.
 */
export async function getWebhookInfo(botToken: string): Promise<TelegramWebhookInfo> {
  if (!botToken) throw new Error('Bot token is required');
  const res = await fetch(`https://api.telegram.org/bot${botToken.trim()}/getWebhookInfo`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.description || 'Failed to get webhook info');
  }
  return data.result as TelegramWebhookInfo;
}

/**
 * Deletes the configured Telegram webhook.
 */
export async function deleteWebhook(botToken: string): Promise<any> {
  if (!botToken) throw new Error('Bot token is required');
  const res = await fetch(`https://api.telegram.org/bot${botToken.trim()}/deleteWebhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ drop_pending_updates: false })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.description || 'Failed to delete webhook');
  }

  await saveTelegramConfig({
    webhookActive: false,
    lastWebhookSync: new Date().toISOString()
  });

  return data;
}

function parseRestFields(fields: Record<string, any>): Record<string, any> {
  if (!fields) return {};
  const res: Record<string, any> = {};
  for (const key of Object.keys(fields)) {
    const val = fields[key];
    if (!val || typeof val !== 'object') continue;
    if ('stringValue' in val) res[key] = val.stringValue;
    else if ('integerValue' in val) res[key] = Number(val.integerValue);
    else if ('doubleValue' in val) res[key] = Number(val.doubleValue);
    else if ('booleanValue' in val) res[key] = Boolean(val.booleanValue);
    else if ('timestampValue' in val) res[key] = val.timestampValue;
    else if ('arrayValue' in val) {
      res[key] = (val.arrayValue?.values || []).map((v: any) => parseRestFields({ v }).v);
    } else if ('mapValue' in val) {
      res[key] = parseRestFields(val.mapValue?.fields || {});
    } else if ('nullValue' in val) res[key] = null;
  }
  return res;
}

async function fetchCollectionData(collectionName: string): Promise<any[]> {
  // 1. If service account credentials exist, use @google-cloud/firestore SDK
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    try {
      const snap = await firestore.collection(collectionName).get();
      const list: any[] = [];
      snap.forEach((doc) => list.push({ id: doc.id, ...doc.data() }));
      return list;
    } catch {
      // Fall through to REST
    }
  }

  // 2. Fast & reliable REST runQuery using the application's Firebase API key
  try {
    const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      const dbId = config.firestoreDatabaseId || 'ai-studio-364d47fd-c84d-43e9-a7c8-f51f097acd7d';
      const proj = config.projectId || process.env.FIREBASE_PROJECT_ID || '';
      const apiKey = process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY || config.apiKey || '';
      if (!proj || !apiKey) return [];

      const queryUrl = `https://firestore.googleapis.com/v1/projects/${proj}/databases/${dbId}/documents:runQuery?key=${apiKey}`;
      const queryRes = await fetch(queryUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: collectionName }]
          }
        })
      });

      if (queryRes.ok) {
        const results = await queryRes.json();
        if (Array.isArray(results)) {
          return results
            .filter((item: any) => item && item.document)
            .map((item: any) => {
              const doc = item.document;
              const id = doc.name ? doc.name.split('/').pop() : '';
              const parsed = parseRestFields(doc.fields || {});
              return { id, ...parsed };
            });
        }
      }
    }
  } catch {
    // Non-fatal fallback
  }
  return [];
}

/**
 * Generates an executive AI briefing for the daily task report using Gemini.
 */
async function generateAiTaskDigestSummary(
  tasksSummary: {
    total: number;
    overdue: number;
    dueToday: number;
    completedToday: number;
    highPriority: number;
    blockers: string[];
  },
  dailyReports: DailyReportItem[]
): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return 'Summary unavailable (GEMINI_API_KEY is not configured).';
  }

  try {
    const ai = getServerGeminiClient(apiKey);
    const prompt = `You are the Lead Operations & Engineering Intelligence Officer at Smart Pyramids Co.
Synthesize an executive sprint briefing in English based on the following current status:

Tasks Metric:
- Total Backlog: ${tasksSummary.total}
- Overdue: ${tasksSummary.overdue}
- Due Today: ${tasksSummary.dueToday}
- Completed Today: ${tasksSummary.completedToday}
- High Priority Active: ${tasksSummary.highPriority}
- Reported Blockers: ${tasksSummary.blockers.length ? tasksSummary.blockers.join(' | ') : 'None'}

Daily Engineering Accomplishments:
${dailyReports.map((r) => `- ${r.userName} (${r.userRole}): ${r.tasksCompleted || 'Active'}. Blockers: ${r.blockers || 'None'}`).join('\n')}

Instructions:
1. Provide strictly 2 to 3 concise, bullet points summarizing key deliverables, velocity momentum, and critical bottlenecks.
2. Maintain professional executive English tone with impactful phrasing and appropriate emoji badges.
3. No conversational filler or introductory greetings.`;

    const res = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents: prompt
    });

    return res.text ? res.text.trim() : 'Sprint running normally across active hardware and firmware tracks.';
  } catch (err: any) {
    console.error('Error in generateAiTaskDigestSummary:', err);
    return 'Sprint operations progressing across hardware and firmware workstreams.';
  }
}

/**
 * Formats daily tasks and engineering reports into structured HTML for Telegram.
 */
function formatDailyTaskReportHtml(params: {
  todayStr: string;
  displayDate: string;
  allTasks: TaskItem[];
  overdueTasks: TaskItem[];
  dueTodayTasks: TaskItem[];
  completedTodayTasks: TaskItem[];
  dailyReports: DailyReportItem[];
  users: UserItem[];
  aiBrief?: string;
  appUrl: string;
}): string {
  const {
    displayDate,
    allTasks,
    overdueTasks,
    dueTodayTasks,
    completedTodayTasks,
    dailyReports,
    users,
    aiBrief,
    appUrl
  } = params;

  let html = `🏛️ <b>Smart Pyramids Lab | Daily Tasks & Productivity Report</b>\n`;
  html += `📅 <b>Date:</b> ${displayDate}\n\n`;

  html += `📊 <b>Overall Performance Indicators:</b>\n`;
  html += `• Active Sprint Backlog: <b>${allTasks.length}</b> tasks\n`;
  html += `• Completed Today: <b>${completedTodayTasks.length}</b> ✅\n`;
  html += `• Overdue Tasks: <b>${overdueTasks.length}</b> ${overdueTasks.length > 0 ? '⚠️' : '🎯'}\n`;
  html += `• Due Today: <b>${dueTodayTasks.length}</b> ⏳\n`;
  html += `• Submitted Reports: <b>${dailyReports.length}</b> of <b>${users.length || dailyReports.length}</b> engineers\n\n`;

  if (aiBrief && aiBrief.trim()) {
    html += `💡 <b>Executive AI Briefing:</b>\n`;
    html += `${aiBrief.trim()}\n\n`;
  }

  if (overdueTasks.length > 0) {
    html += `⚠️ <b>Attention Required: Overdue Deliverables (${overdueTasks.length}):</b>\n`;
    overdueTasks.slice(0, 5).forEach((t) => {
      const assignee = t.assignedToName || 'Unassigned';
      const due = t.dueDate || 'Unspecified';
      html += `• <b>${t.title}</b>\n  Assignee: <i>${assignee}</i> | Due: <code>${due}</code>\n`;
    });
    if (overdueTasks.length > 5) {
      html += `<i>...and ${overdueTasks.length - 5} more overdue tasks.</i>\n`;
    }
    html += `\n`;
  }

  if (dailyReports.length > 0) {
    html += `👥 <b>R&D Engineers Accomplishment Highlights:</b>\n`;
    dailyReports.forEach((r) => {
      const ratingStars = '⭐'.repeat(Math.min(Math.max(r.rating || 5, 1), 5));
      html += `<b>• ${r.userName}</b> (<i>${r.userRole}</i>) — ⏱️ ${r.hoursWorked} hrs | ${ratingStars}\n`;
      const tasksCompletedText = r.tasksCompleted != null ? String(r.tasksCompleted) : '';
      if (tasksCompletedText.trim()) {
        const cleanAccomplished = tasksCompletedText.replace(/<[^>]*>?/gm, '').trim();
        html += `  ✅ <i>${cleanAccomplished.slice(0, 150)}${cleanAccomplished.length > 150 ? '...' : ''}</i>\n`;
      }
      if (r.blockers && r.blockers.trim() && r.blockers.toLowerCase() !== 'none' && !r.blockers.includes('لا توجد')) {
        html += `  ⚠️ <b>Blocker:</b> <font color="red">${r.blockers.trim()}</font>\n`;
      }
    });
    html += `\n`;
  }

  html += `🔗 <a href="${appUrl}/reports">Open Reports Hub</a> | <a href="${appUrl}/tasks">View Sprint Board</a>\n\n`;
  html += `🤖 <i>Automated notification generated by Smart Pyramids Operations System</i>`;

  return html;
}

/**
 * Broadcasts the complete daily task reports and sprint metrics from the system
 * directly to the configured Telegram channel or chat.
 */
export async function broadcastDailyTaskReports(options: {
  channelId?: string;
  botToken?: string;
  dateStr?: string;
  force?: boolean;
  generateAiBrief?: boolean;
} = {}): Promise<BroadcastResult> {
  const config = await getTelegramConfig();

  const targetToken = (options.botToken || config.botToken || '').trim();
  const targetChannel = (options.channelId || config.channelId || config.chatId || '').trim();

  if (!targetToken) {
    return {
      success: false,
      error: 'Telegram Bot Token is not configured. Please set TELEGRAM_BOT_TOKEN or configure via settings.'
    };
  }

  if (!targetChannel) {
    return {
      success: false,
      error: 'Target Telegram channel/chat ID is not configured. Please specify channelId.'
    };
  }

  if (!config.enabled && !options.force) {
    return {
      success: false,
      channelId: targetChannel,
      error: 'Telegram broadcasting is disabled in settings.'
    };
  }

  const todayStr = options.dateStr || getCairoDateString();
  const displayDate = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'Africa/Cairo'
  });

  try {
    const [rawTasks, rawReports, rawUsers] = await Promise.all([
      fetchCollectionData('tasks'),
      fetchCollectionData('dailyReports'),
      fetchCollectionData('users')
    ]);

    const allTasks: TaskItem[] = rawTasks.map((t) => ({
      id: t.id,
      title: t.title || 'Untitled Task',
      description: t.description || '',
      expectedOutput: t.expectedOutput || '',
      status: t.status || 'Todo',
      priority: t.priority || 'Medium',
      assignedTo: t.assignedTo || '',
      assignedToName: t.assignedToName || '',
      assignedToEmail: t.assignedToEmail || '',
      dueDate: t.dueDate || '',
      product: t.product || '',
      stage: t.stage || '',
      blocker: t.blocker || '',
      completedAt: t.completedAt || '',
      updatedAt: t.updatedAt || ''
    }));

    const dailyReports: DailyReportItem[] = rawReports
      .filter((r) => {
        const rDate = r.date || (r.createdAt ? String(r.createdAt).slice(0, 10) : '');
        return rDate === todayStr;
      })
      .map((r) => ({
        id: r.id,
        uid: r.uid || '',
        userName: r.userName || r.name || 'Team Engineer',
        userRole: r.userRole || r.role || 'R&D',
        date: r.date || todayStr,
        hoursWorked: Number(r.hoursWorked) || Number(r.hours) || 8,
        tasksCompleted: r.tasksCompleted || r.accomplishments || '',
        planForTomorrow: r.planForTomorrow || r.tomorrowGoals || '',
        blockers: r.blockers || '',
        rating: Number(r.rating) || 5,
        createdAt: r.createdAt || '',
        reviewStatus: r.reviewStatus || 'Pending'
      }));

    const users: UserItem[] = rawUsers.map((u) => ({
      uid: u.uid || u.id,
      id: u.id,
      name: u.name || u.displayName || u.email,
      email: u.email,
      role: u.role || 'Member',
      department: u.department || 'R&D'
    }));

    const overdueTasks = allTasks.filter((t) => t.status !== 'Completed' && t.dueDate && t.dueDate < todayStr);
    const dueTodayTasks = allTasks.filter((t) => t.dueDate === todayStr);
    const completedTodayTasks = allTasks.filter((t) => {
      if (t.status !== 'Completed') return false;
      const cDate = t.completedAt ? t.completedAt.slice(0, 10) : t.updatedAt ? t.updatedAt.slice(0, 10) : '';
      return cDate === todayStr || dueTodayTasks.some((d) => d.id === t.id);
    });

    let aiBrief = '';
    const shouldGenerateAi = options.generateAiBrief ?? config.includeAiSummary ?? true;
    if (shouldGenerateAi) {
      const blockers = [
        ...allTasks.map((t) => t.blocker).filter((b) => b && b.toLowerCase() !== 'none'),
        ...dailyReports.map((r) => r.blockers).filter((b) => b && b.toLowerCase() !== 'none' && !b.toLowerCase().includes('none') && !b.includes('لا توجد'))
      ] as string[];

      aiBrief = await generateAiTaskDigestSummary(
        {
          total: allTasks.length,
          overdue: overdueTasks.length,
          dueToday: dueTodayTasks.length,
          completedToday: completedTodayTasks.length,
          highPriority: allTasks.filter((t) => t.priority === 'High').length,
          blockers
        },
        dailyReports
      );
    }

    const formattedHtml = formatDailyTaskReportHtml({
      todayStr,
      displayDate,
      allTasks,
      overdueTasks,
      dueTodayTasks,
      completedTodayTasks,
      dailyReports,
      users,
      aiBrief,
      appUrl: process.env.APP_URL || 'https://ais-dev-5kv5samzm37fy76m4axmml-293764952189.europe-west2.run.app'
    });

    const sendResults = await sendChunkedMessages(targetToken, targetChannel, formattedHtml, { parseMode: 'HTML' });
    const messageIds = sendResults.map((r) => r.message_id).filter(Boolean);

    await saveTelegramConfig({
      lastSentAt: new Date().toISOString(),
      lastStatus: 'success',
      lastError: undefined
    });

    await recordTelegramAuditLog({
      timestamp: new Date().toISOString(),
      action: 'Broadcast Daily Task Reports',
      user: 'Automated Broadcaster',
      details: `Broadcasted ${allTasks.length} tasks and ${dailyReports.length} reports to ${targetChannel}`,
      status: 'success'
    });

    return {
      success: true,
      channelId: targetChannel,
      messageIds,
      partsCount: sendResults.length,
      tasksCount: {
        total: allTasks.length,
        overdue: overdueTasks.length,
        dueToday: dueTodayTasks.length,
        inProgress: allTasks.filter((t) => t.status === 'In Progress').length,
        completedToday: completedTodayTasks.length
      },
      reportsCount: dailyReports.length,
      dateStr: todayStr
    };
  } catch (err: any) {
    console.error('[Telegram Service] Failed to broadcast daily task reports:', err);
    await saveTelegramConfig({
      lastSentAt: new Date().toISOString(),
      lastStatus: 'error',
      lastError: err?.message || 'Broadcast failed'
    });

    await recordTelegramAuditLog({
      timestamp: new Date().toISOString(),
      action: 'Broadcast Daily Task Reports',
      user: 'Automated Broadcaster',
      details: `Failed: ${err?.message || 'Broadcast error'}`,
      status: 'error'
    });

    return {
      success: false,
      channelId: targetChannel,
      error: err?.message || 'Failed to broadcast daily task reports to Telegram channel.'
    };
  }
}

// ---------------------------------------------------------------------------
// Telegram Interactive Webhook Controller & Command Router
// ---------------------------------------------------------------------------

/**
 * Dispatches the interactive Telegram Help card.
 */
async function sendHelpCard(botToken: string, chatId: string | number) {
  const helpText = `🏛️ <b>Smart Pyramids Operations & Sprint Controller</b>\n\n` +
    `Welcome! You can control tasks, approve engineering logs, and request AI briefings directly from Telegram.\n\n` +
    `⚡ <b>Available Interactive Commands:</b>\n\n` +
    `📋 <b>Task Management:</b>\n` +
    `• <code>/tasks</code> — List active backlog tasks\n` +
    `• <code>/tasks overdue</code> — Filter overdue deliverables\n` +
    `• <code>/tasks today</code> — Tasks due today\n` +
    `• <code>/addtask &lt;Title&gt; | &lt;Assignee&gt; | &lt;Priority&gt; | &lt;DueDate&gt;</code>\n` +
    `  <i>Example:</i> <code>/addtask Firmware OTA testing | Ahmed | High | 2026-10-15</code>\n` +
    `• <code>/done &lt;taskId&gt;</code> — Mark a task as Completed\n` +
    `• <code>/block &lt;taskId&gt; &lt;reason&gt;</code> — Flag a blocker on a task\n\n` +
    `📝 <b>Daily Reports & Approvals:</b>\n` +
    `• <code>/reports</code> — Today's team submission status\n` +
    `• <code>/review &lt;reportId&gt;</code> — Inspect an engineer's log\n` +
    `• <code>/approve &lt;reportId&gt;</code> — Approve log with manager stamp\n` +
    `• <code>/revise &lt;reportId&gt; &lt;feedback&gt;</code> — Request revisions with note\n\n` +
    `🧠 <b>Executive Intelligence:</b>\n` +
    `• <code>/summary</code> — On-demand Gemini 2.5 Flash sprint brief\n` +
    `• <code>/stats</code> — Real-time sprint KPI dashboard\n` +
    `• <code>/broadcast</code> — Dispatch full daily digest to channel\n\n` +
    `👇 <i>Quick Actions:</i>`;

  const keyboard = [
    [
      { text: '📋 Backlog Tasks', callback_data: 'act:tasks' },
      { text: "📝 Today's Reports", callback_data: 'act:reports' }
    ],
    [
      { text: '💡 AI Executive Brief', callback_data: 'act:summary' },
      { text: '📊 Sprint KPIs', callback_data: 'act:stats' }
    ],
    [
      { text: '🚀 Broadcast to Channel', callback_data: 'act:broadcast' }
    ]
  ];

  await sendMessageWithKeyboard(botToken, chatId, helpText, keyboard);
}

/**
 * Handles incoming Telegram Webhook updates (messages, callback queries).
 */
export async function handleTelegramWebhookUpdate(update: any): Promise<{ handled: boolean; action?: string; reply?: string }> {
  const config = await getTelegramConfig();
  const botToken = config.botToken.trim();
  if (!botToken) {
    return { handled: false, reply: 'Bot token is not configured.' };
  }

  // 1. Handle Inline Keyboard Button Clicks (Callback Queries)
  if (update.callback_query) {
    const cb = update.callback_query;
    const fromUser = cb.from?.username || cb.from?.first_name || 'User';
    const chatId = cb.message?.chat?.id;
    const messageId = cb.message?.message_id;
    const data = cb.data || '';

    if (data.startsWith('act:approve:')) {
      const reportId = data.replace('act:approve:', '').trim();
      try {
        await firestore.collection('dailyReports').doc(reportId).set({
          reviewStatus: 'Approved',
          reviewedBy: `Telegram @${fromUser}`,
          reviewedAt: new Date().toISOString()
        }, { merge: true });

        await answerCallbackQuery(botToken, cb.id, '✅ Daily Report Approved!', false);
        if (chatId && messageId) {
          const updatedNotice = `\n\n✅ <b>Report Approved by @${fromUser} at ${new Date().toLocaleTimeString()}</b>`;
          await editMessageText(botToken, chatId, messageId, (cb.message?.text || '') + updatedNotice);
        }

        await recordTelegramAuditLog({
          timestamp: new Date().toISOString(),
          action: 'Approve Report',
          user: `@${fromUser}`,
          userId: cb.from?.id,
          details: `Approved daily report #${reportId}`,
          status: 'success'
        });
      } catch (err: any) {
        await answerCallbackQuery(botToken, cb.id, `Error: ${err?.message || 'Failed to approve'}`, true);
      }
      return { handled: true, action: 'report_approved' };
    }

    if (data.startsWith('act:revise:')) {
      const reportId = data.replace('act:revise:', '').trim();
      try {
        await firestore.collection('dailyReports').doc(reportId).set({
          reviewStatus: 'Needs Revision',
          reviewedBy: `Telegram @${fromUser}`,
          reviewedAt: new Date().toISOString()
        }, { merge: true });

        await answerCallbackQuery(botToken, cb.id, '🔄 Marked as Needs Revision', false);
        if (chatId && messageId) {
          const updatedNotice = `\n\n🔄 <b>Marked as Needs Revision by @${fromUser}.</b>\n<i>Tip: Reply with <code>/revise ${reportId} &lt;notes&gt;</code> to attach specific instructions.</i>`;
          await editMessageText(botToken, chatId, messageId, (cb.message?.text || '') + updatedNotice);
        }

        await recordTelegramAuditLog({
          timestamp: new Date().toISOString(),
          action: 'Request Revision',
          user: `@${fromUser}`,
          userId: cb.from?.id,
          details: `Requested revision for report #${reportId}`,
          status: 'warning'
        });
      } catch (err: any) {
        await answerCallbackQuery(botToken, cb.id, 'Failed to update report status.', true);
      }
      return { handled: true, action: 'report_revision_requested' };
    }

    if (data.startsWith('act:done:')) {
      const taskId = data.replace('act:done:', '').trim();
      try {
        await firestore.collection('tasks').doc(taskId).set({
          status: 'Completed',
          completedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          completedBy: `@${fromUser} (Telegram)`
        }, { merge: true });

        await answerCallbackQuery(botToken, cb.id, '🎉 Task marked Completed!', false);
        if (chatId) {
          await sendMessage(botToken, chatId, `🎉 <b>Task Marked as Completed!</b>\n🆔 <code>${taskId}</code>\n👤 Marked by: @${fromUser}`);
        }

        await recordTelegramAuditLog({
          timestamp: new Date().toISOString(),
          action: 'Complete Task',
          user: `@${fromUser}`,
          userId: cb.from?.id,
          details: `Marked task #${taskId} as Completed`,
          status: 'success'
        });
      } catch (err: any) {
        await answerCallbackQuery(botToken, cb.id, 'Error completing task', true);
      }
      return { handled: true, action: 'task_completed' };
    }

    if (data === 'act:tasks') {
      await answerCallbackQuery(botToken, cb.id);
      if (chatId) await handleTasksCommand(botToken, chatId, 'active');
      return { handled: true, action: 'list_tasks' };
    }

    if (data === 'act:reports') {
      await answerCallbackQuery(botToken, cb.id);
      if (chatId) await handleReportsCommand(botToken, chatId, 'today');
      return { handled: true, action: 'list_reports' };
    }

    if (data === 'act:summary') {
      await answerCallbackQuery(botToken, cb.id, 'Synthesizing AI Summary...');
      if (chatId) await handleSummaryCommand(botToken, chatId);
      return { handled: true, action: 'ai_summary' };
    }

    if (data === 'act:stats') {
      await answerCallbackQuery(botToken, cb.id);
      if (chatId) await handleStatsCommand(botToken, chatId);
      return { handled: true, action: 'stats' };
    }

    if (data === 'act:broadcast') {
      await answerCallbackQuery(botToken, cb.id, 'Dispatched channel broadcast!');
      if (chatId) await handleBroadcastCommand(botToken, chatId);
      return { handled: true, action: 'broadcast' };
    }

    await answerCallbackQuery(botToken, cb.id);
    return { handled: true };
  }

  // 2. Handle Text Messages and Commands
  const msg = update.message;
  if (!msg || !msg.text) {
    return { handled: false };
  }

  const text = msg.text.trim();
  const chatId = msg.chat.id;
  const fromUser = msg.from?.username || msg.from?.first_name || 'User';
  const userId = msg.from?.id;

  // Command Parser
  if (text.startsWith('/')) {
    const parts = text.split(' ');
    const rawCmd = parts[0].toLowerCase();
    // Support command@bot_name syntax in groups
    const cmd = rawCmd.split('@')[0];
    const args = parts.slice(1).join(' ').trim();

    await recordTelegramAuditLog({
      timestamp: new Date().toISOString(),
      action: 'Execute Command',
      user: `@${fromUser}`,
      userId,
      command: cmd,
      details: args || 'No arguments',
      status: 'success'
    });

    switch (cmd) {
      case '/start':
      case '/help':
        await sendHelpCard(botToken, chatId);
        return { handled: true, action: 'help' };

      case '/tasks':
        await handleTasksCommand(botToken, chatId, args);
        return { handled: true, action: 'tasks' };

      case '/addtask':
        await handleAddTaskCommand(botToken, chatId, args, fromUser);
        return { handled: true, action: 'addtask' };

      case '/done':
        await handleDoneCommand(botToken, chatId, args, fromUser);
        return { handled: true, action: 'done' };

      case '/block':
        await handleBlockCommand(botToken, chatId, args, fromUser);
        return { handled: true, action: 'block' };

      case '/reports':
        await handleReportsCommand(botToken, chatId, args);
        return { handled: true, action: 'reports' };

      case '/review':
        await handleReviewCommand(botToken, chatId, args);
        return { handled: true, action: 'review' };

      case '/approve':
        await handleApproveCommand(botToken, chatId, args, fromUser);
        return { handled: true, action: 'approve' };

      case '/revise':
        await handleReviseCommand(botToken, chatId, args, fromUser);
        return { handled: true, action: 'revise' };

      case '/summary':
        await handleSummaryCommand(botToken, chatId);
        return { handled: true, action: 'summary' };

      case '/stats':
        await handleStatsCommand(botToken, chatId);
        return { handled: true, action: 'stats' };

      case '/broadcast':
        await handleBroadcastCommand(botToken, chatId);
        return { handled: true, action: 'broadcast' };

      default:
        await sendMessage(
          botToken,
          chatId,
          `❓ Unknown command <code>${cmd}</code>. Type <code>/help</code> for the list of available commands.`
        );
        return { handled: true, action: 'unknown' };
    }
  }

  // Non-command message response
  const defaultReply = `👋 Hello <b>${fromUser}</b>!\n\n` +
    `I am the <b>Smart Pyramids Operations Bot</b>. You can interact with tasks, engineering logs, and AI summaries:\n\n` +
    `• Type <code>/tasks</code> to list sprint deliverables\n` +
    `• Type <code>/reports</code> to check today's logs\n` +
    `• Type <code>/help</code> for full command documentation`;

  await sendMessageWithKeyboard(botToken, chatId, defaultReply, [
    [
      { text: '📋 Backlog Tasks', callback_data: 'act:tasks' },
      { text: "📝 Today's Reports", callback_data: 'act:reports' }
    ]
  ]);

  return { handled: true, action: 'conversation' };
}

// ---------------------------------------------------------------------------
// Telegram Command Handlers
// ---------------------------------------------------------------------------

async function handleTasksCommand(botToken: string, chatId: string | number, filterArg = '') {
  try {
    const rawTasks = await fetchCollectionData('tasks');
    const todayStr = getCairoDateString();

    const allTasks: TaskItem[] = rawTasks.map((t) => ({
      id: t.id,
      title: t.title || 'Untitled Task',
      status: t.status || 'Todo',
      priority: t.priority || 'Medium',
      assignedToName: t.assignedToName || 'Unassigned',
      dueDate: t.dueDate || '',
      blocker: t.blocker || ''
    }));

    let filtered = allTasks;
    const filter = filterArg.toLowerCase().trim();

    if (filter === 'overdue') {
      filtered = allTasks.filter((t) => t.status !== 'Completed' && t.dueDate && t.dueDate < todayStr);
    } else if (filter === 'today') {
      filtered = allTasks.filter((t) => t.dueDate === todayStr);
    } else if (filter === 'completed') {
      filtered = allTasks.filter((t) => t.status === 'Completed');
    } else if (filter !== 'all') {
      // Default: active tasks
      filtered = allTasks.filter((t) => t.status !== 'Completed' && t.status !== 'Done');
    }

    if (filtered.length === 0) {
      await sendMessage(
        botToken,
        chatId,
        `📋 <b>Sprint Tasks Backlog:</b>\nNo tasks found matching filter: <code>${filterArg || 'active'}</code>.`
      );
      return;
    }

    const displayTasks = filtered.slice(0, 8);
    let msg = `📋 <b>Sprint Tasks Backlog (${filtered.length} total):</b>\n\n`;

    displayTasks.forEach((t, idx) => {
      let badge = '⚪';
      if (t.status === 'Completed') badge = '🟢';
      else if (t.dueDate && t.dueDate < todayStr) badge = '🔴 [OVERDUE]';
      else if (t.status === 'In Progress') badge = '🟡 [IN PROGRESS]';
      else badge = '⚪ [TODO]';

      msg += `${idx + 1}. ${badge} <b>${t.title}</b>\n`;
      msg += `   👤 <i>${t.assignedToName}</i> | ⚡ ${t.priority} | 📅 ${t.dueDate || 'No due date'}\n`;
      if (t.blocker) msg += `   ⚠️ <b>Blocker:</b> ${t.blocker}\n`;
      msg += `   🆔 ID: <code>${t.id}</code>\n\n`;
    });

    if (filtered.length > 8) {
      msg += `<i>...and ${filtered.length - 8} more tasks. Use <code>/tasks overdue</code> or <code>/tasks today</code> to refine.</i>\n\n`;
    }

    msg += `💡 <i>Tip: Mark a task done with <code>/done &lt;id&gt;</code> or tap below:</i>`;

    const keyboard: any[][] = [];
    displayTasks.filter(t => t.status !== 'Completed').slice(0, 3).forEach((t) => {
      keyboard.push([
        { text: `✅ Done: ${t.title.slice(0, 20)}...`, callback_data: `act:done:${t.id}` }
      ]);
    });
    keyboard.push([
      { text: '➕ How to Add Task', callback_data: 'act:help' },
      { text: '📊 Summary', callback_data: 'act:summary' }
    ]);

    await sendMessageWithKeyboard(botToken, chatId, msg, keyboard);
  } catch (err: any) {
    await sendMessage(botToken, chatId, `❌ Failed to fetch tasks: ${err?.message || 'Database error'}`);
  }
}

async function handleAddTaskCommand(botToken: string, chatId: string | number, args: string, fromUser: string) {
  if (!args.trim()) {
    const usage = `📌 <b>How to Add a Task:</b>\n\n` +
      `<b>Syntax:</b>\n<code>/addtask Title | Assignee | Priority | DueDate</code>\n\n` +
      `<b>Examples:</b>\n` +
      `• <code>/addtask Calibrate Gateway LoRa module | Ahmed | High | 2026-10-15</code>\n` +
      `• <code>/addtask Prepare BOM for enclosure | Sarah</code>\n` +
      `• <code>/addtask Test capacitive keypad</code>\n\n` +
      `<i>Defaults: Priority = Medium, Assignee = Team Member, Due Date = 7 days from today.</i>`;
    await sendMessage(botToken, chatId, usage);
    return;
  }

  try {
    let title = args;
    let assignee = 'Team Member';
    let priority = 'Medium';
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + 7);
    let dueDate = futureDate.toISOString().slice(0, 10);

    if (args.includes('|')) {
      const parts = args.split('|').map((s) => s.trim());
      title = parts[0] || 'New Task';
      if (parts[1]) assignee = parts[1];
      if (parts[2]) {
        const p = parts[2].toLowerCase();
        if (p.includes('high')) priority = 'High';
        else if (p.includes('low')) priority = 'Low';
        else priority = 'Medium';
      }
      if (parts[3]) dueDate = parts[3];
    }

    const newTask = {
      title,
      description: `Created directly via Telegram Operations Bot by @${fromUser}`,
      expectedOutput: '',
      status: 'Todo',
      priority,
      assignedToName: assignee,
      dueDate,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: `@${fromUser} (Telegram)`,
      source: 'telegram_bot'
    };

    const docRef = await firestore.collection('tasks').add(newTask);

    const confirmation = `✅ <b>Task Created Successfully!</b>\n\n` +
      `📌 <b>Title:</b> ${title}\n` +
      `👤 <b>Assignee:</b> ${assignee}\n` +
      `⚡ <b>Priority:</b> ${priority}\n` +
      `📅 <b>Due Date:</b> ${dueDate}\n` +
      `🆔 <b>Task ID:</b> <code>${docRef.id}</code>\n\n` +
      `<i>This deliverable has been synced to the live Kanban sprint board.</i>`;

    const keyboard = [
      [
        { text: '✅ Mark Done', callback_data: `act:done:${docRef.id}` },
        { text: '📋 Backlog', callback_data: 'act:tasks' }
      ]
    ];

    await sendMessageWithKeyboard(botToken, chatId, confirmation, keyboard);
  } catch (err: any) {
    await sendMessage(botToken, chatId, `❌ Failed to create task: ${err?.message || 'Error'}`);
  }
}

async function handleDoneCommand(botToken: string, chatId: string | number, targetId: string, fromUser: string) {
  if (!targetId.trim()) {
    await sendMessage(botToken, chatId, `⚠️ Please specify a Task ID. Example: <code>/done task123</code> (find IDs via <code>/tasks</code>).`);
    return;
  }

  const cleanId = targetId.trim();

  try {
    let taskDoc = await firestore.collection('tasks').doc(cleanId).get();
    let finalId = cleanId;

    // Support prefix matching if user pasted partial ID
    if (!taskDoc.exists) {
      const snap = await firestore.collection('tasks').get();
      snap.forEach((d) => {
        if (d.id.startsWith(cleanId) || (d.data().title && d.data().title.toLowerCase().includes(cleanId.toLowerCase()))) {
          taskDoc = d;
          finalId = d.id;
        }
      });
    }

    if (!taskDoc || !taskDoc.exists) {
      await sendMessage(botToken, chatId, `❌ Task not found for ID: <code>${cleanId}</code>. Run <code>/tasks</code> to list active tasks.`);
      return;
    }

    const taskData = taskDoc.data() || {};
    await firestore.collection('tasks').doc(finalId).set({
      status: 'Completed',
      completedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      completedBy: `@${fromUser} (Telegram)`
    }, { merge: true });

    const msg = `🎉 <b>Task Marked as Completed!</b>\n\n` +
      `📌 <b>Title:</b> ${taskData.title || 'Untitled Task'}\n` +
      `🆔 <b>ID:</b> <code>${finalId}</code>\n` +
      `🕒 <b>Time:</b> ${new Date().toLocaleTimeString()}\n` +
      `👤 <b>Completed by:</b> @${fromUser}`;

    await sendMessageWithKeyboard(botToken, chatId, msg, [
      [{ text: '📋 View Remaining Tasks', callback_data: 'act:tasks' }]
    ]);
  } catch (err: any) {
    await sendMessage(botToken, chatId, `❌ Error marking task done: ${err?.message}`);
  }
}

async function handleBlockCommand(botToken: string, chatId: string | number, args: string, fromUser: string) {
  const parts = args.split(' ');
  const taskId = parts[0]?.trim();
  const reason = parts.slice(1).join(' ').trim();

  if (!taskId || !reason) {
    await sendMessage(botToken, chatId, `⚠️ <b>Syntax:</b> <code>/block &lt;taskId&gt; &lt;blocker reason&gt;</code>\nExample: <code>/block task456 Waiting for PCB fabrication delivery</code>`);
    return;
  }

  try {
    await firestore.collection('tasks').doc(taskId).set({
      blocker: reason,
      updatedAt: new Date().toISOString(),
      blockedBy: `@${fromUser}`
    }, { merge: true });

    const msg = `⚠️ <b>Blocker Alert Recorded!</b>\n\n` +
      `🆔 <b>Task ID:</b> <code>${taskId}</code>\n` +
      `🛑 <b>Blocker:</b> ${reason}\n` +
      `👤 <b>Flagged by:</b> @${fromUser}`;

    await sendMessage(botToken, chatId, msg);
  } catch (err: any) {
    await sendMessage(botToken, chatId, `❌ Failed to record blocker: ${err?.message}`);
  }
}

async function handleReportsCommand(botToken: string, chatId: string | number, dateArg = '') {
  try {
    const todayStr = dateArg.trim() === 'yesterday'
      ? getCairoDateString(new Date(Date.now() - 86400000))
      : getCairoDateString();

    const [rawReports, rawUsers] = await Promise.all([
      fetchCollectionData('dailyReports'),
      fetchCollectionData('users')
    ]);

    const dailyReports: DailyReportItem[] = rawReports
      .filter((r) => {
        const rDate = r.date || (r.createdAt ? String(r.createdAt).slice(0, 10) : '');
        return rDate === todayStr;
      })
      .map((r) => ({
        id: r.id,
        userName: r.userName || r.name || 'Team Engineer',
        userRole: r.userRole || r.role || 'R&D',
        hoursWorked: Number(r.hoursWorked) || Number(r.hours) || 8,
        tasksCompleted: r.tasksCompleted || r.accomplishments || '',
        blockers: r.blockers || '',
        rating: Number(r.rating) || 5,
        reviewStatus: r.reviewStatus || 'Pending'
      }));

    if (dailyReports.length === 0) {
      await sendMessage(
        botToken,
        chatId,
        `📝 <b>Daily Engineering Reports (${todayStr}):</b>\nNo reports submitted yet today. Team members have been reminded.`
      );
      return;
    }

    let msg = `📝 <b>Daily Engineering Reports (${todayStr}):</b>\n`;
    msg += `👥 <b>Submissions:</b> ${dailyReports.length} of ${rawUsers.length || dailyReports.length} engineers\n\n`;

    const keyboard: any[][] = [];

    dailyReports.forEach((r, idx) => {
      const statusBadge = r.reviewStatus === 'Approved' ? '✅ Approved' : r.reviewStatus === 'Needs Revision' ? '🔄 Needs Revision' : '⏳ Pending Review';
      msg += `<b>${idx + 1}. ${r.userName}</b> (${r.userRole}) — ${statusBadge}\n`;
      msg += `   ⏱️ <b>${r.hoursWorked} hrs</b> | ⭐ ${r.rating}/5\n`;
      if (r.tasksCompleted != null && String(r.tasksCompleted).trim()) {
        const completedText = String(r.tasksCompleted);
        msg += `   ✅ <i>${completedText.slice(0, 120)}${completedText.length > 120 ? '...' : ''}</i>\n`;
      }
      if (r.blockers && r.blockers.toLowerCase() !== 'none' && !r.blockers.includes('لا توجد')) {
        msg += `   ⚠️ <b>Blocker:</b> ${r.blockers}\n`;
      }
      msg += `   🆔 ID: <code>${r.id}</code>\n\n`;

      if (r.reviewStatus !== 'Approved' && keyboard.length < 3) {
        keyboard.push([
          { text: `✅ Approve ${r.userName.slice(0, 12)}`, callback_data: `act:approve:${r.id}` },
          { text: `🔍 Review`, callback_data: `act:review:${r.id}` }
        ]);
      }
    });

    keyboard.push([
      { text: '💡 Generate AI Brief', callback_data: 'act:summary' },
      { text: '📋 Backlog', callback_data: 'act:tasks' }
    ]);

    await sendMessageWithKeyboard(botToken, chatId, msg, keyboard);
  } catch (err: any) {
    await sendMessage(botToken, chatId, `❌ Failed to fetch reports: ${err?.message}`);
  }
}

async function handleReviewCommand(botToken: string, chatId: string | number, reportId: string) {
  if (!reportId.trim()) {
    await sendMessage(botToken, chatId, `⚠️ Please provide a Report ID. Example: <code>/review report123</code> (find IDs via <code>/reports</code>).`);
    return;
  }

  try {
    const docSnap = await firestore.collection('dailyReports').doc(reportId.trim()).get();
    if (!docSnap.exists) {
      await sendMessage(botToken, chatId, `❌ Report not found with ID: <code>${reportId}</code>`);
      return;
    }

    const r = docSnap.data() as DailyReportItem;
    const name = r.userName || 'Engineer';
    const role = r.userRole || 'R&D';
    const status = r.reviewStatus || 'Pending Review';

    let msg = `🔍 <b>Detailed Report Review:</b>\n\n`;
    msg += `👤 <b>Engineer:</b> ${name} (${role})\n`;
    msg += `📅 <b>Date:</b> ${r.date || 'Today'}\n`;
    msg += `⏱️ <b>Hours:</b> ${r.hoursWorked || 8} hrs | ⭐ <b>Self Rating:</b> ${r.rating || 5}/5\n`;
    msg += `📊 <b>Status:</b> <b>${status}</b>\n\n`;

    msg += `✅ <b>Accomplishments:</b>\n${r.tasksCompleted || 'None reported'}\n\n`;
    if (r.planForTomorrow) {
      msg += `🎯 <b>Plan for Tomorrow:</b>\n${r.planForTomorrow}\n\n`;
    }
    if (r.blockers) {
      msg += `⚠️ <b>Blockers:</b>\n${r.blockers}\n\n`;
    }

    const keyboard = [
      [
        { text: '✅ Approve Report', callback_data: `act:approve:${docSnap.id}` },
        { text: '🔄 Request Revision', callback_data: `act:revise:${docSnap.id}` }
      ],
      [
        { text: '⬅️ Back to Reports', callback_data: 'act:reports' }
      ]
    ];

    await sendMessageWithKeyboard(botToken, chatId, msg, keyboard);
  } catch (err: any) {
    await sendMessage(botToken, chatId, `❌ Error loading report: ${err?.message}`);
  }
}

async function handleApproveCommand(botToken: string, chatId: string | number, reportId: string, fromUser: string) {
  if (!reportId.trim()) {
    await sendMessage(botToken, chatId, `⚠️ Syntax: <code>/approve &lt;reportId&gt;</code> (Find IDs via <code>/reports</code>).`);
    return;
  }

  try {
    await firestore.collection('dailyReports').doc(reportId.trim()).set({
      reviewStatus: 'Approved',
      reviewedBy: `Telegram @${fromUser}`,
      reviewedAt: new Date().toISOString()
    }, { merge: true });

    const msg = `✅ <b>Daily Engineering Report Approved!</b>\n\n` +
      `🆔 <b>Report ID:</b> <code>${reportId.trim()}</code>\n` +
      `🖋️ <b>Approved by:</b> @${fromUser}\n` +
      `🕒 <b>Timestamp:</b> ${new Date().toLocaleTimeString()}`;

    await sendMessageWithKeyboard(botToken, chatId, msg, [
      [{ text: '📝 View Reports Status', callback_data: 'act:reports' }]
    ]);
  } catch (err: any) {
    await sendMessage(botToken, chatId, `❌ Failed to approve report: ${err?.message}`);
  }
}

async function handleReviseCommand(botToken: string, chatId: string | number, args: string, fromUser: string) {
  const parts = args.split(' ');
  const reportId = parts[0]?.trim();
  const feedback = parts.slice(1).join(' ').trim();

  if (!reportId) {
    await sendMessage(botToken, chatId, `⚠️ Syntax: <code>/revise &lt;reportId&gt; &lt;feedback notes&gt;</code>`);
    return;
  }

  try {
    await firestore.collection('dailyReports').doc(reportId).set({
      reviewStatus: 'Needs Revision',
      reviewFeedback: feedback || 'Please update task completion details and blockers.',
      reviewedBy: `Telegram @${fromUser}`,
      reviewedAt: new Date().toISOString()
    }, { merge: true });

    const msg = `🔄 <b>Report Revision Requested!</b>\n\n` +
      `🆔 <b>Report ID:</b> <code>${reportId}</code>\n` +
      `📝 <b>Feedback:</b> ${feedback || 'Detailed updates requested.'}\n` +
      `👤 <b>Requested by:</b> @${fromUser}`;

    await sendMessage(botToken, chatId, msg);
  } catch (err: any) {
    await sendMessage(botToken, chatId, `❌ Failed to update report: ${err?.message}`);
  }
}

async function handleSummaryCommand(botToken: string, chatId: string | number) {
  try {
    const todayStr = getCairoDateString();
    const [rawTasks, rawReports] = await Promise.all([
      fetchCollectionData('tasks'),
      fetchCollectionData('dailyReports')
    ]);

    const activeTasks = rawTasks.filter((t) => t.status !== 'Completed' && t.status !== 'Done');
    const overdueTasks = rawTasks.filter((t) => t.status !== 'Completed' && t.dueDate && t.dueDate < todayStr);
    const todayReports = rawReports.filter((r) => (r.date || '').slice(0, 10) === todayStr);

    const blockers = [
      ...rawTasks.map((t) => t.blocker).filter((b) => b && b.toLowerCase() !== 'none'),
      ...todayReports.map((r) => r.blockers).filter((b) => b && b.toLowerCase() !== 'none' && !b.toLowerCase().includes('none') && !b.includes('لا توجد'))
    ] as string[];

    const aiBrief = await generateAiTaskDigestSummary(
      {
        total: rawTasks.length,
        overdue: overdueTasks.length,
        dueToday: rawTasks.filter((t) => t.dueDate === todayStr).length,
        completedToday: rawTasks.filter((t) => t.status === 'Completed').length,
        highPriority: rawTasks.filter((t) => t.priority === 'High').length,
        blockers
      },
      todayReports
    );

    const msg = `💡 <b>Gemini 2.5 Flash | Executive Sprint Intelligence Briefing:</b>\n` +
      `📅 <b>Date:</b> ${todayStr}\n\n` +
      `${aiBrief}\n\n` +
      `📊 <b>Quick Pulse:</b>\n` +
      `• Active Tasks: <b>${activeTasks.length}</b> (Overdue: <b>${overdueTasks.length}</b>)\n` +
      `• Reports Logged: <b>${todayReports.length}</b>\n` +
      `• Critical Blockers: <b>${blockers.length}</b>`;

    await sendMessageWithKeyboard(botToken, chatId, msg, [
      [
        { text: '📋 Backlog Tasks', callback_data: 'act:tasks' },
        { text: "📝 Today's Reports", callback_data: 'act:reports' }
      ]
    ]);
  } catch (err: any) {
    await sendMessage(botToken, chatId, `❌ Failed to generate summary: ${err?.message}`);
  }
}

async function handleStatsCommand(botToken: string, chatId: string | number) {
  try {
    const todayStr = getCairoDateString();
    const [rawTasks, rawReports] = await Promise.all([
      fetchCollectionData('tasks'),
      fetchCollectionData('dailyReports')
    ]);

    const totalTasks = rawTasks.length;
    const completed = rawTasks.filter((t) => t.status === 'Completed' || t.status === 'Done').length;
    const inProgress = rawTasks.filter((t) => t.status === 'In Progress').length;
    const overdue = rawTasks.filter((t) => t.status !== 'Completed' && t.dueDate && t.dueDate < todayStr).length;
    const todayReports = rawReports.filter((r) => (r.date || '').slice(0, 10) === todayStr);
    const totalHours = todayReports.reduce((acc, r) => acc + (Number(r.hoursWorked) || Number(r.hours) || 8), 0);

    const completionRate = totalTasks > 0 ? Math.round((completed / totalTasks) * 100) : 0;

    const msg = `📊 <b>Smart Pyramids Sprint Velocity & KPIs:</b>\n\n` +
      `🎯 <b>Task Completion Rate:</b> <b>${completionRate}%</b>\n` +
      `• Total Backlog: <b>${totalTasks}</b>\n` +
      `• Completed: <b>${completed}</b> ✅\n` +
      `• In Progress: <b>${inProgress}</b> ⚡\n` +
      `• Overdue: <b>${overdue}</b> ${overdue > 0 ? '⚠️' : '🎯'}\n\n` +
      `⏱️ <b>Engineering Effort Today:</b>\n` +
      `• Reports Logged: <b>${todayReports.length}</b>\n` +
      `• Cumulative Hours: <b>${totalHours} hrs</b>\n\n` +
      `🏛️ <i>Live telemetry synced from Smart Pyramids Cloud Firestore</i>`;

    await sendMessageWithKeyboard(botToken, chatId, msg, [
      [
        { text: '📋 Backlog Tasks', callback_data: 'act:tasks' },
        { text: '💡 AI Summary', callback_data: 'act:summary' }
      ]
    ]);
  } catch (err: any) {
    await sendMessage(botToken, chatId, `❌ Error computing KPIs: ${err?.message}`);
  }
}

async function handleBroadcastCommand(botToken: string, chatId: string | number) {
  try {
    await sendMessage(botToken, chatId, `🚀 Initiating channel broadcast of daily tasks and engineering reports...`);
    const res = await broadcastDailyTaskReports({ force: true, generateAiBrief: true });
    if (res.success) {
      await sendMessage(
        botToken,
        chatId,
        `✅ <b>Broadcast Successful!</b>\nDispatched to target channel <code>${res.channelId}</code> with ${res.tasksCount?.total || 0} tasks and ${res.reportsCount || 0} reports.`
      );
    } else {
      await sendMessage(botToken, chatId, `❌ Broadcast failed: ${res.error}`);
    }
  } catch (err: any) {
    await sendMessage(botToken, chatId, `❌ Broadcast error: ${err?.message}`);
  }
}

/**
 * Dispatches an event to the Smart Pyramids Lab Webhook:
 * POST https://smartpyramids.com/api/public/lab-webhook
 * Header: x-lab-secret: <secret-key>
 * Payload: {"event":"...", "title":"...", "details":"...", "priority":"low|normal|high", "link":"..."}
 */
export async function dispatchLabWebhookEvent(
  payload: LabWebhookPayload,
  explicitSecret?: string
): Promise<{ success: boolean; status?: number; data?: any; error?: string }> {
  try {
    const config = await getTelegramConfig();
    const secret = (explicitSecret || config.labWebhookSecret || process.env.LAB_WEBHOOK_SECRET || '').trim();
    const targetUrl = (config.labWebhookUrl || process.env.LAB_WEBHOOK_URL || 'https://smartpyramids.com/api/public/lab-webhook').trim();

    if (!secret) {
      console.warn('[Lab Webhook] Skipped dispatch: No x-lab-secret configured yet.');
      return {
        success: false,
        error: 'The secret key for Lab Webhook (x-lab-secret) is not configured yet in app settings'
      };
    }

    const priority: LabEventPriority = payload.priority === 'high' ? 'high' : payload.priority === 'low' ? 'low' : 'normal';
    const body: Record<string, any> = {
      event: payload.event,
      title: payload.title,
      priority
    };
    if (payload.details && payload.details.trim()) {
      body.details = payload.details.trim();
    }
    if (payload.link && payload.link.trim()) {
      body.link = payload.link.trim();
    }

    const response = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-lab-secret': secret
      },
      body: JSON.stringify(body)
    });

    const responseText = await response.text();
    let responseData: any = responseText;
    try {
      responseData = JSON.parse(responseText);
    } catch {
      // plain text response
    }

    const isSuccess = response.ok;

    // Log to Firestore and memory
    const logEntry: LabWebhookAuditLog = {
      id: `lab_log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toISOString(),
      event: payload.event,
      title: payload.title,
      details: payload.details || '',
      priority,
      link: payload.link || '',
      statusCode: response.status,
      status: isSuccess ? 'delivered' : 'failed',
      responseSnippet: (typeof responseData === 'string' ? responseData : JSON.stringify(responseData)).slice(0, 300)
    };

    try {
      await firestore.collection('labWebhookAuditLogs').add(logEntry);
    } catch (err) {
      // non-fatal
    }

    await recordTelegramAuditLog({
      timestamp: new Date().toISOString(),
      action: 'Lab Webhook Dispatch',
      user: 'Lab System',
      details: `[${payload.event}] ${payload.title} -> HTTP ${response.status} (${isSuccess ? 'Delivered' : 'Failed'})`,
      status: isSuccess ? 'success' : 'error'
    });

    await saveTelegramConfig({
      lastLabEventSentAt: new Date().toISOString(),
      lastLabEventTitle: payload.title
    });

    return {
      success: isSuccess,
      status: response.status,
      data: responseData,
      ...(isSuccess ? {} : { error: `Server returned HTTP ${response.status}: ${responseText.slice(0, 200)}` })
    };
  } catch (err: any) {
    console.error('[Lab Webhook] Network error:', err);
    return {
      success: false,
      error: err?.message || 'Network error connecting to lab webhook'
    };
  }
}

export async function getLabWebhookLogs(limitCount = 25): Promise<LabWebhookAuditLog[]> {
  try {
    const snap = await firestore
      .collection('labWebhookAuditLogs')
      .orderBy('timestamp', 'desc')
      .limit(limitCount)
      .get();
    if (!snap.empty) {
      return snap.docs.map(doc => ({ id: doc.id, ...(doc.data() as any) }));
    }
  } catch (err) {
    // fallback
  }
  return [];
}

/**
 * notifySPX - Dispatches events directly to Smart Pyramids Lab Webhook (SPX)
 * 
 * @example
 * await notifySPX("عينة جديدة", "عينة رقم 245", { 
 *   priority: "high", 
 *   link: "https://lab.smartpyramids.com/samples/245" 
 * });
 */
export async function notifySPX(
  event: string,
  title: string,
  opts: { details?: string; priority?: LabEventPriority; link?: string } = {}
) {
  const result = await dispatchLabWebhookEvent({
    event,
    title,
    details: opts.details,
    priority: opts.priority || 'normal',
    link: opts.link,
  });
  return {
    ok: result.success,
    status: result.status || (result.success ? 200 : 500),
    error: result.error,
  };
}


