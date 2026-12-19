/**
 * Reads the first sheet of an .xlsx file, or a .csv file, in the browser into
 * rows of cell text. No dependencies: .xlsx is a zip of XML, unpacked with the
 * browser's DecompressionStream. Legacy .xls (binary) is not supported.
 */

function columnIndex(ref) {
  const letters = String(ref || '').match(/^[A-Z]+/i)?.[0]?.toUpperCase() || 'A';
  return [...letters].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot read .xlsx files; save the sheet as CSV and import that');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzip(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This is not a valid .xlsx file');
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const files = new Map();
  const decoder = new TextDecoder();
  for (let n = 0; n < count; n += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    files.set(name, { method, compressedSize, localOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return {
    names: [...files.keys()],
    async text(name) {
      const entry = files.get(name);
      if (!entry) return null;
      const start = entry.localOffset + 30 + view.getUint16(entry.localOffset + 26, true) + view.getUint16(entry.localOffset + 28, true);
      const data = bytes.subarray(start, start + entry.compressedSize);
      const raw = entry.method === 0 ? data : entry.method === 8 ? await inflateRaw(data) : null;
      if (!raw) throw new Error('Unsupported compression in .xlsx file');
      return decoder.decode(raw);
    },
  };
}

function parseXml(text) {
  return new DOMParser().parseFromString(text, 'application/xml');
}

const byTag = (node, tag) => [...node.getElementsByTagName(tag)];

async function readXlsx(buffer) {
  const zip = await unzip(buffer);
  const sharedText = await zip.text('xl/sharedStrings.xml');
  const shared = sharedText
    ? byTag(parseXml(sharedText), 'si').map((si) => byTag(si, 't').map((t) => t.textContent).join(''))
    : [];
  // First sheet in workbook order.
  let sheetPath = null;
  const workbook = await zip.text('xl/workbook.xml');
  const rels = await zip.text('xl/_rels/workbook.xml.rels');
  if (workbook && rels) {
    const firstSheet = byTag(parseXml(workbook), 'sheet')[0];
    const relId = firstSheet?.getAttribute('r:id') || firstSheet?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const target = byTag(parseXml(rels), 'Relationship').find((rel) => rel.getAttribute('Id') === relId)?.getAttribute('Target');
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }
  if (!sheetPath || !zip.names.includes(sheetPath)) {
    sheetPath = zip.names.filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort()[0];
  }
  const sheetText = sheetPath ? await zip.text(sheetPath) : null;
  if (!sheetText) throw new Error('No worksheet found in the file');
  const rows = [];
  for (const row of byTag(parseXml(sheetText), 'row')) {
    const values = [];
    for (const cell of byTag(row, 'c')) {
      const type = cell.getAttribute('t');
      const v = byTag(cell, 'v')[0]?.textContent ?? '';
      let value;
      if (type === 's') value = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') value = byTag(cell, 't').map((t) => t.textContent).join('');
      else value = v;
      values[columnIndex(cell.getAttribute('r'))] = value;
    }
    rows.push(Array.from(values, (value) => value ?? ''));
  }
  return rows;
}

function readCsv(text) {
  const delimiter = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export async function readSpreadsheetFile(file) {
  const name = String(file?.name || '').toLowerCase();
  if (name.endsWith('.csv') || file?.type === 'text/csv') return readCsv((await file.text()).replace(/^\uFEFF/, ''));
  if (name.endsWith('.xlsx')) return readXlsx(await file.arrayBuffer());
  if (name.endsWith('.xls')) throw new Error('Old .xls files are not supported; save the sheet as .xlsx or CSV');
  throw new Error('Choose an Excel (.xlsx) or CSV file');
}
