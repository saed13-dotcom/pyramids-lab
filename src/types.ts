export interface User {
  uid: string;
  name: string;
  role: 'admin' | 'hardware' | 'firmware' | 'cloud' | 'designer';
  email: string;
  isBlocked?: boolean;
  blockedAt?: string | null;
  blockedBy?: string | null;
  blockedReason?: string | null;
}

export interface Product {
  id: string;
  name: string;
  description: string;
  status: 'Active' | 'Completed' | 'On Hold';
  ownerId?: string;
}

export interface Phase {
  id: string;
  productId: string;
  name: string;
  order: number;
  status: 'Pending' | 'In Progress' | 'Completed';
  dependencyPhaseId?: string;
  ownerId?: string;
}

export interface DeliverableDocument {
  id: string;
  title: string;
  url: string;
  submittedAt: string;
  submittedBy?: string;
  type?: 'drive' | 'github' | 'external' | 'pdf' | 'doc';
  approved?: boolean;
}

export type DeliverableApprovalStatus = 'approved' | 'pending' | 'needs_revision' | 'rejected';

export interface Task {
  id: string;
  phaseId: string;
  title: string;
  assignedTo: string;
  status: 'Pending' | 'In Progress' | 'Completed';
  expectedOutput: string;
  estimatedEffort?: number;
  dueDate?: string;
  priority?: 'High' | 'Medium' | 'Low';
  attachments?: any[];
  requiredDocuments?: string[];
  submittedDocuments?: DeliverableDocument[];
  approvalStatus?: DeliverableApprovalStatus;
  approvalNotes?: string;
  approvedBy?: string;
  approvedAt?: string;
  linkedReportIds?: string[];
}

export interface DailyReport {
  id: string;
  uid: string;
  userName?: string;
  userEmail?: string;
  date: string;
  accomplishments: string;
  blockers?: string;
  tomorrowGoals?: string;
  driveUrl?: string;
  driveFolderId?: string;
  attachments?: any[];
  selectedTasks?: string[];
  comments?: any[];
  reactions?: any[];
  hoursWorked?: number;
  checkIn?: string;
  checkOut?: string;
  managerScore?: number;
  confidenceScore?: number;
  reviewedBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface DeliverableItem {
  id: string; // task.id
  task: Task;
  engineer?: User;
  engineerName: string;
  engineerRole: string;
  expectedOutput: string;
  requiredDocuments: string[];
  submittedDocuments: DeliverableDocument[];
  linkedReports: DailyReport[];
  matchConfidence: number; // 0 - 100
  matchReason: string;
  isCompleted: boolean;
  approvalStatus: DeliverableApprovalStatus;
  documentStatus: 'attached' | 'missing' | 'optional';
  lastReportedDate?: string;
}


export interface PricingComponentItem {
  id: string;
  name: string;
  nameAr?: string;
  unitCost: number;
  quantity: number;
  unit: string; // e.g. 'pcs', 'sq_cm', 'set'
  notes?: string;
}

export interface PricingCategory {
  id: string;
  name: string;
  nameAr: string;
  icon: string;
  items: PricingComponentItem[];
}

export interface ProductPricingModel {
  id?: string;
  productId?: string;
  productName: string;
  productCategory: 'smart_switch' | 'relay_board' | 'smart_plug' | 'sensor_node' | 'custom';
  gangCount?: number; // 1, 2, 3, 4
  relayCount?: number; // 2, 4, 8, 16
  categories: PricingCategory[];
  laborCostPerUnit: number;
  scrapContingencyRate: number; // percentage e.g. 3%
  overheadRate: number; // percentage e.g. 5%
  targetRetailPrice: number;
  targetWholesalePrice: number;
  currency: 'USD' | 'EGP' | 'EUR';
  updatedAt: string;
  createdBy?: string;
}

export interface Reminder {
  id?: string;
  title: string;
  message: string;
  scheduledTime: string;
  targetTimezone: string;
  targetRole: string;
  priority: 'Normal' | 'High' | 'Urgent';
  type?: string;
  active: boolean;
  recipientsCount?: number;
  createdBy?: string;
  createdByName?: string;
  lastSentAt?: string;
  createdAt: string;
}

export interface InAppNotification {
  id: string;
  title: string;
  message: string;
  type: '9pm_reminder' | 'task_alert' | 'report_due' | 'system' | string;
  priority?: 'Normal' | 'High' | 'Urgent';
  recipientId: string;
  recipientEmail?: string;
  recipientName?: string;
  senderId?: string;
  senderName?: string;
  reminderId?: string;
  read: boolean;
  url?: string;
  createdAt: string;
  readAt?: string;
}

export type LabEventPriority = 'low' | 'normal' | 'high';

export interface LabWebhookPayload {
  event: string;
  title: string;
  details?: string;
  priority?: LabEventPriority;
  link?: string;
}

export interface LabWebhookStatus {
  configured: boolean;
  labWebhookSecret: string;
  labWebhookUrl: string;
  labWebhookEnabled: boolean;
  lastSentAt?: string | null;
  lastTitle?: string | null;
}

export interface LabWebhookAuditLog {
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

export interface TelegramConfig {
  botToken: string;
  channelId: string;
  chatId?: string;
  enabled: boolean;
  scheduleHour?: number;
  scheduleMinute?: number;
  includeAiSummary?: boolean;
  includeOverdueTasks?: boolean;
  includeCompletedToday?: boolean;
  notifyOnSingleSubmission?: boolean;
  language?: 'ar' | 'en';
  webhookUrl?: string;
  webhookActive?: boolean;
  webhookSecret?: string;
  lastWebhookSync?: string;
  lastSentAt?: string;
  lastStatus?: 'success' | 'error' | 'idle';
  lastError?: string;
  botInfo?: {
    id?: number;
    firstName?: string;
    username?: string;
  };
  labWebhookSecret?: string;
  labWebhookUrl?: string;
  labWebhookEnabled?: boolean;
  lastLabEventSentAt?: string;
  lastLabEventTitle?: string;
}

export interface TaskItem {
  id: string;
  title: string;
  description?: string;
  expectedOutput?: string;
  status: 'Todo' | 'To Do' | 'In Progress' | 'In Review' | 'Completed' | 'Pending' | string;
  priority?: 'High' | 'Medium' | 'Low' | string;
  assignedTo?: string;
  assigneeName?: string;
  assignedToName?: string;
  assignedToEmail?: string;
  phaseId?: string;
  dueDate?: string;
  product?: string;
  productId?: string;
  stage?: string;
  blocker?: string;
  completedAt?: string;
  updatedAt?: string;
  createdAt?: string;
}

export interface DailyReportItem {
  id: string;
  uid?: string;
  userName?: string;
  authorName?: string;
  userRole?: string;
  summary?: string;
  date?: string;
  hoursWorked?: number;
  accomplishments?: string;
  tasksCompleted?: string | number;
  planForTomorrow?: string;
  tomorrowGoals?: string;
  blockers?: string;
  rating?: number;
  createdAt?: string;
  reviewStatus?: 'Pending' | 'Approved' | 'Needs Revision' | string;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewFeedback?: string;
}


