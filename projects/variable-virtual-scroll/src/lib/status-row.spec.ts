import { ScrollingModule } from '@angular/cdk/scrolling';
import { Component, Provider, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ColumnsDirective } from './columns/columns.directive';
import { DynamicHeightDirective } from './dynamic-height.directive';
import { StatusTexts, provideDynamicHeightLabels } from './labels';
import type { LoadMoreFn } from './load-more';
import { LOADING_INDICATOR, LoadingIndicator, StatusRowComponent, StatusTemplateDirective } from './status-row.component';
import { VirtualForObserver } from './virtual-for-observer.directive';

@Component({
  imports: [
    ScrollingModule,
    DynamicHeightDirective,
    VirtualForObserver,
    StatusRowComponent,
    StatusTemplateDirective,
    ColumnsDirective,
  ],
  template: `
    <cdk-virtual-scroll-viewport
      dynamicHeight
      loadingIndicatorDelay="0"
      [dataLoading]="loading()"
      [dataError]="error()"
      [loadMore]="loadMore()"
      [hasMore]="hasMore()"
      style="display: block; height: 200px"
    >
      <table>
        <thead><tr><th>A</th><th colspan="2">B</th></tr></thead>
        <tbody>
          <tr *cdkVirtualFor="let x of rows()"><td>{{ x }}</td></tr>
          <tr statusRow [texts]="texts()" [retry]="retry()" [indicator]="indicator()" [progress]="progress()">
            @if (custom()) {
              <ng-template statusTemplate="empty" let-text let-hint="hint"><b>own: {{ text }} {{ hint }}</b></ng-template>
            }
          </tr>
        </tbody>
      </table>
    </cdk-virtual-scroll-viewport>
  `,
})
class Host {
  readonly rows = signal<string[]>([]);
  readonly loading = signal(false);
  readonly error = signal<unknown>(null);
  readonly loadMore = signal<LoadMoreFn | null>(null);
  readonly hasMore = signal(false);
  readonly texts = signal<Partial<StatusTexts>>({});
  readonly retry = signal<(() => void) | null>(null);
  readonly indicator = signal<LoadingIndicator | undefined>(undefined);
  readonly progress = signal<number | null>(null);
  readonly custom = signal(false);
  readonly scroller = viewChild.required(DynamicHeightDirective);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function create(setup: (host: Host) => void = () => {}, providers: Provider[] = []): ComponentFixture<Host> {
  TestBed.configureTestingModule({ providers });
  const fixture = TestBed.createComponent(Host);
  setup(fixture.componentInstance);
  return fixture;
}

async function shown(fixture: ComponentFixture<Host>, ms = 150) {
  await fixture.whenStable();
  await wait(ms);
  await fixture.whenStable();
  const row = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('[statusRow]')!;
  return {
    status: row.dataset['status'] ?? null,
    hidden: row.style.display === 'none',
    text: row.textContent!.replace(/\s+/g, ' ').trim(),
    colspan: row.querySelector('td')!.getAttribute('colspan'),
    button: row.querySelector('button'),
    spinner: !!row.querySelector('.dh-spinner'),
  };
}

describe('statusRow', () => {
  it('shows "no data" for an empty list, across all header cells', async () => {
    const fixture = create((h) => h.texts.set({ empty: 'Nothing', emptyHint: 'Change the filter' }));
    expect(await shown(fixture)).toMatchObject({
      status: 'empty', hidden: false, text: 'Nothing Change the filter', colspan: '3', spinner: false,
    });
    fixture.componentInstance.rows.set(['a']);
    expect(await shown(fixture)).toMatchObject({ status: null, hidden: true, text: '' });
    fixture.componentInstance.rows.set([]);
    expect((await shown(fixture)).status).toBe('empty');
  });

  it('shows loading instead of "no data" while dataLoading is set, and does not load more', async () => {
    let calls = 0;
    const fixture = create((h) => {
      h.loading.set(true);
      h.hasMore.set(true);
      h.loadMore.set(() => {
        calls++;
        return new Promise(() => {});
      });
    });
    expect(await shown(fixture)).toMatchObject({ status: 'loading', text: 'Loading…', spinner: true });
    expect(calls).toBe(0);
    fixture.componentInstance.loading.set(false);
    await shown(fixture);
    expect(calls).toBe(1);
  });

  it('shows "no data" once loadMore found none', async () => {
    const fixture = create();
    const host = fixture.componentInstance;
    host.hasMore.set(true);
    host.loadMore.set(() => wait(20).then(() => host.hasMore.set(false)));
    expect((await shown(fixture, 5)).status).not.toBe('empty');
    expect((await shown(fixture, 300)).status).toBe('empty');
  });

  it('shows the error of the app with a retry button if there is something to call', async () => {
    let retried = 0;
    const fixture = create((h) => {
      h.error.set(new Error('offline'));
      h.texts.set({ error: (e) => `Failed: ${(e as Error).message}` });
    });
    const first = await shown(fixture);
    expect(first).toMatchObject({ status: 'error', text: 'Failed: offline', button: null });
    fixture.componentInstance.retry.set(() => retried++);
    (await shown(fixture)).button!.click();
    expect(retried).toBe(1);
    fixture.componentInstance.loading.set(true);
    expect((await shown(fixture)).status).toBe('loading');
  });

  it('retries a failed loadMore', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    let calls = 0;
    const fixture = create();
    const host = fixture.componentInstance;
    host.hasMore.set(true);
    host.loadMore.set(() =>
      ++calls === 1
        ? Promise.reject(new Error('offline'))
        : Promise.resolve().then(() => {
            host.rows.set(['a']);
            host.hasMore.set(false);
          }),
    );
    const failed = await shown(fixture, 50);
    expect(failed.status).toBe('error');
    failed.button!.click();
    expect((await shown(fixture)).status).toBe(null);
    expect(calls).toBe(2);
    log.mockRestore();
  });

  it('shows a spinner, a progress bar or only the text while loading', async () => {
    const fixture = create((h) => h.loading.set(true), [{ provide: LOADING_INDICATOR, useValue: 'bar' }]);
    const host = fixture.componentInstance;
    const bar = () => (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.dh-progress');
    expect((await shown(fixture)).spinner).toBe(false);
    expect(bar()!.classList).toContain('dh-progress-indeterminate');
    for (const [progress, now] of [[0, '0'], [40, '40'], [140, '100']] as const) {
      host.progress.set(progress);
      await fixture.whenStable();
      expect(bar()!.getAttribute('aria-valuenow')).toBe(now);
      expect((bar()!.firstElementChild as HTMLElement).style.width).toBe(`${now}%`);
    }
    host.indicator.set('spinner');
    expect((await shown(fixture)).spinner).toBe(true);
    expect(bar()).toBeNull();
    host.indicator.set('none');
    expect(await shown(fixture)).toMatchObject({ spinner: false, text: 'Loading…' });
    expect(bar()).toBeNull();
  });

  it('takes texts from the providers and own templates', async () => {
    const fixture = create(
      (h) => h.texts.set({ emptyHint: 'local' }),
      [provideDynamicHeightLabels({ status: { empty: 'global', emptyHint: 'unused' } })],
    );
    expect((await shown(fixture)).text).toBe('global local');
    fixture.componentInstance.custom.set(true);
    expect((await shown(fixture)).text).toBe('own: global local');
  });
});
