import { matchPositions, normalizeText } from './search-text';

/** Text of a run of text nodes that belong together (inline content between block boundaries). */
export interface TextSegment {
  text: string;
  /** Text nodes of the segment with the position of their first character in `text`. */
  pieces: { node: Text; start: number }[];
}

/**
 * Elements that end a segment: a match may span inline elements (`<b>`, `<a>`, ...) like in
 * the browser's find, but not two table cells or two blocks.
 */
const BOUNDARY = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BR', 'DD', 'DETAILS', 'DIALOG', 'DIV', 'DL',
  'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5',
  'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE',
  'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
]);
/** Elements whose content is never searched. */
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT']);

/**
 * Splits the text of `nodes` (the root nodes of one rendered item) into segments. Skipped:
 * elements with `hidden`, with `data-search-ignore` and the library's placeholders.
 */
export function collectSegments(nodes: readonly Node[]): TextSegment[] {
  const segments: TextSegment[] = [];
  let current: TextSegment | null = null;
  const close = () => {
    if (current && current.text) segments.push(current);
    current = null;
  };
  const walk = (node: Node) => {
    if (node.nodeType === 3 /* TEXT_NODE */) {
      const text = (node as Text).data;
      if (!text) return;
      current ??= { text: '', pieces: [] };
      current.pieces.push({ node: node as Text, start: current.text.length });
      current.text += text;
      return;
    }
    if (node.nodeType !== 1 /* ELEMENT_NODE */) return;
    const el = node as Element;
    if (
      SKIP.has(el.tagName) ||
      el.hasAttribute('hidden') ||
      el.hasAttribute('data-search-ignore') ||
      el.classList.contains('dh-spacer')
    ) {
      return;
    }
    const boundary = BOUNDARY.has(el.tagName);
    if (boundary) close();
    for (let child = el.firstChild; child; child = child.nextSibling) walk(child);
    if (boundary) close();
  };
  for (const node of nodes) walk(node);
  close();
  return segments;
}

/** Ranges of all matches of the normalized `query` (see `normalizeQuery`) in `nodes`, in DOM order. */
export function findRanges(nodes: readonly Node[], query: string, caseSensitive = false): Range[] {
  const ranges: Range[] = [];
  if (!query) return ranges;
  for (const segment of collectSegments(nodes)) {
    const normalized = normalizeText(segment.text, caseSensitive);
    for (const [start, end] of matchPositions(normalized.text, query)) {
      const from = normalized.map[start];
      const to = normalized.map[end - 1] + 1;
      const range = createRange(segment, from, to);
      if (range) ranges.push(range);
    }
  }
  return ranges;
}

function createRange(segment: TextSegment, from: number, to: number): Range | null {
  const startPiece = pieceAt(segment, from, false);
  const endPiece = pieceAt(segment, to, true);
  if (!startPiece || !endPiece) return null;
  const range = startPiece.node.ownerDocument.createRange();
  range.setStart(startPiece.node, from - startPiece.start);
  range.setEnd(endPiece.node, to - endPiece.start);
  return range;
}

/**
 * The piece that contains position `pos`. For an end position (`isEnd`), a position at the
 * border of two pieces belongs to the earlier one.
 */
function pieceAt(segment: TextSegment, pos: number, isEnd: boolean): { node: Text; start: number } | null {
  const pieces = segment.pieces;
  for (let i = pieces.length - 1; i >= 0; i--) {
    const piece = pieces[i];
    if (isEnd ? piece.start < pos : piece.start <= pos) return piece;
  }
  return pieces[0] ?? null;
}

// ------------------------------------------------------------------ CSS Custom Highlight API

/** Names of the highlights, for `::highlight(dh-search)` and `::highlight(dh-search-current)`. */
export const SEARCH_HIGHLIGHT = 'dh-search';
export const SEARCH_HIGHLIGHT_CURRENT = 'dh-search-current';

interface HighlightRegistryLike {
  set(name: string, highlight: unknown): void;
  delete(name: string): void;
}
type HighlightCtor = new (...ranges: Range[]) => { priority: number };

function highlightRegistry(): HighlightRegistryLike | null {
  const css = (globalThis as { CSS?: { highlights?: HighlightRegistryLike } }).CSS;
  return css?.highlights ?? null;
}

/** Ranges per owner (one per search directive), so several viewports can search at once. */
const owners = new Map<object, { all: Range[]; current: Range | null }>();

/** Replaces the ranges of `owner` and updates the page's highlights. */
export function setHighlights(owner: object, all: Range[], current: Range | null): void {
  if (all.length === 0 && !current) owners.delete(owner);
  else owners.set(owner, { all, current });
  publish();
}

function publish(): void {
  const registry = highlightRegistry();
  const Ctor = (globalThis as { Highlight?: HighlightCtor }).Highlight;
  if (!registry || !Ctor) return;
  const all: Range[] = [];
  const current: Range[] = [];
  for (const entry of owners.values()) {
    all.push(...entry.all);
    if (entry.current) current.push(entry.current);
  }
  if (all.length) registry.set(SEARCH_HIGHLIGHT, new Ctor(...all));
  else registry.delete(SEARCH_HIGHLIGHT);
  if (current.length) {
    const highlight = new Ctor(...current);
    highlight.priority = 1;
    registry.set(SEARCH_HIGHLIGHT_CURRENT, highlight);
  } else {
    registry.delete(SEARCH_HIGHLIGHT_CURRENT);
  }
}
