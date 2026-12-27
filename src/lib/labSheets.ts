import type { AssemblyPlan, StockLot } from './labInventory';

export interface SheetData {
  name: string;
  rows: unknown[][];
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();
const MAX_PART_SIZE = 64 * 1024 * 1024;
const MAX_ROWS = 1048576;
const MAX_COLUMNS = 16384;
const SPREADSHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const OFFICE_RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const WORKBOOK_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  flags: number;
  method: number;
  crc: number;
  compressed: number;
  size: number;
  offset: number;
}

function zipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let end = bytes.length - 22; end >= Math.max(0, bytes.length - 65557); end--) {
    if (view.getUint32(end, true) !== 0x06054b50 || end + 22 + view.getUint16(end + 20, true) !== bytes.length) {
      continue;
    }

    const count = view.getUint16(end + 10, true);
    const directorySize = view.getUint32(end + 12, true);
    let position = view.getUint32(end + 16, true);
    const directoryEnd = position + directorySize;
    if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true) || count === 0xffff || directoryEnd > end) {
      break;
    }

    const entries = new Map<string, ZipEntry>();
    for (let index = 0; index < count; index++) {
      if (position + 46 > directoryEnd || view.getUint32(position, true) !== 0x02014b50) {
        throw new Error('The Excel file has a damaged directory.');
      }
      const nameLength = view.getUint16(position + 28, true);
      const nameStart = position + 46;
      const nameEnd = nameStart + nameLength;
      const next = nameEnd + view.getUint16(position + 30, true) + view.getUint16(position + 32, true);
      if (next > directoryEnd) throw new Error('The Excel file has a damaged directory.');

      const name = decoder.decode(bytes.subarray(nameStart, nameEnd));
      entries.set(name, {
        flags: view.getUint16(position + 8, true),
        method: view.getUint16(position + 10, true),
        crc: view.getUint32(position + 16, true),
        compressed: view.getUint32(position + 20, true),
        size: view.getUint32(position + 24, true),
        offset: view.getUint32(position + 42, true),
      });
      position = next;
    }
    return entries;
  }
  throw new Error('This file could not be read as an Excel workbook.');
}

async function inflate(bytes: Uint8Array, size: number): Promise<Uint8Array> {
  let transform: DecompressionStream;
  try {
    transform = new DecompressionStream('deflate-raw');
  } catch {
    throw new Error('This browser cannot open compressed Excel files. Try a recent browser or save the sheet as CSV.');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  const reader = stream.getReader();
  const output = new Uint8Array(size);
  let position = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (position + value.length > size) {
      await reader.cancel();
      throw new Error('The Excel file contains a damaged worksheet.');
    }
    output.set(value, position);
    position += value.length;
  }
  if (position !== size) throw new Error('The Excel file contains a damaged worksheet.');
  return output;
}

function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return decoder.decode(bytes);
}

function loadZip(bytes: Uint8Array) {
  const entries = zipEntries(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return async (path: string): Promise<string | null> => {
    const entry = entries.get(path);
    if (!entry) return null;
    if (entry.flags & 1) throw new Error('Unlock the Excel file before importing it.');
    if (entry.size > MAX_PART_SIZE) throw new Error('A worksheet exceeds the supported size of 64 MB.');
    if (entry.offset + 30 > bytes.length || view.getUint32(entry.offset, true) !== 0x04034b50) {
      throw new Error('The Excel file contains a damaged worksheet.');
    }

    const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
    const end = start + entry.compressed;
    if (end > bytes.length) throw new Error('The Excel file contains a damaged worksheet.');
    let data = bytes.subarray(start, end);
    if (entry.method === 8) data = await inflate(data, entry.size);
    else if (entry.method !== 0) throw new Error('The Excel file uses an unsupported compression format.');
    if (data.length !== entry.size || crc32(data) !== entry.crc) {
      throw new Error('The Excel file contains a damaged worksheet.');
    }
    return decodeText(data);
  };
}

function parseXML(source: string): Element {
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  if (doc.documentElement.localName === 'parsererror') throw new Error('The Excel file contains invalid XML.');
  return doc.documentElement;
}

function child(node: Element, name: string): Element | undefined {
  return Array.from(node.children).find((element) => element.localName === name);
}

function resolvePart(part: string, target: string): string {
  const base = target.startsWith('/') ? [] : part.split('/').slice(0, -1);
  for (const segment of target.split('/')) {
    if (segment === '..') base.pop();
    else if (segment && segment !== '.') base.push(decodeURIComponent(segment));
  }
  return base.join('/');
}

async function relationships(part: string, readPart: (path: string) => Promise<string | null>) {
  const path = part.split('/');
  const file = path.pop();
  const relationPath = [...path, '_rels', `${file}.rels`].join('/');
  const source = await readPart(relationPath);
  if (!source) return [];

  return Array.from(parseXML(source).children)
    .filter((node) => node.localName === 'Relationship' && node.getAttribute('TargetMode') !== 'External')
    .map((node) => ({
      id: node.getAttribute('Id') ?? '',
      type: node.getAttribute('Type') ?? '',
      target: resolvePart(part, node.getAttribute('Target') ?? ''),
    }));
}

async function associatedPart(
  relations: Array<{ id: string; type: string; target: string }>,
  type: string,
  readPart: (path: string) => Promise<string | null>,
): Promise<Element | null> {
  const relation = relations.find((item) => item.type.endsWith('/' + type));
  const source = relation && (await readPart(relation.target));
  return source ? parseXML(source) : null;
}

function decodeCellText(value: string): string {
  return value.replace(/_x([0-9a-f]{4})_/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
}

function cellText(container: Element): string {
  return decodeCellText(
    Array.from(container.children)
      .map((element) => {
        if (element.localName === 't') return element.textContent ?? '';
        if (element.localName === 'r') return child(element, 't')?.textContent ?? '';
        return '';
      })
      .join(''),
  );
}

function zeroPadding(styles: Element): number[] {
  const formats = new Map(
    Array.from(child(styles, 'numFmts')?.children ?? [], (format) => [
      format.getAttribute('numFmtId'),
      format.getAttribute('formatCode'),
    ]),
  );
  return Array.from(child(styles, 'cellXfs')?.children ?? [], (style) => {
    const format = formats.get(style.getAttribute('numFmtId'))?.split(';')[0];
    return /^0{2,32}$/.test(format ?? '') ? format!.length : 0;
  });
}

function columnIndex(reference: string): number {
  const letters = /^[A-Z]+/.exec(reference)?.[0] ?? '';
  let index = 0;
  for (const letter of letters) index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

function readCell(cell: Element, strings: string[], padding: number[]): unknown {
  const type = cell.getAttribute('t');
  if (type === 'inlineStr') {
    const value = child(cell, 'is');
    return value ? cellText(value) : '';
  }
  const raw = child(cell, 'v')?.textContent;
  if (raw == null || raw === '') return '';
  if (type === 's') return strings[Number(raw)] ?? '';
  if (type === 'b') return raw === '1';
  if (type && type !== 'n') return decodeCellText(raw);

  const numeric = Number(raw);
  if (!Number.isFinite(numeric) || /^0\d+$/.test(raw)) return raw;
  const digits = padding[Number(cell.getAttribute('s'))] ?? 0;
  if (Number.isSafeInteger(numeric) && numeric >= 0 && String(numeric).length < digits) {
    return String(numeric).padStart(digits, '0');
  }
  return numeric;
}

function sheetRows(sheet: Element, strings: string[], padding: number[]): unknown[][] {
  const rows: unknown[][] = [];
  let rowPosition = 0;
  for (const row of child(sheet, 'sheetData')?.children ?? []) {
    if (row.localName !== 'row') continue;
    rowPosition = Number(row.getAttribute('r')) || rowPosition + 1;
    if (!Number.isInteger(rowPosition) || rowPosition < 1 || rowPosition > MAX_ROWS) continue;

    const values: unknown[] = [];
    let column = -1;
    for (const cell of row.children) {
      if (cell.localName !== 'c') continue;
      const reference = cell.getAttribute('r');
      column = reference ? columnIndex(reference) : column + 1;
      if (column < 0 || column >= MAX_COLUMNS) continue;
      const value = readCell(cell, strings, padding);
      if (value === '') continue;
      while (values.length < column) values.push('');
      values[column] = value;
    }
    if (values.length) {
      while (rows.length < rowPosition) rows.push([]);
      rows[rowPosition - 1] = values;
    }
  }
  return rows;
}

async function readWorkbook(bytes: Uint8Array): Promise<SheetData[]> {
  const readPart = loadZip(bytes);
  const rootRelations = await relationships('', readPart);
  const workbookPath =
    rootRelations.find((item) => item.type.endsWith('/officeDocument'))?.target ?? 'xl/workbook.xml';
  const source = await readPart(workbookPath);
  if (!source) throw new Error('No workbook was found in the Excel file.');

  const workbook = parseXML(source);
  const relations = await relationships(workbookPath, readPart);
  const sharedStrings = await associatedPart(relations, 'sharedStrings', readPart);
  const strings = sharedStrings ? Array.from(sharedStrings.children, cellText) : [];
  const styles = await associatedPart(relations, 'styles', readPart);
  const padding = styles ? zeroPadding(styles) : [];
  const sheets: SheetData[] = [];
  for (const sheet of child(workbook, 'sheets')?.children ?? []) {
    const id = Array.from(sheet.attributes).find((attribute) => attribute.localName === 'id')?.value;
    const relation = relations.find((item) => item.id === id && item.type.endsWith('/worksheet'));
    if (!relation) continue;
    const sheetSource = await readPart(relation.target);
    if (!sheetSource) throw new Error('A worksheet listed in the Excel file could not be found.');
    sheets.push({
      name: sheet.getAttribute('name') || `Sheet ${sheets.length + 1}`,
      rows: sheetRows(parseXML(sheetSource), strings, padding),
    });
  }
  if (!sheets.length) throw new Error('The Excel file does not contain any worksheets.');
  return sheets;
}

function delimiterFor(source: string, preferred: string): string {
  const candidates = [preferred, ...[',', ';', '\t'].filter((separator) => separator !== preferred)];
  const frequencies = new Map<string, Map<number, number>>(candidates.map((candidate) => [candidate, new Map()]));
  const counts = new Map<string, number>();
  let quoted = false;
  let rows = 0;
  for (let index = 0; index <= source.length && rows < 12; index++) {
    const character = source[index];
    if (character === '"') {
      if (quoted && source[index + 1] === '"') index++;
      else quoted = !quoted;
    } else if (!quoted && frequencies.has(character)) {
      counts.set(character, (counts.get(character) ?? 0) + 1);
    } else if (!quoted && (character === '\n' || character === '\r' || character === undefined)) {
      if (character === '\r' && source[index + 1] === '\n') index++;
      for (const [candidate, count] of counts) {
        const frequency = frequencies.get(candidate)!;
        frequency.set(count, (frequency.get(count) ?? 0) + 1);
      }
      if (counts.size) rows++;
      counts.clear();
    }
  }
  let best = preferred;
  let highest = 0;
  for (const [candidate, frequency] of frequencies) {
    for (const [count, repeats] of frequency) {
      const score = repeats * (1 + Math.log2(count + 1));
      if (score > highest) {
        best = candidate;
        highest = score;
      }
    }
  }
  return best;
}

function csvRows(source: string, delimiter: string): unknown[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        field += '"';
        index++;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"' && !field.length) {
      quoted = true;
    } else if (character === delimiter) {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && source[index + 1] === '\n') index++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }
  if (quoted) throw new Error('A quoted value in the CSV file has no closing quote.');
  if (field || row.length) rows.push([...row, field]);
  while (rows.length && rows.at(-1)!.every((value) => value === '')) rows.pop();
  return rows;
}

export async function readSpreadsheet(file: File): Promise<SheetData[]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return readWorkbook(bytes);
  if (/\.xlsx?$/i.test(file.name) || /\.xlsm$/i.test(file.name)) {
    throw new Error('Save the Excel file as a standard .xlsx workbook or CSV, then try again.');
  }

  let text = decodeText(bytes);
  const declaration = /^sep=([,;\t])(?:\r\n|[\r\n])/i.exec(text);
  const preferred = /\.tsv$/i.test(file.name) ? '\t' : ',';
  const delimiter = declaration?.[1] ?? delimiterFor(text, preferred);
  if (declaration) text = text.slice(declaration[0].length);
  return [{ name: file.name.replace(/\.[^.]*$/, '') || 'Sheet 1', rows: csvRows(text, delimiter) }];
}

function escapeXML(value: string): string {
  return String(value).replace(/[<>&"']/g, (character) => {
    const map: Record<string, string> = {
      '<': '&lt;',
      '>': '&gt;',
      '&': '&amp;',
      '"': '&quot;',
      "'": '&apos;',
    };
    return map[character] ?? character;
  });
}

function escapeCellText(value: unknown): string {
  const escaped = String(value).replace(
    // eslint-disable-next-line no-control-regex
    /_x[0-9a-f]{4}_|[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/gi,
    (match) => {
      if (match.length > 1) return '_x005F_' + match.slice(1);
      return '_x' + match.charCodeAt(0).toString(16).padStart(4, '0') + '_';
    },
  );
  return escapeXML(escaped);
}

function columnLabel(index: number): string {
  let label = '';
  let number = index + 1;
  while (number > 0) {
    number--;
    label = String.fromCharCode(65 + (number % 26)) + label;
    number = Math.floor(number / 26);
  }
  return label;
}

function worksheetXML(rows: unknown[][]): string {
  if (rows.length > MAX_ROWS) throw new Error('This sheet has more rows than Excel can store.');
  const widths: number[] = [];
  const data = rows
    .map((row, rowIndex) => {
      if (row.length > MAX_COLUMNS) throw new Error('This sheet has more columns than Excel can store.');
      const rowNumber = rowIndex + 1;
      const style = rowIndex === 0 ? ' s="1"' : '';
      const cells = row
        .map((value, column) => {
          if (value == null || value === '') return '';
          const length = String(value)
            .split(/[\r\n]/)
            .reduce((max, line) => Math.max(max, line.length), 0);
          widths[column] = Math.max(widths[column] ?? 10, Math.min(56, length + 3));
          const label = columnLabel(column) + rowNumber;
          if (typeof value === 'number' && Number.isFinite(value)) {
            return '<c r="' + label + '"' + style + '><v>' + value + '</v></c>';
          }
          if (typeof value === 'boolean') {
            return '<c r="' + label + '"' + style + ' t="b"><v>' + Number(value) + '</v></c>';
          }
          return (
            '<c r="' +
            label +
            '"' +
            style +
            ' t="inlineStr"><is><t xml:space="preserve">' +
            escapeCellText(value) +
            '</t></is></c>'
          );
        })
        .join('');
      return cells ? '<row r="' + rowNumber + '">' + cells + '</row>' : '';
    })
    .join('');

  const columns = widths
    .map((width, index) => {
      const number = index + 1;
      return '<col min="' + number + '" max="' + number + '" width="' + width + '" customWidth="1"/>';
    })
    .join('');

  const filter =
    widths.length && rows.length > 1
      ? '<autoFilter ref="A1:' + columnLabel(widths.length - 1) + rows.length + '"/>'
      : '';
  const views =
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>';
  return (
    XML_HEADER +
    '<worksheet xmlns="' +
    SPREADSHEET_NS +
    '">' +
    views +
    (columns ? '<cols>' + columns + '</cols>' : '') +
    '<sheetData>' +
    data +
    '</sheetData>' +
    filter +
    '</worksheet>'
  );
}

function uniqueSheetNames(sheets: SheetData[]): string[] {
  const used = new Set<string>();
  return sheets.map((sheet, index) => {
    const base =
      String(sheet.name || '')
        .replace(/[[\]:*?/\\]/g, ' ')
        .trim()
        .replace(/^'+|'+$/g, '') || `Sheet ${index + 1}`;
    let name = base.slice(0, 31).replace(/'+$/, '');
    for (let attempt = 2; used.has(name.toLowerCase()); attempt++) {
      const suffix = ` (${attempt})`;
      name = base.slice(0, 31 - suffix.length) + suffix;
    }
    used.add(name.toLowerCase());
    return escapeXML(name);
  });
}

function styleXML(): string {
  return (
    XML_HEADER +
    '<styleSheet xmlns="' +
    SPREADSHEET_NS +
    '">' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FF20483B"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
  );
}

function zipWorkbook(entries: Array<[string, string]>): Blob {
  const files: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  let directorySize = 0;
  for (const [path, source] of entries) {
    const name = encoder.encode(path);
    const data = encoder.encode(source);
    const crc = crc32(data);

    const header = new Uint8Array(30 + name.length);
    const file = new DataView(header.buffer);
    file.setUint32(0, 0x04034b50, true);
    file.setUint16(4, 20, true);
    file.setUint16(6, 0x0800, true);
    file.setUint16(12, 0x0021, true);
    file.setUint32(14, crc, true);
    file.setUint32(18, data.length, true);
    file.setUint32(22, data.length, true);
    file.setUint16(26, name.length, true);
    header.set(name, 30);
    files.push(header, data);

    const central = new Uint8Array(46 + name.length);
    const record = new DataView(central.buffer);
    record.setUint32(0, 0x02014b50, true);
    record.setUint16(4, 20, true);
    record.setUint16(6, 20, true);
    record.setUint16(8, 0x0800, true);
    record.setUint16(14, 0x0021, true);
    record.setUint32(16, crc, true);
    record.setUint32(20, data.length, true);
    record.setUint32(24, data.length, true);
    record.setUint16(28, name.length, true);
    record.setUint32(42, offset, true);
    central.set(name, 46);
    directory.push(central);
    directorySize += central.length;
    offset += header.length + data.length;
  }
  const end = new Uint8Array(22);
  const trailer = new DataView(end.buffer);
  trailer.setUint32(0, 0x06054b50, true);
  trailer.setUint16(8, entries.length, true);
  trailer.setUint16(10, entries.length, true);
  trailer.setUint32(12, directorySize, true);
  trailer.setUint32(16, offset, true);
  return new Blob([...files, ...directory, end], { type: WORKBOOK_MIME });
}

export function buildWorkbook(sheets: SheetData[]): Blob {
  if (!sheets.length) throw new Error('Add a sheet before saving the workbook.');
  const names = uniqueSheetNames(sheets);
  const indexes = sheets.map((_, index) => index + 1);
  const contentNamespace = 'http://schemas.openxmlformats.org/package/2006/content-types';
  const mimePrefix = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  const worksheetTypes = indexes
    .map(
      (index) =>
        '<Override PartName="/xl/worksheets/sheet' + index + '.xml" ContentType="' + mimePrefix + 'worksheet+xml"/>',
    )
    .join('');
  const sheetNames = names
    .map((name, index) => '<sheet name="' + name + '" sheetId="' + (index + 1) + '" r:id="rId' + (index + 1) + '"/>')
    .join('');
  const sheetRelations = indexes
    .map(
      (index) =>
        '<Relationship Id="rId' + index + '" Type="' + OFFICE_RELS + '/worksheet" Target="worksheets/sheet' + index + '.xml"/>',
    )
    .join('');
  const entries: Array<[string, string]> = [
    [
      '[Content_Types].xml',
      XML_HEADER +
        '<Types xmlns="' +
        contentNamespace +
        '">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="' +
        mimePrefix +
        'sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="' +
        mimePrefix +
        'styles+xml"/>' +
        worksheetTypes +
        '</Types>',
    ],
    [
      '_rels/.rels',
      XML_HEADER +
        '<Relationships xmlns="' +
        PACKAGE_RELS +
        '">' +
        '<Relationship Id="rId1" Type="' +
        OFFICE_RELS +
        '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    ],
    [
      'xl/workbook.xml',
      XML_HEADER +
        '<workbook xmlns="' +
        SPREADSHEET_NS +
        '" xmlns:r="' +
        OFFICE_RELS +
        '">' +
        '<bookViews><workbookView/></bookViews><sheets>' +
        sheetNames +
        '</sheets></workbook>',
    ],
    [
      'xl/_rels/workbook.xml.rels',
      XML_HEADER +
        '<Relationships xmlns="' +
        PACKAGE_RELS +
        '">' +
        sheetRelations +
        '<Relationship Id="rId' +
        (sheets.length + 1) +
        '" Type="' +
        OFFICE_RELS +
        '/styles" Target="styles.xml"/></Relationships>',
    ],
    ['xl/styles.xml', styleXML()],
    ...sheets.map((sheet, index): [string, string] => [
      'xl/worksheets/sheet' + (index + 1) + '.xml',
      worksheetXML(sheet.rows),
    ]),
  ];
  return zipWorkbook(entries);
}

export function inventoryWorkbookRows(stock: StockLot[]): unknown[][] {
  return [
    [
      'Part Number',
      'Value',
      'Type',
      'Footprint',
      'QTY',
      'Drawer',
      'Starting Position',
      'Places Used',
      'Description',
      'Manufacturer',
      'Supplier',
      'Supplier Part Number',
      'Notes',
    ],
    ...stock.map((lot) => [
      lot.mpn,
      lot.value,
      lot.type,
      lot.footprint,
      lot.qty,
      lot.drawer,
      lot.slot ?? '',
      lot.span,
      lot.description,
      lot.manufacturer,
      lot.supplier,
      lot.supplierPartNumber,
      lot.notes,
    ]),
  ];
}

export function assemblyWorkbook(plan: AssemblyPlan, boardCount: number, stock: StockLot[]): Blob {
  const rows: unknown[][] = [
    [
      'References',
      'Part Number',
      'Type',
      'Value',
      'Footprint',
      'Boards',
      'Qty per Board',
      'Total Needed for BOM Line',
      'Drawer',
      'First Place',
      'Last Place',
      'Qty to Pick',
      'BOM Row',
      'Supplier Part Number',
    ],
  ];
  const lots = new Map(stock.map((lot) => [lot.id, lot]));
  for (const line of plan.rows) {
    for (const allocation of line.allocations) {
      const lot = lots.get(allocation.lotId);
      rows.push([
        line.reference,
        lot?.mpn || line.mpn,
        lot?.type || line.type,
        lot?.value || line.value,
        lot?.footprint || line.footprint,
        Number(boardCount),
        line.perBoard,
        line.required,
        allocation.drawer,
        allocation.slot,
        allocation.slot + allocation.span - 1,
        allocation.qty,
        line.sourceRow,
        lot?.supplierPartNumber || line.supplierPartNumber,
      ]);
    }
  }
  return buildWorkbook([
    { name: 'Pick List', rows },
    { name: 'Components', rows: inventoryWorkbookRows(stock) },
  ]);
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
