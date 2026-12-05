export const MAX_GRID = 150;
export const MAX_PALETTE = 32;
export const MAX_JSON_BYTES = 250_000;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export type PixelColor = { name: string; hex: string };
export type PixelDocument = {
  version: 1; title: string; width: number; height: number; cells: number[];
  palette: PixelColor[]; craft: 'crochet' | 'knitting';
  stitchesPer10: number; rowsPer10: number; work: 'flat' | 'round';
};
export type PixelHistory = { past: PixelDocument[]; present: PixelDocument; future: PixelDocument[] };
export function emptyPixel(): PixelDocument {
  return { version: 1, title: 'My pixel chart', width: 24, height: 24, cells: Array(576).fill(-1),
    palette: [{ name: 'Forest', hex: '#006a59' }, { name: 'Cream', hex: '#fff4db' }, { name: 'Rose', hex: '#c45b73' }],
    craft: 'crochet', stitchesPer10: 18, rowsPer10: 24, work: 'flat' };
}
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    Object.keys(value).length !== keys.length || Object.keys(value).some(key => !keys.includes(key))) {
    throw new Error('Invalid chart fields.');
  }
  return value as Record<string, unknown>;
}
function bounded(value: unknown, min: number, max: number, integer = true): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`Expected ${integer ? 'a whole number' : 'a number'} between ${min} and ${max}.`);
  }
  return value;
}
function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('Invalid chart or color name.');
  return value;
}
export function parsePixel(value: unknown): PixelDocument {
  const v = object(value, ['version', 'title', 'width', 'height', 'cells', 'palette', 'craft', 'stitchesPer10', 'rowsPer10', 'work']);
  if (v.version !== 1 || !['crochet', 'knitting'].includes(v.craft as string) || !['flat', 'round'].includes(v.work as string)) throw new Error('Unsupported chart format.');
  const width = bounded(v.width, 1, MAX_GRID), height = bounded(v.height, 1, MAX_GRID);
  if (!Array.isArray(v.palette) || !v.palette.length || v.palette.length > MAX_PALETTE) throw new Error('Use 1–32 palette colors.');
  const palette = v.palette.map(entry => {
    const c = object(entry, ['name', 'hex']);
    if (typeof c.hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(c.hex)) throw new Error('Invalid palette color.');
    return { name: text(c.name, 40), hex: c.hex.toLowerCase() };
  });
  if (!Array.isArray(v.cells) || v.cells.length !== width * height) throw new Error('Cell count does not match the grid.');
  const stitchesPer10 = bounded(v.stitchesPer10, 1, 100, false), rowsPer10 = bounded(v.rowsPer10, 1, 100, false);
  if (stitchesPer10 / rowsPer10 < .25 || stitchesPer10 / rowsPer10 > 4) throw new Error('Stitch aspect ratio must be between 0.25 and 4.');
  return { version: 1, title: text(v.title, 100), width, height, palette,
    cells: v.cells.map(c => bounded(c, -1, palette.length - 1)),
    craft: v.craft as PixelDocument['craft'], work: v.work as PixelDocument['work'], stitchesPer10, rowsPer10 };
}
export function parsePixelJson(json: string): PixelDocument {
  if (new TextEncoder().encode(json).length > MAX_JSON_BYTES) throw new Error('Chart JSON is too large (maximum 250 KB).');
  return parsePixel(JSON.parse(json));
}
export function aspect(doc: PixelDocument) { return doc.craft === 'crochet' ? 1 : doc.stitchesPer10 / doc.rowsPer10; }
export function resizePixel(doc: PixelDocument, width: number, height: number): PixelDocument {
  bounded(width, 1, MAX_GRID); bounded(height, 1, MAX_GRID);
  // Keep the lower-left chart origin (row 1) when resizing.
  const cells = Array(width * height).fill(-1);
  for (let row = 0; row < Math.min(height, doc.height); row++) {
    for (let x = 0; x < Math.min(width, doc.width); x++) cells[(height - 1 - row) * width + x] = doc.cells[(doc.height - 1 - row) * doc.width + x];
  }
  return { ...doc, width, height, cells };
}
export function paintLine(doc: PixelDocument, from: [number, number], to: [number, number], color: number): PixelDocument {
  bounded(color, -1, doc.palette.length - 1);
  let [x, y] = from;
  const [tx, ty] = to;
  for (const n of [x, y, tx, ty]) bounded(n, 0, MAX_GRID - 1);
  const cells = [...doc.cells], dx = Math.abs(tx - x), dy = -Math.abs(ty - y), sx = x < tx ? 1 : -1, sy = y < ty ? 1 : -1;
  let error = dx + dy;
  while (true) {
    if (x < doc.width && y < doc.height) cells[y * doc.width + x] = color;
    if (x === tx && y === ty) break;
    const twice = 2 * error;
    if (twice >= dy) { error += dy; x += sx; }
    if (twice <= dx) { error += dx; y += sy; }
  }
  return { ...doc, cells };
}
export function fillPixel(doc: PixelDocument, x: number, y: number, color: number): PixelDocument {
  bounded(x, 0, doc.width - 1); bounded(y, 0, doc.height - 1); bounded(color, -1, doc.palette.length - 1);
  const start = y * doc.width + x, old = doc.cells[start];
  if (old === color) return doc;
  const cells = [...doc.cells], queue = [start];
  cells[start] = color;
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i], column = at % doc.width;
    const neighbors = [at - doc.width, at + doc.width, ...(column > 0 ? [at - 1] : []), ...(column < doc.width - 1 ? [at + 1] : [])];
    for (const next of neighbors) if (next >= 0 && next < cells.length && cells[next] === old) { cells[next] = color; queue.push(next); }
  }
  return { ...doc, cells };
}
export function commitPixel(history: PixelHistory, next: PixelDocument): PixelHistory {
  if (JSON.stringify(history.present) === JSON.stringify(next)) return history;
  return { past: [...history.past.slice(-39), history.present], present: next, future: [] };
}
export function travelPixel(history: PixelHistory, redo: boolean): PixelHistory {
  if (redo) {
    if (!history.future.length) return history;
    return { past: [...history.past.slice(-39), history.present], present: history.future[0], future: history.future.slice(1) };
  }
  if (!history.past.length) return history;
  return { past: history.past.slice(0, -1), present: history.past[history.past.length - 1], future: [history.present, ...history.future] };
}
export function stitchCounts(doc: PixelDocument): number[] {
  const counts = Array(doc.palette.length).fill(0);
  for (const cell of doc.cells) if (cell >= 0) counts[cell]++;
  return counts;
}
export function rowDirection(doc: PixelDocument, row: number) { return doc.work === 'round' || row % 2 === 1 ? 'right to left' : 'left to right'; }
export function writtenRows(doc: PixelDocument): string[] {
  return Array.from({ length: doc.height }, (_, i) => {
    const row = i + 1, direction = rowDirection(doc, row);
    const cells = doc.cells.slice((doc.height - row) * doc.width, (doc.height - row + 1) * doc.width);
    if (direction === 'right to left') cells.reverse();
    const runs: string[] = [];
    for (let at = 0; at < cells.length;) {
      let end = at + 1;
      while (end < cells.length && cells[end] === cells[at]) end++;
      runs.push(`${end - at} ${cells[at] === -1 ? 'blank' : `C${cells[at] + 1} (${doc.palette[cells[at]].name})`}`);
      at = end;
    }
    return `${doc.work === 'round' ? 'Round' : 'Row'} ${row} (${direction}): ${runs.join(', ')}.`;
  });
}
export const escapeSvg = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!));
export function pixelSvg(input: PixelDocument, grid = true): string {
  const doc = parsePixel(input), cw = 16, ch = cw * aspect(doc), margin = 54;
  const width = Math.max(420, doc.width * cw + margin * 2, doc.title.length * 18 + margin * 2,
    ...doc.palette.map(c => c.name.length * 12 + 400)), height = doc.height * ch + 100 + doc.palette.length * 24;
  const counts = stitchCounts(doc);
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="100%" height="100%" fill="white"/><g font-family="sans-serif" font-size="12" fill="#1f2a2a">`,
    `<text x="${margin}" y="24" font-size="18">${escapeSvg(doc.title)}</text>`,
    `<text x="${margin}" y="43">${doc.craft} · ${doc.work} work · ${doc.width} stitches × ${doc.height} rows</text>`];
  for (let y = 0; y < doc.height; y++) {
    const row = doc.height - y;
    parts.push(`<text x="4" y="${56 + (y + .5) * ch}" dominant-baseline="middle" font-size="${Math.min(12, ch)}">${row} ${rowDirection(doc, row) === 'right to left' ? '←' : '→'}</text>`);
    for (let x = 0; x < doc.width; x++) {
      const color = doc.cells[y * doc.width + x];
      parts.push(`<rect x="${margin + x * cw}" y="${56 + y * ch}" width="${cw}" height="${ch}" fill="${color === -1 ? '#ffffff' : doc.palette[color].hex}"${grid ? ' stroke="#899c93" stroke-width=".5"' : ''}/>`);
    }
  }
  parts.push(`<text x="${margin}" y="${doc.height * ch + 78}">Blank = unassigned (not a stitch instruction)</text>`);
  doc.palette.forEach((c, i) => {
    const y = doc.height * ch + 96 + i * 24;
    parts.push(`<rect x="${margin}" y="${y}" width="16" height="16" fill="${c.hex}" stroke="#899c93"/><text x="${margin + 24}" y="${y + 13}">C${i + 1}: ${escapeSvg(c.name)} (${c.hex}) — ${counts[i]} stitches</text>`);
  });
  return parts.join('') + '</g></svg>';
}
export function quantizePixels(doc: PixelDocument, rgba: ArrayLike<number>): PixelDocument {
  if (rgba.length !== doc.width * doc.height * 4) throw new Error('Unexpected image size.');
  const rgb = doc.palette.map(c => [1, 3, 5].map(start => parseInt(c.hex.slice(start, start + 2), 16)));
  const cells = Array.from({ length: doc.width * doc.height }, (_, i) => {
    if (rgba[i * 4 + 3] < 128) return -1;
    let best = 0, distance = Infinity;
    rgb.forEach((color, index) => {
      const d = color.reduce((sum, n, channel) => sum + (n - rgba[i * 4 + channel]) ** 2, 0);
      if (d < distance) { best = index; distance = d; }
    });
    return best;
  });
  return { ...doc, cells };
}
// Read dimensions before decoding; only PNG and JPEG raster files are accepted.
export function imageDimensions(bytes: Uint8Array): [number, number] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0, height = 0;
  if (bytes.length >= 24 && [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n) &&
    view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452) {
    width = view.getUint32(16); height = view.getUint32(20);
  } else if (bytes[0] === 255 && bytes[1] === 216) {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 255) throw new Error('Invalid JPEG.');
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 217 || marker === 218) break;
      const length = offset + 2 <= bytes.length ? view.getUint16(offset) : 0;
      if (length < 2 || offset + length > bytes.length) throw new Error('Invalid JPEG.');
      if ([192, 193, 194].includes(marker) && length >= 8) {
        height = view.getUint16(offset + 3); width = view.getUint16(offset + 5); break;
      }
      offset += length;
    }
  }
  if (width < 1 || height < 1 || width > 4096 || height > 4096 || width * height > 16_000_000) throw new Error('Use a PNG or JPEG up to 4096 × 4096 and 16 million pixels.');
  return [width, height];
}
