import React, { useMemo, useRef, useState } from 'react';
import { Check, Download, Upload } from 'lucide-react';
import {
  addStock,
  AssemblyPlan,
  BomRow,
  formatLocation,
  lotName,
  ParsedReceiptRow,
  parseTable,
  planAssembly,
  SpreadsheetMode,
  StockLot,
} from '../../lib/labInventory';
import { downloadBlob, readSpreadsheet, SheetData } from '../../lib/labSheets';

export type UploadRoute = 'bill' | 'assembly' | 'import';

interface UploadSettings {
  mode: SpreadsheetMode;
  title: string;
  description: string;
  cardTitle: string;
  guide: string;
  action: string;
}

const UPLOAD_CONFIG: Record<UploadRoute, UploadSettings> = {
  bill: {
    mode: 'bill',
    title: 'Add bill',
    description: 'Receive components from a supplier bill or purchase sheet.',
    cardTitle: 'Supplier bill',
    guide: 'Include quantity and a part number, or quantity with the component type, value, and footprint.',
    action: 'Add to inventory',
  },
  import: {
    mode: 'inventory',
    title: 'Import inventory',
    description: 'Start with your existing Component_Sheet.xlsx workbook.',
    cardTitle: 'Inventory workbook',
    guide: 'Include quantity and a part number, or quantity with type, value, and footprint. Location columns are optional.',
    action: 'Import inventory',
  },
  assembly: {
    mode: 'bom',
    title: 'Assemble boards',
    description: 'Multiply a bill of materials by the number of boards, then download an Excel pick sheet.',
    cardTitle: 'Bill of materials',
    guide: 'Include a part number, or value and footprint, and a per-board quantity or reference designators.',
    action: 'Deduct stock & download',
  },
};

export interface UploadRouteState {
  sheets: Array<
    SheetData & {
      parsed: {
        rows: Array<BomRow | ParsedReceiptRow>;
        errors: string[];
        headerRow: number | null;
      };
    }
  >;
  index: number;
  name: string;
  loading: boolean;
  error: string;
  autoPlace: boolean;
  boardCount: string;
}

export const createInitialUploadState = (): UploadRouteState => ({
  sheets: [],
  index: 0,
  name: '',
  loading: false,
  error: '',
  autoPlace: true,
  boardCount: '1',
});

interface SpreadsheetWorkflowViewProps {
  route: UploadRoute;
  stock: StockLot[];
  busy: boolean;
  canEdit: boolean;
  fileState: UploadRouteState;
  lastAssembly: { boards: string; blob: Blob } | null;
  onUpdateState: (updater: (prev: UploadRouteState) => UploadRouteState) => void;
  onCommitReceipt: (route: 'bill' | 'import', rows: ParsedReceiptRow[], autoPlace: boolean) => Promise<void>;
  onCommitAssembly: (rows: BomRow[], boardCount: string) => Promise<void>;
}

const numberFormat = new Intl.NumberFormat();

export const SpreadsheetWorkflowView: React.FC<SpreadsheetWorkflowViewProps> = ({
  route,
  stock,
  busy,
  canEdit,
  fileState,
  lastAssembly,
  onUpdateState,
  onCommitReceipt,
  onCommitAssembly,
}) => {
  const settings = UPLOAD_CONFIG[route];
  const assembly = route === 'assembly';
  const [dragging, setDragging] = useState(false);
  const [commitError, setCommitError] = useState('');
  const ticketRef = useRef(0);

  const loadFile = async (selectedFile: File) => {
    const ticket = ++ticketRef.current;
    setCommitError('');
    onUpdateState((prev) => ({
      ...prev,
      name: selectedFile.name,
      loading: true,
      sheets: [],
      error: '',
    }));

    try {
      const sheets = await readSpreadsheet(selectedFile);
      if (!sheets.length) throw new Error('This workbook has no worksheets.');
      if (ticketRef.current !== ticket) return;

      const parsedSheets = sheets.map((sheet) => ({
        ...sheet,
        parsed:
          settings.mode === 'bom'
            ? parseTable(sheet.rows, 'bom')
            : parseTable(sheet.rows, settings.mode),
      }));

      const score = (sheet: (typeof parsedSheets)[number]) =>
        sheet.parsed.headerRow ? 1 + sheet.parsed.rows.length : 0;

      const bestIndex = parsedSheets.reduce(
        (best, sheet, idx) => (score(sheet) > score(parsedSheets[best]) ? idx : best),
        0,
      );

      onUpdateState((prev) => ({
        ...prev,
        loading: false,
        sheets: parsedSheets,
        index: bestIndex,
      }));
    } catch (error: any) {
      if (ticketRef.current !== ticket) return;
      onUpdateState((prev) => ({
        ...prev,
        loading: false,
        error: error?.message || 'Unable to read workbook.',
      }));
    }
  };

  const activeSheet = fileState.sheets[fileState.index];

  const previewAnalysis = useMemo(() => {
    if (!activeSheet) return null;
    const { rows, errors } = activeSheet.parsed;
    let messages = [...errors];
    let plan: AssemblyPlan | null = null;

    if (!errors.length) {
      if (assembly) {
        try {
          plan = planAssembly(stock, rows as BomRow[], fileState.boardCount);
        } catch (err: any) {
          messages = [err?.message || 'Unable to plan board assembly.'];
        }
      } else {
        try {
          const receiptRows = (rows as ParsedReceiptRow[]).map((row) => ({
            ...row,
            autoPlace: route === 'bill' && fileState.autoPlace && !row.drawer,
          }));
          addStock(route === 'import' ? [] : stock, receiptRows, { mode: settings.mode });
        } catch (err: any) {
          messages = [err?.message || 'Unable to validate spreadsheet rows.'];
        }
      }
    }

    const ready = Boolean(rows.length && !messages.length && (!assembly || plan?.ready));
    const blocked = assembly && Boolean(plan && !plan.ready);

    return { rows, messages, plan, ready, blocked };
  }, [activeSheet, assembly, stock, fileState.boardCount, fileState.autoPlace, route, settings.mode]);

  const handleCommit = async () => {
    if (!activeSheet || !previewAnalysis?.ready || busy || !canEdit) return;
    setCommitError('');
    try {
      if (route === 'assembly') {
        await onCommitAssembly(activeSheet.parsed.rows as BomRow[], fileState.boardCount);
      } else {
        await onCommitReceipt(route, activeSheet.parsed.rows as ParsedReceiptRow[], fileState.autoPlace);
      }
    } catch (err: any) {
      setCommitError(err?.message || 'Failed to save spreadsheet changes.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[clamp(24px,3vw,34px)] font-extrabold tracking-[-0.04em] leading-tight text-[#1e2035]">
            {settings.title}
          </h1>
          <p className="mt-1.5 text-sm text-[#64677f] leading-relaxed">{settings.description}</p>
        </div>
      </div>

      <div className="max-w-[950px] grid gap-4">
        <section
          className="rounded-[14px] border border-[#e6e7f0] bg-white p-4 sm:p-5 shadow-[0_2px_5px_rgba(36,34,70,0.025)]"
          aria-labelledby="upload-title"
        >
          <h2 id="upload-title" className="text-base font-bold tracking-[-0.02em] text-[#1e2035]">
            {settings.cardTitle}
          </h2>
          <p className="mt-1.5 mb-3.5 text-[13px] text-[#64677f] leading-relaxed">{settings.guide}</p>

          <label
            htmlFor="source-file"
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (e.dataTransfer.files.length) {
                void loadFile(e.dataTransfer.files[0]);
              }
            }}
            className={`relative grid justify-items-center gap-1.5 rounded-[11px] border border-dashed px-4 py-5 text-center cursor-pointer transition-colors ${
              dragging
                ? 'border-[#9071de] bg-[#f4efff]'
                : 'border-[#cfc1f8] bg-[#f9f8ff] hover:border-[#9071de] hover:bg-[#f4efff]'
            }`}
          >
            <span className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg bg-[#f0ebff] text-[#6b49d1]">
              <Upload className="h-[18px] w-[18px]" />
            </span>
            <strong className="mt-0.5 text-sm font-bold text-[#5238a7] break-all">
              {fileState.loading
                ? 'Reading workbook…'
                : fileState.name || 'Choose a file or drag it here'}
            </strong>
            <small className="text-[11px] text-[#64677f]">
              {fileState.name && !fileState.loading
                ? 'Choose a different file'
                : 'Excel (.xlsx), CSV, or TSV'}
            </small>
            <input
              type="file"
              id="source-file"
              accept=".xlsx,.csv,.tsv"
              aria-label={`${settings.title} file`}
              className="sr-only"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void loadFile(e.target.files[0]);
                  e.target.value = '';
                }
              }}
            />
          </label>

          {fileState.error && (
            <p
              role="alert"
              className="mt-3 rounded-lg border border-[#f0c9d0] bg-[#fff3f5] px-3 py-2.5 text-xs leading-relaxed text-[#a32e3e]"
            >
              {fileState.error}
            </p>
          )}

          {(assembly || fileState.sheets.length > 0) && (
            <div className="mt-3.5 flex flex-wrap items-end gap-4">
              {fileState.sheets.length > 0 && (
                <label
                  htmlFor="sheet-name"
                  className="flex min-w-[220px] flex-col gap-1.5 text-xs font-semibold text-[#353851]"
                >
                  Worksheet
                  <select
                    id="sheet-name"
                    value={fileState.index}
                    onChange={(e) =>
                      onUpdateState((prev) => ({ ...prev, index: Number(e.target.value) }))
                    }
                    className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2"
                  >
                    {fileState.sheets.map((sheet, idx) => (
                      <option key={`${sheet.name}-${idx}`} value={idx}>
                        {sheet.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {assembly && (
                <label
                  htmlFor="board-count"
                  className="flex min-w-[180px] flex-col gap-1.5 text-xs font-semibold text-[#353851]"
                >
                  Number of boards
                  <input
                    id="board-count"
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={fileState.boardCount}
                    onChange={(e) =>
                      onUpdateState((prev) => ({ ...prev, boardCount: e.target.value }))
                    }
                    className="min-h-[39px] rounded-[7px] border border-[#dddfea] bg-white px-2.5 py-2 text-sm font-normal text-[#1e2035] tabular-nums focus-visible:outline-[3px] focus-visible:outline-[#9d88f1] focus-visible:outline-offset-2"
                  />
                </label>
              )}

              {route === 'bill' && fileState.sheets.length > 0 && (
                <label className="flex items-center gap-2 py-2 text-xs font-semibold text-[#34374f] cursor-pointer select-none">
                  <input
                    id="auto-place"
                    type="checkbox"
                    checked={fileState.autoPlace}
                    onChange={(e) =>
                      onUpdateState((prev) => ({ ...prev, autoPlace: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[#6445d4]"
                  />
                  Auto-assign drawer space
                </label>
              )}
            </div>
          )}
        </section>

        {activeSheet && previewAnalysis && (
          <div className="grid gap-3">
            {route === 'import' && stock.length > 0 && (
              <p className="rounded-lg border border-[#e6defb] bg-[#f7f3ff] px-3 py-2.5 text-xs leading-relaxed text-[#4d3d7b]">
                Importing this workbook will replace the current inventory. You can undo the import.
              </p>
            )}

            {previewAnalysis.messages.length > 0 && (
              <div
                role="alert"
                className="rounded-lg border border-[#f0c9d0] bg-[#fff3f5] px-3 py-2.5 text-xs leading-relaxed text-[#a32e3e]"
              >
                <strong>
                  {previewAnalysis.messages.length === 1
                    ? 'Check the spreadsheet'
                    : `Check ${numberFormat.format(previewAnalysis.messages.length)} spreadsheet issues`}
                </strong>
                <ul className="mt-1 list-disc pl-5 space-y-0.5">
                  {previewAnalysis.messages.slice(0, 20).map((msg, idx) => (
                    <li key={idx}>{msg}</li>
                  ))}
                  {previewAnalysis.messages.length > 20 && (
                    <li>More issues follow. Correct the rows listed, then upload the file again.</li>
                  )}
                </ul>
              </div>
            )}

            {previewAnalysis.blocked && (
              <p
                role="alert"
                className="rounded-lg border border-[#f0c9d0] bg-[#fff3f5] px-3 py-2.5 text-xs leading-relaxed text-[#a32e3e]"
              >
                Resolve the missing quantities or locations before deducting stock.
              </p>
            )}

            {previewAnalysis.rows.length > 0 && (
              <section
                className="min-w-0 rounded-[14px] border border-[#e6e7f0] bg-white shadow-[0_2px_5px_rgba(36,34,70,0.025)] overflow-hidden"
                aria-labelledby="preview-title"
              >
                <div className="flex items-start justify-between gap-3 px-4 py-4 sm:px-5">
                  <div>
                    <h2 id="preview-title" className="text-base font-bold tracking-[-0.02em] text-[#1e2035]">
                      {assembly ? 'Pick plan' : 'Import preview'}
                    </h2>
                    <p className="mt-1 text-xs text-[#64677f]">
                      {numberFormat.format(previewAnalysis.rows.length)}{' '}
                      {previewAnalysis.rows.length === 1 ? 'row' : 'rows'} · {activeSheet.name}
                    </p>
                  </div>
                  {assembly && previewAnalysis.plan && (
                    <span className="text-xs text-[#64677f] tabular-nums whitespace-nowrap">
                      <strong className="text-[#1e2035]">
                        {numberFormat.format(
                          previewAnalysis.plan.rows.reduce((sum, line) => sum + line.required, 0),
                        )}
                      </strong>{' '}
                      units needed
                    </span>
                  )}
                </div>

                {assembly && previewAnalysis.plan ? (
                  <div className="max-h-[420px] overflow-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="sticky top-0 z-10 bg-[#f8f8fc] text-[#5d6079]">
                          <th scope="col" className="border-y border-[#edecf5] py-2.5 pl-4 pr-3 font-bold whitespace-nowrap">
                            Component
                          </th>
                          <th scope="col" className="border-y border-[#edecf5] px-3 py-2.5 font-bold whitespace-nowrap">
                            References
                          </th>
                          <th scope="col" className="border-y border-[#edecf5] px-3 py-2.5 text-right font-bold whitespace-nowrap">
                            Per board
                          </th>
                          <th scope="col" className="border-y border-[#edecf5] px-3 py-2.5 text-right font-bold whitespace-nowrap">
                            Needed
                          </th>
                          <th scope="col" className="border-y border-[#edecf5] pl-3 pr-4 py-2.5 font-bold whitespace-nowrap">
                            Pick locations
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {previewAnalysis.plan.rows.map((line, idx) => (
                          <tr key={`${line.sourceRow}-${idx}`} className="border-b border-[#eeeef5] last:border-b-0">
                            <td className="py-2.5 pl-4 pr-3 text-[#42455f] align-middle">
                              <span className="block font-bold text-[#1e2035]">{lotName(line)}</span>
                              {line.mpn && line.mpn !== lotName(line) && (
                                <small className="block text-[11px] text-[#64677f]">{line.mpn}</small>
                              )}
                              {(line.type || line.footprint) && (
                                <small className="block text-[11px] text-[#64677f]">
                                  {line.type}
                                  {line.type && line.footprint ? ' · ' : ''}
                                  {line.footprint}
                                </small>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-[#42455f] align-middle break-words">
                              {line.reference || `Row ${line.sourceRow}`}
                            </td>
                            <td className="px-3 py-2.5 text-right text-[#42455f] tabular-nums align-middle">
                              {numberFormat.format(line.perBoard)}
                            </td>
                            <td className="px-3 py-2.5 text-right text-[#42455f] tabular-nums align-middle font-semibold">
                              {numberFormat.format(line.required)}
                            </td>
                            <td className="pl-3 pr-4 py-2.5 text-[#42455f] align-middle">
                              {line.allocations.map((allocation, allocIdx) => (
                                <div key={`${allocation.lotId}-${allocIdx}`} className="flex items-center gap-1.5 py-0.5">
                                  <span className="inline-flex items-center rounded-[5px] bg-[#f1ecff] px-1.5 py-0.5 text-[11px] font-semibold text-[#5a40aa] whitespace-nowrap">
                                    {formatLocation(allocation)}
                                  </span>
                                  <span className="tabular-nums whitespace-nowrap">
                                    × {numberFormat.format(allocation.qty)}
                                  </span>
                                </div>
                              ))}
                              {line.error && (
                                <small className="mt-0.5 block text-[11px] text-[#a32e3e]">{line.error}</small>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="max-h-[420px] overflow-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="sticky top-0 z-10 bg-[#f8f8fc] text-[#5d6079]">
                          <th scope="col" className="border-y border-[#edecf5] py-2.5 pl-4 pr-3 font-bold whitespace-nowrap">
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
                          <th scope="col" className="border-y border-[#edecf5] pl-3 pr-4 py-2.5 text-right font-bold whitespace-nowrap">
                            Quantity
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {(previewAnalysis.rows as ParsedReceiptRow[]).map((row, idx) => (
                          <tr key={`${row.sourceRow}-${idx}`} className="border-b border-[#eeeef5] last:border-b-0">
                            <td className="py-2.5 pl-4 pr-3 text-[#42455f] align-middle">
                              <span className="block font-bold text-[#1e2035]">{lotName(row)}</span>
                              {row.mpn && row.mpn !== lotName(row) && (
                                <small className="block text-[11px] text-[#64677f]">{row.mpn}</small>
                              )}
                              <small className="block text-[11px] text-[#64677f]">Row {row.sourceRow}</small>
                            </td>
                            <td className="px-3 py-2.5 text-[#42455f] align-middle">{row.type || '—'}</td>
                            <td className="px-3 py-2.5 text-[#42455f] align-middle">{row.footprint || '—'}</td>
                            <td className="px-3 py-2.5 text-[#42455f] align-middle">
                              {row.drawer ? (
                                <span className="inline-flex items-center gap-1">
                                  <span className="inline-flex items-center rounded-[5px] bg-[#f1ecff] px-1.5 py-0.5 text-[11px] font-semibold text-[#5a40aa] whitespace-nowrap">
                                    {formatLocation(row)}
                                  </span>
                                  {!row.slot && <small className="text-[11px] text-[#64677f]">· First available</small>}
                                </span>
                              ) : route === 'bill' && fileState.autoPlace ? (
                                <small className="text-[11px] text-[#64677f]">Automatic</small>
                              ) : (
                                <span className="inline-flex items-center rounded-[5px] bg-[#f3f3f8] px-1.5 py-0.5 text-[11px] font-semibold text-[#64677f] whitespace-nowrap">
                                  Unassigned
                                </span>
                              )}
                            </td>
                            <td className="pl-3 pr-4 py-2.5 text-right font-semibold text-[#1e2035] tabular-nums align-middle">
                              {numberFormat.format(row.qty)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5">
              {commitError && (
                <p role="alert" className="mr-auto text-[13px] text-[#a32e3e]">
                  {commitError}
                </p>
              )}
              <button
                type="button"
                disabled={!previewAnalysis.ready || busy || !canEdit}
                onClick={handleCommit}
                className="inline-flex min-h-[39px] items-center justify-center gap-2 rounded-lg border border-[#6445d4] bg-[#6445d4] px-3.5 py-2 text-[13px] font-semibold text-white shadow-[0_2px_4px_rgba(76,49,168,0.13)] hover:bg-[#5234bd] hover:border-[#5234bd] disabled:border-[#eaeaf2] disabled:bg-[#f5f5f9] disabled:text-[#86879c] disabled:shadow-none transition-colors whitespace-nowrap"
              >
                {assembly ? <Download className="h-4 w-4" /> : <Check className="h-4 w-4" />}
                {busy ? 'Saving…' : settings.action}
              </button>
            </div>
          </div>
        )}

        {assembly && lastAssembly && (
          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <span className="text-xs text-[#64677f] tabular-nums">
              Last pick sheet · {numberFormat.format(Number(lastAssembly.boards))}{' '}
              {Number(lastAssembly.boards) === 1 ? 'board' : 'boards'}
            </span>
            <button
              type="button"
              onClick={() => downloadBlob(lastAssembly.blob, 'Assembly_Pick_List.xlsx')}
              className="inline-flex min-h-[39px] items-center justify-center gap-2 rounded-lg border border-[#e6e7f0] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#1e2035] hover:bg-[#f7f6fc] hover:border-[#d8d4eb] transition-colors whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              Download again
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
