import { collection, addDoc, updateDoc, doc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { db, logActivity } from '../firebase';
import { toast } from 'react-hot-toast';

export type ActionType = 
  | 'create_product'
  | 'create_task'
  | 'resolve_blocker'
  | 'reassign_task'
  | 'create_phase_milestone'
  | 'send_telegram_alert';

export interface ActionProposal {
  id: string;
  type: ActionType;
  title: string;
  description: string;
  payload: Record<string, any>;
  status: 'pending' | 'executing' | 'executed' | 'failed';
  result?: any;
  error?: string;
  createdAt: string;
  executedAt?: string;
}

export class AiActionService {
  /**
   * Executes an action proposal directly against Firestore / App backend.
   */
  static async executeAction(proposal: ActionProposal, currentUser?: any): Promise<{ success: boolean; message: string; result?: any }> {
    try {
      switch (proposal.type) {
        case 'create_product': {
          const {
            name,
            title,
            model = 'SP-HW-01',
            phase = 'EVT',
            stage = 'EVT',
            bomCost = 0,
            unitCost = 0,
            targetPrice = 0,
            price = 0,
            targetMargin = 25,
            description = '',
            category = 'IoT Hardware'
          } = proposal.payload;

          const productName = name || title || 'New Hardware Product';
          const calculatedBom = Number(bomCost || unitCost) || 0;
          const calculatedPrice = Number(targetPrice || price) || (calculatedBom * 1.5);
          const calculatedMargin = Number(targetMargin) || Math.round(((calculatedPrice - calculatedBom) / (calculatedPrice || 1)) * 100);

          const docRef = await addDoc(collection(db, 'products'), {
            name: productName,
            title: productName,
            model: model || 'SP-HW-GEN',
            phase: phase || stage || 'EVT',
            stage: phase || stage || 'EVT',
            bomCost: calculatedBom,
            unitCost: calculatedBom,
            targetPrice: calculatedPrice,
            price: calculatedPrice,
            targetMargin: calculatedMargin,
            progress: 10,
            description: description || `Created by AI Engineering Copilot on ${new Date().toLocaleDateString()}`,
            category: category || 'IoT Hardware',
            status: 'Active',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            createdBy: currentUser?.name || currentUser?.email || 'AI Copilot'
          });

          await logActivity(
            'product_created',
            `Created product "${productName}" (Phase: ${phase || 'EVT'}) via AI Copilot`,
            docRef.id,
            productName,
            { name: currentUser?.name || 'AI Copilot', role: currentUser?.role || 'admin', uid: currentUser?.uid }
          );

          return {
            success: true,
            message: `Product "${productName}" deployed to catalog (ID: ${docRef.id.slice(0, 6)})`,
            result: { id: docRef.id, name: productName }
          };
        }

        case 'create_task': {
          const {
            title,
            description = '',
            priority = 'High',
            phase = 'EVT',
            assignedTo = '',
            assignedUserName = '',
            dueDate = '',
            productId = '',
            productName = '',
            estimatedEffort = 4,
            tags = []
          } = proposal.payload;

          if (!title) throw new Error('Task title is required');

          const taskData = {
            title: title.trim(),
            description: description || 'Engineered by AI Copilot action',
            priority: priority || 'High',
            status: 'todo',
            phase: phase || 'EVT',
            assignedTo: assignedTo || currentUser?.uid || '',
            assignedUserName: assignedUserName || (currentUser?.name || currentUser?.email || 'Unassigned'),
            dueDate: dueDate || new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0],
            productId: productId || null,
            productName: productName || null,
            estimatedEffort: Number(estimatedEffort) || 4,
            tags: Array.isArray(tags) ? tags : ['ai-copilot'],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            createdBy: currentUser?.name || currentUser?.email || 'AI Copilot'
          };

          const docRef = await addDoc(collection(db, 'tasks'), taskData);

          await logActivity(
            'task_created',
            `Created task "${taskData.title}" (Stage: ${taskData.phase}) via AI Copilot`,
            docRef.id,
            taskData.title,
            { name: currentUser?.name || 'AI Copilot', role: currentUser?.role || 'admin', uid: currentUser?.uid }
          );

          return {
            success: true,
            message: `Task "${taskData.title}" created successfully (Stage: ${taskData.phase})`,
            result: { id: docRef.id, title: taskData.title }
          };
        }

        case 'resolve_blocker': {
          const { taskId, resolutionNotes = 'Blocker resolved via AI Copilot diagnosis' } = proposal.payload;
          if (!taskId) throw new Error('Task ID is required to resolve blocker');

          const taskRef = doc(db, 'tasks', taskId);
          await updateDoc(taskRef, {
            blocker: null,
            blockers: null,
            isBlocked: false,
            status: 'in_progress',
            resolutionNotes: resolutionNotes,
            resolvedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          });

          await logActivity(
            'task_unblocked',
            `Resolved blocker on task "${taskId}": ${resolutionNotes}`,
            taskId,
            'Task Blocker Cleared',
            { name: currentUser?.name || 'AI Copilot', role: currentUser?.role || 'admin', uid: currentUser?.uid }
          );

          return {
            success: true,
            message: `Task blocker removed and status set to In Progress.`,
            result: { taskId }
          };
        }

        case 'reassign_task': {
          const { taskId, newAssigneeId, newAssigneeName } = proposal.payload;
          if (!taskId || !newAssigneeId) throw new Error('Task ID and New Assignee are required');

          const taskRef = doc(db, 'tasks', taskId);
          await updateDoc(taskRef, {
            assignedTo: newAssigneeId,
            assignedUserName: newAssigneeName || 'Team Member',
            updatedAt: new Date().toISOString(),
            reassignedBy: currentUser?.name || 'AI Copilot'
          });

          await logActivity(
            'task_reassigned',
            `Reassigned task "${taskId}" to ${newAssigneeName}`,
            taskId,
            'Task Reassigned',
            { name: currentUser?.name || 'AI Copilot', role: currentUser?.role || 'admin', uid: currentUser?.uid }
          );

          return {
            success: true,
            message: `Task successfully reassigned to ${newAssigneeName}.`,
            result: { taskId, newAssigneeId }
          };
        }

        case 'create_phase_milestone': {
          const {
            name,
            stage = 'EVT',
            targetDate = '',
            description = ''
          } = proposal.payload;

          const docRef = await addDoc(collection(db, 'phases'), {
            name: name || `${stage} Gate Milestone`,
            stage: stage || 'EVT',
            status: 'in_progress',
            targetDate: targetDate || new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0],
            description: description || 'Generated by AI Copilot for hardware validation',
            createdAt: new Date().toISOString()
          });

          return {
            success: true,
            message: `Phase Milestone "${name || stage}" established.`,
            result: { id: docRef.id }
          };
        }

        case 'send_telegram_alert': {
          const { message = 'AI Copilot Alert: Technical Milestone or Blocker update.' } = proposal.payload;
          const res = await fetch('/api/telegram/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ customMessage: message })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Failed to dispatch alert to Telegram');

          return {
            success: true,
            message: 'Telegram diagnostic alert dispatched to management channel.',
            result: data
          };
        }

        default:
          throw new Error(`Unsupported action type: ${(proposal as any).type}`);
      }
    } catch (err: any) {
      console.error('[AiActionService Error]:', err);
      return {
        success: false,
        message: err?.message || 'Action execution failed'
      };
    }
  }

  /**
   * Helper to parse action tags from AI responses.
   * Format: ```action:create_product { ... } ```
   */
  static parseActionProposalsFromText(text: string): ActionProposal[] {
    const proposals: ActionProposal[] = [];
    const regex = /```action:(\w+)\s*([\s\S]*?)```/g;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(text)) !== null) {
      try {
        const type = match[1] as ActionType;
        const jsonString = match[2].trim();
        const payload = JSON.parse(jsonString);

        let title = 'Action Proposal';
        let description = '';

        if (type === 'create_product') {
          title = `Create Product: ${payload.name || payload.title || 'New Hardware'}`;
          description = `Register product in catalog (Stage: ${payload.phase || 'EVT'}, Target BOM: $${payload.bomCost || 0})`;
        } else if (type === 'create_task') {
          title = `Create Task: ${payload.title || 'Sprint Task'}`;
          description = `Priority: ${payload.priority || 'High'} • Phase: ${payload.phase || 'EVT'} • Due: ${payload.dueDate || 'Sprint'}`;
        } else if (type === 'resolve_blocker') {
          title = `Resolve Blocker for Task #${(payload.taskId || '').slice(0, 6)}`;
          description = payload.resolutionNotes || 'Clear impediment and resume progress';
        } else if (type === 'reassign_task') {
          title = `Reassign Task to ${payload.newAssigneeName || 'Team Member'}`;
          description = `Rebalance workload on Task #${(payload.taskId || '').slice(0, 6)}`;
        } else if (type === 'create_phase_milestone') {
          title = `Establish Phase Milestone: ${payload.name || payload.stage}`;
          description = `Target Date: ${payload.targetDate || 'Upcoming Gate'}`;
        } else if (type === 'send_telegram_alert') {
          title = 'Dispatch Telegram Lab Alert';
          description = payload.message || 'Send status alert to engineering group';
        }

        proposals.push({
          id: `act-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          type,
          title,
          description,
          payload,
          status: 'pending',
          createdAt: new Date().toISOString()
        });
      } catch (e) {
        console.warn('Failed to parse AI action proposal JSON block:', e);
      }
    }

    return proposals;
  }
}
