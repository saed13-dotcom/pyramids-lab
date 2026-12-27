export const DRAWER_ROWS = 'ABCDEFGHIJ';

export const DRAWER_NAMES: string[] = Array.from(DRAWER_ROWS).flatMap((letter) =>
  Array.from({ length: 6 }, (_, index) => `${letter}${index + 1}`),
);

export interface StockLot {
  id: string;
  mpn: string;
  type: string;
  value: string;
  footprint: string;
  description: string;
  notes: string;
  supplier: string;
  supplierPartNumber: string;
  manufacturer: string;
  qty: number;
  drawer: string;
  slot: number | null;
  span: number;
  unitCost: number;
  reorderLevel: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface BoxComponentItem {
  id: string;
  name: string;
  type: string;
  value: string;
  footprint: string;
  mpn: string;
  qty: number;
  notes: string;
}

export interface InventoryBox {
  id: string;
  name: string;
  code: string;
  description: string;
  drawer: string;
  slot: number | null;
  span: number;
  items: BoxComponentItem[];
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AddStockRow {
  mpn?: unknown;
  type?: unknown;
  value?: unknown;
  footprint?: unknown;
  description?: unknown;
  notes?: unknown;
  supplier?: unknown;
  supplierPartNumber?: unknown;
  manufacturer?: unknown;
  qty?: unknown;
  drawer?: unknown;
  location?: unknown;
  place?: unknown;
  drawerRow?: unknown;
  drawerColumn?: unknown;
  slot?: unknown;
  span?: unknown;
  unitCost?: unknown;
  reorderLevel?: unknown;
  sourceRow?: number;
  allowZero?: boolean;
  keepSeparate?: boolean;
  autoPlace?: boolean;
  spanSpecified?: boolean;
}

export interface BomRow {
  mpn: string;
  type: string;
  value: string;
  footprint: string;
  description: string;
  notes: string;
  supplier: string;
  supplierPartNumber: string;
  manufacturer: string;
  reference: string;
  perBoard: number;
  qty?: number;
  sourceRow: number;
}

export interface PickAllocation {
  lotId: string;
  drawer: string;
  slot: number;
  span: number;
  qty: number;
}

export interface PlannedBomLine {
  mpn: string;
  type: string;
  value: string;
  footprint: string;
  description: string;
  notes: string;
  supplier: string;
  supplierPartNumber: string;
  manufacturer: string;
  reference: string;
  sourceRow: number;
  perBoard: number;
  required: number;
  available: number;
  allocations: PickAllocation[];
  error: string;
}

export interface AssemblyPlan {
  rows: PlannedBomLine[];
  issues: Array<{ lotId: string; qty: number }>;
  ready: boolean;
}

export interface ParsedReceiptRow extends AddStockRow {
  mpn: string;
  type: string;
  value: string;
  footprint: string;
  description: string;
  notes: string;
  supplier: string;
  supplierPartNumber: string;
  manufacturer: string;
  drawer: string;
  slot: number | null;
  span: number;
  qty: number;
  unitCost?: number;
  reorderLevel?: number;
  sourceRow: number;
  allowZero: boolean;
  keepSeparate: boolean;
}

export interface ParsedTableResult<T> {
  rows: T[];
  errors: string[];
  headerRow: number | null;
}

const CHIP_PACKAGES =
  /^(?:[a-z]+_)?(01005|0201|0402|0603|0805|1008|1206|1210|1218|1806|1812|1825|2010|2220|2512)(?:_\d{4}metric)?(?:_pad[^_]+)?(?:_handsolder)?$/;

const TYPE_NAMES = new Map<string, string>([
  ['r', 'resistor'],
  ['res', 'resistor'],
  ['resistors', 'resistor'],
  ['c', 'capacitor'],
  ['cap', 'capacitor'],
  ['capacitors', 'capacitor'],
  ['l', 'inductor'],
  ['inductors', 'inductor'],
  ['ics', 'ic'],
  ['integrated circuit', 'ic'],
  ['connectors', 'connector'],
  ['diodes', 'diode'],
  ['transistors', 'transistor'],
]);

const BASE_HEADERS: Record<string, string[]> = {
  mpn: [
    'MPN',
    'Manufacturer Part Number',
    'Manufacturer Part No',
    'Mfr Part Number',
    'Mfr Part No',
    'Manufacturer PN',
    'MFG P/N',
    'Part Number',
    'Part No',
    'P/N',
    'Item Number',
    'Part ID',
    'Manufacturer Part',
    'Component ID',
    'Product Code',
    'Part #',
    'Mfr Part #',
  ],
  type: ['Type', 'Component Type', 'Part Type', 'Category', 'Device Type', 'Component Category'],
  value: ['Value', 'Component Value', 'Part Value', 'Comment', 'Device Value', 'Component', 'Device'],
  footprint: [
    'Footprint',
    'PCB Footprint',
    'Package',
    'Package Type',
    'Package or Footprint',
    'Footprint or Package',
    'PCB Package',
    'Case',
    'Case Size',
    'Land Pattern',
  ],
  description: [
    'Description',
    'Part Description',
    'Component Description',
    'Item Description',
    'Product Description',
    'Item Name',
    'Product Name',
    'Name',
    'Part',
  ],
  notes: ['Notes', 'Note', 'Remarks', 'Remark', 'Comments'],
  supplier: ['Supplier', 'Vendor', 'Distributor', 'Source'],
  supplierPartNumber: [
    'Supplier Part Number',
    'Vendor Part Number',
    'Distributor Part Number',
    'Supplier PN',
    'Vendor PN',
    'Supplier SKU',
    'Vendor SKU',
    'SKU',
    'LCSC Part Number',
    'LCSC Part',
    'LCSC Part #',
    'DigiKey Part Number',
    'Mouser Part Number',
  ],
  manufacturer: ['Manufacturer', 'Mfr', 'MFG', 'Brand', 'Maker'],
  drawer: ['Drawer', 'Drawer ID', 'Drawer Number', 'Drawer No', 'Cabinet Drawer', 'Bin', 'Bin Number'],
  location: ['Location', 'Storage Location', 'Component Location', 'Stock Location', 'Drawer Location', 'Bin Location'],
  place: ['Place', 'Drawer Place', 'Storage Place'],
  drawerRow: ['Drawer Row', 'Cabinet Row', 'Row', 'Row Number'],
  drawerColumn: ['Drawer Column', 'Cabinet Column', 'Column', 'Col', 'Column Number'],
  slot: [
    'Slot',
    'Slot Number',
    'Slot Start',
    'Start Slot',
    'First Slot',
    'Position',
    'Starting Position',
    'Drawer Position',
    'Compartment',
    'Compartment Number',
    'Bin Position',
  ],
  span: [
    'Span',
    'Slot Span',
    'Slots Used',
    'Slots',
    'Slot Count',
    'Number of Slots',
    'Positions Used',
    'Places Used',
    'Compartment Count',
    'Number of Places',
    'Drawer Size',
  ],
  reference: [
    'Reference',
    'References',
    'Reference Designator',
    'Reference Designators',
    'Designator',
    'Designators',
    'Ref',
    'Refs',
    'RefDes',
    'Ref Des',
    'Ref Designator',
    'Reference ID',
  ],
  dnp: ['DNP', 'DNF', 'DNI', 'Do Not Populate', 'Do Not Fit', 'Do Not Install', 'Population Status'],
  unitCost: ['Unit Cost', 'Cost', 'Price', 'Unit Price', 'Cost/Unit'],
  reorderLevel: ['Reorder Level', 'Reorder At', 'Min Stock', 'Minimum Stock'],
};

const QUANTITY_HEADERS = {
  inventory: [
    'QTY',
    'Quantity',
    'Stock Qty',
    'Stock Quantity',
    'On Hand',
    'Qty on Hand',
    'Available',
    'Available Qty',
    'Count',
    'Stock',
    'Balance',
    'Qty (pcs)',
    'Quantity (pcs)',
  ],
  bill: [
    'Received Qty',
    'Qty Received',
    'Received Quantity',
    'Delivered Qty',
    'Qty Delivered',
    'Shipped Qty',
    'Qty Shipped',
    'QTY',
    'Quantity',
    'Count',
    'Ordered Qty',
    'Qty Ordered',
    'Ordered Quantity',
    'Order Qty',
    'Order Quantity',
    'Units',
    'Qty (pcs)',
    'Quantity (pcs)',
  ],
  bom: [
    'Qty per Board',
    'Quantity per Board',
    'Per Board',
    'Qty/Board',
    'Qty/PCB',
    'Board Qty',
    'QTY',
    'Quantity',
    'Count',
    'Qty Required',
    'Required Qty',
    'Qty (pcs)',
    'Quantity (pcs)',
  ],
} as const;

export type SpreadsheetMode = keyof typeof QUANTITY_HEADERS;

const STOCK_FIELDS = [
  'mpn',
  'type',
  'value',
  'footprint',
  'description',
  'notes',
  'supplier',
  'supplierPartNumber',
  'manufacturer',
] as const;

export function clean(value: unknown): string {
  return String(value ?? '').trim();
}

export function fold(value: unknown): string {
  return clean(value).normalize('NFKC').replace(/\s+/g, ' ').toLowerCase();
}

function typeKey(value: unknown): string {
  const key = fold(value);
  return TYPE_NAMES.get(key) ?? key;
}

function valueKey(value: unknown): string {
  return clean(value)
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[µμ]/g, 'u')
    .replace(/[^mM]/gu, (letter) => letter.toLowerCase());
}

function footprintKey(value: unknown): string {
  const key = fold(value).split(':').pop()?.replace(/\s/g, '') ?? '';
  const pkg = key.match(CHIP_PACKAGES);
  return pkg?.[1] ?? key;
}

function partDetails(row: Record<string, unknown>) {
  return {
    mpn: clean(row.mpn),
    type: clean(row.type),
    value: clean(row.value),
    footprint: clean(row.footprint),
    description: clean(row.description),
    notes: clean(row.notes),
    supplier: clean(row.supplier),
    supplierPartNumber: clean(row.supplierPartNumber),
    manufacturer: clean(row.manufacturer),
  };
}

function specification(part: { type: string; value: string; footprint: string }): [string, string, string] {
  return [typeKey(part.type), valueKey(part.value), footprintKey(part.footprint)];
}

function hasStockIdentity(part: ReturnType<typeof partDetails>): boolean {
  return Boolean(part.mpn || part.supplierPartNumber || part.value || part.description || (part.type && part.footprint));
}

function hasBomIdentity(part: { mpn: string; supplierPartNumber: string; value: string; footprint: string }): boolean {
  return Boolean(part.mpn || part.supplierPartNumber || (part.value && part.footprint));
}

function quantity(value: unknown, label: string, minimum = 1): number {
  let number: unknown = value;
  if (typeof value === 'string') {
    const trimmed = clean(value);
    if (/^\d+(?:\.0+)?$/.test(trimmed) || /^\d{1,3}(?:,\d{3})+(?:\.0+)?$/.test(trimmed)) {
      number = Number(trimmed.replace(/,/g, ''));
    }
  }
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < minimum) {
    const expectation = minimum === 0 ? 'a whole number of zero or more' : 'a whole number greater than zero';
    throw new Error(`${label} must be ${expectation}.`);
  }
  return number;
}

function optionalNonNegativeNumber(value: unknown, fallback = 0): number {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(String(value).replace(/,/g, '').trim());
  if (!Number.isFinite(num) || num < 0) return fallback;
  return num;
}

function totalQuantity(first: number, second: number): number {
  const total = first + second;
  if (!Number.isSafeInteger(total)) throw new Error('The total quantity is too large.');
  return total;
}

function parseDrawer(value: unknown): string {
  const key = clean(value)
    .replace(/^drawer\s*#?\s*/i, '')
    .toUpperCase()
    .replace(/^([A-J])\s*-?\s*(\d+)$/, '$1$2');
  if (DRAWER_NAMES.includes(key)) return key;
  if (/^\d+$/.test(key) && DRAWER_NAMES[Number(key) - 1]) return DRAWER_NAMES[Number(key) - 1];
  throw new Error(`Invalid drawer “${clean(value)}”. Use A1–J6.`);
}

function parseSlots(value: unknown): { slot: number; span: number; explicitSpan: boolean } {
  const key = clean(value)
    .replace(/[–—]/g, '-')
    .replace(/^(?:slots?|positions?|places?|p|s)\s*#?\s*/i, '');
  const range = key.match(/^([1-4])\s*-\s*([1-4])$/);
  const list = /^[1-4](?:\s*[,;+&/]\s*[1-4])*$/.test(key) ? key.split(/\s*[,;+&/]\s*/).map(Number) : null;
  if (list && list.every((slot, index) => slot === list[0] + index)) {
    return { slot: list[0], span: list.length, explicitSpan: list.length > 1 };
  }
  if (range && Number(range[2]) >= Number(range[1])) {
    return { slot: Number(range[1]), span: Number(range[2]) - Number(range[1]) + 1, explicitSpan: true };
  }
  throw new Error(`Invalid slot “${clean(value)}”. Use 1–4 or a consecutive range such as 1–2.`);
}

function parseCombinedLocation(value: unknown): { drawer: string; slot: number | null; span: number; explicitSpan: boolean } {
  const text = clean(value).replace(/^drawer\s*#?\s*/i, '');
  const match = text.match(/^([a-z]\s*-?\s*\d+|\d+)(.*)$/i);
  if (!match) throw new Error(`Invalid location “${clean(value)}”. Use a drawer such as A1 or a location such as A1 / 2.`);
  const drawer = parseDrawer(match[1]);
  const suffix = match[2].replace(/^[\s·:/#.–—-]+/, '');
  return suffix ? { drawer, ...parseSlots(suffix) } : { drawer, slot: null, span: 1, explicitSpan: false };
}

interface LocationRequest {
  drawer: string;
  slot: number | null;
  span: number;
}

function locationDetails(row: Record<string, unknown>): LocationRequest & { spanSpecified: boolean } {
  const locations: Array<{ drawer?: string; slot?: number | null; span?: number; explicitSpan?: boolean }> = [];
  if (clean(row.drawer)) locations.push(parseCombinedLocation(row.drawer));
  if (clean(row.location) && !/^(?:unassigned|unallocated|no location)$/i.test(clean(row.location))) {
    locations.push(parseCombinedLocation(row.location));
  }
  if (clean(row.drawerRow) || clean(row.drawerColumn)) {
    const text = clean(row.drawerRow).toUpperCase();
    const letter = /^\d+$/.test(text) ? DRAWER_ROWS[Number(text) - 1] : text;
    if (!letter || !/^[A-J]$/.test(letter)) throw new Error('Drawer row must be A–J or 1–10.');
    const column = quantity(row.drawerColumn, 'Drawer column');
    if (column > 6) throw new Error('Drawer column must be 1–6.');
    locations.push({ drawer: `${letter}${column}` });
  }
  const place = clean(row.place);
  if (place) {
    const inDrawer = locations.some((location) => location.drawer);
    const includesDrawer = /^(?:drawer\s+|[a-j]\s*-?\s*\d)/i.test(place);
    locations.push(inDrawer && !includesDrawer ? parseSlots(place) : parseCombinedLocation(place));
  }
  if (clean(row.slot)) locations.push(parseSlots(row.slot));

  const drawers = new Set(locations.map((location) => location.drawer).filter(Boolean) as string[]);
  const slots = new Set(locations.map((location) => location.slot).filter(Boolean) as number[]);
  const spans = new Set(
    locations.filter((location) => location.explicitSpan && location.span).map((location) => location.span as number),
  );
  if (clean(row.span)) spans.add(quantity(row.span, 'Slots used'));
  if (drawers.size > 1 || slots.size > 1 || spans.size > 1) throw new Error('The location columns disagree.');
  const drawer = [...drawers][0] ?? '';
  const slot = [...slots][0] ?? null;
  const span = [...spans][0] ?? 1;
  if (slot && !drawer) throw new Error('A slot needs a drawer.');
  if (span > 4 || (slot && slot + span - 1 > 4)) {
    throw new Error('The component must fit in slots 1–4 of a single drawer.');
  }
  return { drawer, slot, span, spanSpecified: spans.size > 0 };
}

export function formatLocation(lot: { drawer?: string; slot?: number | null; span?: number } | null | undefined): string {
  if (!lot?.drawer) return 'Unassigned';
  if (!lot.slot) return lot.drawer;
  const span = lot.span ?? 1;
  if (span > 1) return `${lot.drawer} · Places ${lot.slot}–${lot.slot + span - 1}`;
  return `${lot.drawer} · Place ${lot.slot}`;
}

export function lotName(lot: Partial<StockLot>): string {
  return lot.value || lot.mpn || lot.supplierPartNumber || lot.description || lot.type || 'Component';
}

export function occupancy(stock: StockLot[], excludedId?: string): Record<string, Array<StockLot[]>> {
  const drawers: Record<string, Array<StockLot[]>> = Object.fromEntries(
    DRAWER_NAMES.map((drawer) => [drawer, [[], [], [], []]]),
  );
  for (const lot of stock) {
    if (lot.id === excludedId || !lot.slot || !drawers[lot.drawer]) continue;
    for (let index = lot.slot - 1; index < lot.slot - 1 + lot.span && index < 4; index++) {
      drawers[lot.drawer][index].push(lot);
    }
  }
  return drawers;
}

function openLocation(
  drawers: Record<string, Array<StockLot[]>>,
  span: number,
  drawer: string,
): { drawer: string; slot: number; span: number } | null {
  for (const name of drawer ? [drawer] : DRAWER_NAMES) {
    for (let index = 0; index <= 4 - span; index++) {
      if (drawers[name].slice(index, index + span).every((slotLots) => slotLots.length === 0)) {
        return { drawer: name, slot: index + 1, span };
      }
    }
  }
  return null;
}

function leastCrowdedLocation(
  drawers: Record<string, Array<StockLot[]>>,
  span: number,
  drawer: string,
): { drawer: string; slot: number; span: number } | null {
  let best: { drawer: string; slot: number; span: number; load: number } | null = null;
  for (const name of drawer ? [drawer] : DRAWER_NAMES) {
    for (let index = 0; index <= 4 - span; index++) {
      const load = drawers[name]
        .slice(index, index + span)
        .reduce((sum, slotLots) => sum + slotLots.length, 0);
      if (!best || load < best.load) {
        best = { drawer: name, slot: index + 1, span, load };
      }
    }
  }
  return best ? { drawer: best.drawer, slot: best.slot, span: best.span } : null;
}

export function findSpace(stock: StockLot[], span: number, drawer?: string) {
  const size = quantity(span, 'Slots used');
  if (size > 4) throw new Error('A drawer has four slots.');
  return openLocation(occupancy(stock), size, drawer ? parseDrawer(drawer) : '');
}

function requireOpenLocation(drawers: Record<string, Array<StockLot[]>>, location: LocationRequest): LocationRequest {
  const { drawer, slot, span } = location;
  if (drawer && !slot) {
    return (
      openLocation(drawers, span, drawer) ??
      leastCrowdedLocation(drawers, span, drawer) ?? { drawer, slot: 1, span }
    );
  }
  return location;
}

function exactSupplier(
  part: { supplierPartNumber: string; supplier: string },
  candidate: { supplierPartNumber: string; supplier: string },
): boolean {
  return (
    fold(part.supplierPartNumber) === fold(candidate.supplierPartNumber) &&
    (!part.supplier || !candidate.supplier || fold(part.supplier) === fold(candidate.supplier))
  );
}

function equivalentReceipt(part: ReturnType<typeof partDetails>, candidate: StockLot): boolean {
  if (part.mpn) return fold(part.mpn) === fold(candidate.mpn);
  if (part.supplierPartNumber) return exactSupplier(part, candidate);
  const details = specification(part);
  const candidateDetails = specification(candidate);
  if (!details.every((item, index) => item === candidateDetails[index])) return false;
  if (details[1] || (details[0] && details[2])) return true;
  return Boolean(part.description && fold(part.description) === fold(candidate.description));
}

function distinctMpn(lots: StockLot[]): Set<string> {
  return new Set(lots.map((lot) => fold(lot.mpn)).filter(Boolean));
}

function nextId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `lot-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function addStock(
  stock: StockLot[],
  rows: AddStockRow[],
  options: { mode?: SpreadsheetMode } = {},
): StockLot[] {
  const result = stock.map((lot) => ({ ...lot }));
  const drawers = occupancy(result);
  for (const row of rows) {
    try {
      const part = partDetails(row as Record<string, unknown>);
      if (!hasStockIdentity(part)) throw new Error('Enter a part number, value, or description for the component.');
      const amount = quantity(row.qty, 'Quantity', row.allowZero || options.mode === 'inventory' ? 0 : 1);
      const unitCost = optionalNonNegativeNumber(row.unitCost, 0);
      const reorderLevel = optionalNonNegativeNumber(row.reorderLevel, 5);
      const { spanSpecified, ...requested } = locationDetails(row as Record<string, unknown>);
      const matchSpan = (lot: StockLot) => !(row.spanSpecified ?? spanSpecified) || lot.span === requested.span;
      let location: LocationRequest | null = requested;
      const candidates = result.filter((lot) => equivalentReceipt(part, lot));
      let existing: StockLot | undefined;
      if (location.drawer && location.slot) {
        existing = candidates.find(
          (lot) => lot.drawer === location!.drawer && lot.slot === location!.slot && matchSpan(lot),
        );
      } else if (!row.keepSeparate && options.mode !== 'inventory') {
        const compatible = candidates.filter(
          (lot) =>
            matchSpan(lot) &&
            (location!.drawer ? lot.drawer === location!.drawer : row.autoPlace ? Boolean(lot.drawer) : !lot.drawer),
        );
        if (part.mpn || part.supplierPartNumber || distinctMpn(compatible).size <= 1) existing = compatible[0];
      }
      if (existing) {
        existing.qty = totalQuantity(existing.qty, amount);
        for (const field of STOCK_FIELDS) {
          if (!existing[field] && part[field]) {
            existing[field] = part[field];
          }
        }
        if (unitCost > 0 && !existing.unitCost) existing.unitCost = unitCost;
        existing.updatedAt = new Date().toISOString();
        continue;
      }
      if (!location.drawer && row.autoPlace) {
        location =
          openLocation(drawers, location.span, '') ??
          leastCrowdedLocation(drawers, location.span, '');
        if (!location) {
          throw new Error(
            'Unable to choose a drawer location. Choose a smaller size or leave this component unassigned.',
          );
        }
      }
      location = requireOpenLocation(drawers, location);
      const now = new Date().toISOString();
      const lot: StockLot = {
        id: nextId(),
        ...part,
        qty: amount,
        drawer: location.drawer,
        slot: location.slot,
        span: location.span,
        unitCost,
        reorderLevel,
        createdAt: now,
        updatedAt: now,
      };
      result.push(lot);
      if (lot.drawer && lot.slot && drawers[lot.drawer]) {
        for (let idx = lot.slot - 1; idx < lot.slot - 1 + lot.span && idx < 4; idx++) {
          drawers[lot.drawer][idx].push(lot);
        }
      }
    } catch (error: any) {
      if (row.sourceRow) throw new Error(`Row ${row.sourceRow}. ${error.message}`);
      throw error;
    }
  }
  return result;
}

export function moveStock(
  stock: StockLot[],
  lotId: string,
  destination: { drawer?: string; slot?: number | string | null; span?: number },
): StockLot[] {
  const lot = stock.find((item) => item.id === lotId);
  if (!lot) throw new Error('This component is no longer in inventory.');
  const { drawer, slot, span } = locationDetails({ ...destination, span: destination.span ?? lot.span });
  const next = requireOpenLocation(occupancy(stock, lotId), { drawer, slot, span });
  return stock.map((item) =>
    item.id === lotId
      ? { ...item, drawer: next.drawer, slot: next.slot, span: next.span, updatedAt: new Date().toISOString() }
      : item,
  );
}

export function issueStock(stock: StockLot[], lotId: string, value: unknown): StockLot[] {
  const lot = stock.find((item) => item.id === lotId);
  if (!lot) throw new Error('This component is no longer in inventory.');
  const amount = quantity(value, 'Quantity to use');
  if (amount > lot.qty) throw new Error(`This location has ${lot.qty} available.`);
  return stock.map((item) =>
    item.id === lotId ? { ...item, qty: item.qty - amount, updatedAt: new Date().toISOString() } : item,
  );
}

function bomCandidates(stock: StockLot[], row: PlannedBomLine): StockLot[] {
  if (row.mpn) return stock.filter((lot) => fold(row.mpn) === fold(lot.mpn));
  if (row.supplierPartNumber) return stock.filter((lot) => exactSupplier(row, lot));
  const [type, value, footprint] = specification(row);
  const matches = stock.filter((lot) => {
    const [lotType, lotValue, lotFootprint] = specification(lot);
    return value === lotValue && footprint === lotFootprint && (!type || type === lotType);
  });
  const matchedTypes = new Set(matches.map((lot) => typeKey(lot.type)).filter(Boolean));
  if (distinctMpn(matches).size > 1 || matchedTypes.size > 1) {
    throw new Error('Multiple components match. Add a part number to this BOM line.');
  }
  return matches;
}

function specificity(row: BomRow): number {
  if (clean(row.mpn)) return 3;
  if (clean(row.supplierPartNumber)) return 2;
  return clean(row.type) ? 1 : 0;
}

export function planAssembly(stock: StockLot[], rows: BomRow[], boardCount: unknown): AssemblyPlan {
  const boards = quantity(boardCount, 'Number of boards');
  const remaining = new Map(stock.map((lot) => [lot.id, lot.qty]));
  const issues = new Map<string, number>();
  const plan: PlannedBomLine[] = [];
  const ordered = rows
    .map((row, index) => ({ row, index }))
    .sort((first, second) => specificity(second.row) - specificity(first.row) || first.index - second.index);

  for (const { row, index } of ordered) {
    const line: PlannedBomLine = {
      ...partDetails(row as unknown as Record<string, unknown>),
      reference: clean(row.reference),
      sourceRow: row.sourceRow,
      perBoard: row.perBoard ?? row.qty ?? 0,
      required: 0,
      available: 0,
      allocations: [],
      error: '',
    };
    try {
      if (!hasBomIdentity(line)) throw new Error('Enter a part number, or enter both the value and footprint.');
      line.perBoard = quantity(line.perBoard, 'Quantity per board');
      line.required = line.perBoard * boards;
      if (!Number.isSafeInteger(line.required)) throw new Error('The total quantity needed is too large.');
      const candidates = bomCandidates(stock, line);
      if (!candidates.length) {
        throw new Error('Component not found in inventory. Verify its part number or value and footprint.');
      }
      const assigned = candidates
        .filter((lot): lot is StockLot & { slot: number } => Boolean(lot.drawer && lot.slot))
        .sort((first, second) => first.drawer.localeCompare(second.drawer) || first.slot - second.slot);
      line.available = assigned.reduce((count, lot) => totalQuantity(count, remaining.get(lot.id) ?? 0), 0);
      if (line.available < line.required) {
        const missing = line.required - line.available;
        const unassigned = candidates.filter((lot) => !(lot.drawer && lot.slot) && lot.qty > 0);
        line.error = `${missing} more needed.${unassigned.length ? ' Some matching stock needs a drawer location.' : ''}`;
      }
      let outstanding = line.required;
      for (const lot of assigned) {
        if (!outstanding) break;
        const available = remaining.get(lot.id) ?? 0;
        const used = Math.min(available, outstanding);
        if (!used) continue;
        remaining.set(lot.id, available - used);
        outstanding -= used;
        issues.set(lot.id, totalQuantity(issues.get(lot.id) ?? 0, used));
        line.allocations.push({ lotId: lot.id, drawer: lot.drawer, slot: lot.slot, span: lot.span, qty: used });
      }
    } catch (error: any) {
      line.error = error.message;
    }
    plan[index] = line;
  }
  return {
    rows: plan,
    issues: [...issues].map(([lotId, qty]) => ({ lotId, qty })),
    ready: Boolean(plan.length) && plan.every((line) => !line.error),
  };
}

export function applyAssembly(stock: StockLot[], rows: BomRow[], boardCount: unknown) {
  const plan = planAssembly(stock, rows, boardCount);
  if (!plan.ready) {
    throw new Error(plan.rows.length ? 'Resolve the BOM issues before using stock.' : 'Add at least one BOM line.');
  }
  const amounts = new Map(plan.issues.map(({ lotId, qty }) => [lotId, qty]));
  const now = new Date().toISOString();
  return {
    stock: stock.map((lot) => (amounts.has(lot.id) ? { ...lot, qty: lot.qty - (amounts.get(lot.id) ?? 0), updatedAt: now } : lot)),
    plan,
  };
}

function headerKey(value: unknown): string {
  return fold(value).replace(/[^a-z0-9]/g, '');
}

function mapHeaders(row: unknown[], mode: SpreadsheetMode): Record<string, number> {
  const cells = row.map(headerKey);
  const aliases: Record<string, readonly string[]> = { ...BASE_HEADERS, qty: QUANTITY_HEADERS[mode] };
  return Object.fromEntries(
    Object.entries(aliases).map(([field, names]) => {
      const index = names.map((name) => cells.indexOf(headerKey(name))).find((value) => value !== -1);
      return [field, index ?? -1];
    }),
  );
}

function locateHeader(rows: unknown[][], mode: SpreadsheetMode) {
  let best: { index: number; columns: Record<string, number>; count: number } | null = null;
  for (let index = 0; index < Math.min(rows.length, 50); index++) {
    const columns = mapHeaders(rows[index] ?? [], mode);
    const identifiesPart =
      columns.mpn >= 0 || columns.supplierPartNumber >= 0 || columns.value >= 0 || columns.description >= 0;
    const hasQuantity = columns.qty >= 0 || (mode === 'bom' && columns.reference >= 0);
    if (!identifiesPart || !hasQuantity) continue;
    const count = Object.values(columns).filter((column) => column >= 0).length;
    if (!best || count > best.count) best = { index, columns, count };
  }
  return best;
}

function referenceCount(references: string): number | null {
  const items = clean(references)
    .replace(/[–—]/g, '-')
    .replace(/\s*(?:-|\.\.)\s*/g, '-')
    .split(/[\s,;]+/)
    .filter(Boolean);
  const seen = new Set<string>();
  for (const item of items) {
    const label = item.toUpperCase();
    const range = label.match(/^([A-Z][A-Z0-9_]*?)(\d+)-(?:([A-Z][A-Z0-9_]*?))?(\d+)$/);
    if (range) {
      const [, prefix, start, endPrefix, end] = range;
      const first = Number(start);
      const last = Number(end);
      if (
        (endPrefix && prefix !== endPrefix) ||
        !Number.isSafeInteger(first) ||
        !Number.isSafeInteger(last) ||
        last < first ||
        last - first > 10000
      ) {
        return null;
      }
      const padded = start.startsWith('0') && start.length === end.length;
      for (let index = first; index <= last; index++) {
        seen.add(`${prefix}${padded ? String(index).padStart(start.length, '0') : index}`);
      }
    } else if (/^[A-Z][A-Z0-9_]*\d+[A-Z]?$/.test(label)) {
      seen.add(label);
    } else {
      return null;
    }
  }
  return seen.size || null;
}

export function parseTable(rawRows: unknown[][], mode: 'bom'): ParsedTableResult<BomRow>;
export function parseTable(rawRows: unknown[][], mode: 'bill' | 'inventory'): ParsedTableResult<ParsedReceiptRow>;
export function parseTable(
  rawRows: unknown[][],
  mode: SpreadsheetMode,
): ParsedTableResult<BomRow> | ParsedTableResult<ParsedReceiptRow> {
  if (!Object.hasOwn(QUANTITY_HEADERS, mode)) throw new Error('Unknown spreadsheet type.');
  const heading = locateHeader(rawRows, mode);
  if (!heading) {
    const requirement =
      mode === 'bom'
        ? 'Use a header row with Part Number or Value and Footprint, plus Quantity or References.'
        : 'Use a header row with Quantity and a component column such as Part Number, Value, or Description.';
    return { rows: [], errors: [requirement], headerRow: null };
  }
  const rows: any[] = [];
  const errors: string[] = [];
  for (let index = heading.index + 1; index < rawRows.length; index++) {
    const raw = rawRows[index] ?? [];
    const record = Object.fromEntries(
      Object.entries(heading.columns).map(([key, column]) => [key, column >= 0 ? raw[column] : undefined]),
    );
    if (!Object.values(record).some((value) => clean(value))) continue;
    const sourceRow = index + 1;
    const part = partDetails(record);
    try {
      if (mode === 'bom') {
        if (
          /^(?:yes|y|true|x|1|dnp|dnf|dni|do not populate|do not fit|do not install|not fitted)$/i.test(
            clean(record.dnp),
          )
        ) {
          continue;
        }
        if (!hasBomIdentity(part)) throw new Error('Enter a part number, or enter both the value and footprint.');
        const reference = clean(record.reference);
        const perBoard = quantity(clean(record.qty) ? record.qty : referenceCount(reference), 'Quantity per board');
        rows.push({ ...part, reference, perBoard, sourceRow });
      } else {
        if (!hasStockIdentity(part)) throw new Error('Enter a part number, value, or description for the component.');
        const location = locationDetails(record);
        const importing = mode === 'inventory';
        const qty = quantity(record.qty, 'Quantity', importing ? 0 : 1);
        const unitCost = optionalNonNegativeNumber(record.unitCost, 0);
        const reorderLevel = optionalNonNegativeNumber(record.reorderLevel, 5);
        rows.push({
          ...part,
          ...location,
          qty,
          unitCost,
          reorderLevel,
          sourceRow,
          allowZero: importing,
          keepSeparate: importing,
        });
      }
    } catch (error: any) {
      errors.push(`Row ${sourceRow}. ${error.message}`);
    }
  }
  if (!rows.length && !errors.length) errors.push('No component rows were found.');
  return { rows, errors, headerRow: heading.index + 1 };
}

export function searchStock(stock: StockLot[], query: string): StockLot[] {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return stock;
  return stock.filter((lot) => {
    const haystack = fold([...STOCK_FIELDS.map((field) => lot[field]), formatLocation(lot)].join(' '));
    return terms.every((term) => haystack.includes(term));
  });
}

/**
 * Normalizes any Firestore `inventory` document (including legacy records) into a clean StockLot.
 */
export function toStockLot(id: string, data: Record<string, any>): StockLot {
  const qtyRaw = data.qty ?? data.quantity ?? 0;
  const parsedQty = Number.isFinite(Number(qtyRaw)) ? Math.max(0, Math.floor(Number(qtyRaw))) : 0;
  const spanRaw = Number(data.span ?? 1);
  const span = Number.isInteger(spanRaw) && spanRaw >= 1 && spanRaw <= 4 ? spanRaw : 1;
  const drawerCandidate = clean(data.drawer);
  const drawer = DRAWER_NAMES.includes(drawerCandidate) ? drawerCandidate : '';
  const slotRaw = data.slot === null || data.slot === undefined || data.slot === '' ? null : Number(data.slot);
  const slot =
    drawer && slotRaw !== null && Number.isInteger(slotRaw) && slotRaw >= 1 && slotRaw + span - 1 <= 4
      ? slotRaw
      : null;

  return {
    id,
    mpn: clean(data.mpn || data.sku),
    type: clean(data.type || data.category),
    value: clean(data.value || data.name),
    footprint: clean(data.footprint),
    description: clean(data.description),
    notes: clean(data.notes),
    supplier: clean(data.supplier),
    supplierPartNumber: clean(data.supplierPartNumber),
    manufacturer: clean(data.manufacturer),
    qty: parsedQty,
    drawer: slot ? drawer : drawer,
    slot,
    span,
    unitCost: optionalNonNegativeNumber(data.unitCost, 0),
    reorderLevel: optionalNonNegativeNumber(data.reorderLevel, 5),
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : undefined,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : undefined,
  };
}

/**
 * Serializes a StockLot into Firestore `inventory` document fields, preserving backward-compatible
 * legacy keys (`name`, `sku`, `category`, `quantity`, `unitCost`, `reorderLevel`) alongside Lab Stock fields.
 */
export function toFirestoreInventoryDoc(lot: StockLot): Record<string, any> {
  const now = new Date().toISOString();
  const displayName = lotName(lot);
  const payload: Record<string, any> = {
    mpn: lot.mpn || '',
    type: lot.type || '',
    value: lot.value || '',
    footprint: lot.footprint || '',
    description: lot.description || '',
    notes: lot.notes || '',
    supplier: lot.supplier || '',
    supplierPartNumber: lot.supplierPartNumber || '',
    manufacturer: lot.manufacturer || '',
    qty: Number.isFinite(lot.qty) ? lot.qty : 0,
    drawer: lot.drawer || '',
    slot: lot.slot ?? null,
    span: Number.isInteger(lot.span) ? lot.span : 1,
    // Cross-app compatible fields (Products BOM cost, AI Diagnostics, Telemetry Sync)
    name: displayName,
    sku: lot.mpn || lot.supplierPartNumber || lot.id,
    category: lot.type || 'Other',
    quantity: Number.isFinite(lot.qty) ? lot.qty : 0,
    unitCost: Number.isFinite(lot.unitCost) ? lot.unitCost : 0,
    reorderLevel: Number.isFinite(lot.reorderLevel) ? lot.reorderLevel : 5,
    createdAt: lot.createdAt || now,
    updatedAt: lot.updatedAt || now,
  };
  return payload;
}

export function createBoxId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `box-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createBoxItemId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `item-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function boxItemName(item: Partial<BoxComponentItem>): string {
  return clean(item.name) || clean(item.value) || clean(item.mpn) || clean(item.type) || 'Component';
}

export function toBoxComponentItem(raw: Record<string, any>): BoxComponentItem {
  const qtyNum = Number(raw.qty ?? 0);
  return {
    id: clean(raw.id) || createBoxItemId(),
    name: clean(raw.name).slice(0, 120),
    type: clean(raw.type).slice(0, 60),
    value: clean(raw.value).slice(0, 100),
    footprint: clean(raw.footprint).slice(0, 60),
    mpn: clean(raw.mpn).slice(0, 80),
    qty: Number.isFinite(qtyNum) ? Math.max(0, Math.floor(qtyNum)) : 0,
    notes: clean(raw.notes).slice(0, 240),
  };
}

export function toInventoryBox(id: string, data: Record<string, any>): InventoryBox {
  const spanRaw = Number(data.span ?? 1);
  const span = Number.isInteger(spanRaw) && spanRaw >= 1 && spanRaw <= 4 ? spanRaw : 1;
  const drawerCandidate = clean(data.drawer);
  const drawer = DRAWER_NAMES.includes(drawerCandidate) ? drawerCandidate : '';
  const slotRaw = data.slot === null || data.slot === undefined || data.slot === '' ? null : Number(data.slot);
  const slot =
    drawer && slotRaw !== null && Number.isInteger(slotRaw) && slotRaw >= 1 && slotRaw + span - 1 <= 4
      ? slotRaw
      : null;

  const rawItems = Array.isArray(data.items) ? data.items : [];
  return {
    id,
    name: clean(data.name).slice(0, 120) || 'Unnamed Box',
    code: clean(data.code).slice(0, 40),
    description: clean(data.description).slice(0, 400),
    drawer,
    slot,
    span,
    items: rawItems
      .filter((item): item is Record<string, any> => Boolean(item && typeof item === 'object'))
      .slice(0, 200)
      .map(toBoxComponentItem),
    createdBy: typeof data.createdBy === 'string' ? data.createdBy.slice(0, 128) : undefined,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt.slice(0, 64) : undefined,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt.slice(0, 64) : undefined,
  };
}

export function toFirestoreBoxDoc(box: InventoryBox, uid?: string): Record<string, any> {
  const now = new Date().toISOString();
  const safeName = clean(box.name).slice(0, 120);
  if (!safeName) {
    throw new Error('Box name is required.');
  }
  const safeSpan = Number.isInteger(box.span) && box.span >= 1 && box.span <= 4 ? box.span : 1;
  const safeDrawer = DRAWER_NAMES.includes(clean(box.drawer)) ? clean(box.drawer) : '';
  const safeSlot =
    safeDrawer && box.slot !== null && Number.isInteger(box.slot) && box.slot >= 1 && box.slot + safeSpan - 1 <= 4
      ? box.slot
      : null;

  return {
    name: safeName,
    code: clean(box.code).slice(0, 40),
    description: clean(box.description).slice(0, 400),
    drawer: safeDrawer,
    slot: safeSlot,
    span: safeSpan,
    items: box.items.slice(0, 200).map((item) => ({
      id: clean(item.id) || createBoxItemId(),
      name: clean(item.name).slice(0, 120),
      type: clean(item.type).slice(0, 60),
      value: clean(item.value).slice(0, 100),
      footprint: clean(item.footprint).slice(0, 60),
      mpn: clean(item.mpn).slice(0, 80),
      qty: Number.isFinite(item.qty) ? Math.max(0, Math.floor(item.qty)) : 0,
      notes: clean(item.notes).slice(0, 240),
    })),
    createdBy: clean(box.createdBy || uid || 'system').slice(0, 128),
    createdAt: (box.createdAt || now).slice(0, 64),
    updatedAt: (box.updatedAt || now).slice(0, 64),
  };
}

export function addComponentToBox(
  box: InventoryBox,
  input: {
    name?: string;
    type?: string;
    value?: string;
    footprint?: string;
    mpn?: string;
    qty: unknown;
    notes?: string;
  },
): { box: InventoryBox; addedItem: BoxComponentItem } {
  if (box.items.length >= 200) {
    throw new Error('A box can hold up to 200 components.');
  }
  const name = clean(input.name);
  const value = clean(input.value);
  const mpn = clean(input.mpn);
  const type = clean(input.type);
  const footprint = clean(input.footprint);
  const notes = clean(input.notes);
  if (!name && !value && !mpn && !(type && footprint)) {
    throw new Error('Enter a component name, value, or part number.');
  }
  const qty = quantity(input.qty, 'Quantity', 1);
  const addedItem: BoxComponentItem = {
    id: createBoxItemId(),
    name: (name || value || mpn || type).slice(0, 120),
    type: type.slice(0, 60),
    value: value.slice(0, 100),
    footprint: footprint.slice(0, 60),
    mpn: mpn.slice(0, 80),
    qty,
    notes: notes.slice(0, 240),
  };
  return {
    box: {
      ...box,
      items: [...box.items, addedItem],
      updatedAt: new Date().toISOString(),
    },
    addedItem,
  };
}

export function consumeBoxComponent(
  box: InventoryBox,
  itemId: string,
  qtyToConsume: unknown,
): { box: InventoryBox; consumedItem: BoxComponentItem; qtyUsed: number } {
  const target = box.items.find((item) => item.id === itemId);
  if (!target) {
    throw new Error('This component is no longer inside the box.');
  }
  const amount = quantity(qtyToConsume, 'Quantity to consume', 1);
  if (amount > target.qty) {
    throw new Error(`Only ${target.qty} available in this box.`);
  }
  const nextQty = target.qty - amount;
  const updatedItem = { ...target, qty: nextQty };
  return {
    box: {
      ...box,
      items: box.items.map((item) => (item.id === itemId ? updatedItem : item)),
      updatedAt: new Date().toISOString(),
    },
    consumedItem: updatedItem,
    qtyUsed: amount,
  };
}

export function removeBoxComponent(
  box: InventoryBox,
  itemId: string,
): { box: InventoryBox; removedItem: BoxComponentItem } {
  const target = box.items.find((item) => item.id === itemId);
  if (!target) {
    throw new Error('This component is no longer inside the box.');
  }
  return {
    box: {
      ...box,
      items: box.items.filter((item) => item.id !== itemId),
      updatedAt: new Date().toISOString(),
    },
    removedItem: target,
  };
}

export function searchBoxes(boxes: InventoryBox[], query: string): InventoryBox[] {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return boxes;
  return boxes.filter((box) => {
    const itemText = box.items
      .map((item) => `${item.name} ${item.value} ${item.mpn} ${item.type} ${item.footprint} ${item.notes}`)
      .join(' ');
    const haystack = fold(`${box.name} ${box.code} ${box.description} ${formatLocation(box)} ${itemText}`);
    return terms.every((term) => haystack.includes(term));
  });
}
