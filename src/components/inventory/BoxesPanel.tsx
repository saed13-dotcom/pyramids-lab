import React, { useEffect, useMemo, useState } from 'react';
import { Box, Layers, MinusCircle, PackagePlus, Plus, Search, Trash2, X } from 'lucide-react';
import ModalShell from '../ui/ModalShell';
import {
  BoxComponentItem,
  boxItemName,
  DRAWER_NAMES,
  formatLocation,
  InventoryBox,
  searchBoxes,
} from '../../lib/labInventory';

interface BoxesPanelProps {
  boxes: InventoryBox[];
  selectedBoxId: string | null;
  canEdit: boolean;
  busy: boolean;
  onSelectBox: (boxId: string | null) => void;
  onCreateBox: (input: {
    name: string;
    code: string;
    description: string;
    drawer: string;
    slot: number | null;
    span: number;
  }) => Promise<string>;
  onDeleteBox: (box: InventoryBox) => Promise<void>;
  onAddComponentToBox: (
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
  ) => Promise<void>;
  onConsumeBoxComponent: (boxId: string, itemId: string, qty: number) => Promise<void>;
  onDeleteBoxComponent: (boxId: string, itemId: string) => Promise<void>;
}

const numberFormat = new Intl.NumberFormat();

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
  'Mechanical',
];

const INITIAL_BOX_FORM = {
  name: '',
  code: '',
  description: '',
  drawer: '',
  slot: '',
  span: 1,
};

const INITIAL_ITEM_FORM = {
  name: '',
  type: '',
  value: '',
  footprint: '',
  mpn: '',
  qty: '1',
  notes: '',
};

type BoxModalState =
  | { kind: 'create-box' }
  | { kind: 'delete-box'; box: InventoryBox }
  | { kind: 'consume-item'; box: InventoryBox; item: BoxComponentItem }
  | { kind: 'delete-item'; box: InventoryBox; item: BoxComponentItem }
  | null;

export const BoxesPanel: React.FC<BoxesPanelProps> = ({
  boxes,
  selectedBoxId,
  canEdit,
  busy,
  onSelectBox,
  onCreateBox,
  onDeleteBox,
  onAddComponentToBox,
  onConsumeBoxComponent,
  onDeleteBoxComponent,
}) => {
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState<BoxModalState>(null);
  const [showAddItemForm, setShowAddItemForm] = useState(false);

  // Create box modal state
  const [boxForm, setBoxForm] = useState(INITIAL_BOX_FORM);
  const [modalError, setModalError] = useState('');
  const [consumeQty, setConsumeQty] = useState('1');

  // Inline add component state
  const [itemForm, setItemForm] = useState(INITIAL_ITEM_FORM);
  const [itemError, setItemError] = useState('');

  const filteredBoxes = useMemo(() => searchBoxes(boxes, search), [boxes, search]);

  const activeBox = useMemo(() => {
    if (!filteredBoxes.length) return null;
    if (selectedBoxId) {
      const found = filteredBoxes.find((b) => b.id === selectedBoxId);
      if (found) return found;
    }
    return filteredBoxes[0];
  }, [filteredBoxes, selectedBoxId]);

  useEffect(() => {
    if (!activeBox) {
      setShowAddItemForm(false);
    }
    setItemError('');
  }, [activeBox?.id]);

  const stats = useMemo(() => {
    const totalComponents = boxes.reduce((sum, box) => sum + box.items.length, 0);
    const totalUnits = boxes.reduce(
      (sum, box) => sum + box.items.reduce((itemSum, item) => itemSum + item.qty, 0),
      0,
    );
    return {
      boxes: boxes.length,
      components: totalComponents,
      units: totalUnits,
    };
  }, [boxes]);

  const openCreateBoxModal = () => {
    setBoxForm(INITIAL_BOX_FORM);
    setModalError('');
    setModal({ kind: 'create-box' });
  };

  const openConsumeModal = (box: InventoryBox, item: BoxComponentItem) => {
    setConsumeQty('1');
    setModalError('');
    setModal({ kind: 'consume-item', box, item });
  };

  const handleCreateBoxSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !canEdit) return;
    setModalError('');
    try {
      const createdId = await onCreateBox({
        name: boxForm.name,
        code: boxForm.code,
        description: boxForm.description,
        drawer: boxForm.drawer,
        slot: boxForm.drawer && boxForm.slot ? Number(boxForm.slot) : null,
        span: boxForm.span,
      });
      setModal(null);
      onSelectBox(createdId);
      setShowAddItemForm(true);
    } catch (err: any) {
      setModalError(err?.message || 'Unable to create box.');
    }
  };

  const handleDeleteBoxConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modal?.kind !== 'delete-box' || busy || !canEdit) return;
    setModalError('');
    try {
      await onDeleteBox(modal.box);
      setModal(null);
    } catch (err: any) {
      setModalError(err?.message || 'Unable to delete box.');
    }
  };

  const handleConsumeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modal?.kind !== 'consume-item' || busy || !canEdit) return;
    setModalError('');
    try {
      await onConsumeBoxComponent(modal.box.id, modal.item.id, Number(consumeQty));
      setModal(null);
    } catch (err: any) {
      setModalError(err?.message || 'Unable to consume component.');
    }
  };

  const handleDeleteItemConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modal?.kind !== 'delete-item' || busy || !canEdit) return;
    setModalError('');
    try {
      await onDeleteBoxComponent(modal.box.id, modal.item.id);
      setModal(null);
    } catch (err: any) {
      setModalError(err?.message || 'Unable to delete component from box.');
    }
  };

  const handleAddItemSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBox || busy || !canEdit) return;
    setItemError('');
    try {
      await onAddComponentToBox(activeBox.id, {
        name: itemForm.name,
        type: itemForm.type,
        value: itemForm.value,
        footprint: itemForm.footprint,
        mpn: itemForm.mpn,
        qty: Number(itemForm.qty),
        notes: itemForm.notes,
      });
      setItemForm(INITIAL_ITEM_FORM);
    } catch (err: any) {
      setItemError(err?.message || 'Unable to add component to box.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[clamp(26px,3vw,34px)] font-extrabold tracking-[-0.04em] leading-[1.12] text-[#1e2035]">
            Storage boxes
          </h1>
          <p className="mt-1.5 text-sm text-[#64677f] leading-relaxed">
            Organize kits and multi-part boxes, add components inside them, and consume or remove items anytime.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 min-w-0 w-full sm:w-[250px] rounded-lg border border-[#e6e7f0] bg-white px-2.5 focus-within:outline-2 focus-within:outline-[#aa96f4] focus-within:outline-offset-1">
            <Search className="h-[15px] w-[15px] flex-none text-[#777a93]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search boxes or parts"
              aria-label="Search boxes or components"
              className="h-[37px] w-full min-w-0 flex-1 border-0 bg-transparent text-xs text-[#1e2035] placeholder:text-[#777a91] outline-none"
            />
          </label>

          {canEdit && (
            <button
              type="button"
              disabled={busy}
              onClick={openCreateBoxModal}
              className="inline-flex min-h-[39px] items-center justify-center gap-2 rounded-lg border border-[#6445d4] bg-[#6445d4] px-3.5 py-2 text-[13px] font-semibold text-white shadow-[0_2px_4px_rgba(76,49,168,0.13)] hover:border-[#5234bd] hover:bg-[#5234bd] disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Add box
            </button>
          )}
        </div>
      </div>

      {/* 3 Summary Stat Cards */}
      <section className="grid grid-cols-3 gap-2 sm:gap-3.5" aria-label="Boxes summary">
        <div className="flex items-center gap-2.5 sm:gap-3 rounded-[13px] border border-[#e6e7f0] bg-white px-3 py-3 sm:p-4 min-h-[70px] sm:min-h-[81px] shadow-[0_1px_3px_rgba(35,34,68,0.02)]">
          <span className="inline-flex h-9 w-9 sm:h-[42px] sm:w-[42px] flex-none items-center justify-center rounded-[10px] bg-[#f0ebff] text-[#6b49d1]">
            <Box className="h-[19px] w-[19px]" />
          </span>
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-[#64677f] leading-tight">Boxes</div>
            <span className="mt-1 block text-xl sm:text-[23px] font-bold tracking-[-0.04em] leading-none text-[#1e2035] tabular-nums">
              {numberFormat.format(stats.boxes)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3 rounded-[13px] border border-[#e6e7f0] bg-white px-3 py-3 sm:p-4 min-h-[70px] sm:min-h-[81px] shadow-[0_1px_3px_rgba(35,34,68,0.02)]">
          <span className="inline-flex h-9 w-9 sm:h-[42px] sm:w-[42px] flex-none items-center justify-center rounded-[10px] bg-[#e8f7f0] text-[#258665]">
            <PackagePlus className="h-[19px] w-[19px]" />
          </span>
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-[#64677f] leading-tight">Stored types</div>
            <span className="mt-1 block text-xl sm:text-[23px] font-bold tracking-[-0.04em] leading-none text-[#1e2035] tabular-nums">
              {numberFormat.format(stats.components)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3 rounded-[13px] border border-[#e6e7f0] bg-white px-3 py-3 sm:p-4 min-h-[70px] sm:min-h-[81px] shadow-[0_1px_3px_rgba(35,34,68,0.02)]">
          <span className="inline-flex h-9 w-9 sm:h-[42px] sm:w-[42px] flex-none items-center justify-center rounded-[10px] bg-[#eaf4ff] text-[#3378bd]">
            <Layers className="h-[19px] w-[19px]" />
          </span>
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-[#64677f] leading-tight">Units in boxes</div>
            <span className="mt-1 block text-xl sm:text-[23px] font-bold tracking-[-0.04em] leading-none text-[#1e2035] tabular-nums">
              {numberFormat.format(stats.units)}
            </span>
          </div>
        </div>
      </section>

      {!filteredBoxes.length ? (
        <section className="rounded-[14px] border border-[#e6e7f0] bg-white px-4 py-10 text-center shadow-[0_2px_5px_rgba(36,34,70,0.025)]">
          <span className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-[10px] bg-[#f0ebff] text-[#6b49d1]">
            <Box className="h-5 w-5" />
          </span>
          <h2 className="text-base font-bold text-[#1e2035]">
            {search.trim() ? 'No matching boxes' : 'No storage boxes yet'}
          </h2>
          <p className="mt-1 text-xs text-[#64677f]">
            {search.trim()
              ? 'Try another box name, drawer, or component keyword.'
              : 'Create a box to group resistors, sensors, cables, or assembly kits together.'}
          </p>
          {!search.trim() && canEdit && (
            <button
              type="button"
              onClick={openCreateBoxModal}
              className="mt-4 inline-flex min-h-[39px] items-center justify-center gap-2 rounded-lg border border-[#6445d4] bg-[#6445d4] px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[#5234bd] transition-colors"
            >
              <Plus className="h-4 w-4" />
              Create first box
            </button>
          )}
        </section>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)] gap-4 items-start">
          {/* Left: Box Directory */}
          <section
            aria-label="Boxes list"
            className="rounded-[14px] border border-[#e6e7f0] bg-white p-3 shadow-[0_2px_5px_rgba(36,34,70,0.025)] space-y-1.5"
          >
            <div className="px-1.5 pb-1.5 flex items-center justify-between text-[11px] font-semibold text-[#64677f]">
              <span>All boxes</span>
              <span className="tabular-nums">{numberFormat.format(filteredBoxes.length)}</span>
            </div>
            <div className="space-y-1.5 max-h-[540px] overflow-y-auto pr-0.5">
              {filteredBoxes.map((box) => {
                const isSelected = activeBox?.id === box.id;
                const boxUnits = box.items.reduce((sum, item) => sum + item.qty, 0);
                return (
                  <button
                    key={box.id}
                    type="button"
                    onClick={() => onSelectBox(box.id)}
                    aria-pressed={isSelected}
                    className={`w-full rounded-[10px] border p-3 text-left transition-colors focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2 ${
                      isSelected
                        ? 'border-[#896be4] bg-[#f4f0ff] shadow-[0_0_0_1px_#e4d9ff]'
                        : 'border-[#eaebf3] bg-[#fafafe] hover:border-[#d5c7ff] hover:bg-[#f7f4ff]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-bold text-xs text-[#1e2035] break-words">{box.name}</span>
                      {box.code && (
                        <span className="flex-none rounded bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-[#5a40aa] border border-[#e1d6fc]">
                          {box.code}
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-[#64677f] tabular-nums">
                      <span>{formatLocation(box)}</span>
                      <span>
                        {numberFormat.format(box.items.length)} {box.items.length === 1 ? 'part' : 'parts'} ·{' '}
                        {numberFormat.format(boxUnits)} units
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Right: Active Box Details & Components */}
          {activeBox && (
            <section
              aria-labelledby="active-box-title"
              className="min-w-0 rounded-[14px] border border-[#e6e7f0] bg-white shadow-[0_2px_5px_rgba(36,34,70,0.025)] overflow-hidden"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#edecf5] px-4 sm:px-[18px] py-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 id="active-box-title" className="text-lg font-bold tracking-[-0.025em] text-[#1e2035]">
                      {activeBox.name}
                    </h2>
                    {activeBox.code && (
                      <span className="rounded-[5px] bg-[#f1ecff] px-2 py-0.5 text-[11px] font-semibold text-[#5a40aa]">
                        {activeBox.code}
                      </span>
                    )}
                    <span
                      className={`rounded-[5px] px-2 py-0.5 text-[11px] font-semibold ${
                        activeBox.drawer ? 'bg-[#e8f7f0] text-[#258665]' : 'bg-[#f3f3f8] text-[#64677f]'
                      }`}
                    >
                      {formatLocation(activeBox)}
                    </span>
                  </div>
                  {activeBox.description && (
                    <p className="mt-1 text-xs text-[#64677f] leading-relaxed">{activeBox.description}</p>
                  )}
                </div>

                {canEdit && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddItemForm((prev) => !prev);
                        setItemError('');
                      }}
                      className="inline-flex min-h-[35px] items-center justify-center gap-1.5 rounded-lg border border-[#6445d4] bg-[#6445d4] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#5234bd] transition-colors whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {showAddItemForm ? 'Hide form' : 'Add component'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setModalError('');
                        setModal({ kind: 'delete-box', box: activeBox });
                      }}
                      className="inline-flex min-h-[35px] items-center justify-center gap-1.5 rounded-lg border border-[#e6e7f0] bg-white px-3 py-1.5 text-xs font-semibold text-[#a32e3e] hover:border-[#edbdc6] hover:bg-[#fff3f5] disabled:opacity-60 transition-colors whitespace-nowrap"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete box
                    </button>
                  </div>
                )}
              </div>

              {/* Inline Add Component to Box Form */}
              {showAddItemForm && canEdit && (
                <form
                  onSubmit={handleAddItemSubmit}
                  className="border-b border-[#edecf5] bg-[#faf9ff] px-4 sm:px-[18px] py-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-[#1e2035]">Add component into {activeBox.name}</h3>
                    <span className="text-[11px] text-[#64677f] tabular-nums">
                      {activeBox.items.length} / 200 items
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <label className="flex flex-col gap-1 text-[11px] font-semibold text-[#353851]">
                      Name or value *
                      <input
                        type="text"
                        placeholder="e.g. 10 kΩ Resistor or DHT22"
                        value={itemForm.name}
                        onChange={(e) => setItemForm((prev) => ({ ...prev, name: e.target.value }))}
                        className="min-h-[36px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-1.5 text-xs font-normal text-[#1e2035] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1]"
                      />
                    </label>

                    <label className="flex flex-col gap-1 text-[11px] font-semibold text-[#353851]">
                      Part number (MPN)
                      <input
                        type="text"
                        placeholder="Optional MPN"
                        value={itemForm.mpn}
                        onChange={(e) => setItemForm((prev) => ({ ...prev, mpn: e.target.value }))}
                        className="min-h-[36px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-1.5 text-xs font-normal text-[#1e2035] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1]"
                      />
                    </label>

                    <label className="flex flex-col gap-1 text-[11px] font-semibold text-[#353851]">
                      Quantity *
                      <input
                        type="number"
                        min={1}
                        step={1}
                        required
                        value={itemForm.qty}
                        onChange={(e) => setItemForm((prev) => ({ ...prev, qty: e.target.value }))}
                        className="min-h-[36px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-1.5 text-xs font-normal text-[#1e2035] tabular-nums focus-visible:outline-[3px] focus-visible:outline-[#9d88f1]"
                      />
                    </label>

                    <label className="flex flex-col gap-1 text-[11px] font-semibold text-[#353851]">
                      Type
                      <input
                        type="text"
                        list="box-component-types"
                        placeholder="e.g. Sensor"
                        value={itemForm.type}
                        onChange={(e) => setItemForm((prev) => ({ ...prev, type: e.target.value }))}
                        className="min-h-[36px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-1.5 text-xs font-normal text-[#1e2035] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1]"
                      />
                    </label>

                    <label className="flex flex-col gap-1 text-[11px] font-semibold text-[#353851]">
                      Footprint / package
                      <input
                        type="text"
                        placeholder="e.g. 0603 or DIP-8"
                        value={itemForm.footprint}
                        onChange={(e) => setItemForm((prev) => ({ ...prev, footprint: e.target.value }))}
                        className="min-h-[36px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-1.5 text-xs font-normal text-[#1e2035] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1]"
                      />
                    </label>

                    <label className="flex flex-col gap-1 text-[11px] font-semibold text-[#353851]">
                      Notes
                      <input
                        type="text"
                        placeholder="Optional note"
                        value={itemForm.notes}
                        onChange={(e) => setItemForm((prev) => ({ ...prev, notes: e.target.value }))}
                        className="min-h-[36px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-1.5 text-xs font-normal text-[#1e2035] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1]"
                      />
                    </label>

                    <datalist id="box-component-types">
                      {COMPONENT_TYPES.map((type) => (
                        <option key={type} value={type} />
                      ))}
                    </datalist>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {itemError && (
                      <p role="alert" className="mr-auto text-xs text-[#a32e3e]">
                        {itemError}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowAddItemForm(false)}
                      className="inline-flex min-h-[35px] items-center justify-center rounded-lg border border-[#e6e7f0] bg-white px-3 py-1.5 text-xs font-semibold text-[#1e2035] hover:bg-[#f7f6fc] transition-colors"
                    >
                      Done
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex min-h-[35px] items-center justify-center gap-1.5 rounded-lg border border-[#6445d4] bg-[#6445d4] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#5234bd] disabled:opacity-60 transition-colors whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {busy ? 'Saving…' : 'Save into box'}
                    </button>
                  </div>
                </form>
              )}

              {/* Box Components Table */}
              {!activeBox.items.length ? (
                <div className="px-4 py-10 text-center">
                  <p className="text-sm font-bold text-[#1e2035]">This box is empty</p>
                  <p className="mt-1 text-xs text-[#64677f]">
                    Add components to track quantities and consume them directly from this box.
                  </p>
                  {canEdit && !showAddItemForm && (
                    <button
                      type="button"
                      onClick={() => setShowAddItemForm(true)}
                      className="mt-3.5 inline-flex min-h-[37px] items-center justify-center gap-1.5 rounded-lg border border-[#6445d4] bg-[#6445d4] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#5234bd] transition-colors"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add component
                    </button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="bg-[#f8f8fc] text-[#5d6079]">
                        <th scope="col" className="border-b border-[#edecf5] py-2.5 pl-4 sm:pl-[18px] pr-3 font-bold whitespace-nowrap">
                          Component
                        </th>
                        <th scope="col" className="border-b border-[#edecf5] px-3 py-2.5 font-bold whitespace-nowrap">
                          Type
                        </th>
                        <th scope="col" className="border-b border-[#edecf5] px-3 py-2.5 font-bold whitespace-nowrap">
                          Footprint
                        </th>
                        <th scope="col" className="border-b border-[#edecf5] px-3 py-2.5 text-right font-bold whitespace-nowrap">
                          In box
                        </th>
                        {canEdit && (
                          <th scope="col" className="border-b border-[#edecf5] pl-3 pr-4 sm:pr-[18px] py-2.5 text-right font-bold whitespace-nowrap">
                            Actions
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {activeBox.items.map((item) => {
                        const title = boxItemName(item);
                        return (
                          <tr key={item.id} className="border-b border-[#eeeef5] last:border-b-0 hover:bg-[#fafafe]/80 transition-colors">
                            <td className="py-2.5 pl-4 sm:pl-[18px] pr-3 text-[#42455f] align-middle">
                              <span className="block font-bold text-[#1e2035]">{title}</span>
                              {item.mpn && item.mpn !== title && (
                                <small className="block text-[11px] text-[#64677f]">{item.mpn}</small>
                              )}
                              {item.notes && (
                                <small className="block text-[11px] text-[#64677f]">{item.notes}</small>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-[#42455f] align-middle">{item.type || '—'}</td>
                            <td className="px-3 py-2.5 text-[#42455f] align-middle">{item.footprint || '—'}</td>
                            <td className="px-3 py-2.5 text-right font-bold text-[#1e2035] tabular-nums align-middle">
                              <span className={item.qty === 0 ? 'text-[#a32e3e]' : ''}>
                                {numberFormat.format(item.qty)}
                              </span>
                            </td>
                            {canEdit && (
                              <td className="pl-3 pr-4 sm:pr-[18px] py-2.5 align-middle">
                                <div className="flex justify-end gap-1.5">
                                  <button
                                    type="button"
                                    disabled={item.qty <= 0 || busy}
                                    onClick={() => openConsumeModal(activeBox, item)}
                                    className="inline-flex min-h-[31px] items-center justify-center gap-1 rounded-lg border border-[#e6e7f0] bg-white px-2.5 py-1 text-xs font-semibold text-[#1e2035] hover:border-[#d8d4eb] hover:bg-[#f7f6fc] disabled:border-[#eaeaf2] disabled:bg-[#f5f5f9] disabled:text-[#86879c] transition-colors whitespace-nowrap"
                                  >
                                    <MinusCircle className="h-3.5 w-3.5" />
                                    Consume
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      setModalError('');
                                      setModal({ kind: 'delete-item', box: activeBox, item });
                                    }}
                                    className="inline-flex min-h-[31px] items-center justify-center gap-1 rounded-lg border border-[#e6e7f0] bg-white px-2.5 py-1 text-xs font-semibold text-[#a32e3e] hover:border-[#edbdc6] hover:bg-[#fff3f5] disabled:opacity-60 transition-colors whitespace-nowrap"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    Delete
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Modal: Create Box */}
      <ModalShell
        isOpen={modal?.kind === 'create-box'}
        onClose={() => setModal(null)}
        backdropClassName="bg-[#17152b]/45 backdrop-blur-[2px]"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-box-title"
          className="w-full max-w-[480px] rounded-[14px] border border-[#e6e7f0] bg-white text-[#1e2035] shadow-[0_20px_90px_rgba(22,18,49,0.34)]"
        >
          <form onSubmit={handleCreateBoxSubmit} className="p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2.5">
              <h2 id="create-box-title" className="text-xl font-bold tracking-[-0.035em] text-[#1e2035]">
                Add storage box
              </h2>
              <button
                type="button"
                onClick={() => setModal(null)}
                aria-label="Close"
                className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-lg border border-[#e6e7f0] bg-white text-[#1e2035] hover:bg-[#f7f6fc] transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]">
              Box name *
              <input
                type="text"
                required
                autoFocus
                maxLength={120}
                placeholder="e.g. ESP32 Sensor Kit Box"
                value={boxForm.name}
                onChange={(e) => setBoxForm((prev) => ({ ...prev, name: e.target.value }))}
                className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1]"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]">
                Box code
                <input
                  type="text"
                  maxLength={40}
                  placeholder="e.g. BOX-01"
                  value={boxForm.code}
                  onChange={(e) => setBoxForm((prev) => ({ ...prev, code: e.target.value }))}
                  className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1]"
                />
              </label>

              <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]">
                Drawer (optional)
                <select
                  value={boxForm.drawer}
                  onChange={(e) => setBoxForm((prev) => ({ ...prev, drawer: e.target.value, slot: '' }))}
                  className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1]"
                >
                  <option value="">Unassigned</option>
                  {DRAWER_NAMES.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]">
                Place
                <select
                  disabled={!boxForm.drawer}
                  value={boxForm.slot}
                  onChange={(e) => setBoxForm((prev) => ({ ...prev, slot: e.target.value }))}
                  className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] disabled:bg-[#f6f6fb] disabled:text-[#777a91] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1]"
                >
                  <option value="">{boxForm.drawer ? 'Any place' : '—'}</option>
                  {boxForm.drawer &&
                    [1, 2, 3, 4].map((p) => (
                      <option key={p} value={String(p)}>
                        Place {p}
                      </option>
                    ))}
                </select>
              </label>
            </div>

            <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]">
              Description
              <textarea
                rows={2}
                maxLength={400}
                placeholder="Optional notes about what belongs in this box"
                value={boxForm.description}
                onChange={(e) => setBoxForm((prev) => ({ ...prev, description: e.target.value }))}
                className="rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] resize-y focus-visible:outline-[3px] focus-visible:outline-[#9d88f1]"
              />
            </label>

            {modalError && (
              <p role="alert" className="rounded-lg border border-[#f0c9d0] bg-[#fff3f5] px-3 py-2 text-xs text-[#a32e3e]">
                {modalError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setModal(null)}
                className="inline-flex min-h-[39px] items-center justify-center rounded-lg border border-[#e6e7f0] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#1e2035] hover:bg-[#f7f6fc] transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex min-h-[39px] items-center justify-center rounded-lg border border-[#6445d4] bg-[#6445d4] px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[#5234bd] disabled:opacity-60 transition-colors"
              >
                {busy ? 'Creating…' : 'Create box'}
              </button>
            </div>
          </form>
        </div>
      </ModalShell>

      {/* Modal: Consume Box Component */}
      <ModalShell
        isOpen={modal?.kind === 'consume-item'}
        onClose={() => setModal(null)}
        backdropClassName="bg-[#17152b]/45 backdrop-blur-[2px]"
      >
        {modal?.kind === 'consume-item' && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="consume-box-item-title"
            className="w-full max-w-[440px] rounded-[14px] border border-[#e6e7f0] bg-white text-[#1e2035] shadow-[0_20px_90px_rgba(22,18,49,0.34)]"
          >
            <form onSubmit={handleConsumeSubmit} className="p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2.5">
                <h2 id="consume-box-item-title" className="text-xl font-bold tracking-[-0.035em] text-[#1e2035]">
                  Consume component
                </h2>
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  aria-label="Close"
                  className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-lg border border-[#e6e7f0] bg-white text-[#1e2035] hover:bg-[#f7f6fc] transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="text-[13px] text-[#64677f] leading-relaxed">
                <strong className="text-[#1e2035]">{boxItemName(modal.item)}</strong> in{' '}
                <strong className="text-[#1e2035]">{modal.box.name}</strong> ·{' '}
                <span className="tabular-nums">{numberFormat.format(modal.item.qty)}</span> available
              </p>

              <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]">
                Quantity to consume
                <input
                  type="number"
                  min={1}
                  max={modal.item.qty}
                  step={1}
                  required
                  autoFocus
                  value={consumeQty}
                  onChange={(e) => setConsumeQty(e.target.value)}
                  className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] tabular-nums focus-visible:outline-[3px] focus-visible:outline-[#9d88f1]"
                />
              </label>

              {modalError && (
                <p role="alert" className="rounded-lg border border-[#f0c9d0] bg-[#fff3f5] px-3 py-2 text-xs text-[#a32e3e]">
                  {modalError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  className="inline-flex min-h-[39px] items-center justify-center rounded-lg border border-[#e6e7f0] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#1e2035] hover:bg-[#f7f6fc] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex min-h-[39px] items-center justify-center rounded-lg border border-[#6445d4] bg-[#6445d4] px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[#5234bd] disabled:opacity-60 transition-colors"
                >
                  {busy ? 'Saving…' : 'Consume stock'}
                </button>
              </div>
            </form>
          </div>
        )}
      </ModalShell>

      {/* Modal: Delete Component from Box */}
      <ModalShell
        isOpen={modal?.kind === 'delete-item'}
        onClose={() => setModal(null)}
        backdropClassName="bg-[#17152b]/45 backdrop-blur-[2px]"
      >
        {modal?.kind === 'delete-item' && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-box-item-title"
            className="w-full max-w-[440px] rounded-[14px] border border-[#e6e7f0] bg-white text-[#1e2035] shadow-[0_20px_90px_rgba(22,18,49,0.34)]"
          >
            <form onSubmit={handleDeleteItemConfirm} className="p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2.5">
                <h2 id="delete-box-item-title" className="text-xl font-bold tracking-[-0.035em] text-[#1e2035]">
                  Remove component
                </h2>
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  aria-label="Close"
                  className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-lg border border-[#e6e7f0] bg-white text-[#1e2035] hover:bg-[#f7f6fc] transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="text-[13px] text-[#64677f] leading-relaxed">
                Remove <strong className="text-[#1e2035]">{boxItemName(modal.item)}</strong> (
                <span className="tabular-nums">{numberFormat.format(modal.item.qty)}</span> on hand) from{' '}
                <strong className="text-[#1e2035]">{modal.box.name}</strong>? You can undo this.
              </p>

              {modalError && (
                <p role="alert" className="rounded-lg border border-[#f0c9d0] bg-[#fff3f5] px-3 py-2 text-xs text-[#a32e3e]">
                  {modalError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  autoFocus
                  className="inline-flex min-h-[39px] items-center justify-center rounded-lg border border-[#e6e7f0] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#1e2035] hover:bg-[#f7f6fc] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex min-h-[39px] items-center justify-center rounded-lg border border-[#ad3045] bg-[#ad3045] px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[#8d2436] disabled:opacity-60 transition-colors"
                >
                  {busy ? 'Removing…' : 'Delete component'}
                </button>
              </div>
            </form>
          </div>
        )}
      </ModalShell>

      {/* Modal: Delete Box */}
      <ModalShell
        isOpen={modal?.kind === 'delete-box'}
        onClose={() => setModal(null)}
        backdropClassName="bg-[#17152b]/45 backdrop-blur-[2px]"
      >
        {modal?.kind === 'delete-box' && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-box-title"
            className="w-full max-w-[440px] rounded-[14px] border border-[#e6e7f0] bg-white text-[#1e2035] shadow-[0_20px_90px_rgba(22,18,49,0.34)]"
          >
            <form onSubmit={handleDeleteBoxConfirm} className="p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2.5">
                <h2 id="delete-box-title" className="text-xl font-bold tracking-[-0.035em] text-[#1e2035]">
                  Delete box
                </h2>
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  aria-label="Close"
                  className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-lg border border-[#e6e7f0] bg-white text-[#1e2035] hover:bg-[#f7f6fc] transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="text-[13px] text-[#64677f] leading-relaxed">
                Delete <strong className="text-[#1e2035]">{modal.box.name}</strong> and its{' '}
                <span className="tabular-nums">{numberFormat.format(modal.box.items.length)}</span>{' '}
                {modal.box.items.length === 1 ? 'component' : 'components'}? You can undo this.
              </p>

              {modalError && (
                <p role="alert" className="rounded-lg border border-[#f0c9d0] bg-[#fff3f5] px-3 py-2 text-xs text-[#a32e3e]">
                  {modalError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  autoFocus
                  className="inline-flex min-h-[39px] items-center justify-center rounded-lg border border-[#e6e7f0] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#1e2035] hover:bg-[#f7f6fc] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex min-h-[39px] items-center justify-center rounded-lg border border-[#ad3045] bg-[#ad3045] px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[#8d2436] disabled:opacity-60 transition-colors"
                >
                  {busy ? 'Deleting…' : 'Delete box'}
                </button>
              </div>
            </form>
          </div>
        )}
      </ModalShell>
    </div>
  );
};
