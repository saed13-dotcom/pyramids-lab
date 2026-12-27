import React, { useEffect, useState } from 'react';
import { Archive, Box, Plus } from 'lucide-react';
import { DRAWER_ROWS, formatLocation, InventoryBox, lotName, StockLot } from '../../lib/labInventory';

interface DrawerMapPanelProps {
  selectedDrawer: string;
  occupancyMap: Record<string, Array<StockLot[]>>;
  boxes?: InventoryBox[];
  canEdit: boolean;
  onSelectDrawer: (drawerId: string) => void;
  onAddToDrawerPlace: (drawerId: string, place: number) => void;
  onStockAction: (action: 'move' | 'issue' | 'delete', lotId: string) => void;
  onOpenBox?: (boxId: string) => void;
}

const numberFormat = new Intl.NumberFormat();

export const DrawerMapPanel: React.FC<DrawerMapPanelProps> = ({
  selectedDrawer,
  occupancyMap,
  boxes = [],
  canEdit,
  onSelectDrawer,
  onAddToDrawerPlace,
  onStockAction,
  onOpenBox,
}) => {
  const [selectedPlace, setSelectedPlace] = useState<number | null>(null);

  useEffect(() => {
    setSelectedPlace(null);
  }, [selectedDrawer]);

  const slots = occupancyMap[selectedDrawer] ?? [[], [], [], []];
  const allLots = Array.from(new Map(slots.flat().map((lot) => [lot.id, lot])).values());
  const free = slots.filter((slotLots) => slotLots.length === 0).length;
  const firstFreeIndex = slots.findIndex((slotLots) => slotLots.length === 0);
  const drawerBoxes = boxes.filter((box) => box.drawer === selectedDrawer);

  const visibleLots =
    selectedPlace === null
      ? allLots
      : Array.from(new Map((slots[selectedPlace - 1] ?? []).map((lot) => [lot.id, lot])).values());

  const drawerText =
    allLots.length === 0 && drawerBoxes.length === 0
      ? 'This drawer is empty.'
      : [
          allLots.length > 0 ? `${allLots.length} component ${allLots.length === 1 ? 'lot' : 'lots'}` : '',
          drawerBoxes.length > 0 ? `${drawerBoxes.length} ${drawerBoxes.length === 1 ? 'box' : 'boxes'}` : '',
        ]
          .filter(Boolean)
          .join(' · ') + ' in this drawer.';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.77fr)_minmax(270px,1fr)] gap-4 mb-4">
      {/* Left: 10x6 Drawer Map */}
      <section
        aria-labelledby="map-title"
        className="min-w-0 rounded-[14px] border border-[#e6e7f0] bg-white shadow-[0_2px_5px_rgba(36,34,70,0.025)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-[18px] pt-[17px] pb-[13px]">
          <div>
            <h2 id="map-title" className="text-base font-bold tracking-[-0.025em] text-[#1e2035]">
              Drawer map
            </h2>
            <p className="mt-1 text-xs text-[#64677f]">10 rows × 6 columns · 4 places per drawer (multi-item)</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[10px] font-medium text-[#64677f] whitespace-nowrap" aria-label="Map legend">
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2 w-2 rounded-[2px] border border-[#d03b52] bg-[#d03b52]" />
              Out of stock
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2 w-2 rounded-[2px] border border-[#d7d8e6] bg-[#eeeef6]" />
              Free place
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2 w-2 rounded-[2px] border border-[#8667e5] bg-[#8667e5]" />
              In stock
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2 w-2 rounded-[2px] border border-[#8667e5] bg-[#f0eaff]" />
              Selected
            </span>
          </div>
        </div>

        <div
          id="drawer-map"
          className="grid grid-cols-[12px_repeat(6,minmax(0,1fr))] sm:grid-cols-[16px_repeat(6,minmax(0,1fr))] items-center gap-1 sm:gap-x-1.5 sm:gap-y-[5px] px-2.5 sm:px-[18px] pb-[17px]"
        >
          <span aria-hidden="true" />
          {[1, 2, 3, 4, 5, 6].map((column) => (
            <span
              key={`col-${column}`}
              aria-hidden="true"
              className="grid min-h-[15px] place-items-center text-[10px] font-bold text-[#777a92] tabular-nums"
            >
              {column}
            </span>
          ))}

          {Array.from(DRAWER_ROWS).map((row) => (
            <React.Fragment key={row}>
              <span
                aria-hidden="true"
                className="grid min-h-[15px] place-items-center text-[10px] font-bold text-[#777a92]"
              >
                {row}
              </span>
              {[1, 2, 3, 4, 5, 6].map((column) => {
                const id = `${row}${column}`;
                const cellSlots = occupancyMap[id] ?? [[], [], [], []];
                const count = cellSlots.filter((list) => list.length > 0).length;
                const depletedSlots = cellSlots.filter(
                  (list) => list.length > 0 && list.every((lot) => lot.qty === 0),
                ).length;
                const isSelected = id === selectedDrawer;
                const ariaLabel = `Drawer ${id}, ${count} of 4 places occupied${depletedSlots ? `, ${depletedSlots} out of stock` : ''}`;

                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={ariaLabel}
                    onClick={() => onSelectDrawer(id)}
                    className={`flex h-[33px] xl:h-[34px] min-w-0 items-center justify-center sm:justify-between gap-[3px] rounded-[6px] border px-0.5 sm:px-[7px] text-[11px] font-bold tabular-nums transition-colors focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2 ${
                      isSelected
                        ? 'border-[#a18aeb] bg-[#eee8ff] text-[#593cbb] shadow-[0_0_0_1px_#e7ddff]'
                        : 'border-[#eaebf3] bg-[#f8f8fc] text-[#555873] hover:border-[#d5c7ff] hover:bg-[#f2edff] hover:text-[#543ab1]'
                    }`}
                  >
                    <span>{id}</span>
                    <span className="grid grid-cols-2 gap-[2px] flex-none" aria-hidden="true">
                      {cellSlots.map((slotLots, slotIdx) => {
                        let dotColor = isSelected ? 'bg-[#d9cdf5]' : 'bg-[#e4e4ef]';
                        if (slotLots.length > 0) {
                          dotColor = slotLots.every((lot) => lot.qty === 0) ? 'bg-[#d03b52]' : 'bg-[#896be4]';
                        }
                        return <i key={slotIdx} className={`h-[4px] w-[4px] sm:h-[5px] sm:w-[5px] rounded-[1px] ${dotColor}`} />;
                      })}
                    </span>
                  </button>
                );
              })}
            </React.Fragment>
          ))}
        </div>
      </section>

      {/* Right: Selected Drawer Details */}
      <section
        aria-labelledby="drawer-title"
        className="min-w-0 rounded-[14px] border border-[#e6e7f0] bg-white p-[18px] shadow-[0_2px_5px_rgba(36,34,70,0.025)]"
      >
        <div className="flex items-center gap-[11px]">
          <span className="inline-flex h-[39px] w-[39px] flex-none items-center justify-center rounded-[10px] bg-[#f0ebff] text-[#6b49d1]">
            <Archive className="h-[19px] w-[19px]" />
          </span>
          <div>
            <h2 id="drawer-title" className="text-[17px] font-bold tracking-[-0.025em] text-[#1e2035]">
              Drawer {selectedDrawer}
            </h2>
            <p className="mt-0.5 text-xs text-[#64677f]">{drawerText}</p>
          </div>
        </div>

        <p className="mt-3.5 mb-2 text-[11px] font-semibold text-[#60637b] tabular-nums">
          {free} of 4 places empty · click a place to filter or + to add
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2">
          {slots.map((slotLots, index) => {
            const placeNumber = index + 1;
            const hasLots = slotLots.length > 0;
            const allDepleted = hasLots && slotLots.every((lot) => lot.qty === 0);
            const anyDepleted = hasLots && slotLots.some((lot) => lot.qty === 0);
            const isPlaceSelected = selectedPlace === placeNumber;
            const primaryName = hasLots ? lotName(slotLots[0]) : 'Free';
            const headline =
              slotLots.length > 1 ? `${primaryName} +${slotLots.length - 1}` : primaryName;

            return (
              <div
                key={placeNumber}
                className={`relative flex min-h-[72px] min-w-0 flex-col justify-between gap-1 rounded-lg px-2.5 py-2 transition-colors ${
                  allDepleted
                    ? 'border border-[#e5a0ad] bg-[#ffe3e8] text-[#852435]'
                    : hasLots
                      ? 'border border-[#e1d6fc] bg-[#f8f4ff] text-[#5d45a6]'
                      : 'border border-dashed border-[#dcddeb] bg-[#fafafe] text-[#74778f]'
                } ${isPlaceSelected ? 'ring-2 ring-[#6445d4] ring-offset-1' : ''}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (hasLots) {
                        setSelectedPlace((prev) => (prev === placeNumber ? null : placeNumber));
                      } else if (canEdit) {
                        onAddToDrawerPlace(selectedDrawer, placeNumber);
                      }
                    }}
                    disabled={!hasLots && !canEdit}
                    aria-label={
                      hasLots
                        ? `Filter Place ${placeNumber}, ${slotLots.length} ${slotLots.length === 1 ? 'component' : 'components'}`
                        : `Add component to Place ${placeNumber}`
                    }
                    className="text-left text-[10px] font-semibold hover:underline focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2"
                  >
                    Place {placeNumber}
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => onAddToDrawerPlace(selectedDrawer, placeNumber)}
                      title={`Add component to ${selectedDrawer} · Place ${placeNumber}`}
                      aria-label={`Add component to ${selectedDrawer} Place ${placeNumber}`}
                      className="inline-flex h-5 items-center gap-0.5 rounded border border-[#ddd4fb] bg-white/90 px-1.5 text-[10px] font-semibold text-[#543ab1] hover:bg-white transition-colors whitespace-nowrap"
                    >
                      <Plus className="h-2.5 w-2.5" />
                      Add
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (hasLots) {
                      setSelectedPlace((prev) => (prev === placeNumber ? null : placeNumber));
                    } else if (canEdit) {
                      onAddToDrawerPlace(selectedDrawer, placeNumber);
                    }
                  }}
                  disabled={!hasLots && !canEdit}
                  className="w-full text-left focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2"
                >
                  <span className="block w-full truncate text-xs font-bold">{headline}</span>
                  {hasLots && (
                    <span className="block text-[10px] font-medium tabular-nums opacity-85">
                      {slotLots.length === 1
                        ? allDepleted
                          ? 'Out of stock'
                          : `${numberFormat.format(slotLots[0].qty)} on hand`
                        : `${slotLots.length} components${anyDepleted ? ' · low/0' : ''}`}
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </div>

        {selectedPlace !== null && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-lg bg-[#f6f4ff] px-2.5 py-1.5 text-[11px] font-semibold text-[#543ab1]">
            <span>Showing Place {selectedPlace}</span>
            <button
              type="button"
              onClick={() => setSelectedPlace(null)}
              className="text-xs font-bold text-[#6445d4] hover:underline whitespace-nowrap"
            >
              Show all places
            </button>
          </div>
        )}

        {visibleLots.length > 0 && (
          <div className="mt-3 grid max-h-[280px] gap-2 overflow-y-auto pr-0.5">
            {visibleLots.map((lot) => (
              <div
                key={lot.id}
                className="flex items-center justify-between gap-2 border-t border-[#e6e7f0] pt-2 text-xs"
              >
                <div className="min-w-0 break-words">
                  <strong className="font-bold text-[#1e2035]">{lotName(lot)}</strong>
                  <p className="text-[11px] text-[#64677f] tabular-nums">
                    {formatLocation(lot)} · {numberFormat.format(lot.qty)} on hand
                    {lot.footprint ? ` · ${lot.footprint}` : ''}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex flex-none gap-1.5">
                    <button
                      type="button"
                      onClick={() => onStockAction('move', lot.id)}
                      className="inline-flex min-h-[31px] items-center justify-center rounded-lg border border-[#e6e7f0] bg-white px-2.5 py-1 text-xs font-semibold text-[#1e2035] hover:border-[#d8d4eb] hover:bg-[#f7f6fc] transition-colors whitespace-nowrap"
                    >
                      {lot.drawer ? 'Move' : 'Assign'}
                    </button>
                    <button
                      type="button"
                      disabled={lot.qty <= 0}
                      onClick={() => onStockAction('issue', lot.id)}
                      className="inline-flex min-h-[31px] items-center justify-center rounded-lg border border-[#e6e7f0] bg-white px-2.5 py-1 text-xs font-semibold text-[#1e2035] hover:border-[#d8d4eb] hover:bg-[#f7f6fc] disabled:border-[#eaeaf2] disabled:bg-[#f5f5f9] disabled:text-[#86879c] transition-colors whitespace-nowrap"
                    >
                      Use stock
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {drawerBoxes.length > 0 && (
          <div className="mt-3 border-t border-[#e6e7f0] pt-2.5 space-y-1.5">
            <p className="text-[11px] font-semibold text-[#60637b]">Storage boxes in {selectedDrawer}</p>
            {drawerBoxes.map((box) => (
              <div
                key={box.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-[#e6e7f0] bg-[#fafafe] px-2.5 py-1.5 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Box className="h-3.5 w-3.5 flex-none text-[#6445d4]" />
                  <div className="min-w-0">
                    <strong className="block truncate font-bold text-[#1e2035]">{box.name}</strong>
                    <span className="block text-[11px] text-[#64677f] tabular-nums">
                      {formatLocation(box)} · {box.items.length} {box.items.length === 1 ? 'component' : 'components'}
                    </span>
                  </div>
                </div>
                {onOpenBox && (
                  <button
                    type="button"
                    onClick={() => onOpenBox(box.id)}
                    className="inline-flex min-h-[28px] items-center justify-center rounded-md border border-[#e6e7f0] bg-white px-2 py-1 text-[11px] font-semibold text-[#4d3e82] hover:bg-[#f0eaff] transition-colors whitespace-nowrap"
                  >
                    Open box
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {canEdit && (
          <button
            type="button"
            onClick={() =>
              onAddToDrawerPlace(
                selectedDrawer,
                selectedPlace ?? (firstFreeIndex >= 0 ? firstFreeIndex + 1 : 1),
              )
            }
            className="mt-3.5 inline-flex min-h-[39px] w-full items-center justify-center gap-2 rounded-lg border border-[#e6e7f0] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#1e2035] hover:border-[#d8d4eb] hover:bg-[#f7f6fc] transition-colors whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Add component to {selectedPlace ? `${selectedDrawer} · Place ${selectedPlace}` : selectedDrawer}
          </button>
        )}
      </section>
    </div>
  );
};
