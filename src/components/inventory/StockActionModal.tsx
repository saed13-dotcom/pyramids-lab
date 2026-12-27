import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import ModalShell from '../ui/ModalShell';
import { formatLocation, lotName, StockLot } from '../../lib/labInventory';
import { LocationFields, LocationValue } from './LocationFields';

export type StockDialogAction = 'move' | 'issue' | 'delete';

interface StockActionModalProps {
  action: StockDialogAction | null;
  lot: StockLot | null;
  stock: StockLot[];
  busy: boolean;
  onClose: () => void;
  onMove: (lotId: string, destination: { drawer: string; slot: number | null; span: number }) => Promise<void>;
  onIssue: (lotId: string, qty: number) => Promise<void>;
  onDelete: (lot: StockLot) => Promise<void>;
}

const numberFormatter = new Intl.NumberFormat();

export const StockActionModal: React.FC<StockActionModalProps> = ({
  action,
  lot,
  stock,
  busy,
  onClose,
  onMove,
  onIssue,
  onDelete,
}) => {
  const [issueQty, setIssueQty] = useState('1');
  const [location, setLocation] = useState<LocationValue>({ drawer: '', slot: '', span: 1 });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!lot || !action) return;
    setError('');
    setSubmitting(false);
    setIssueQty('1');
    setLocation({
      drawer: lot.drawer || '',
      slot: lot.slot ? String(lot.slot) : '',
      span: lot.span || 1,
    });
  }, [lot, action]);

  const isOpen = Boolean(action && lot);
  if (!isOpen || !lot || !action) return null;

  const isIssue = action === 'issue';
  const isDelete = action === 'delete';
  const displayName = lotName(lot);
  const partNumber = isDelete && lot.mpn && lot.mpn !== displayName ? ` · ${lot.mpn}` : '';
  const title = isDelete
    ? 'Delete component'
    : isIssue
      ? 'Use stock'
      : lot.drawer
        ? 'Move component'
        : 'Assign component';
  const submitText = isDelete ? 'Delete component' : isIssue ? 'Deduct stock' : 'Save location';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || busy) return;
    setError('');
    setSubmitting(true);
    try {
      if (isDelete) {
        await onDelete(lot);
      } else if (isIssue) {
        await onIssue(lot.id, Number(issueQty));
      } else {
        await onMove(lot.id, {
          drawer: location.drawer,
          slot: location.slot ? Number(location.slot) : null,
          span: location.span,
        });
      }
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Unable to save inventory change.');
      setSubmitting(false);
    }
  };

  return (
    <ModalShell isOpen={isOpen} onClose={onClose} backdropClassName="bg-[#17152b]/45 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="stock-dialog-title"
        className="w-full max-w-[480px] rounded-[14px] border border-[#e6e7f0] bg-white text-[#1e2035] shadow-[0_20px_90px_rgba(22,18,49,0.34)]"
      >
        <form onSubmit={handleSubmit} className="p-5">
          <div className="mb-2 flex items-center justify-between gap-2.5">
            <h2 id="stock-dialog-title" className="text-xl font-bold tracking-[-0.035em] text-[#1e2035]">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-lg border border-[#e6e7f0] bg-white text-[#1e2035] hover:bg-[#f7f6fc] hover:border-[#d8d4eb] transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <p className="mb-3 text-[13px] text-[#64677f] leading-relaxed">
            <strong className="text-[#1e2035]">{displayName}</strong>
            {partNumber} · {formatLocation(lot)} ·{' '}
            <span className="tabular-nums">{numberFormatter.format(lot.qty)}</span> on hand
          </p>

          {isDelete ? (
            <p className="mb-3 text-[13px] text-[#64677f] leading-relaxed">
              This removes the selected lot and its quantity from inventory.
              {lot.drawer ? ' Its drawer places will be freed.' : ''} You can undo this.
            </p>
          ) : isIssue ? (
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#353851]" htmlFor="issue-qty">
              Quantity to use
              <input
                id="issue-qty"
                type="number"
                min={1}
                max={lot.qty}
                step={1}
                required
                autoFocus
                value={issueQty}
                onChange={(e) => setIssueQty(e.target.value)}
                className="w-full min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] tabular-nums focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2"
              />
            </label>
          ) : (
            <LocationFields
              idPrefix="move"
              stock={stock}
              value={location}
              onChange={setLocation}
              canAuto={false}
              excludedId={lot.id}
            />
          )}

          {error && (
            <p
              role="alert"
              className="mt-2.5 rounded-lg border border-[#f0c9d0] bg-[#fff3f5] px-3 py-2.5 text-xs leading-relaxed text-[#a32e3e]"
            >
              {error}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              autoFocus={isDelete}
              className="inline-flex min-h-[39px] items-center justify-center rounded-lg border border-[#e6e7f0] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#1e2035] hover:bg-[#f7f6fc] hover:border-[#d8d4eb] transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || busy}
              className={
                isDelete
                  ? 'inline-flex min-h-[39px] items-center justify-center rounded-lg border border-[#ad3045] bg-[#ad3045] px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[#8d2436] hover:border-[#8d2436] disabled:opacity-60 transition-colors'
                  : 'inline-flex min-h-[39px] items-center justify-center rounded-lg border border-[#6445d4] bg-[#6445d4] px-3.5 py-2 text-[13px] font-semibold text-white shadow-[0_2px_4px_rgba(76,49,168,0.13)] hover:bg-[#5234bd] hover:border-[#5234bd] disabled:opacity-60 transition-colors'
              }
            >
              {submitting ? 'Saving…' : submitText}
            </button>
          </div>
        </form>
      </div>
    </ModalShell>
  );
};
