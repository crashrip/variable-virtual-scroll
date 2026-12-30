import { ChangeDetectionStrategy, Component, Provider, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ColumnCellDirective, ColumnRowDirective } from './column-row.directive';
import { COLUMN_STORAGE, provideColumnLayoutFormat, webStorage } from './column-storage';
import { ColumnDef, ColumnSort } from './columns-state';
import { ColumnsDirective, ColumnsLayoutChange } from './columns.directive';

@Component({
  imports: [ColumnsDirective, ColumnRowDirective, ColumnCellDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <table [columns]="columns" storageKey="t" [defaultSort]="defaultSort" [(sort)]="sort" (layoutChange)="changes.push($event)">
      <thead>
        <tr columnRow>
          <th *columnCell="'a'">{{ title() }}</th>
          <th *columnCell="'b'">B</th>
          <th *columnCell="'c'">C</th>
        </tr>
      </thead>
      <tbody>
        @for (r of rows(); track r) {
          <tr columnRow>
            <td *columnCell="'a'">a{{ r }}</td>
            <td *columnCell="'b'">b{{ r }}</td>
            <td *columnCell="'c'">c{{ r }}</td>
          </tr>
        }
      </tbody>
    </table>
  `,
})
class Host {
  readonly title = signal('A');
  readonly rows = signal([1, 2]);
  readonly columns: ColumnDef[] = [
    { key: 'a', width: 100, sortable: true },
    { key: 'b', width: 80 },
    { key: 'c' },
  ];
  defaultSort: ColumnSort | null = null;
  readonly sort = signal<ColumnSort | null>(null);
  readonly changes: ColumnsLayoutChange[] = [];
  readonly table = viewChild.required(ColumnsDirective);
}

const ENTRY = 't';

async function create(
  providers: Provider[] = [],
  defaultSort: ColumnSort | null = null,
  sort: ColumnSort | null = null,
): Promise<ComponentFixture<Host>> {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ imports: [Host], providers });
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.defaultSort = defaultSort;
  fixture.componentInstance.sort.set(sort);
  await fixture.whenStable();
  return fixture;
}

/** Text of every row, cells separated by a space. */
function cells(fixture: ComponentFixture<Host>): string[] {
  const rows = [...(fixture.nativeElement as HTMLElement).querySelectorAll('tr')];
  return rows.map((tr) => [...tr.children].map((c) => c.textContent!.trim()).join(' '));
}

/** Destroying the table writes a waiting save at once. */
async function saved(fixture: ComponentFixture<Host>, entry = ENTRY): Promise<unknown> {
  await fixture.whenStable();
  fixture.destroy();
  return JSON.parse(localStorage.getItem(entry) ?? 'null');
}

describe('ColumnsDirective', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('hides and shows columns in the header and in every row', async () => {
    const fixture = await create();
    const { table, rows, title, changes } = fixture.componentInstance;
    table().setColumnVisible('a', false);
    expect(cells(fixture)).toEqual(['B C', 'b1 c1', 'b2 c2']);
    expect(table().visibleColumns()).toEqual(['b', 'c']);
    expect(changes.at(-1)).toMatchObject({ reason: 'visibility', key: 'a', visibility: { a: false, b: true } });

    // New rows, a move and a changed binding while the column is hidden.
    rows.set([1, 2, 3]);
    title.set('New');
    table().moveColumn('a', 2);
    await fixture.whenStable();
    expect(cells(fixture)).toEqual(['B C', 'b1 c1', 'b2 c2', 'b3 c3']);

    table().setColumnVisible('a', true);
    expect(cells(fixture)).toEqual(['B C New', 'b1 c1 a1', 'b2 c2 a2', 'b3 c3 a3']);
    title.set('Again');
    await fixture.whenStable();
    expect(cells(fixture)[0]).toBe('B C Again');
    expect(fixture.nativeElement.querySelectorAll('.dh-resize-handle').length).toBe(3);
  });

  it('follows the visibility binding', async () => {
    const fixture = await create();
    fixture.componentInstance.table().visibility.set({ b: false });
    await fixture.whenStable();
    expect(cells(fixture)).toEqual(['A C', 'a1 c1', 'a2 c2']);
  });

  it('stores every column in the order of the table and restores it', async () => {
    let fixture = await create();
    let table = fixture.componentInstance.table();
    // One after the other, so that each change has to be noticed on its own.
    table.moveColumn('c', 0);
    await fixture.whenStable();
    table.resizeColumn('b', 120);
    await fixture.whenStable();
    table.setColumnVisible('a', false);
    expect(await saved(fixture)).toEqual({
      columns: [
        { id: 'c', visible: true, width: null },
        { id: 'a', visible: false, width: 100 },
        { id: 'b', visible: true, width: 120 },
      ],
    });

    fixture = await create();
    table = fixture.componentInstance.table();
    expect(cells(fixture)[1]).toBe('c1 b1');
    expect(table.getLayout()).toEqual({
      order: ['c', 'a', 'b'],
      widths: { a: 100, b: 120 },
      visibility: { a: false, b: true, c: true },
      sort: null,
    });
    // Only what differs from the definitions counts as changed by the user.
    expect(table.widths()).toEqual({ b: 120 });

    table.reset();
    expect(cells(fixture)[0]).toBe('A B C');
    expect(await saved(fixture)).toBeNull();
  });

  it('removes the entry when the only change is taken back after a reload', async () => {
    let fixture = await create();
    fixture.componentInstance.table().setColumnVisible('b', false);
    expect(await saved(fixture)).not.toBeNull();
    fixture = await create();
    fixture.componentInstance.table().reset();
    expect(await saved(fixture)).toBeNull();
  });

  it('starts with the default sorting, does not store it and returns to it on reset', async () => {
    const start = { key: 'a', direction: 'desc' };
    const fixture = await create([], start as ColumnSort);
    const { table, sort } = fixture.componentInstance;
    expect(sort()).toEqual(start);
    expect(fixture.nativeElement.querySelector('th').getAttribute('aria-sort')).toBe('descending');

    // The user can remove it.
    table().toggleSort('a');
    await fixture.whenStable();
    expect(sort()).toBeNull();
    table().reset();
    expect(sort()).toEqual(start);
    expect(await saved(fixture)).toBeNull();
  });

  it('prefers a bound sorting to the default one', async () => {
    const bound: ColumnSort = { key: 'a', direction: 'asc' };
    const fixture = await create([], { key: 'a', direction: 'desc' }, bound);
    expect(fixture.componentInstance.sort()).toEqual(bound);
  });

  it('stores the format and entry name of the app', async () => {
    interface Entry {
      name: string;
      hidden: boolean;
    }
    const providers = [
      { provide: COLUMN_STORAGE, useValue: webStorage(() => localStorage, (key) => `app.${key}.v1`) },
      provideColumnLayoutFormat({
        write: ({ columns }) => columns.map((c): Entry => ({ name: c.id, hidden: !c.visible })),
        read: (data) => ({
          columns: (data as Entry[]).map((c) => ({ id: c.name, visible: !c.hidden })),
        }),
      }),
    ];
    let fixture = await create(providers);
    fixture.componentInstance.table().setColumnVisible('b', false);
    expect(await saved(fixture, 'app.t.v1')).toEqual([
      { name: 'a', hidden: false },
      { name: 'b', hidden: true },
      { name: 'c', hidden: false },
    ]);
    expect(localStorage.getItem(ENTRY)).toBeNull();
    fixture = await create(providers);
    expect(cells(fixture)[0]).toBe('A C');
  });
});

describe('webStorage', () => {
  it('uses exactly the storageKey and takes over entries with the old prefix', () => {
    localStorage.clear();
    const storage = webStorage(() => localStorage);
    localStorage.setItem('dh-columns:my-table', 'old');
    expect(storage.load('my-table')).toBe('old');
    storage.save('my-table', 'new');
    expect({ ...localStorage }).toEqual({ 'my-table': 'new' });
    expect(storage.load('my-table')).toBe('new');
    localStorage.setItem('dh-columns:my-table', 'old');
    storage.remove('my-table');
    expect(localStorage.length).toBe(0);
  });
});

@Component({
  selector: 'dh-titles-table',
  imports: [ColumnsDirective, ColumnRowDirective, ColumnCellDirective],
  template: `
    <table columns sortable [sort]="sort">
      <thead>
        <tr columnRow>
          <th *columnCell="'static'">Name</th>
          <th *columnCell="'bound'">{{ title() }}</th>
          <th *columnCell="'nested'"><span>{{ title() }}</span></th>
          <th *columnCell="'late'"><span>{{ late() }}</span></th>
          <th *columnCell="'conditional'">
            @if (late()) {
              <b>{{ late() }}</b>
            }
          </th>
        </tr>
      </thead>
    </table>
  `,
})
class TitlesTable {
  readonly sort: ColumnSort = { key: 'bound', direction: 'asc' };
  readonly title = signal('Name');
  readonly late = signal('');
}

@Component({
  imports: [TitlesTable],
  template: `@if (shown()) {
    <dh-titles-table />
  }`,
})
class Page {
  readonly shown = signal(true);
  readonly table = viewChild(TitlesTable);
}

describe('sort arrow and titles', () => {
  /** Columns whose arrow is not directly in front of the text. */
  const misplaced = (root: HTMLElement) =>
    [...root.querySelectorAll('th')]
      .filter((th) => th.textContent!.trim())
      .filter((th) => !th.querySelector('.dh-sort-indicator')!.nextSibling?.textContent?.trim())
      .map((th) => th.dataset['dhColumn']);

  it('is in front of bound and late titles, also after coming back to the table', async () => {
    const fixture = TestBed.createComponent(Page);
    const root: HTMLElement = fixture.nativeElement;
    for (let visit = 0; visit < 2; visit++) {
      fixture.componentInstance.shown.set(true);
      await fixture.whenStable();
      expect(misplaced(root)).toEqual([]);
      fixture.componentInstance.table()!.late.set('Later');
      await fixture.whenStable();
      expect(root.textContent).toContain('Later');
      expect(misplaced(root)).toEqual([]);
      fixture.componentInstance.shown.set(false);
      await fixture.whenStable();
    }
  });
});
