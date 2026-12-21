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
 * elements with `hidden`, with `data-search-ignore`, the content of a closed `<details>` (except
 * its `<summary>`) and the library's placeholders.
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
    // A closed <details> shows only its <summary>.
    const closedDetails = el.tagName === 'DETAILS' && !(el as HTMLDetailsElement).open;
    for (let child = el.firstChild; child; child = child.nextSibling) {
      if (closedDetails && (child as Element).tagName !== 'SUMMARY') continue;
      walk(child);
    }
    if (boundary) close();
  };
  for (const node of nodes) walk(node);
  close();
  return segments;
}

/**
 * Ranges of all matches of the normalized `query` (see `normalizeQuery`) in `nodes`, in DOM order.
 * With `visibleOnly`, matches the user cannot see (`display: none`, `visibility: hidden`, a
 * closed `<details>`) are left out.
 */
export function findRanges(
  nodes: readonly Node[],
  query: string,
  caseSensitive = false,
  visibleOnly = false,
): Range[] {
  const ranges: Range[] = [];
  if (!query) return ranges;
  for (const segment of collectSegments(nodes)) {
    const normalized = normalizeText(segment.text, caseSensitive);
    for (const [start, end] of matchPositions(normalized.text, query)) {
      const from = normalized.map[start];
      const to = normalized.map[end - 1] + 1;
      const range = createRange(segment, from, to);
      if (range && (!visibleOnly || isRangeVisible(range))) ranges.push(range);
    }
  }
  return ranges;
}

/**
 * Whether the text of `range` is rendered and not `visibility: hidden`. Without layout APIs
 * (server, tests) every range counts as visible.
 */
export function isRangeVisible(range: Range): boolean {
  if (typeof range.getClientRects === 'function' && range.getClientRects().length === 0) return false;
  let el = range.startContainer.parentElement;
  const win = el?.ownerDocument.defaultView;
  if (!el || !win) return true;
  // `display: contents` has no box of its own, and checkVisibility() reports it as hidden.
  while (el.parentElement && win.getComputedStyle(el).display === 'contents') el = el.parentElement;
  const check = (el as Element & { checkVisibility?: (options?: object) => boolean }).checkVisibility;
  if (typeof check === 'function') {
    return check.call(el, { visibilityProperty: true, checkVisibilityCSS: true });
  }
  return win.getComputedStyle(el).visibility !== 'hidden';
}

/**
 * Scrolls every scroll container around `range`, and the window, so that the range is visible:
 * centered where it is not fully visible yet, untouched where it is.
 */
export function scrollRangeIntoView(range: Range): void {
  const start = range.startContainer;
  const doc = start.ownerDocument;
  const win = doc?.defaultView;
  if (!doc || !win || typeof range.getBoundingClientRect !== 'function') return;
  for (let el = start.parentElement; el && el !== doc.body && el !== doc.documentElement; el = el.parentElement) {
    const style = win.getComputedStyle(el);
    const scrollY = /auto|scroll|overlay/.test(style.overflowY) && el.scrollHeight > el.clientHeight;
    const scrollX = /auto|scroll|overlay/.test(style.overflowX) && el.scrollWidth > el.clientWidth;
    if (!scrollY && !scrollX) continue;
    const rect = range.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const top = box.top + el.clientTop;
    const left = box.left + el.clientLeft;
    if (scrollY && (rect.top < top || rect.bottom > top + el.clientHeight)) {
      el.scrollTop += rect.top - top - (el.clientHeight - rect.height) / 2;
    }
    if (scrollX && (rect.left < left || rect.right > left + el.clientWidth)) {
      el.scrollLeft += rect.left - left - (el.clientWidth - rect.width) / 2;
    }
  }
  const rect = range.getBoundingClientRect();
  const view = doc.documentElement;
  const dy = rect.top < 0 || rect.bottom > view.clientHeight ? rect.top - (view.clientHeight - rect.height) / 2 : 0;
  const dx = rect.left < 0 || rect.right > view.clientWidth ? rect.left - (view.clientWidth - rect.width) / 2 : 0;
  if (dx || dy) win.scrollBy({ left: dx, top: dy, behavior: 'instant' });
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
