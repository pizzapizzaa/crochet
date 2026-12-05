import { describe, expect, it } from 'vitest';
import { aspect, commitPixel, emptyPixel, escapeSvg, fillPixel, imageDimensions, paintLine, parsePixel,
  parsePixelJson, pixelSvg, quantizePixels, resizePixel, stitchCounts, travelPixel, writtenRows } from '../src/lib/pixelArt';

const chart = () => resizePixel(emptyPixel(), 3, 3);
describe('pixel chart validation', () => {
  it('round-trips a chart and copies nested values', () => {
    const doc = chart(), parsed = parsePixelJson(JSON.stringify(doc));
    expect(parsed).toEqual(doc);
    parsed.cells[0] = 0;
    expect(doc.cells[0]).toBe(-1);
  });
  it.each([
    { width: 0 }, { width: 151 }, { height: 2.5 }, { width: NaN },
    { version: 2 }, { cells: [] }, { craft: 'html' }, { work: 'other' },
    { palette: [] }, { palette: [{ name: 'A', hex: 'url(javascript:bad)' }] },
    { title: '' }, { title: 'x'.repeat(101) }, { title: 'a\nb' },
    { stitchesPer10: 0 }, { rowsPer10: Infinity }, { stitchesPer10: 100, rowsPer10: 1 },
    { unexpected: true }, { cells: Array(9).fill(3) }, { cells: Array(9).fill(-2) },
    { cells: Array(9).fill(.5) }, { palette: Array(33).fill({ name: 'A', hex: '#123456' }) },
  ])('rejects invalid fields %j', fields => expect(() => parsePixel({ ...chart(), ...fields })).toThrow());
  it('rejects prototype-like keys and oversized JSON', () => {
    expect(() => parsePixelJson(JSON.stringify(chart()).replace('"version":1', '"version":1,"__proto__":{}'))).toThrow();
    expect(() => parsePixelJson(' '.repeat(250001))).toThrow();
    expect(() => parsePixelJson('{"version":')).toThrow();
  });
});
describe('painting and history', () => {
  it('paints continuous horizontal, diagonal and reverse strokes without mutating input', () => {
    const doc = chart();
    expect(paintLine(doc, [0, 0], [2, 0], 0).cells.slice(0, 3)).toEqual([0, 0, 0]);
    expect(paintLine(doc, [2, 2], [0, 0], 1).cells).toEqual([1, -1, -1, -1, 1, -1, -1, -1, 1]);
    expect(doc.cells.every(c => c === -1)).toBe(true);
    expect(paintLine(paintLine(doc, [0, 0], [2, 0], 0), [1, 0], [1, 0], -1).cells[1]).toBe(-1);
  });
  it('fills only connected four-way cells and never wraps row edges', () => {
    const doc = { ...chart(), cells: [-1, 0, -1, 0, -1, 0, -1, 0, -1] };
    expect(fillPixel(doc, 0, 0, 1).cells).toEqual([1, 0, -1, 0, -1, 0, -1, 0, -1]);
    expect(fillPixel(doc, 0, 0, -1)).toBe(doc);
    expect(stitchCounts(fillPixel(chart(), 1, 1, 2))).toEqual([0, 0, 9]);
  });
  it('records a gesture once, undoes/redoes, and drops redo after a new edit', () => {
    const initial = { past: [], present: chart(), future: [] };
    const stroke = paintLine(paintLine(initial.present, [0, 0], [1, 0], 0), [1, 0], [2, 1], 0);
    const history = commitPixel(initial, stroke);
    expect(history.past).toHaveLength(1);
    expect(commitPixel(history, stroke)).toBe(history);
    const undone = travelPixel(history, false);
    expect(undone.present).toEqual(initial.present);
    expect(travelPixel(undone, true).present).toEqual(stroke);
    expect(commitPixel(undone, fillPixel(undone.present, 0, 0, 1)).future).toEqual([]);
    expect(travelPixel(initial, false)).toBe(initial);
  });
  it('caps undo snapshots', () => {
    let history = { past: [], present: chart(), future: [] } as Parameters<typeof commitPixel>[0];
    for (let i = 0; i < 60; i++) history = commitPixel(history, { ...history.present, title: `Chart ${i}` });
    expect(history.past).toHaveLength(40);
  });
});
describe('resize, gauge, counts and instructions', () => {
  it('anchors resizing to the bottom left and preserves cell indices', () => {
    const doc = { ...chart(), cells: [0, 0, 0, 1, 1, 1, 2, 2, 2] };
    expect(resizePixel(doc, 2, 2).cells).toEqual([1, 1, 2, 2]);
    expect(resizePixel(doc, 4, 4).cells).toEqual([-1, -1, -1, -1, 0, 0, 0, -1, 1, 1, 1, -1, 2, 2, 2, -1]);
    expect(() => resizePixel(doc, 0, 1)).toThrow();
  });
  it('counts colors and reads alternating bottom-up color runs', () => {
    const doc = { ...chart(), cells: [0, 0, -1, 1, 0, 0, 0, 1, 1] };
    expect(stitchCounts(doc)).toEqual([5, 3, 0]);
    expect(writtenRows(doc)).toEqual([
      'Row 1 (right to left): 2 C2 (Cream), 1 C1 (Forest).',
      'Row 2 (left to right): 1 C2 (Cream), 2 C1 (Forest).',
      'Row 3 (right to left): 1 blank, 2 C1 (Forest).',
    ]);
    expect(writtenRows({ ...doc, work: 'round' })[1]).toBe('Round 2 (right to left): 2 C1 (Forest), 1 C2 (Cream).');
  });
  it('uses square crochet and height/width = stitches/rows for knitting', () => {
    expect(aspect(emptyPixel())).toBe(1);
    expect(aspect({ ...emptyPixel(), craft: 'knitting' })).toBe(.75);
  });
});
describe('local image conversion and chart export', () => {
  it('maps nearest palette colors and leaves transparent pixels blank', () => {
    const doc = resizePixel(emptyPixel(), 2, 1);
    expect(quantizePixels(doc, [0, 106, 89, 255, 255, 244, 219, 0]).cells).toEqual([0, -1]);
    expect(() => quantizePixels(doc, [])).toThrow();
  });
  it('checks image dimensions before decoding and rejects oversized or foreign files', () => {
    const bytes = new Uint8Array(24), view = new DataView(bytes.buffer);
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
    view.setUint32(8, 13); view.setUint32(12, 0x49484452);
    view.setUint32(16, 100); view.setUint32(20, 200);
    expect(imageDimensions(bytes)).toEqual([100, 200]);
    view.setUint32(16, 5000);
    expect(() => imageDimensions(bytes)).toThrow();
    expect(() => imageDimensions(new TextEncoder().encode('<svg/>'))).toThrow();
    expect(() => imageDimensions(new Uint8Array([255, 216, 255, 192, 0]))).toThrow();
    expect(imageDimensions(new Uint8Array([255, 216, 255, 192, 0, 8, 8, 0, 20, 0, 30, 1]))).toEqual([30, 20]);
  });
  it('escapes title and legend text, includes counts, and allows grid-free SVG', () => {
    const doc = { ...chart(), title: '<script>&"\'', palette: [{ name: '<evil & color>', hex: '#123456' }] };
    const svg = pixelSvg(doc);
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;&amp;&quot;&apos;');
    expect(svg).toContain('&lt;evil &amp; color&gt;');
    expect(svg).toContain('0 stitches');
    expect(escapeSvg('&<>"\'')).toBe('&amp;&lt;&gt;&quot;&apos;');
    expect(pixelSvg(doc, false)).not.toContain('stroke-width=".5"');
  });
  it('sizes small exports to accommodate maximum title and legend lengths', () => {
    const doc = { ...resizePixel(emptyPixel(), 1, 1), title: 'W'.repeat(100), palette: [{ name: 'W'.repeat(40), hex: '#123456' }] };
    expect(pixelSvg(doc)).toContain('width="1908"');
  });
  it('centers row labels inside gauge-proportioned stitches without overlapping', () => {
    const doc = { ...chart(), craft: 'knitting' as const, stitchesPer10: 6, rowsPer10: 24 };
    expect(pixelSvg(doc)).toContain('y="58" dominant-baseline="middle" font-size="4">3 ←');
    expect(pixelSvg(doc)).toContain('y="62" dominant-baseline="middle" font-size="4">2 →');
  });
});
