import React, { useMemo } from 'react';
import { DRAWER_NAMES, occupancy, StockLot } from '../../lib/labInventory';

export interface LocationValue {
  drawer: string; // '' | 'auto' | 'A1'..'J6'
  slot: string; // '' | '1'..'4'
  span: number; // 1..4
}

interface LocationFieldsProps {
  idPrefix: string;
  stock: StockLot[];
  value: LocationValue;
  onChange: (next: LocationValue) => void;
  canAuto?: boolean;
  excludedId?: string;
}

export const LocationFields: React.FC<LocationFieldsProps> = ({
  idPrefix,
  stock,
  value,
  onChange,
  canAuto = false,
  excludedId,
}) => {
  const drawers = useMemo(() => occupancy(stock, excludedId), [stock, excludedId]);

  const specified = Boolean(value.drawer && value.drawer !== 'auto');
  const maxSlot = 5 - value.span;
  const effectiveSlot = Number(value.slot) > maxSlot ? '' : value.slot;

  const slotCounts = useMemo(() => {
    if (!specified) return [0, 0, 0, 0];
    return (drawers[value.drawer] ?? [[], [], [], []]).map((lots) => lots.length);
  }, [specified, drawers, value.drawer]);

  const helperText = useMemo(() => {
    if (!value.drawer) return 'Assign a drawer later from Find & use.';
    if (!specified) return 'Use an existing matching location or the first drawer with enough room.';
    const occupiedSummary = slotCounts
      .map((count, idx) => (count > 0 ? `Place ${idx + 1} (${count})` : null))
      .filter(Boolean);
    return occupiedSummary.length
      ? `${value.drawer} existing items: ${occupiedSummary.join(', ')}. Multiple components can share the same place.`
      : `All four places in ${value.drawer} are free.`;
  }, [value.drawer, specified, slotCounts]);

  const handleSpanChange = (nextSpan: number) => {
    const nextMaxSlot = 5 - nextSpan;
    const nextSlot = Number(value.slot) > nextMaxSlot ? '' : value.slot;
    onChange({ ...value, span: nextSpan, slot: nextSlot });
  };

  const handleDrawerChange = (nextDrawer: string) => {
    onChange({ ...value, drawer: nextDrawer, slot: '' });
  };

  return (
    <div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor={`${idPrefix}-span`}>
          Places needed
          <select
            id={`${idPrefix}-span`}
            value={value.span}
            onChange={(e) => handleSpanChange(Number(e.target.value))}
            className="w-full min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2"
          >
            {[1, 2, 3, 4].map((size) => (
              <option key={size} value={size}>
                {size} {size === 1 ? 'place' : 'places'}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor={`${idPrefix}-drawer`}>
          Drawer
          <select
            id={`${idPrefix}-drawer`}
            value={value.drawer}
            onChange={(e) => handleDrawerChange(e.target.value)}
            className="w-full min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2"
          >
            {canAuto && <option value="auto">Auto-assign a drawer</option>}
            <option value="">Unassigned</option>
            {DRAWER_NAMES.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor={`${idPrefix}-slot`}>
          Starting place
          <select
            id={`${idPrefix}-slot`}
            disabled={!specified}
            value={effectiveSlot}
            onChange={(e) => onChange({ ...value, slot: e.target.value })}
            className="w-full min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] disabled:bg-[#f6f6fb] disabled:text-[#777a91] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2"
          >
            <option value="">{specified ? 'First open (or least used)' : '—'}</option>
            {specified &&
              Array.from({ length: maxSlot }, (_, idx) => {
                const count = slotCounts[idx] ?? 0;
                return (
                  <option key={idx + 1} value={String(idx + 1)}>
                    Place {idx + 1}
                    {count > 0 ? ` (${count} ${count === 1 ? 'item' : 'items'})` : ''}
                  </option>
                );
              })}
          </select>
        </label>
      </div>
      <p className="mt-2.5 text-xs text-[#64677f] leading-relaxed">{helperText}</p>
    </div>
  );
};
