import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, doc, limit, onSnapshot, query, writeBatch } from 'firebase/firestore';
import {
  Archive,
  Box,
  Cpu,
  Download,
  Layers,
  LayoutGrid,
  Package,
  Plus,
  PlusSquare,
  Receipt,
  Search,
  Undo2,
  Upload,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import {
  addComponentToBox,
  addStock,
  applyAssembly,
  BomRow,
  boxItemName,
  consumeBoxComponent,
  createBoxId,
  DRAWER_NAMES,
  formatLocation,
  InventoryBox,
  issueStock,
  lotName,
  moveStock,
  occupancy,
  ParsedReceiptRow,
  removeBoxComponent,
  StockLot,
  toFirestoreBoxDoc,
  toFirestoreInventoryDoc,
  toInventoryBox,
  toStockLot,
} from '../lib/labInventory';
import { assemblyWorkbook, buildWorkbook, downloadBlob, inventoryWorkbookRows } from '../lib/labSheets';
import { BoxesPanel } from '../components/inventory/BoxesPanel';
import { DrawerMapPanel } from '../components/inventory/DrawerMapPanel';
import { StockListCard } from '../components/inventory/StockListCard';
import { LocationFields, LocationValue } from '../components/inventory/LocationFields';
import { StockActionModal, StockDialogAction } from '../components/inventory/StockActionModal';
import {
  createInitialUploadState,
  SpreadsheetWorkflowView,
  UploadRoute,
  UploadRouteState,
} from '../components/inventory/SpreadsheetWorkflowView';

type LabPage = 'overview' | 'boxes' | 'bill' | 'component' | 'find' | 'assembly' | 'import';

interface UndoEntry {
  label: string;
  stock: StockLot[];
  boxes: InventoryBox[];
}

interface PreviousComponentBanner {
  name: string;
  qty: number;
  drawer: string;
  slot: number | null;
  span: number;
}

interface ComponentFormState {
  type: string;
  value: string;
  footprint: string;
  qty: string;
  mpn: string;
  description: string;
  manufacturer: string;
  supplier: string;
  supplierPartNumber: string;
  notes: string;
  unitCost: string;
  reorderLevel: string;
}

const INITIAL_FORM: ComponentFormState = {
  type: '',
  value: '',
  footprint: '',
  qty: '1',
  mpn: '',
  description: '',
  manufacturer: '',
  supplier: '',
  supplierPartNumber: '',
  notes: '',
  unitCost: '0',
  reorderLevel: '5',
};

const PAGE_LABELS: Record<LabPage, string> = {
  overview: 'Overview',
  boxes: 'Boxes',
  bill: 'Add bill',
  component: 'Add component',
  find: 'Find & use',
  assembly: 'Assemble boards',
  import: 'Import inventory',
};

const COMPONENT_TYPES = [
  'Resistor',
  'Capacitor',
  'Inductor',
  'Diode',
  'Transistor',
  'IC',
  'Connector',
  'Switch',
  'Sensor',
];

const NAV_ITEMS: Array<{ id: LabPage; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'boxes', label: 'Boxes', icon: Package },
  { id: 'bill', label: 'Add bill', icon: Receipt },
  { id: 'component', label: 'Add component', icon: PlusSquare },
  { id: 'find', label: 'Find & use', icon: Search },
  { id: 'assembly', label: 'Assemble boards', icon: Layers },
  { id: 'import', label: 'Import inventory', icon: Upload },
];

const numberFormat = new Intl.NumberFormat();

function lotsEqual(a: StockLot, b: StockLot): boolean {
  return (
    a.mpn === b.mpn &&
    a.type === b.type &&
    a.value === b.value &&
    a.footprint === b.footprint &&
    a.description === b.description &&
    a.notes === b.notes &&
    a.supplier === b.supplier &&
    a.supplierPartNumber === b.supplierPartNumber &&
    a.manufacturer === b.manufacturer &&
    a.qty === b.qty &&
    a.drawer === b.drawer &&
    a.slot === b.slot &&
    a.span === b.span &&
    a.unitCost === b.unitCost &&
    a.reorderLevel === b.reorderLevel
  );
}

function cloneBox(box: InventoryBox): InventoryBox {
  return {
    ...box,
    items: box.items.map((item) => ({ ...item })),
  };
}

function boxesEqual(a: InventoryBox, b: InventoryBox): boolean {
  if (
    a.name !== b.name ||
    a.code !== b.code ||
    a.description !== b.description ||
    a.drawer !== b.drawer ||
    a.slot !== b.slot ||
    a.span !== b.span ||
    a.items.length !== b.items.length
  ) {
    return false;
  }
  return a.items.every((item, idx) => {
    const other = b.items[idx];
    return (
      item.id === other.id &&
      item.name === other.name &&
      item.type === other.type &&
      item.value === other.value &&
      item.footprint === other.footprint &&
      item.mpn === other.mpn &&
      item.qty === other.qty &&
      item.notes === other.notes
    );
  });
}

export default function Inventory() {
  const { profile, isAdmin, isHardware } = useAuth();
  const canEdit = isAdmin || isHardware;

  const [stock, setStock] = useState<StockLot[]>([]);
  const [boxes, setBoxes] = useState<InventoryBox[]>([]);
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncError, setSyncError] = useState('');
  const [busy, setBusy] = useState(false);

  const [page, setPage] = useState<LabPage>('overview');
  const [selectedDrawer, setSelectedDrawer] = useState<string>('A1');
  const [search, setSearch] = useState('');
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);

  // Modal state for Move / Issue / Delete
  const [dialogState, setDialogState] = useState<{ action: StockDialogAction; lotId: string } | null>(null);

  // Add component form state
  const [formState, setFormState] = useState<ComponentFormState>(INITIAL_FORM);
  const [locationState, setLocationState] = useState<LocationValue>({
    drawer: 'auto',
    slot: '',
    span: 1,
  });
  const [formError, setFormError] = useState('');
  const [previousComponent, setPreviousComponent] = useState<PreviousComponentBanner | null>(null);

  // Spreadsheet workflow state per route
  const [uploadStates, setUploadStates] = useState<Record<UploadRoute, UploadRouteState>>({
    bill: createInitialUploadState(),
    assembly: createInitialUploadState(),
    import: createInitialUploadState(),
  });
  const [lastAssembly, setLastAssembly] = useState<{ boards: string; blob: Blob } | null>(null);

  useEffect(() => {
    const unsubscribe = onSnapshot(
      query(collection(db, 'inventory'), limit(1000)),
      (snapshot) => {
        const items = snapshot.docs
          .map((d) => toStockLot(d.id, d.data()))
          .sort((a, b) => {
            const drawerCompare = (a.drawer || 'ZZZ').localeCompare(b.drawer || 'ZZZ');
            if (drawerCompare !== 0) return drawerCompare;
            const slotCompare = (a.slot ?? 99) - (b.slot ?? 99);
            if (slotCompare !== 0) return slotCompare;
            return lotName(a).localeCompare(lotName(b));
          });
        setStock(items);
        setSyncError('');
        setLoading(false);
      },
      (error) => {
        console.error('Inventory listener error:', error);
        setSyncError('Unable to sync live inventory from Firestore. Check your connection or permissions.');
        setLoading(false);
      },
    );

    const unsubscribeBoxes = onSnapshot(
      query(collection(db, 'inventoryBoxes'), limit(200)),
      (snapshot) => {
        const nextBoxes = snapshot.docs
          .map((d) => toInventoryBox(d.id, d.data()))
          .sort((a, b) => a.name.localeCompare(b.name));
        setBoxes(nextBoxes);
      },
      (error) => {
        console.error('Inventory boxes listener error:', error);
      },
    );

    return () => {
      unsubscribe();
      unsubscribeBoxes();
    };
  }, []);

  const occupancyMap = useMemo(() => occupancy(stock), [stock]);

  const stats = useMemo(() => {
    const busyDrawers = DRAWER_NAMES.filter((id) =>
      occupancyMap[id].some((slotLots) => slotLots.length > 0),
    ).length;
    const reservedPlaces = DRAWER_NAMES.reduce(
      (sum, id) => sum + occupancyMap[id].filter((slotLots) => slotLots.length > 0).length,
      0,
    );
    const totalUnits = stock.reduce((sum, lot) => sum + lot.qty, 0);
    return {
      lots: stock.length,
      units: totalUnits,
      reservedPlaces,
      busyDrawers,
    };
  }, [stock, occupancyMap]);

  const navigate = useCallback((nextPage: LabPage) => {
    setPage((prev) => {
      if (prev === 'component' && nextPage !== 'component') {
        setPreviousComponent(null);
      }
      if (prev !== nextPage) {
        setSearch('');
        setFormError('');
      }
      return nextPage;
    });
  }, []);

  /**
   * Persists a stock transformation to Firestore using chunked batched writes
   * and pushes the previous snapshot onto the undo stack.
   */
  const commitStockChange = useCallback(
    async <T,>(
      label: string,
      calculate: (currentStock: StockLot[]) => { nextStock: StockLot[]; extra?: T },
      options: {
        isUndo?: boolean;
        txType?: 'BUILD' | 'ISSUE' | 'BILL' | 'IMPORT' | 'ADJUST' | 'UNDO';
        txDetails?: Record<string, any>;
      } = {},
    ): Promise<{ nextStock: StockLot[]; extra?: T }> => {
      if (!canEdit) {
        throw new Error('You do not have permission to modify inventory.');
      }
      if (busy) {
        throw new Error('An inventory change is already being saved.');
      }

      setBusy(true);
      try {
        const previousSnapshot = stock.map((lot) => ({ ...lot }));
        const { nextStock, extra } = calculate(previousSnapshot);

        const prevMap = new Map(previousSnapshot.map((lot) => [lot.id, lot]));
        const nextMap = new Map(nextStock.map((lot) => [lot.id, lot]));

        type BatchOp =
          | { kind: 'delete'; id: string }
          | { kind: 'set'; id: string; data: Record<string, any> }
          | { kind: 'tx'; data: Record<string, any> };

        const ops: BatchOp[] = [];

        for (const prevLot of previousSnapshot) {
          if (!nextMap.has(prevLot.id)) {
            ops.push({ kind: 'delete', id: prevLot.id });
          }
        }

        for (const nextLot of nextStock) {
          const prevLot = prevMap.get(nextLot.id);
          if (!prevLot || !lotsEqual(prevLot, nextLot)) {
            ops.push({
              kind: 'set',
              id: nextLot.id,
              data: toFirestoreInventoryDoc(nextLot),
            });
          }
        }

        if (options.txType) {
          ops.push({
            kind: 'tx',
            data: {
              type: options.txType,
              label,
              ...(options.txDetails || {}),
              performedBy: profile?.uid || 'system',
              performedByName: profile?.name || 'System',
              date: new Date().toISOString(),
            },
          });
        }

        for (let i = 0; i < ops.length; i += 450) {
          const chunk = ops.slice(i, i + 450);
          const batch = writeBatch(db);
          for (const op of chunk) {
            if (op.kind === 'delete') {
              batch.delete(doc(db, 'inventory', op.id));
            } else if (op.kind === 'set') {
              batch.set(doc(db, 'inventory', op.id), op.data);
            } else {
              batch.set(doc(collection(db, 'inventoryTransactions')), op.data);
            }
          }
          await batch.commit();
        }

        if (!options.isUndo) {
          setUndoStack((prev) => [
            ...prev.slice(-29),
            { label, stock: previousSnapshot, boxes: boxes.map(cloneBox) },
          ]);
        }

        return { nextStock, extra };
      } finally {
        setBusy(false);
      }
    },
    [canEdit, busy, stock, boxes, profile?.uid, profile?.name],
  );

  const commitBoxesChange = useCallback(
    async <T,>(
      label: string,
      calculate: (currentBoxes: InventoryBox[]) => { nextBoxes: InventoryBox[]; extra?: T },
      options: {
        txType?: 'BOX_CREATE' | 'BOX_DELETE' | 'BOX_ADD' | 'BOX_ISSUE' | 'BOX_REMOVE';
        txDetails?: Record<string, any>;
      } = {},
    ): Promise<{ nextBoxes: InventoryBox[]; extra?: T }> => {
      if (!canEdit) {
        throw new Error('You do not have permission to modify boxes.');
      }
      if (busy) {
        throw new Error('An inventory change is already being saved.');
      }

      setBusy(true);
      try {
        const previousBoxes = boxes.map(cloneBox);
        const { nextBoxes, extra } = calculate(previousBoxes);

        const prevMap = new Map(previousBoxes.map((b) => [b.id, b]));
        const nextMap = new Map(nextBoxes.map((b) => [b.id, b]));

        const batch = writeBatch(db);
        for (const prevBox of previousBoxes) {
          if (!nextMap.has(prevBox.id)) {
            batch.delete(doc(db, 'inventoryBoxes', prevBox.id));
          }
        }
        for (const nextBox of nextBoxes) {
          const prevBox = prevMap.get(nextBox.id);
          if (!prevBox || !boxesEqual(prevBox, nextBox)) {
            batch.set(
              doc(db, 'inventoryBoxes', nextBox.id),
              toFirestoreBoxDoc(nextBox, profile?.uid),
            );
          }
        }
        if (options.txType) {
          batch.set(doc(collection(db, 'inventoryTransactions')), {
            type: options.txType,
            label,
            ...(options.txDetails || {}),
            performedBy: profile?.uid || 'system',
            performedByName: profile?.name || 'System',
            date: new Date().toISOString(),
          });
        }
        await batch.commit();

        setUndoStack((prev) => [
          ...prev.slice(-29),
          { label, stock: stock.map((lot) => ({ ...lot })), boxes: previousBoxes },
        ]);

        return { nextBoxes, extra };
      } finally {
        setBusy(false);
      }
    },
    [canEdit, busy, boxes, stock, profile?.uid, profile?.name],
  );

  const handleUndo = async () => {
    const latest = undoStack.at(-1);
    if (!latest || busy || !canEdit) return;
    setBusy(true);
    try {
      const targetStock = latest.stock.map((lot) => ({ ...lot }));
      const targetBoxes = latest.boxes.map(cloneBox);

      const prevStockMap = new Map(stock.map((lot) => [lot.id, lot]));
      const nextStockMap = new Map(targetStock.map((lot) => [lot.id, lot]));
      const prevBoxesMap = new Map(boxes.map((b) => [b.id, b]));
      const nextBoxesMap = new Map(targetBoxes.map((b) => [b.id, b]));

      type BatchOp =
        | { col: 'inventory' | 'inventoryBoxes'; kind: 'delete'; id: string }
        | { col: 'inventory' | 'inventoryBoxes'; kind: 'set'; id: string; data: Record<string, any> }
        | { col: 'inventoryTransactions'; kind: 'tx'; data: Record<string, any> };

      const ops: BatchOp[] = [];
      for (const cur of stock) {
        if (!nextStockMap.has(cur.id)) ops.push({ col: 'inventory', kind: 'delete', id: cur.id });
      }
      for (const nextLot of targetStock) {
        const cur = prevStockMap.get(nextLot.id);
        if (!cur || !lotsEqual(cur, nextLot)) {
          ops.push({ col: 'inventory', kind: 'set', id: nextLot.id, data: toFirestoreInventoryDoc(nextLot) });
        }
      }
      for (const curBox of boxes) {
        if (!nextBoxesMap.has(curBox.id)) ops.push({ col: 'inventoryBoxes', kind: 'delete', id: curBox.id });
      }
      for (const nextBox of targetBoxes) {
        const curBox = prevBoxesMap.get(nextBox.id);
        if (!curBox || !boxesEqual(curBox, nextBox)) {
          ops.push({
            col: 'inventoryBoxes',
            kind: 'set',
            id: nextBox.id,
            data: toFirestoreBoxDoc(nextBox, profile?.uid),
          });
        }
      }

      ops.push({
        col: 'inventoryTransactions',
        kind: 'tx',
        data: {
          type: 'UNDO',
          label: `undo ${latest.label}`,
          revertedAction: latest.label,
          performedBy: profile?.uid || 'system',
          performedByName: profile?.name || 'System',
          date: new Date().toISOString(),
        },
      });

      for (let i = 0; i < ops.length; i += 450) {
        const chunk = ops.slice(i, i + 450);
        const batch = writeBatch(db);
        for (const op of chunk) {
          if (op.kind === 'delete') {
            batch.delete(doc(db, op.col, op.id));
          } else if (op.kind === 'set') {
            batch.set(doc(db, op.col, op.id), op.data);
          } else {
            batch.set(doc(collection(db, 'inventoryTransactions')), op.data);
          }
        }
        await batch.commit();
      }

      setUndoStack((prev) => prev.slice(0, -1));
      setPreviousComponent(null);
      setLastAssembly(null);
      toast.success(`Undid ${latest.label}.`);
    } catch (error: any) {
      toast.error(error?.message || 'Unable to undo the last change.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportExcel = () => {
    try {
      const blob = buildWorkbook([
        { name: 'Components', rows: inventoryWorkbookRows(stock) },
      ]);
      downloadBlob(blob, 'Component_Sheet.xlsx');
    } catch (error: any) {
      toast.error(error?.message || 'Unable to export Excel workbook.');
    }
  };

  const handleAddToDrawerPlace = (drawerId: string, place: number) => {
    setPreviousComponent(null);
    setFormError('');
    setLocationState({
      drawer: drawerId,
      slot: String(place),
      span: 1,
    });
    setPage('component');
  };

  const handleComponentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !canEdit) return;
    setFormError('');

    const partRow = {
      type: formState.type,
      value: formState.value,
      footprint: formState.footprint,
      qty: formState.qty,
      mpn: formState.mpn,
      description: formState.description,
      manufacturer: formState.manufacturer,
      supplier: formState.supplier,
      supplierPartNumber: formState.supplierPartNumber,
      notes: formState.notes,
      unitCost: formState.unitCost,
      reorderLevel: formState.reorderLevel,
      drawer: locationState.drawer === 'auto' ? '' : locationState.drawer,
      autoPlace: locationState.drawer === 'auto',
      slot: locationState.slot ? Number(locationState.slot) : null,
      span: locationState.span,
    };

    try {
      const { extra: added } = await commitStockChange(
        'adding a component',
        (currentStock) => {
          const updated = addStock(currentStock, [partRow]);
          const prevAmounts = new Map(currentStock.map((lot) => [lot.id, lot.qty]));
          const changedLot = updated.find((lot) => prevAmounts.get(lot.id) !== lot.qty) || updated.at(-1)!;
          return { nextStock: updated, extra: changedLot };
        },
        {
          txType: 'ADJUST',
          txDetails: { qtyAdded: Number(formState.qty), mpn: formState.mpn || formState.value },
        },
      );

      if (added) {
        if (added.drawer) setSelectedDrawer(added.drawer);
        setPreviousComponent({
          name: lotName(added),
          qty: Number(formState.qty),
          drawer: added.drawer,
          slot: added.slot,
          span: added.span,
        });
        toast.success(`Component added · ${formatLocation(added)}`);
        setFormState(INITIAL_FORM);
        setLocationState({ drawer: 'auto', slot: '', span: 1 });
      }
    } catch (error: any) {
      setFormError(error?.message || 'Unable to add component.');
    }
  };

  const handleMoveLot = async (
    lotId: string,
    destination: { drawer: string; slot: number | null; span: number },
  ) => {
    const { extra: updatedLot } = await commitStockChange('moving a component', (currentStock) => {
      const updated = moveStock(currentStock, lotId, destination);
      return { nextStock: updated, extra: updated.find((item) => item.id === lotId) };
    });
    if (updatedLot) {
      if (updatedLot.drawer) setSelectedDrawer(updatedLot.drawer);
      toast.success(`Location saved · ${formatLocation(updatedLot)}`);
    }
  };

  const handleIssueLot = async (lotId: string, qty: number) => {
    const target = stock.find((item) => item.id === lotId);
    await commitStockChange(
      'using stock',
      (currentStock) => ({
        nextStock: issueStock(currentStock, lotId, qty),
      }),
      {
        txType: 'ISSUE',
        txDetails: { lotId, componentName: target ? lotName(target) : '', qtyUsed: qty },
      },
    );
    if (target) {
      toast.success(`Deducted ${numberFormat.format(qty)} × ${lotName(target)}`);
    }
  };

  const handleDeleteLot = async (lot: StockLot) => {
    await commitStockChange('deleting a component', (currentStock) => {
      const current = currentStock.find((item) => item.id === lot.id);
      if (
        !current ||
        current.qty !== lot.qty ||
        current.drawer !== lot.drawer ||
        current.slot !== lot.slot ||
        current.span !== lot.span
      ) {
        throw new Error('This component changed. Close this dialog and review its current stock before deleting.');
      }
      return { nextStock: currentStock.filter((item) => item.id !== lot.id) };
    });
    if (lot.drawer) setSelectedDrawer(lot.drawer);
    toast.success(`Deleted ${lotName(lot)}.`);
  };

  const handleCreateBox = async (input: {
    name: string;
    code: string;
    description: string;
    drawer: string;
    slot: number | null;
    span: number;
  }): Promise<string> => {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new Error('Box name is required.');
    }
    const now = new Date().toISOString();
    const newBox: InventoryBox = {
      id: createBoxId(),
      name: trimmedName.slice(0, 120),
      code: input.code.trim().slice(0, 40),
      description: input.description.trim().slice(0, 400),
      drawer: input.drawer,
      slot: input.drawer ? input.slot : null,
      span: input.span || 1,
      items: [],
      createdBy: profile?.uid || 'system',
      createdAt: now,
      updatedAt: now,
    };

    await commitBoxesChange(
      `creating box ${newBox.name}`,
      (currentBoxes) => ({
        nextBoxes: [...currentBoxes, newBox],
      }),
      {
        txType: 'BOX_CREATE',
        txDetails: { boxId: newBox.id, boxName: newBox.name },
      },
    );
    toast.success(`Created box ${newBox.name}`);
    return newBox.id;
  };

  const handleDeleteBox = async (box: InventoryBox) => {
    await commitBoxesChange(
      `deleting box ${box.name}`,
      (currentBoxes) => ({
        nextBoxes: currentBoxes.filter((b) => b.id !== box.id),
      }),
      {
        txType: 'BOX_DELETE',
        txDetails: { boxId: box.id, boxName: box.name },
      },
    );
    if (selectedBoxId === box.id) setSelectedBoxId(null);
    toast.success(`Deleted box ${box.name}.`);
  };

  const handleAddComponentToBox = async (
    boxId: string,
    input: {
      name: string;
      type: string;
      value: string;
      footprint: string;
      mpn: string;
      qty: number;
      notes: string;
    },
  ) => {
    const { extra: added } = await commitBoxesChange(
      'adding a component to a box',
      (currentBoxes) => {
        const target = currentBoxes.find((b) => b.id === boxId);
        if (!target) throw new Error('This box no longer exists.');
        const { box: updatedBox, addedItem } = addComponentToBox(target, input);
        return {
          nextBoxes: currentBoxes.map((b) => (b.id === boxId ? updatedBox : b)),
          extra: { boxName: target.name, itemName: boxItemName(addedItem), qty: addedItem.qty },
        };
      },
      {
        txType: 'BOX_ADD',
        txDetails: { boxId, qtyAdded: input.qty, componentName: input.name || input.mpn },
      },
    );
    if (added) {
      toast.success(`Added ${numberFormat.format(added.qty)} × ${added.itemName} to ${added.boxName}`);
    }
  };

  const handleConsumeBoxComponent = async (boxId: string, itemId: string, qty: number) => {
    const { extra: consumed } = await commitBoxesChange(
      'consuming from a box',
      (currentBoxes) => {
        const target = currentBoxes.find((b) => b.id === boxId);
        if (!target) throw new Error('This box no longer exists.');
        const { box: updatedBox, consumedItem, qtyUsed } = consumeBoxComponent(target, itemId, qty);
        return {
          nextBoxes: currentBoxes.map((b) => (b.id === boxId ? updatedBox : b)),
          extra: { boxName: target.name, itemName: boxItemName(consumedItem), qtyUsed },
        };
      },
      {
        txType: 'BOX_ISSUE',
        txDetails: { boxId, itemId, qtyUsed: qty },
      },
    );
    if (consumed) {
      toast.success(`Consumed ${numberFormat.format(consumed.qtyUsed)} × ${consumed.itemName} from ${consumed.boxName}`);
    }
  };

  const handleDeleteBoxComponent = async (boxId: string, itemId: string) => {
    const { extra: removed } = await commitBoxesChange(
      'removing a component from a box',
      (currentBoxes) => {
        const target = currentBoxes.find((b) => b.id === boxId);
        if (!target) throw new Error('This box no longer exists.');
        const { box: updatedBox, removedItem } = removeBoxComponent(target, itemId);
        return {
          nextBoxes: currentBoxes.map((b) => (b.id === boxId ? updatedBox : b)),
          extra: { boxName: target.name, itemName: boxItemName(removedItem) },
        };
      },
      {
        txType: 'BOX_REMOVE',
        txDetails: { boxId, itemId },
      },
    );
    if (removed) {
      toast.success(`Removed ${removed.itemName} from ${removed.boxName}.`);
    }
  };

  const handleCommitReceipt = async (
    route: 'bill' | 'import',
    rows: ParsedReceiptRow[],
    autoPlace: boolean,
  ) => {
    const mode = route === 'import' ? 'inventory' : 'bill';
    const nextRows = rows.map((row) => ({
      ...row,
      autoPlace: route === 'bill' && autoPlace && !row.drawer,
    }));

    await commitStockChange(
      route === 'import' ? 'importing inventory' : 'adding a bill',
      (currentStock) => ({
        nextStock: addStock(route === 'import' ? [] : currentStock, nextRows, { mode }),
      }),
      {
        txType: route === 'import' ? 'IMPORT' : 'BILL',
        txDetails: { rowCount: rows.length },
      },
    );

    setUploadStates((prev) => ({
      ...prev,
      [route]: createInitialUploadState(),
    }));

    if (route === 'import') {
      toast.success(`Imported ${numberFormat.format(rows.length)} component rows.`);
      navigate('overview');
    } else {
      toast.success(`Added ${numberFormat.format(rows.length)} bill ${rows.length === 1 ? 'line' : 'lines'}.`);
    }
  };

  const handleCommitAssembly = async (rows: BomRow[], boardCount: string) => {
    const { extra: blob } = await commitStockChange(
      'assembling boards',
      (currentStock) => {
        const updated = applyAssembly(currentStock, rows, boardCount);
        const generatedBlob = assemblyWorkbook(updated.plan, Number(boardCount), updated.stock);
        return { nextStock: updated.stock, extra: generatedBlob };
      },
      {
        txType: 'BUILD',
        txDetails: { boardsBuilt: Number(boardCount), bomLines: rows.length },
      },
    );

    setUploadStates((prev) => ({
      ...prev,
      assembly: createInitialUploadState(),
    }));

    if (blob) {
      setLastAssembly({ boards: boardCount, blob });
      downloadBlob(blob, 'Assembly_Pick_List.xlsx');
    }

    toast.success(
      `Stock deducted for ${numberFormat.format(Number(boardCount))} ${Number(boardCount) === 1 ? 'board' : 'boards'}.`,
    );
  };

  const activeDialogLot = useMemo(
    () => (dialogState ? stock.find((item) => item.id === dialogState.lotId) ?? null : null),
    [dialogState, stock],
  );

  const latestUndo = undoStack.at(-1);

  if (loading) {
    return (
      <div className="rounded-[14px] border border-[#e6e7f0] bg-white p-8 text-sm text-[#64677f]">
        Loading inventory…
      </div>
    );
  }

  return (
    <div className="flex flex-col space-y-5 text-[#1e2035]">
      {/* Lab Stock Workspace Top Bar */}
      <div className="rounded-[14px] border border-[#e6e7f0] bg-white px-4 py-3 shadow-[0_1px_3px_rgba(35,34,68,0.02)] flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-center gap-2.5 pr-3 border-r border-[#e6e7f0]">
            <span className="inline-flex h-9 w-9 flex-none items-center justify-center rounded-[10px] bg-linear-to-br from-[#9878fd] to-[#6543d6] text-white shadow-[0_3px_10px_rgba(82,52,189,0.28)]">
              <Cpu className="h-[18px] w-[18px]" />
            </span>
            <div className="leading-tight">
              <strong className="block text-sm font-extrabold tracking-[-0.02em] text-[#1e2035]">
                Lab Stock
              </strong>
              <span className="block text-[11px] font-medium text-[#64677f]">
                {PAGE_LABELS[page]}
              </span>
            </div>
          </div>

          <nav aria-label="Inventory sections" className="flex flex-wrap items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isCurrent = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  aria-current={isCurrent ? 'page' : undefined}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2 ${
                    isCurrent
                      ? 'bg-[#373052] text-[#f4efff] shadow-xs'
                      : 'text-[#4c4e68] hover:bg-[#f2effb] hover:text-[#1e2035]'
                  }`}
                >
                  <Icon className={`h-3.5 w-3.5 ${isCurrent ? 'text-[#baa3ff]' : 'text-[#777a92]'}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-end xl:self-auto">
          <button
            type="button"
            disabled={busy || !latestUndo || !canEdit}
            title={latestUndo ? `Undo ${latestUndo.label}` : 'No changes to undo'}
            onClick={handleUndo}
            className="inline-flex min-h-[37px] items-center justify-center gap-1.5 rounded-lg border border-transparent bg-white px-3 py-1.5 text-xs font-semibold text-[#1e2035] hover:border-[#d8d4eb] hover:bg-[#f7f6fc] disabled:border-transparent disabled:bg-transparent disabled:text-[#87899d] transition-colors whitespace-nowrap"
          >
            <Undo2 className="h-4 w-4" />
            <span>Undo</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={handleExportExcel}
            className="inline-flex min-h-[37px] items-center justify-center gap-1.5 rounded-lg border border-[#e9e1fb] bg-[#faf8ff] px-3 py-1.5 text-xs font-semibold text-[#4d3e82] hover:border-[#d9cbff] hover:bg-[#f0eaff] disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            <Download className="h-4 w-4" />
            <span>Export Excel</span>
          </button>
        </div>
      </div>

      {syncError && (
        <p
          role="alert"
          className="rounded-lg border border-[#f0c9d0] bg-[#fff3f5] px-3.5 py-2.5 text-xs leading-relaxed text-[#a32e3e]"
        >
          {syncError}
        </p>
      )}

      {/* VIEW: OVERVIEW */}
      {page === 'overview' && (
        <div>
          <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-[clamp(26px,3vw,34px)] font-extrabold tracking-[-0.04em] leading-[1.12] text-[#1e2035]">
                Component inventory
              </h1>
              <p className="mt-1.5 text-sm text-[#64677f] leading-relaxed">
                Manage stock, drawer locations, and board assembly.
              </p>
            </div>
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                {stock.length === 0 && (
                  <button
                    type="button"
                    onClick={() => navigate('import')}
                    className="inline-flex min-h-[39px] items-center justify-center gap-2 rounded-lg border border-[#e6e7f0] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#1e2035] hover:border-[#d8d4eb] hover:bg-[#f7f6fc] transition-colors whitespace-nowrap"
                  >
                    <Upload className="h-4 w-4" />
                    Import inventory
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => navigate('component')}
                  className="inline-flex min-h-[39px] items-center justify-center gap-2 rounded-lg border border-[#6445d4] bg-[#6445d4] px-3.5 py-2 text-[13px] font-semibold text-white shadow-[0_2px_4px_rgba(76,49,168,0.13)] hover:border-[#5234bd] hover:bg-[#5234bd] transition-colors whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  Add component
                </button>
              </div>
            )}
          </div>

          {/* 4 Summary Stat Cards */}
          <section className="mb-4 grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3.5" aria-label="Inventory summary">
            <div className="flex items-center gap-2.5 sm:gap-3 rounded-[13px] border border-[#e6e7f0] bg-white px-3 py-3 sm:p-4 min-h-[70px] sm:min-h-[81px] shadow-[0_1px_3px_rgba(35,34,68,0.02)]">
              <span className="inline-flex h-9 w-9 sm:h-[42px] sm:w-[42px] flex-none items-center justify-center rounded-[10px] bg-[#f0ebff] text-[#6b49d1]">
                <Box className="h-[19px] w-[19px]" />
              </span>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-[#64677f] leading-tight">Component lots</div>
                <span className="mt-1 block text-xl sm:text-[23px] font-bold tracking-[-0.04em] leading-none text-[#1e2035] tabular-nums">
                  {numberFormat.format(stats.lots)}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 sm:gap-3 rounded-[13px] border border-[#e6e7f0] bg-white px-3 py-3 sm:p-4 min-h-[70px] sm:min-h-[81px] shadow-[0_1px_3px_rgba(35,34,68,0.02)]">
              <span className="inline-flex h-9 w-9 sm:h-[42px] sm:w-[42px] flex-none items-center justify-center rounded-[10px] bg-[#eaf4ff] text-[#3378bd]">
                <Layers className="h-[19px] w-[19px]" />
              </span>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-[#64677f] leading-tight">Units on hand</div>
                <span className="mt-1 block text-xl sm:text-[23px] font-bold tracking-[-0.04em] leading-none text-[#1e2035] tabular-nums">
                  {numberFormat.format(stats.units)}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 sm:gap-3 rounded-[13px] border border-[#e6e7f0] bg-white px-3 py-3 sm:p-4 min-h-[70px] sm:min-h-[81px] shadow-[0_1px_3px_rgba(35,34,68,0.02)]">
              <span className="inline-flex h-9 w-9 sm:h-[42px] sm:w-[42px] flex-none items-center justify-center rounded-[10px] bg-[#e8f7f0] text-[#258665]">
                <LayoutGrid className="h-[19px] w-[19px]" />
              </span>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-[#64677f] leading-tight">Places occupied</div>
                <span className="mt-1 block text-xl sm:text-[23px] font-bold tracking-[-0.04em] leading-none text-[#1e2035] tabular-nums">
                  {numberFormat.format(stats.reservedPlaces)}
                  <span className="ml-1 text-xs font-medium tracking-normal text-[#767993] whitespace-nowrap">
                    / 240
                  </span>
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 sm:gap-3 rounded-[13px] border border-[#e6e7f0] bg-white px-3 py-3 sm:p-4 min-h-[70px] sm:min-h-[81px] shadow-[0_1px_3px_rgba(35,34,68,0.02)]">
              <span className="inline-flex h-9 w-9 sm:h-[42px] sm:w-[42px] flex-none items-center justify-center rounded-[10px] bg-[#fff4df] text-[#9d631e]">
                <Archive className="h-[19px] w-[19px]" />
              </span>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-[#64677f] leading-tight">Drawers in use</div>
                <span className="mt-1 block text-xl sm:text-[23px] font-bold tracking-[-0.04em] leading-none text-[#1e2035] tabular-nums">
                  {numberFormat.format(stats.busyDrawers)}
                  <span className="ml-1 text-xs font-medium tracking-normal text-[#767993] whitespace-nowrap">
                    / 60
                  </span>
                </span>
              </div>
            </div>
          </section>

          <DrawerMapPanel
            selectedDrawer={selectedDrawer}
            occupancyMap={occupancyMap}
            boxes={boxes}
            canEdit={canEdit}
            onSelectDrawer={setSelectedDrawer}
            onAddToDrawerPlace={handleAddToDrawerPlace}
            onStockAction={(action, lotId) => setDialogState({ action, lotId })}
            onOpenBox={(boxId) => {
              setSelectedBoxId(boxId);
              navigate('boxes');
            }}
          />

          <StockListCard
            title="Component list"
            description="Search by value, type, part number, or drawer."
            stock={stock}
            search={search}
            canEdit={canEdit}
            onSearchChange={setSearch}
            onStockAction={(action, lotId) => setDialogState({ action, lotId })}
            onQuickAction={() => navigate('component')}
            quickActionLabel="Add component"
          />
        </div>
      )}

      {/* VIEW: BOXES */}
      {page === 'boxes' && (
        <BoxesPanel
          boxes={boxes}
          selectedBoxId={selectedBoxId}
          canEdit={canEdit}
          busy={busy}
          onSelectBox={setSelectedBoxId}
          onCreateBox={handleCreateBox}
          onDeleteBox={handleDeleteBox}
          onAddComponentToBox={handleAddComponentToBox}
          onConsumeBoxComponent={handleConsumeBoxComponent}
          onDeleteBoxComponent={handleDeleteBoxComponent}
        />
      )}

      {/* VIEW: ADD COMPONENT */}
      {page === 'component' && (
        <div>
          <div className="mb-5">
            <h1 className="text-[clamp(26px,3vw,34px)] font-extrabold tracking-[-0.04em] leading-[1.12] text-[#1e2035]">
              Add component
            </h1>
            <p className="mt-1.5 text-sm text-[#64677f] leading-relaxed">
              Record a component and choose how much drawer space it needs.
            </p>
          </div>

          <form onSubmit={handleComponentSubmit} className="max-w-[950px] grid gap-4">
            {previousComponent && (
              <div
                role="status"
                className="rounded-lg border border-[#bde9d5] bg-[#edf9f2] px-3.5 py-2.5 text-xs font-medium leading-relaxed text-[#286447]"
              >
                Added {numberFormat.format(previousComponent.qty)} × {previousComponent.name} ·{' '}
                {formatLocation(previousComponent)}
              </div>
            )}

            <section
              aria-labelledby="component-details-title"
              className="rounded-[14px] border border-[#e6e7f0] bg-white p-4 sm:p-[18px] shadow-[0_2px_5px_rgba(36,34,70,0.025)]"
            >
              <h2 id="component-details-title" className="text-base font-bold tracking-[-0.02em] text-[#1e2035]">
                Component details
              </h2>
              <p className="mt-1.5 mb-3.5 text-[13px] text-[#64677f]">
                Enter a part number or enough detail to identify the component.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor="component-type">
                  Type
                  <input
                    id="component-type"
                    type="text"
                    list="component-types"
                    placeholder="e.g. Resistor"
                    value={formState.type}
                    onChange={(e) => setFormState((prev) => ({ ...prev, type: e.target.value }))}
                    className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] placeholder:text-[#777a91] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor="component-value">
                  Value
                  <input
                    id="component-value"
                    type="text"
                    placeholder="e.g. 10 kΩ"
                    value={formState.value}
                    onChange={(e) => setFormState((prev) => ({ ...prev, value: e.target.value }))}
                    className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] placeholder:text-[#777a91] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor="component-footprint">
                  Footprint
                  <input
                    id="component-footprint"
                    type="text"
                    placeholder="e.g. 0603"
                    value={formState.footprint}
                    onChange={(e) => setFormState((prev) => ({ ...prev, footprint: e.target.value }))}
                    className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] placeholder:text-[#777a91] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor="component-qty">
                  Quantity
                  <input
                    id="component-qty"
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={formState.qty}
                    onChange={(e) => setFormState((prev) => ({ ...prev, qty: e.target.value }))}
                    className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] tabular-nums focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor="component-mpn">
                  Part number
                  <input
                    id="component-mpn"
                    type="text"
                    placeholder="Manufacturer part number"
                    value={formState.mpn}
                    onChange={(e) => setFormState((prev) => ({ ...prev, mpn: e.target.value }))}
                    className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] placeholder:text-[#777a91] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor="component-description">
                  Description
                  <input
                    id="component-description"
                    type="text"
                    value={formState.description}
                    onChange={(e) => setFormState((prev) => ({ ...prev, description: e.target.value }))}
                    className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2"
                  />
                </label>

                <datalist id="component-types">
                  {COMPONENT_TYPES.map((type) => (
                    <option key={type} value={type} />
                  ))}
                </datalist>
              </div>

              <details className="mt-4 text-[#4c4e68]">
                <summary className="mb-2.5 w-max cursor-pointer text-xs font-semibold focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2">
                  Supplier, manufacturer, cost, or notes
                </summary>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-1">
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor="component-manufacturer">
                    Manufacturer
                    <input
                      id="component-manufacturer"
                      type="text"
                      value={formState.manufacturer}
                      onChange={(e) => setFormState((prev) => ({ ...prev, manufacturer: e.target.value }))}
                      className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035]"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor="component-supplier">
                    Supplier
                    <input
                      id="component-supplier"
                      type="text"
                      value={formState.supplier}
                      onChange={(e) => setFormState((prev) => ({ ...prev, supplier: e.target.value }))}
                      className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035]"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor="component-supplierPartNumber">
                    Supplier part number
                    <input
                      id="component-supplierPartNumber"
                      type="text"
                      value={formState.supplierPartNumber}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, supplierPartNumber: e.target.value }))
                      }
                      className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035]"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor="component-unitCost">
                    Unit cost (EGP)
                    <input
                      id="component-unitCost"
                      type="number"
                      min={0}
                      step="0.01"
                      value={formState.unitCost}
                      onChange={(e) => setFormState((prev) => ({ ...prev, unitCost: e.target.value }))}
                      className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] tabular-nums"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor="component-reorder">
                    Reorder alert threshold
                    <input
                      id="component-reorder"
                      type="number"
                      min={0}
                      step={1}
                      value={formState.reorderLevel}
                      onChange={(e) => setFormState((prev) => ({ ...prev, reorderLevel: e.target.value }))}
                      className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] tabular-nums"
                    />
                  </label>

                  <label className="col-span-full flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor="component-notes">
                    Notes
                    <textarea
                      id="component-notes"
                      rows={2}
                      value={formState.notes}
                      onChange={(e) => setFormState((prev) => ({ ...prev, notes: e.target.value }))}
                      className="rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] resize-y"
                    />
                  </label>
                </div>
              </details>
            </section>

            <section
              aria-labelledby="component-location-title"
              className="rounded-[14px] border border-[#e6e7f0] bg-white p-4 sm:p-[18px] shadow-[0_2px_5px_rgba(36,34,70,0.025)]"
            >
              <h2 id="component-location-title" className="text-base font-bold tracking-[-0.02em] text-[#1e2035]">
                Drawer location
              </h2>
              <p className="mt-1.5 mb-3.5 text-[13px] text-[#64677f]">
                A large component can occupy up to four consecutive places in one drawer.
              </p>

              <LocationFields
                idPrefix="component"
                stock={stock}
                value={locationState}
                onChange={setLocationState}
                canAuto={true}
              />
            </section>

            <div className="flex flex-wrap items-center justify-end gap-2.5">
              {formError && (
                <p role="alert" className="mr-auto text-[13px] text-[#a32e3e]">
                  {formError}
                </p>
              )}
              <button
                type="submit"
                disabled={busy || !canEdit}
                className="inline-flex min-h-[39px] items-center justify-center gap-2 rounded-lg border border-[#6445d4] bg-[#6445d4] px-3.5 py-2 text-[13px] font-semibold text-white shadow-[0_2px_4px_rgba(76,49,168,0.13)] hover:border-[#5234bd] hover:bg-[#5234bd] disabled:border-[#eaeaf2] disabled:bg-[#f5f5f9] disabled:text-[#86879c] disabled:shadow-none transition-colors whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                {busy ? 'Saving…' : 'Add component'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* VIEW: FIND & USE */}
      {page === 'find' && (
        <div className="space-y-4">
          <div>
            <h1 className="text-[clamp(26px,3vw,34px)] font-extrabold tracking-[-0.04em] leading-[1.12] text-[#1e2035]">
              Find &amp; use
            </h1>
            <p className="mt-1.5 text-sm text-[#64677f] leading-relaxed">
              Find a component by value, type, part number, footprint, or drawer.
            </p>
          </div>

          <StockListCard
            title="Available stock"
            description="Select Use stock to deduct the quantity you take."
            stock={stock}
            search={search}
            canEdit={canEdit}
            onSearchChange={setSearch}
            onStockAction={(action, lotId) => setDialogState({ action, lotId })}
          />
        </div>
      )}

      {/* VIEWS: ADD BILL / ASSEMBLE BOARDS / IMPORT INVENTORY */}
      {(page === 'bill' || page === 'assembly' || page === 'import') && (
        <SpreadsheetWorkflowView
          route={page}
          stock={stock}
          busy={busy}
          canEdit={canEdit}
          fileState={uploadStates[page]}
          lastAssembly={lastAssembly}
          onUpdateState={(updater) =>
            setUploadStates((prev) => ({
              ...prev,
              [page]: updater(prev[page]),
            }))
          }
          onCommitReceipt={handleCommitReceipt}
          onCommitAssembly={handleCommitAssembly}
        />
      )}

      <StockActionModal
        action={dialogState?.action ?? null}
        lot={activeDialogLot}
        stock={stock}
        busy={busy}
        onClose={() => setDialogState(null)}
        onMove={handleMoveLot}
        onIssue={handleIssueLot}
        onDelete={handleDeleteLot}
      />
    </div>
  );
}
