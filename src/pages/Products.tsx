import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { addDoc, collection, deleteDoc, doc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  Plus,
  Trash2,
  Edit2,
  Package,
  Layers,
  X,
  CheckSquare,
  Clock,
  AlertTriangle,
  Upload,
  Factory,
  ShieldCheck,
  FileText,
  MessageSquare,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { uploadToDrive } from '../lib/drive';
import { notifyTelegramEvent } from '../lib/telegramNotifier';
import { buildDiscussInChatUrl } from '../lib/chatHelpers';
import { useAuth } from '../contexts/AuthContext';
import { useAppData } from '../contexts/AppDataContext';
import { matchesUserRecord } from '../utils/userHelpers';
import UserAvatar from '../components/ui/UserAvatar';
import ModalShell from '../components/ui/ModalShell';
import { motion } from 'motion/react';
import toast from 'react-hot-toast';

const ProductionBomTab = React.lazy(() => import('../components/products/ProductionBomTab'));
const DvtPilotQcTab = React.lazy(() => import('../components/products/DvtPilotQcTab'));

type ProductsHubTab = 'catalog' | 'production' | 'qc';

const NONE_BLOCKER_TOKENS = new Set([
  'none',
  'n/a',
  'na',
  '-',
  'no',
  'nil',
  'none.',
  'no blockers',
  'لا يوجد',
  'لايوجد',
  'لا يوجد عوائق',
]);

function hasRealBlocker(val?: unknown): boolean {
  if (typeof val !== 'string') return false;
  const norm = val.trim().toLowerCase();
  return norm.length > 0 && !NONE_BLOCKER_TOKENS.has(norm);
}

function getReportProductNames(report: any): string[] {
  if (Array.isArray(report?.productTags) && report.productTags.length > 0) {
    return report.productTags.map(String).filter(Boolean);
  }
  if (typeof report?.productTag === 'string' && report.productTag.trim()) {
    return report.productTag
      .split(',')
      .map((s: string) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function ProductModalCard({
  isOpen,
  onClose,
  title,
  maxWidthClass = 'max-w-lg',
  children,
}: {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}) {
  return (
    <ModalShell isOpen={isOpen} onClose={onClose}>
      <div
        className={`w-full ${maxWidthClass} bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 bg-[#070D19] text-white flex items-center justify-between">
          <h3 className="text-sm font-extrabold tracking-tight">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </ModalShell>
  );
}

export default function Products() {
  const navigate = useNavigate();
  const { products, phases, tasks, users, dailyReports } = useAppData();
  const { profile, isAdmin, isHardware } = useAuth();
  const canEdit = isAdmin || isHardware;

  const [searchParams, setSearchParams] = useSearchParams();
  const defaultTab: ProductsHubTab = 'catalog';
  const resolveTab = (rawTab: string | null): ProductsHubTab => {
    if (rawTab === 'production' || rawTab === 'pricing') return 'production';
    if (rawTab === 'qc') return 'qc';
    return 'catalog';
  };
  const [activeTab, setActiveTab] = useState<ProductsHubTab>(() => resolveTab(searchParams.get('tab')));

  useEffect(() => {
    setActiveTab(resolveTab(searchParams.get('tab')));
  }, [searchParams]);

  const handleTabChange = (tab: ProductsHubTab) => {
    const safeTab = resolveTab(tab);
    setActiveTab(safeTab);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (safeTab === defaultTab) next.delete('tab');
        else next.set('tab', safeTab);
        return next;
      },
      { replace: true }
    );
  };

  // UI state
  const [showOnHold, setShowOnHold] = useState(false);
  const [expandedProductIds, setExpandedProductIds] = useState<Record<string, boolean>>({});
  const [isAddProductOpen, setIsAddProductOpen] = useState(false);
  const [isAddPhaseOpen, setIsAddPhaseOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<any | null>(null);
  const [editingPhase, setEditingPhase] = useState<any | null>(null);
  const [productToDelete, setProductToDelete] = useState<string | null>(null);
  const [phaseToDelete, setPhaseToDelete] = useState<string | null>(null);

  const [newProduct, setNewProduct] = useState({
    name: '',
    description: '',
    status: 'Active',
    imageUrl: '',
    ownerId: '',
  });
  const [newPhase, setNewPhase] = useState({
    productId: '',
    name: '',
    order: 1,
    status: 'Pending',
  });
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  const todayStr = useMemo(
    () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()),
    []
  );

  // Live product health computation
  const productMetricsList = useMemo(() => {
    return products.map((product: any) => {
      const productPhases = phases
        .filter((ph: any) => ph.productId === product.id)
        .sort((a: any, b: any) => (Number(a.order) || 0) - (Number(b.order) || 0));
      const phaseIdSet = new Set(productPhases.map((ph: any) => ph.id));

      const productTasks = tasks.filter(
        (t: any) => t.productId === product.id || (t.phaseId && phaseIdSet.has(t.phaseId))
      );

      const completedTasks = productTasks.filter((t: any) => t.status === 'Completed');
      const inProgressTasks = productTasks.filter((t: any) => t.status === 'In Progress');
      const blockedTasks = productTasks.filter((t: any) => t.status === 'Blocked');
      const pendingTasks = productTasks.filter(
        (t: any) => !t.status || t.status === 'Pending' || t.status === 'Todo'
      );
      const overdueTasks = productTasks.filter(
        (t: any) => t.status !== 'Completed' && t.dueDate && t.dueDate < todayStr
      );

      const completionPct =
        productTasks.length > 0
          ? Math.round((completedTasks.length / productTasks.length) * 100)
          : productPhases.length > 0
            ? Math.round(
                (productPhases.filter((ph: any) => ph.status === 'Completed').length /
                  productPhases.length) *
                  100
              )
            : 0;

      const activePhase =
        productPhases.find((ph: any) => ph.status === 'In Progress') ||
        productPhases.find((ph: any) => ph.status !== 'Completed') ||
        productPhases[productPhases.length - 1] ||
        null;

      // Active engineers working on open tasks for this product
      const openEngineerIds = Array.from(
        new Set(
          productTasks
            .filter((t: any) => t.status !== 'Completed' && t.assignedTo)
            .map((t: any) => String(t.assignedTo))
        )
      );
      const activeEngineers = openEngineerIds
        .map((uid) => users.find((u: any) => matchesUserRecord(u, uid)))
        .filter(Boolean);

      // Recent reports mentioning this product
      const prodNameLower = String(product.name || '').toLowerCase();
      const productReports = dailyReports.filter((r: any) => {
        const names = getReportProductNames(r).map((n) => n.toLowerCase());
        return names.some((n) => n === prodNameLower || n.includes(prodNameLower) || prodNameLower.includes(n));
      });
      const latestReport = productReports[0] || null;
      const recentReportBlocker = productReports
        .slice(0, 5)
        .find((r: any) => hasRealBlocker(r.blockers));

      const health: 'blocked' | 'attention' | 'on_track' | 'completed' =
        completionPct === 100 && productTasks.length > 0
          ? 'completed'
          : blockedTasks.length > 0
            ? 'blocked'
            : overdueTasks.length > 0 || recentReportBlocker
              ? 'attention'
              : 'on_track';

      const phasesWithStats = productPhases.map((ph: any) => {
        const phTasks = productTasks.filter((t: any) => t.phaseId === ph.id);
        const phDone = phTasks.filter((t: any) => t.status === 'Completed').length;
        const phBlocked = phTasks.filter((t: any) => t.status === 'Blocked').length;
        return {
          ...ph,
          totalTasks: phTasks.length,
          doneTasks: phDone,
          blockedTasks: phBlocked,
          pct: phTasks.length > 0 ? Math.round((phDone / phTasks.length) * 100) : ph.status === 'Completed' ? 100 : 0,
        };
      });

      return {
        product,
        phases: phasesWithStats,
        activePhase,
        totalTasks: productTasks.length,
        completedCount: completedTasks.length,
        inProgressCount: inProgressTasks.length,
        pendingCount: pendingTasks.length,
        blockedTasks,
        overdueCount: overdueTasks.length,
        completionPct,
        activeEngineers,
        latestReport,
        recentReportBlocker,
        health,
      };
    });
  }, [products, phases, tasks, users, dailyReports, todayStr]);

  const activeProducts = useMemo(
    () => productMetricsList.filter((m) => (m.product.status || 'Active') === 'Active'),
    [productMetricsList]
  );
  const pausedProducts = useMemo(
    () => productMetricsList.filter((m) => (m.product.status || 'Active') !== 'Active'),
    [productMetricsList]
  );
  const visibleProducts = showOnHold ? productMetricsList : activeProducts;

  const portfolioStats = useMemo(() => {
    const totalTasks = activeProducts.reduce((s, m) => s + m.totalTasks, 0);
    const completed = activeProducts.reduce((s, m) => s + m.completedCount, 0);
    const blocked = activeProducts.reduce((s, m) => s + m.blockedTasks.length, 0);
    const overdue = activeProducts.reduce((s, m) => s + m.overdueCount, 0);
    return {
      activeCount: activeProducts.length,
      overallPct: totalTasks > 0 ? Math.round((completed / totalTasks) * 100) : 0,
      completed,
      totalTasks,
      blocked,
      overdue,
    };
  }, [activeProducts]);

  // Handlers
  const handleImageUpload = async (file: File, isEditing = false) => {
    setIsUploading(true);
    setUploadProgress(0);
    try {
      const result = await uploadToDrive(file, (progress) => setUploadProgress(Math.round(progress)));
      if (result && result.id) {
        const imageUrl =
          result.source === 'workspace-local'
            ? result.url || result.webViewLink || ''
            : `/api/drive/files/${result.id}/content`;
        if (isEditing && editingProduct) {
          setEditingProduct({ ...editingProduct, imageUrl });
        } else {
          setNewProduct({ ...newProduct, imageUrl });
        }
        toast.success('Product image uploaded');
      }
    } catch {
      toast.error('Failed to upload image.');
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
    }
  };

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await addDoc(collection(db, 'products'), {
        name: newProduct.name.trim(),
        description: newProduct.description.trim(),
        status: newProduct.status || 'Active',
        imageUrl: newProduct.imageUrl || '',
        ownerId: newProduct.ownerId || '',
        createdAt: new Date().toISOString(),
      });
      notifyTelegramEvent({
        category: 'product',
        action: 'New Product Added',
        title: newProduct.name.trim(),
        actor: profile?.name || profile?.email || 'Admin',
        details: `Status: ${newProduct.status || 'Active'}`,
        path: '/products',
      });
      setNewProduct({ name: '', description: '', status: 'Active', imageUrl: '', ownerId: '' });
      setIsAddProductOpen(false);
      toast.success('Product added');
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'products');
    }
  };

  const handleUpdateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    try {
      await updateDoc(doc(db, 'products', editingProduct.id), {
        name: editingProduct.name.trim(),
        description: editingProduct.description.trim(),
        status: editingProduct.status,
        imageUrl: editingProduct.imageUrl || '',
        ownerId: editingProduct.ownerId || '',
      });
      notifyTelegramEvent({
        category: 'product',
        action: 'Product Updated',
        title: editingProduct.name,
        actor: profile?.name || profile?.email || 'Admin',
        details: `Status: ${editingProduct.status}`,
        path: '/products',
      });
      setEditingProduct(null);
      toast.success('Product updated');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `products/${editingProduct.id}`);
    }
  };

  const confirmDeleteProduct = async () => {
    if (!productToDelete) return;
    try {
      const deletedProd = products.find((p: any) => p.id === productToDelete);
      await deleteDoc(doc(db, 'products', productToDelete));
      notifyTelegramEvent({
        category: 'product',
        action: 'Product Deleted',
        title: deletedProd?.name || productToDelete,
        actor: profile?.name || profile?.email || 'Admin',
        path: '/products',
      });
      setProductToDelete(null);
      toast.success('Product deleted');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `products/${productToDelete}`);
    }
  };

  const handleAddPhase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPhase.productId || !newPhase.name.trim()) return;
    try {
      await addDoc(collection(db, 'phases'), {
        productId: newPhase.productId,
        name: newPhase.name.trim(),
        order: Number(newPhase.order) || 1,
        status: newPhase.status || 'Pending',
      });
      const prod = products.find((p: any) => p.id === newPhase.productId);
      notifyTelegramEvent({
        category: 'phase',
        action: 'New Phase Added',
        title: `${prod?.name ? `${prod.name} — ` : ''}${newPhase.name.trim()}`,
        actor: profile?.name || profile?.email || 'Admin',
        details: `Status: ${newPhase.status}`,
        path: '/products',
      });
      setNewPhase({ productId: '', name: '', order: 1, status: 'Pending' });
      setIsAddPhaseOpen(false);
      toast.success('Phase added');
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'phases');
    }
  };

  const handleUpdatePhase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPhase) return;
    try {
      await updateDoc(doc(db, 'phases', editingPhase.id), {
        productId: editingPhase.productId,
        name: editingPhase.name.trim(),
        order: Number(editingPhase.order) || 1,
        status: editingPhase.status || 'Pending',
      });
      const prod = products.find((p: any) => p.id === editingPhase.productId);
      notifyTelegramEvent({
        category: 'phase',
        action: 'Phase Updated',
        title: `${prod?.name ? `${prod.name} — ` : ''}${editingPhase.name}`,
        actor: profile?.name || profile?.email || 'Admin',
        details: `Status: ${editingPhase.status}`,
        path: '/products',
      });
      setEditingPhase(null);
      toast.success('Phase updated');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `phases/${editingPhase.id}`);
    }
  };

  const handleQuickCyclePhaseStatus = async (phase: any, productName: string) => {
    if (!canEdit) return;
    const order = ['Pending', 'In Progress', 'Completed'];
    const next = order[(order.indexOf(phase.status || 'Pending') + 1) % order.length];
    try {
      await updateDoc(doc(db, 'phases', phase.id), { status: next });
      notifyTelegramEvent({
        category: 'phase',
        action: 'Phase Status Changed',
        title: `${productName} — ${phase.name}`,
        actor: profile?.name || profile?.email || 'Engineer',
        details: `${phase.status || 'Pending'} → ${next}`,
        path: '/products',
      });
      toast.success(`Phase marked ${next}`);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `phases/${phase.id}`);
    }
  };

  const confirmDeletePhase = async () => {
    if (!phaseToDelete) return;
    try {
      await deleteDoc(doc(db, 'phases', phaseToDelete));
      setPhaseToDelete(null);
      toast.success('Phase deleted');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `phases/${phaseToDelete}`);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="space-y-6 pb-10"
    >
      {/* Clean Header & Hub Tabs */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200/70 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 font-display flex items-center gap-2.5">
            <span className="p-2 bg-[#070D19] text-[#5CC2F2] rounded-xl shadow-xs">
              <Package className="w-5 h-5" />
            </span>
            <span>Products, Production &amp; QC</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1 font-medium">
            Live R&amp;D readiness, phase progress, active blockers, PCB/BOM status, and DVT QC gates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200/70">
            <button
              type="button"
              onClick={() => handleTabChange('catalog')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'catalog'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Package className="w-3.5 h-3.5 text-[#2098D0]" />
              <span>Products &amp; Phases</span>
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('production')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'production'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Factory className="w-3.5 h-3.5 text-[#2098D0]" />
              <span>Production &amp; BOM</span>
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('qc')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'qc'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#2098D0]" />
              <span>DVT &amp; Pilot QC</span>
            </button>
          </div>
        </div>
      </div>

      {/* Tab 2: Production & BOM */}
      {activeTab === 'production' && (
        <Suspense fallback={<div className="py-20 text-center text-xs font-semibold text-slate-500">Loading PCB &amp; BOM tracker...</div>}>
          <ProductionBomTab />
        </Suspense>
      )}

      {/* Tab 3: DVT & Pilot QC */}
      {activeTab === 'qc' && (
        <Suspense fallback={<div className="py-20 text-center text-xs font-semibold text-slate-500">Loading DVT &amp; Pilot QC...</div>}>
          <DvtPilotQcTab />
        </Suspense>
      )}

      {/* Tab 1: Live Products & Phases Status Board */}
      {activeTab === 'catalog' && (
        <div className="space-y-5">
          {/* Portfolio Live KPI Strip + Admin Quick Actions */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 flex-1">
              <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 flex items-center gap-3 shadow-2xs">
                <span className="w-9 h-9 rounded-xl bg-[#070D19] text-[#5CC2F2] flex items-center justify-center font-extrabold text-sm shrink-0">
                  {portfolioStats.activeCount}
                </span>
                <div className="min-w-0">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-800 truncate">Active Products</div>
                  <div className="text-[10px] text-slate-400 truncate">In R&amp;D / Production</div>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 flex items-center gap-3 shadow-2xs">
                <span className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 flex items-center justify-center font-extrabold text-xs shrink-0">
                  {portfolioStats.overallPct}%
                </span>
                <div className="min-w-0">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-800 truncate">Readiness</div>
                  <div className="text-[10px] text-slate-400 truncate">
                    {portfolioStats.completed}/{portfolioStats.totalTasks} tasks done
                  </div>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 flex items-center gap-3 shadow-2xs">
                <span className={`w-9 h-9 rounded-xl flex items-center justify-center font-extrabold text-sm shrink-0 ${
                  portfolioStats.blocked > 0 ? 'bg-rose-500/15 text-rose-600' : 'bg-emerald-500/15 text-emerald-600'
                }`}>
                  {portfolioStats.blocked}
                </span>
                <div className="min-w-0">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-800 truncate">Blocked Tasks</div>
                  <div className="text-[10px] text-slate-400 truncate">Needs unblock</div>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 flex items-center gap-3 shadow-2xs">
                <span className={`w-9 h-9 rounded-xl flex items-center justify-center font-extrabold text-sm shrink-0 ${
                  portfolioStats.overdue > 0 ? 'bg-amber-500/15 text-amber-600' : 'bg-sky-500/15 text-[#2098D0]'
                }`}>
                  {portfolioStats.overdue}
                </span>
                <div className="min-w-0">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-800 truncate">Overdue</div>
                  <div className="text-[10px] text-slate-400 truncate">Past due date</div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {pausedProducts.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowOnHold((v) => !v)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                    showOnHold
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {showOnHold ? 'Hide On Hold' : `Show On Hold (${pausedProducts.length})`}
                </button>
              )}
              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setNewPhase({
                        productId: activeProducts[0]?.product.id || '',
                        name: '',
                        order: 1,
                        status: 'Pending',
                      });
                      setIsAddPhaseOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5 text-[#2098D0]" />
                    <span>+ Phase</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsAddProductOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold bg-[#2098D0] hover:bg-[#1982B3] text-white shadow-xs cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Product</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Live Product Status Cards Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {visibleProducts.map((item) => {
              const { product } = item;
              const isPaused = (product.status || 'Active') !== 'Active';
              const isExpanded = expandedProductIds[product.id] ?? true;

              const healthBadge =
                item.health === 'completed'
                  ? { label: 'Production Ready', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
                  : item.health === 'blocked'
                    ? { label: `Blocked (${item.blockedTasks.length})`, cls: 'bg-rose-50 text-rose-700 border-rose-200' }
                    : item.health === 'attention'
                      ? { label: 'Needs Attention', cls: 'bg-amber-50 text-amber-800 border-amber-200' }
                      : { label: 'On Track', cls: 'bg-sky-50 text-[#116b96] border-sky-200' };

              return (
                <article
                  key={product.id}
                  className={`bg-white rounded-2xl border shadow-2xs overflow-hidden flex flex-col transition-shadow hover:shadow-sm ${
                    item.health === 'blocked'
                      ? 'border-rose-200/90'
                      : isPaused
                        ? 'border-slate-200 opacity-75'
                        : 'border-slate-200/80'
                  }`}
                >
                  {/* Card Top Header */}
                  <div className="p-5 pb-4 space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3.5 min-w-0">
                        {product.imageUrl ? (
                          <img
                            src={product.imageUrl}
                            alt={product.name}
                            referrerPolicy="no-referrer"
                            className="w-14 h-14 rounded-2xl object-cover border border-slate-200 shrink-0 bg-slate-50"
                          />
                        ) : (
                          <div className="w-14 h-14 rounded-2xl bg-[#070D19] text-[#5CC2F2] flex items-center justify-center shrink-0">
                            <Package className="w-6 h-6" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight truncate">
                              {product.name}
                            </h2>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${healthBadge.cls}`}>
                              {healthBadge.label}
                            </span>
                            {isPaused && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-200">
                                {product.status}
                              </span>
                            )}
                          </div>
                          {product.description && (
                            <p className="text-xs text-slate-500 mt-1 line-clamp-2 leading-relaxed">
                              {product.description}
                            </p>
                          )}
                        </div>
                      </div>

                      {isAdmin && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setEditingProduct(product)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                            title="Edit product"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setProductToDelete(product.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                            title="Delete product"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Live Progress Bar & Task Breakdown */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-700">
                          {item.activePhase ? (
                            <>
                              Current Stage: <span className="text-[#116b96]">{item.activePhase.name}</span>
                            </>
                          ) : (
                            'No phases configured'
                          )}
                        </span>
                        <span className="font-extrabold text-slate-900 tabular-nums">
                          {item.completionPct}% ({item.completedCount}/{item.totalTasks})
                        </span>
                      </div>
                      <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            item.health === 'blocked'
                              ? 'bg-rose-500'
                              : item.completionPct === 100
                                ? 'bg-emerald-500'
                                : 'bg-[#2098D0]'
                          }`}
                          style={{ width: `${item.completionPct}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700">
                          ✓ {item.completedCount} Done
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700">
                          ⚡ {item.inProgressCount} In Progress
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                          • {item.pendingCount} Pending
                        </span>
                        {item.overdueCount > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800">
                            ⏰ {item.overdueCount} Overdue
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Live Blocker Callout (if any blocked task or recent report blocker) */}
                    {(item.blockedTasks.length > 0 || item.recentReportBlocker) && (
                      <div className="p-3 rounded-xl bg-rose-50 border border-rose-200/80 space-y-1">
                        <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-rose-700 uppercase tracking-wider">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>Active Blocker</span>
                        </div>
                        {item.blockedTasks.slice(0, 2).map((bt: any) => (
                          <p key={bt.id} className="text-xs text-rose-900 font-medium leading-snug">
                            • <strong>{bt.title}</strong>
                            {bt.blockerReason ? `: ${bt.blockerReason}` : ''}
                          </p>
                        ))}
                        {item.blockedTasks.length === 0 && item.recentReportBlocker && (
                          <p className="text-xs text-rose-900 font-medium leading-snug line-clamp-2">
                            • {item.recentReportBlocker.blockers}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Phases Pipeline Section */}
                  <div className="px-5 py-3.5 bg-slate-50/70 border-t border-slate-100 space-y-2.5 flex-1">
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedProductIds((prev) => ({
                            ...prev,
                            [product.id]: !(prev[product.id] ?? true),
                          }))
                        }
                        className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        <Layers className="w-3.5 h-3.5 text-[#2098D0]" />
                        <span>Phases ({item.phases.length})</span>
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            setNewPhase({
                              productId: product.id,
                              name: '',
                              order: item.phases.length + 1,
                              status: 'Pending',
                            });
                            setIsAddPhaseOpen(true);
                          }}
                          className="text-[11px] font-bold text-[#116b96] hover:underline cursor-pointer"
                        >
                          + Add Phase
                        </button>
                      )}
                    </div>

                    {isExpanded && (
                      <div className="space-y-1.5">
                        {item.phases.length === 0 ? (
                          <p className="text-xs text-slate-400 italic py-2">No phases added yet.</p>
                        ) : (
                          item.phases.map((ph: any, idx: number) => (
                            <div
                              key={ph.id}
                              className="group flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-slate-200/70 text-xs"
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <span className="w-5 h-5 rounded-md bg-slate-100 text-slate-600 font-extrabold text-[10px] flex items-center justify-center shrink-0">
                                  {ph.order || idx + 1}
                                </span>
                                <span className="font-semibold text-slate-800 truncate">
                                  {ph.name}
                                </span>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-[10px] font-bold text-slate-500 tabular-nums">
                                  {ph.doneTasks}/{ph.totalTasks}
                                </span>
                                <button
                                  type="button"
                                  disabled={!canEdit}
                                  onClick={() => handleQuickCyclePhaseStatus(ph, product.name)}
                                  title={canEdit ? 'Click to cycle phase status' : undefined}
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border transition-colors ${
                                    canEdit ? 'cursor-pointer' : 'cursor-default'
                                  } ${
                                    ph.status === 'Completed'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : ph.status === 'In Progress'
                                        ? 'bg-sky-50 text-sky-700 border-sky-200'
                                        : 'bg-slate-100 text-slate-600 border-slate-200'
                                  }`}
                                >
                                  {ph.status || 'Pending'}
                                </button>
                                {isAdmin && (
                                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                                    <button
                                      type="button"
                                      onClick={() => setEditingPhase(ph)}
                                      className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                                      title="Edit phase"
                                    >
                                      <Edit2 className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setPhaseToDelete(ph.id)}
                                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                      title="Delete phase"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>

                  {/* Card Footer: Engineers + Quick Deep Links */}
                  <div className="px-5 py-3 bg-white border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      {item.activeEngineers.length > 0 ? (
                        <div className="flex items-center -space-x-1.5">
                          {item.activeEngineers.slice(0, 5).map((eng: any) => (
                            <div key={eng.uid || eng.id} title={eng.name} className="ring-2 ring-white rounded-full">
                              <UserAvatar user={eng} sizeClass="w-6 h-6" />
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">No open assignees</span>
                      )}
                      {item.latestReport && (
                        <span className="text-[10px] text-slate-400 font-medium truncate">
                          • Last report {item.latestReport.date}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => navigate(`/tasks?product=${encodeURIComponent(product.id)}`)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                      >
                        <CheckSquare className="w-3 h-3" />
                        <span>Tasks</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate(`/reports?product=${encodeURIComponent(product.name)}`)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                      >
                        <FileText className="w-3 h-3" />
                        <span>Reports</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          navigate(buildDiscussInChatUrl({ refType: 'product', refId: product.id }))
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-[#116b96] border border-sky-200/70 text-[11px] font-bold cursor-pointer"
                      >
                        <MessageSquare className="w-3 h-3" />
                        <span>Chat</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* Modal: Add Product */}
      <ProductModalCard
        isOpen={isAddProductOpen}
        onClose={() => setIsAddProductOpen(false)}
        title="Add New Product"
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleAddProduct} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Product Name *</label>
            <input
              type="text"
              required
              value={newProduct.name}
              onChange={(e) => setNewProduct({ ...newProduct, name: e.target.value })}
              placeholder="e.g. SPX Smart Switch Rev3"
              className="w-full text-sm px-3 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-[#2098D0]"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Description *</label>
            <textarea
              required
              rows={3}
              value={newProduct.description}
              onChange={(e) => setNewProduct({ ...newProduct, description: e.target.value })}
              placeholder="Core specs and target scope..."
              className="w-full text-sm px-3 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-[#2098D0]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Status</label>
              <select
                value={newProduct.status}
                onChange={(e) => setNewProduct({ ...newProduct, status: e.target.value })}
                className="w-full text-xs font-semibold px-3 py-2.5 rounded-xl border border-slate-200 bg-white"
              >
                <option value="Active">Active</option>
                <option value="On Hold">On Hold</option>
                <option value="Completed">Completed</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Product Image</label>
              <label className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-600 cursor-pointer">
                <Upload className="w-3.5 h-3.5 text-[#2098D0]" />
                <span>{isUploading ? `${uploadProgress}%` : newProduct.imageUrl ? 'Change' : 'Upload'}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleImageUpload(f, false);
                  }}
                />
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setIsAddProductOpen(false)}
              className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-200 text-slate-600 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isUploading}
              className="px-5 py-2 rounded-xl text-xs font-extrabold bg-[#2098D0] text-white hover:bg-[#1982B3] disabled:opacity-50 cursor-pointer"
            >
              Create Product
            </button>
          </div>
        </form>
      </ProductModalCard>

      {/* Modal: Edit Product */}
      <ProductModalCard
        isOpen={Boolean(editingProduct)}
        onClose={() => setEditingProduct(null)}
        title="Edit Product"
        maxWidthClass="max-w-lg"
      >
        {editingProduct && (
          <form onSubmit={handleUpdateProduct} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Product Name</label>
              <input
                type="text"
                required
                value={editingProduct.name || ''}
                onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                className="w-full text-sm px-3 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-[#2098D0]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Description</label>
              <textarea
                rows={3}
                value={editingProduct.description || ''}
                onChange={(e) => setEditingProduct({ ...editingProduct, description: e.target.value })}
                className="w-full text-sm px-3 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-[#2098D0]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Status</label>
                <select
                  value={editingProduct.status || 'Active'}
                  onChange={(e) => setEditingProduct({ ...editingProduct, status: e.target.value })}
                  className="w-full text-xs font-semibold px-3 py-2.5 rounded-xl border border-slate-200 bg-white"
                >
                  <option value="Active">Active</option>
                  <option value="On Hold">On Hold</option>
                  <option value="Completed">Completed</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Product Image</label>
                <label className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-600 cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-[#2098D0]" />
                  <span>{isUploading ? `${uploadProgress}%` : 'Upload New'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleImageUpload(f, true);
                    }}
                  />
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-200 text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isUploading}
                className="px-5 py-2 rounded-xl text-xs font-extrabold bg-[#2098D0] text-white hover:bg-[#1982B3] disabled:opacity-50 cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        )}
      </ProductModalCard>

      {/* Modal: Add Phase */}
      <ProductModalCard
        isOpen={isAddPhaseOpen}
        onClose={() => setIsAddPhaseOpen(false)}
        title="Add Product Phase"
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleAddPhase} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Product *</label>
            <select
              required
              value={newPhase.productId}
              onChange={(e) => setNewPhase({ ...newPhase, productId: e.target.value })}
              className="w-full text-xs font-semibold px-3 py-2.5 rounded-xl border border-slate-200 bg-white"
            >
              <option value="">Select Product...</option>
              {products.map((p: any) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Phase Name *</label>
            <input
              type="text"
              required
              value={newPhase.name}
              onChange={(e) => setNewPhase({ ...newPhase, name: e.target.value })}
              placeholder="e.g. DVT Hardware Verification"
              className="w-full text-sm px-3 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-[#2098D0]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Order</label>
              <input
                type="number"
                min={1}
                value={newPhase.order}
                onChange={(e) => setNewPhase({ ...newPhase, order: Number(e.target.value) })}
                className="w-full text-sm px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Status</label>
              <select
                value={newPhase.status}
                onChange={(e) => setNewPhase({ ...newPhase, status: e.target.value })}
                className="w-full text-xs font-semibold px-3 py-2.5 rounded-xl border border-slate-200 bg-white"
              >
                <option value="Pending">Pending</option>
                <option value="In Progress">In Progress</option>
                <option value="Completed">Completed</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setIsAddPhaseOpen(false)}
              className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-200 text-slate-600 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl text-xs font-extrabold bg-[#2098D0] text-white hover:bg-[#1982B3] cursor-pointer"
            >
              Add Phase
            </button>
          </div>
        </form>
      </ProductModalCard>

      {/* Modal: Edit Phase */}
      <ProductModalCard
        isOpen={Boolean(editingPhase)}
        onClose={() => setEditingPhase(null)}
        title="Edit Phase"
        maxWidthClass="max-w-md"
      >
        {editingPhase && (
          <form onSubmit={handleUpdatePhase} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Phase Name</label>
              <input
                type="text"
                required
                value={editingPhase.name || ''}
                onChange={(e) => setEditingPhase({ ...editingPhase, name: e.target.value })}
                className="w-full text-sm px-3 py-2.5 rounded-xl border border-slate-200"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Order</label>
                <input
                  type="number"
                  min={1}
                  value={editingPhase.order || 1}
                  onChange={(e) => setEditingPhase({ ...editingPhase, order: Number(e.target.value) })}
                  className="w-full text-sm px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Status</label>
                <select
                  value={editingPhase.status || 'Pending'}
                  onChange={(e) => setEditingPhase({ ...editingPhase, status: e.target.value })}
                  className="w-full text-xs font-semibold px-3 py-2.5 rounded-xl border border-slate-200 bg-white"
                >
                  <option value="Pending">Pending</option>
                  <option value="In Progress">In Progress</option>
                  <option value="Completed">Completed</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingPhase(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-200 text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl text-xs font-extrabold bg-[#2098D0] text-white hover:bg-[#1982B3] cursor-pointer"
              >
                Save Phase
              </button>
            </div>
          </form>
        )}
      </ProductModalCard>

      {/* Confirm Delete Product */}
      <ProductModalCard
        isOpen={Boolean(productToDelete)}
        onClose={() => setProductToDelete(null)}
        title="Delete Product"
        maxWidthClass="max-w-sm"
      >
        <p className="text-xs text-slate-600 mb-5">
          Are you sure you want to delete this product? This action cannot be undone.
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setProductToDelete(null)}
            className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-200 text-slate-600 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={confirmDeleteProduct}
            className="px-4 py-2 rounded-xl text-xs font-extrabold bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
          >
            Delete
          </button>
        </div>
      </ProductModalCard>

      {/* Confirm Delete Phase */}
      <ProductModalCard
        isOpen={Boolean(phaseToDelete)}
        onClose={() => setPhaseToDelete(null)}
        title="Delete Phase"
        maxWidthClass="max-w-sm"
      >
        <p className="text-xs text-slate-600 mb-5">
          Are you sure you want to delete this phase?
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setPhaseToDelete(null)}
            className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-200 text-slate-600 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={confirmDeletePhase}
            className="px-4 py-2 rounded-xl text-xs font-extrabold bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
          >
            Delete
          </button>
        </div>
      </ProductModalCard>
    </motion.div>
  );
}
