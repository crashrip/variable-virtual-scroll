import { Injectable, signal } from '@angular/core';
import { type ColumnSort, type SearchHit, countMatches } from 'variable-virtual-scroll';

export interface Row {
  id: number;
  name: string;
  text: string;
  amount: number;
  status: 'open' | 'paid' | 'overdue';
}

const WORDS = (
  'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut ' +
  'labore et dolore magna aliqua enim ad minim veniam quis nostrud exercitation ullamco laboris ' +
  'nisi aliquip ex ea commodo consequat duis aute irure in reprehenderit voluptate velit esse ' +
  'cillum fugiat nulla pariatur excepteur sint occaecat cupidatat non proident sunt culpa qui ' +
  'officia deserunt mollit anim id est laborum'
).split(' ');
const NAMES = ['Anna', 'Ben', 'Clara', 'David', 'Emma', 'Felix', 'Greta', 'Hannes', 'Ida', 'Jonas'];
const STATUS: Row['status'][] = ['open', 'paid', 'overdue'];
/** Rows with an id divisible by this (except 0) get a very long text. */
export const HUGE_EVERY = 997;

/** Deterministic pseudo random numbers from a seed (mulberry32). */
function random(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Amount (cents) and status of row `id`, without generating its text (for sorting). */
function sortFields(id: number): { cents: number; status: number } {
  const r = random(id * 2654435761);
  r(); // kind
  const cents = Math.round(r() * 1_000_000);
  const status = Math.floor(r() * STATUS.length);
  return { cents, status };
}

/** Builds row `id` from its id alone, so millions of rows need no memory. */
export function createRow(id: number): Row {
  const r = random(id * 2654435761);
  const kind = r();
  const amount = Math.round(r() * 1_000_000) / 100;
  const status = STATUS[Math.floor(r() * STATUS.length)];
  // Mostly short texts, some medium, a few long ones, and every 997th row is huge (taller than
  // the viewport, with many search matches inside one row): very different row heights.
  const words =
    id > 0 && id % HUGE_EVERY === 0
      ? 1500
      : kind < 0.7
      ? 2 + Math.floor(r() * 10)
      : kind < 0.95
        ? 20 + Math.floor(r() * 50)
        : 90 + Math.floor(r() * 150);
  const text: string[] = [];
  for (let i = 0; i < words; i++) {
    text.push(WORDS[Math.floor(r() * WORDS.length)]);
  }
  return { id, name: `${NAMES[id % NAMES.length]} #${id}`, text: text.join(' '), amount, status };
}

/**
 * Array-like list of rows that are generated on access. `cdkVirtualFor` only uses `length`
 * and `slice()`, so this stands in for an array of millions of rows. `order` maps an index to
 * a row id (sorting), `reversed` reverses the result.
 */
export class LazyRows {
  private readonly cache = new Map<number, Row>();

  constructor(
    readonly length: number,
    readonly reversed = false,
    private readonly order: Uint32Array | null = null,
  ) {}

  idAt(index: number): number {
    const i = this.reversed ? this.length - 1 - index : index;
    return this.order ? this.order[i] : i;
  }

  at(index: number): Row | undefined {
    if (index < 0 || index >= this.length) return undefined;
    const id = this.idAt(index);
    let row = this.cache.get(id);
    if (!row) {
      if (this.cache.size > 5000) {
        this.cache.clear();
      }
      row = createRow(id);
      this.cache.set(id, row);
    }
    return row;
  }

  slice(start = 0, end = this.length): Row[] {
    const out: Row[] = [];
    for (let i = Math.max(0, start); i < Math.min(end, this.length); i++) {
      out.push(this.at(i)!);
    }
    return out;
  }
}

/**
 * Row ids of `n` rows in sort order. Fast enough for millions of rows: names and status are
 * sorted by counting, amounts by sorting packed numbers (cents · 2^23 + id) natively.
 */
export function sortOrder(n: number, sort: ColumnSort | null): Uint32Array | null {
  if (!sort) return null;
  let order: Uint32Array;
  if (sort.key === 'name') {
    // "Anna #0", "Anna #10", …: by first name (alphabetical = id % 10), then by number.
    order = new Uint32Array(n);
    let k = 0;
    for (let g = 0; g < NAMES.length; g++) {
      for (let id = g; id < n; id += NAMES.length) order[k++] = id;
    }
  } else if (sort.key === 'status') {
    // Alphabetical rank of each status (STATUS = open, paid, overdue → open, overdue, paid).
    const rankOf = STATUS.map((s) => [...STATUS].sort().indexOf(s));
    const rank = new Uint8Array(n);
    const counts = [0, 0, 0];
    for (let id = 0; id < n; id++) counts[(rank[id] = rankOf[sortFields(id).status])]++;
    const next = [0, counts[0], counts[0] + counts[1]];
    order = new Uint32Array(n);
    for (let id = 0; id < n; id++) order[next[rank[id]]++] = id;
  } else if (sort.key === 'amount') {
    const packed = new Float64Array(n);
    const shift = 2 ** 23;
    for (let id = 0; id < n; id++) packed[id] = sortFields(id).cents * shift + id;
    packed.sort();
    order = new Uint32Array(n);
    for (let i = 0; i < n; i++) order[i] = packed[i] % shift;
  } else {
    return null;
  }
  if (sort.direction === 'desc') order.reverse();
  return order;
}

/** Text of a row as the table and the cards show it (for the search hits). */
export function rowText(row: Row, index: number): string {
  return `${index}\n${row.name}\n${row.text}\n${row.status}`;
}

/**
 * Search hits over `rows` in chunks, so the page stays responsive with millions of rows.
 * Resolves with `null` when `signal` aborts.
 */
export async function searchRows(
  rows: { length: number; at(index: number): Row | undefined },
  query: string,
  signal: AbortSignal,
  onProgress: (share: number) => void,
): Promise<SearchHit[] | null> {
  const hits: SearchHit[] = [];
  const chunk = 20_000;
  for (let start = 0; start < rows.length; start += chunk) {
    if (signal.aborted) return null;
    const end = Math.min(rows.length, start + chunk);
    for (let i = start; i < end; i++) {
      const count = countMatches(rowText(rows.at(i)!, i), query);
      if (count) hits.push({ index: i, count });
    }
    onProgress(end / rows.length);
    if (end < rows.length) await new Promise((r) => setTimeout(r));
  }
  return signal.aborted ? null : hits;
}

/** Simulated server for the "load on demand" view: pages of rows after a delay. */
export type ServerAnswer = 'rows' | 'empty' | 'error';

export class FakeServer {
  constructor(readonly total: number) {}

  fetch(offset: number, count: number, delayMs: number, answer: ServerAnswer = 'rows'): Promise<Row[]> {
    if (answer === 'error') {
      return new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Der Server antwortet nicht.')), delayMs),
      );
    }
    if (answer === 'empty') return new Promise((resolve) => setTimeout(() => resolve([]), delayMs));
    const rows: Row[] = [];
    for (let id = offset; id < Math.min(this.total, offset + count); id++) rows.push(createRow(id));
    return new Promise((resolve) => setTimeout(() => resolve(rows), delayMs));
  }
}

/** Shared UI state of the demo (which rows are expanded). */
@Injectable({ providedIn: 'root' })
export class DemoState {
  /** Shown columns, for the `colspan` of the detail rows. */
  readonly columnCount = signal(5);
  readonly expanded = signal<ReadonlySet<number>>(new Set());

  isExpanded(id: number): boolean {
    return this.expanded().has(id);
  }

  toggle(id: number): void {
    this.expanded.update((set) => {
      const next = new Set(set);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  }
}
