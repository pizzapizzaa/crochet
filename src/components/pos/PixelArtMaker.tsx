import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { aspect, commitPixel, emptyPixel, fillPixel, imageDimensions, MAX_IMAGE_BYTES, MAX_JSON_BYTES, MAX_PALETTE,
  paintLine, parsePixel, parsePixelJson, pixelSvg, quantizePixels, resizePixel, rowDirection, stitchCounts,
  travelPixel, writtenRows, type PixelDocument, type PixelHistory } from '../../lib/pixelArt';

const RECOVERY_KEY = 'zippyzack-pixel-art-device-v1';
type Tool = 'pencil' | 'eraser' | 'fill' | 'eyedropper';
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function PixelArtMaker({ active }: { active: boolean }) {
  const [history, setHistory] = useState<PixelHistory>(() => ({ past: [], present: emptyPixel(), future: [] }));
  const historyRef = useRef(history), current = useRef(history.present);
  const [doc, setDoc] = useState(history.present);
  const [ready, setReady] = useState(false);
  const [storage, setStorage] = useState('Loading device-only recovery…');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tool, setTool] = useState<Tool>('pencil');
  const [panMode, setPanMode] = useState(false);
  const [color, setColor] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [grid, setGrid] = useState(true);
  const [size, setSize] = useState({ width: '24', height: '24' });
  const [cursor, setCursor] = useState<[number, number]>([0, 0]);
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<{ id: number; last: [number, number]; tool: Tool; color: number } | null>(null);
  const panGesture = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
  const generation = useRef(0);
  const imageRequest = useRef(0);
  const cellWidth = 18 * zoom, cellHeight = cellWidth * aspect(doc), margin = 48;

  function preview(next: PixelDocument) { current.current = next; setDoc(next); }
  function applyHistory(next: PixelHistory) {
    historyRef.current = next; setHistory(next); preview(next.present); generation.current++;
    setSize({ width: String(next.present.width), height: String(next.present.height) });
    setCursor(point => [Math.min(point[0], next.present.width - 1), Math.min(point[1], next.present.height - 1)]);
    setColor(previous => Math.min(previous, next.present.palette.length - 1));
  }
  function finish() {
    if (!gesture.current) return;
    gesture.current = null;
    applyHistory(commitPixel(historyRef.current, current.current));
  }
  function change(next: PixelDocument) {
    finish();
    try { applyHistory(commitPixel(historyRef.current, parsePixel(next))); setError(''); }
    catch (reason) { setError((reason as Error).message); }
  }
  useEffect(() => {
    try {
      const saved = localStorage.getItem(RECOVERY_KEY);
      if (saved) { const recovered = parsePixelJson(saved); applyHistory({ past: [], present: recovered, future: [] }); setNotice('Recovered your pixel chart from this device.'); }
    } catch { setError('Device recovery could not be read. Import a JSON backup to recover your chart.'); }
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    try { localStorage.setItem(RECOVERY_KEY, JSON.stringify(history.present)); setStorage('Saved on this device only — not synced to your account or cloud Pattern Maker.'); }
    catch { setStorage('Device storage unavailable. Download JSON to keep your work.'); }
  }, [history.present, ready]);
  useEffect(() => { if (!active) finish(); }, [active]);
  useEffect(() => {
    const element = canvas.current, ctx = element?.getContext('2d');
    if (!element || !ctx) return;
    const logicalWidth = margin + doc.width * cellWidth + 2, logicalHeight = doc.height * cellHeight + 2;
    const scale = Math.min(1, 4096 / logicalWidth, 4096 / logicalHeight, Math.sqrt(8_000_000 / (logicalWidth * logicalHeight)));
    element.width = Math.max(1, Math.floor(logicalWidth * scale));
    element.height = Math.max(1, Math.floor(logicalHeight * scale));
    element.style.width = `${logicalWidth}px`; element.style.height = `${logicalHeight}px`;
    ctx.scale(element.width / logicalWidth, element.height / logicalHeight);
    ctx.fillStyle = '#f8f5ed'; ctx.fillRect(0, 0, logicalWidth, logicalHeight);
    ctx.font = `${Math.min(11, cellHeight)}px sans-serif`; ctx.textBaseline = 'middle';
    for (let y = 0; y < doc.height; y++) {
      ctx.fillStyle = '#36584d';
      const row = doc.height - y;
      ctx.fillText(`${row} ${rowDirection(doc, row) === 'right to left' ? '←' : '→'}`, 3, (y + .5) * cellHeight);
      for (let x = 0; x < doc.width; x++) {
        const value = doc.cells[y * doc.width + x], left = margin + x * cellWidth, top = y * cellHeight;
        ctx.fillStyle = value === -1 ? '#ffffff' : doc.palette[value].hex;
        ctx.fillRect(left, top, cellWidth, cellHeight);
        if (value === -1) { ctx.fillStyle = '#c5d0ca'; ctx.fillRect(left + cellWidth / 2, top + cellHeight / 2, 1, 1); }
      }
    }
    if (grid) {
      ctx.strokeStyle = '#84978c'; ctx.lineWidth = .5; ctx.beginPath();
      for (let x = 0; x <= doc.width; x++) { ctx.moveTo(margin + x * cellWidth, 0); ctx.lineTo(margin + x * cellWidth, doc.height * cellHeight); }
      for (let y = 0; y <= doc.height; y++) { ctx.moveTo(margin, y * cellHeight); ctx.lineTo(margin + doc.width * cellWidth, y * cellHeight); }
      ctx.stroke();
    }
    ctx.strokeStyle = '#ed7c1c'; ctx.lineWidth = 2;
    ctx.strokeRect(margin + cursor[0] * cellWidth + 1, cursor[1] * cellHeight + 1, Math.max(1, cellWidth - 2), Math.max(1, cellHeight - 2));
  }, [doc, zoom, grid, cursor]);

  function point(event: PointerEvent<HTMLCanvasElement>): [number, number] | null {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.floor(((event.clientX - rect.left) * (margin + doc.width * cellWidth + 2) / rect.width - margin) / cellWidth);
    const y = Math.floor((event.clientY - rect.top) * (doc.height * cellHeight + 2) / rect.height / cellHeight);
    return x >= 0 && y >= 0 && x < doc.width && y < doc.height ? [x, y] : null;
  }
  function perform(at: [number, number], selectedTool = tool, selectedColor = color) {
    const base = current.current;
    if (selectedTool === 'eyedropper') {
      const picked = base.cells[at[1] * base.width + at[0]];
      if (picked >= 0) { setColor(picked); setTool('pencil'); }
      else setNotice('This cell is blank; no palette color to pick.');
    } else if (selectedTool === 'fill') change(fillPixel(base, ...at, selectedColor));
    else change(paintLine(base, at, at, selectedTool === 'eraser' ? -1 : selectedColor));
  }
  async function importJson(file: File) {
    try {
      if (file.size > MAX_JSON_BYTES) throw new Error('Chart JSON is too large (maximum 250 KB).');
      const version = generation.current;
      const next = parsePixelJson(await file.text());
      if (version !== generation.current) throw new Error('Chart changed during import. Please import again.');
      change(next); setNotice('Imported chart. Undo restores your previous chart.');
    } catch (reason) { setError((reason as Error).message); }
  }
  async function importImage(file: File) {
    const request = ++imageRequest.current, version = generation.current, snapshot = current.current;
    setBusy(true); setError('');
    let bitmap: ImageBitmap | undefined;
    try {
      if (file.size > MAX_IMAGE_BYTES) throw new Error('Image is too large (maximum 8 MB).');
      const dimensions = imageDimensions(new Uint8Array(await file.arrayBuffer()));
      bitmap = await createImageBitmap(file, { imageOrientation: 'none' });
      if (bitmap.width !== dimensions[0] || bitmap.height !== dimensions[1]) throw new Error('Decoded dimensions do not match the image header.');
      const surface = document.createElement('canvas');
      surface.width = snapshot.width; surface.height = snapshot.height;
      const ctx = surface.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Image conversion is not available in this browser.');
      ctx.drawImage(bitmap, 0, 0, surface.width, surface.height);
      const next = quantizePixels(snapshot, ctx.getImageData(0, 0, surface.width, surface.height).data);
      if (version !== generation.current || request !== imageRequest.current) throw new Error('Chart changed during conversion. Import the image again.');
      change(next); setNotice('Image converted locally to the current grid and palette. Transparent pixels are blank; image is stretched to fit.');
    } catch (reason) { setError((reason as Error).message); }
    finally { bitmap?.close(); if (request === imageRequest.current) setBusy(false); }
  }
  async function exportPng() {
    setBusy(true); setError('');
    const svg = pixelSvg(current.current, grid), url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
      const image = new Image();
      await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('Could not render the chart.')); image.src = url; });
      const scale = Math.min(1, Math.sqrt(16_000_000 / (image.width * image.height)), 8192 / image.height, 8192 / image.width);
      const surface = document.createElement('canvas');
      surface.width = Math.max(1, Math.floor(image.width * scale)); surface.height = Math.max(1, Math.floor(image.height * scale));
      const ctx = surface.getContext('2d');
      if (!ctx) throw new Error('PNG export is not available.');
      ctx.drawImage(image, 0, 0, surface.width, surface.height);
      const blob = await new Promise<Blob>((resolve, reject) => surface.toBlob(result => result ? resolve(result) : reject(new Error('Could not encode PNG.')), 'image/png'));
      download(blob, 'pixel-chart.png'); setNotice('PNG chart and legend exported.');
    } catch (reason) { setError((reason as Error).message); }
    finally { URL.revokeObjectURL(url); setBusy(false); }
  }
  const counts = stitchCounts(doc), blanks = doc.cells.filter(c => c === -1).length;
  return <section className="pixel-maker" aria-label="Pixel Art Maker">
    <header className="pixel-header"><h1>Pixel Art Maker</h1><p>Original stitch-grid editor for colorwork charts.</p></header>
    <p className="pixel-storage" role="status">{storage}</p>
    {error && <p className="pixel-error" role="alert">{error}</p>}
    <p role="status" className="pixel-notice">{busy ? 'Processing locally…' : notice}</p>
    <fieldset disabled={busy || !ready} className="pixel-controls">
      <legend>Chart settings and files</legend>
      <label>Chart name<input maxLength={100} value={doc.title} onChange={e => change({ ...doc, title: e.target.value })} /></label>
      <label>Columns<input type="number" min="1" max="150" step="1" value={size.width} onChange={e => setSize({ ...size, width: e.target.value })} /></label>
      <label>Rows<input type="number" min="1" max="150" step="1" value={size.height} onChange={e => setSize({ ...size, height: e.target.value })} /></label>
      <button type="button" onClick={() => {
        try { change(resizePixel(doc, Number(size.width), Number(size.height))); setNotice('Resized from the lower-left origin. Cropped cells can be restored with Undo.'); }
        catch (reason) { setError((reason as Error).message); }
      }}>Resize grid</button>
      <label>Craft<select value={doc.craft} onChange={e => change({ ...doc, craft: e.target.value as PixelDocument['craft'] })}>
        <option value="crochet">Crochet (square stitches)</option><option value="knitting">Knitting (gauge proportions)</option>
      </select></label>
      {doc.craft === 'knitting' && <>
        <label>Stitches per 10 cm<input type="number" min="1" max="100" step="0.5" value={doc.stitchesPer10} onChange={e => change({ ...doc, stitchesPer10: Number(e.target.value) })} /></label>
        <label>Rows per 10 cm<input type="number" min="1" max="100" step="0.5" value={doc.rowsPer10} onChange={e => change({ ...doc, rowsPer10: Number(e.target.value) })} /></label>
      </>}
      <label>Work direction<select value={doc.work} onChange={e => change({ ...doc, work: e.target.value as PixelDocument['work'] })}>
        <option value="flat">Flat: alternate directions</option><option value="round">Round: right to left</option>
      </select></label>
      <button type="button" onClick={() => download(new Blob([JSON.stringify(doc)], { type: 'application/json' }), 'pixel-chart.json')}>Save JSON</button>
      <label className="pixel-file">Import JSON<input type="file" accept=".json,application/json" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importJson(f); }} /></label>
      <label className="pixel-file">Import image (PNG/JPEG, ≤8 MB)<input type="file" accept="image/png,image/jpeg" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importImage(f); }} /></label>
      <button type="button" onClick={() => download(new Blob([pixelSvg(doc, grid)], { type: 'image/svg+xml' }), 'pixel-chart.svg')}>Export SVG + legend</button>
      <button type="button" onClick={() => void exportPng()}>Export PNG + legend</button>
      <button type="button" onClick={() => { if (window.confirm('Replace this chart with a blank chart? Undo will restore it.')) change(emptyPixel()); }}>New chart</button>
    </fieldset>
    <div className="pixel-toolbar" aria-label="Drawing tools">
      {(['pencil', 'eraser', 'fill', 'eyedropper'] as Tool[]).map(value => <button type="button" key={value} disabled={busy || !ready} aria-pressed={tool === value} onClick={() => setTool(value)}>{value === 'fill' ? 'Flood fill' : value[0].toUpperCase() + value.slice(1)}</button>)}
      <button type="button" disabled={!history.past.length || busy} onClick={() => { finish(); applyHistory(travelPixel(historyRef.current, false)); }}>Undo</button>
      <button type="button" disabled={!history.future.length || busy} onClick={() => { finish(); applyHistory(travelPixel(historyRef.current, true)); }}>Redo</button>
      <label><input type="checkbox" checked={grid} onChange={e => setGrid(e.target.checked)} /> Grid lines</label>
      <label>Zoom<select value={zoom} onChange={e => setZoom(Number(e.target.value))}>{[.5, .75, 1, 1.5, 2, 3].map(n => <option key={n} value={n}>{n * 100}%</option>)}</select></label>
    </div>
    <div className="pixel-workspace">
      <aside className="pixel-palette" aria-label="Palette and stitch counts">
        <h2>Palette · {doc.palette.length}/{MAX_PALETTE}</h2>
        {doc.palette.map((entry, index) => <div className="pixel-color" key={index}>
          <button type="button" disabled={busy} aria-pressed={color === index} aria-label={`Use C${index + 1}: ${entry.name}`} onClick={() => setColor(index)}><span style={{ backgroundColor: entry.hex }} />C{index + 1} · {counts[index]} stitches</button>
          <label>Color {index + 1} name<input disabled={busy} maxLength={40} value={entry.name} onChange={e => change({ ...doc, palette: doc.palette.map((c, i) => i === index ? { ...c, name: e.target.value } : c) })} /></label>
          <label>Color {index + 1}<input disabled={busy} type="color" value={entry.hex} onChange={e => change({ ...doc, palette: doc.palette.map((c, i) => i === index ? { ...c, hex: e.target.value } : c) })} /></label>
        </div>)}
        <button type="button" disabled={doc.palette.length >= MAX_PALETTE || busy} onClick={() => { change({ ...doc, palette: [...doc.palette, { name: `Color ${doc.palette.length + 1}`, hex: '#355c7d' }] }); setColor(doc.palette.length); }}>Add color</button>
        <p>{blanks} blank / {doc.width * doc.height} cells</p>
        <p>Blank means unassigned, not a stitch. Image import uses these colors; configure the palette first.</p>
      </aside>
      <div className="pixel-chart-area">
        <p id="pixel-help">Draw with mouse, pen or touch. Keyboard: arrow keys move the orange cursor; Space/Enter applies the selected tool. Row 1 starts at bottom right. Scroll to explore large grids.</p>
        <div className="pixel-chart-modes" role="group" aria-label="Chart interaction mode">
          <button type="button" aria-pressed={!panMode} onClick={() => setPanMode(false)}>Draw chart</button>
          <button type="button" aria-pressed={panMode} onClick={() => setPanMode(true)}>Pan / scroll</button>
        </div>
        <div className={`pixel-scroll${panMode ? ' pixel-pan-mode' : ''}`}>
          <canvas ref={canvas} tabIndex={0} role="application" aria-label="Editable pixel stitch chart" aria-describedby="pixel-help pixel-cursor"
            onKeyDown={e => {
              if (!active || busy || !ready) return;
              if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
                e.preventDefault();
                setCursor(([x, y]) => [Math.max(0, Math.min(doc.width - 1, x + (e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0))),
                  Math.max(0, Math.min(doc.height - 1, y + (e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0)))]);
              } else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); perform(cursor); }
              else if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())) {
                e.preventDefault(); finish(); applyHistory(travelPixel(historyRef.current, e.shiftKey || e.key.toLowerCase() === 'y'));
              }
            }}
            onPointerDown={e => {
              if (!active || busy || !ready || e.button !== 0) return;
              if (panMode) {
                const viewport = e.currentTarget.parentElement;
                if (!viewport) return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                panGesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
                return;
              }
              if (gesture.current) return;
              const at = point(e); if (!at) return;
              e.preventDefault(); e.currentTarget.focus(); setCursor(at);
              if (tool === 'fill' || tool === 'eyedropper') { perform(at); return; }
              gesture.current = { id: e.pointerId, last: at, tool, color };
              e.currentTarget.setPointerCapture(e.pointerId);
              preview(paintLine(current.current, at, at, tool === 'eraser' ? -1 : color));
            }}
            onPointerMove={e => {
              const pan = panGesture.current;
              if (pan?.id === e.pointerId) {
                const viewport = e.currentTarget.parentElement;
                if (viewport) {
                  viewport.scrollLeft = pan.left + pan.x - e.clientX;
                  viewport.scrollTop = pan.top + pan.y - e.clientY;
                }
                return;
              }
              const stroke = gesture.current;
              if (!stroke || stroke.id !== e.pointerId) return;
              const at = point(e);
              if (!at) return;
              preview(paintLine(current.current, stroke.last, at, stroke.tool === 'eraser' ? -1 : stroke.color));
              stroke.last = at; setCursor(at);
            }}
            onPointerUp={e => {
              if (panGesture.current?.id === e.pointerId) { panGesture.current = null; return; }
              const stroke = gesture.current;
              if (stroke?.id !== e.pointerId) return;
              const at = point(e);
              if (at) preview(paintLine(current.current, stroke.last, at, stroke.tool === 'eraser' ? -1 : stroke.color));
              finish();
            }}
            onPointerCancel={e => {
              if (panGesture.current?.id === e.pointerId) panGesture.current = null;
              if (gesture.current?.id === e.pointerId) finish();
            }}
            onLostPointerCapture={e => {
              if (panGesture.current?.id === e.pointerId) panGesture.current = null;
              if (gesture.current?.id === e.pointerId) finish();
            }}
          >Your browser needs canvas support to edit this chart.</canvas>
        </div>
        <p id="pixel-cursor" aria-live="polite">{doc.work === 'round' ? 'Round' : 'Row'} {doc.height - cursor[1]}, column {cursor[0] + 1}: {doc.cells[cursor[1] * doc.width + cursor[0]] === -1 ? 'blank' : `C${doc.cells[cursor[1] * doc.width + cursor[0]] + 1} (${doc.palette[doc.cells[cursor[1] * doc.width + cursor[0]]].name})`}. Stitch height/width: {aspect(doc).toFixed(2)}.</p>
      </div>
    </div>
    <details className="pixel-instructions"><summary>Row-by-row written color instructions</summary>
      <p>Read from the bottom up. Flat work starts right to left, alternating each row; rounds always read right to left. C1, C2, etc. identify palette colors even when names match. Color runs describe cells, not increases, turning chains or yarn technique. Assign blank cells before using the chart as a pattern.</p>
      <button type="button" onClick={() => download(new Blob([`${doc.title}\n\n${writtenRows(doc).join('\n')}`], { type: 'text/plain' }), 'pixel-instructions.txt')}>Download instructions</button>
      <ol>{writtenRows(doc).map((row, i) => <li key={i}>{row}</li>)}</ol>
    </details>
    <p className="pixel-reference">Independently implemented generic chart tools. Functional reference: <a href="https://www.stitchfiddle.com/en/help/1pej-wc93j" target="_blank" rel="noopener noreferrer">Stitch Fiddle chart and gauge help</a>. No image or pixel chart is uploaded; export JSON for a portable backup. Import replaces the current chart and can be undone.</p>
  </section>;
}
