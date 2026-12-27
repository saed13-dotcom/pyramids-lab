import React from 'react';
import { Package, Search } from 'lucide-react';
import { formatLocation, lotName, searchStock, StockLot } from '../../lib/labInventory';
import { StockDialogAction } from './StockActionModal';

interface StockListCardProps {
  title: string;
  description: string;
  stock: StockLot[];
  search: string;
  canEdit: boolean;
  onSearchChange: (value: string) => void;
  onStockAction: (action: StockDialogAction, lotId: string) => void;
  onQuickAction?: () => void;
  quickActionLabel?: string;
}

const numberFormat = new Intl.NumberFormat();

export const StockListCard: React.FC<StockListCardProps> = ({
  title,
  description,
  stock,
  search,
  canEdit,
  onSearchChange,
  onStockAction,
  onQuickAction,
  quickActionLabel,
}) => {
  const searching = Boolean(search.trim());
  const found = searchStock(stock, search);

  return (
    <section
      aria-labelledby="stock-list-title"
      className="min-w-0 rounded-[14px] border border-[#e6e7f0] bg-white shadow-[0_2px_5px_rgba(36,34,70,0.025)] overflow-hidden"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 sm:px-[18px] py-[15px]">
        <div>
          <h2 id="stock-list-title" className="text-base font-bold tracking-[-0.025em] text-[#1e2035]">
            {title}
          </h2>
          <p className="mt-0.5 text-xs text-[#64677f]">{description}</p>
        </div>

        <label className="flex items-center gap-1.5 min-w-0 w-full sm:w-[285px] rounded-lg border border-[#e6e7f0] bg-[#fcfcff] px-2.5 focus-within:outline-2 focus-within:outline-[#aa96f4] focus-within:outline-offset-1">
          <Search className="h-[15px] w-[15px] flex-none text-[#777a93]" />
          <input
            type="search"
            id="stock-search"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search components"
            aria-label="Search components"
            className="h-[35px] w-full min-w-0 flex-1 border-0 bg-transparent text-xs text-[#1e2035] placeholder:text-[#777a91] outline-none"
          />
        </label>
      </div>

      {!found.length ? (
        <div className="px-4 py-7 text-center">
          <span className="mb-2.5 inline-flex h-[39px] w-[39px] items-center justify-center rounded-[10px] bg-[#f0ebff] text-[#6b49d1]">
            {searching ? <Search className="h-[19px] w-[19px]" /> : <Package className="h-[19px] w-[19px]" />}
          </span>
          <h3 className="text-sm font-bold text-[#1e2035]">
            {searching ? 'No matching components' : 'No components yet'}
          </h3>
          <p className="mt-1 text-xs text-[#64677f]">
            {searching
              ? 'Try a different value, part number, or drawer.'
              : 'Import your workbook or add your first component.'}
          </p>
          {!searching && onQuickAction && quickActionLabel && canEdit && (
            <button
              type="button"
              onClick={onQuickAction}
              className="mt-3.5 inline-flex min-h-[39px] items-center justify-center gap-2 rounded-lg border border-[#6445d4] bg-[#6445d4] px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[#5234bd] transition-colors"
            >
              {quickActionLabel}
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="bg-[#f8f8fc] text-[#5d6079]">
                <th scope="col" className="border-y border-[#edecf5] py-2.5 pl-4 sm:pl-[18px] pr-3 font-bold whitespace-nowrap">
                  Component
                </th>
                <th scope="col" className="border-y border-[#edecf5] px-3 py-2.5 font-bold whitespace-nowrap">
                  Type
                </th>
                <th scope="col" className="border-y border-[#edecf5] px-3 py-2.5 font-bold whitespace-nowrap">
                  Footprint
                </th>
                <th scope="col" className="border-y border-[#edecf5] px-3 py-2.5 font-bold whitespace-nowrap">
                  Location
                </th>
                <th scope="col" className="border-y border-[#edecf5] px-3 py-2.5 text-right font-bold whitespace-nowrap">
                  On hand
                </th>
                {canEdit && (
                  <th scope="col" className="border-y border-[#edecf5] pl-3 pr-4 sm:pr-[18px] py-2.5 text-right font-bold whitespace-nowrap">
                    Actions
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {found.map((lot) => {
                const displayName = lotName(lot);
                return (
                  <tr key={lot.id} className="border-b border-[#eeeef5] last:border-b-0 hover:bg-[#fafafe]/80 transition-colors">
                    <td className="py-2.5 pl-4 sm:pl-[18px] pr-3 text-[#42455f] align-middle">
                      <span className="block font-bold text-[#1e2035]">{displayName}</span>
                      {lot.mpn && lot.mpn !== displayName && (
                        <small className="block text-[11px] text-[#64677f]">{lot.mpn}</small>
                      )}
                      {lot.description && (
                        <small className="block text-[11px] text-[#64677f]">{lot.description}</small>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[#42455f] align-middle">{lot.type || '—'}</td>
                    <td className="px-3 py-2.5 text-[#42455f] align-middle">{lot.footprint || '—'}</td>
                    <td className="px-3 py-2.5 align-middle">
                      <span
                        className={`inline-flex items-center rounded-[5px] px-[7px] py-[3px] text-[11px] font-semibold whitespace-nowrap ${
                          lot.drawer
                            ? 'bg-[#f1ecff] text-[#5a40aa]'
                            : 'bg-[#f3f3f8] text-[#64677f]'
                        }`}
                      >
                        {formatLocation(lot)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold text-[#1e2035] tabular-nums align-middle">
                      {numberFormat.format(lot.qty)}
                    </td>
                    {canEdit && (
                      <td className="pl-3 pr-4 sm:pr-[18px] py-2.5 align-middle">
                        <div className="flex justify-end gap-1.5">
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
                          <button
                            type="button"
                            onClick={() => onStockAction('delete', lot.id)}
                            className="inline-flex min-h-[31px] items-center justify-center rounded-lg border border-[#e6e7f0] bg-white px-2.5 py-1 text-xs font-semibold text-[#a32e3e] hover:border-[#edbdc6] hover:bg-[#fff3f5] transition-colors whitespace-nowrap"
                          >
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
  );
};
