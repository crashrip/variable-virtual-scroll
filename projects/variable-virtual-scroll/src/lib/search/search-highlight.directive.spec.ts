import { Component, signal, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SearchHighlightDirective } from './search-highlight.directive';

@Component({
  imports: [SearchHighlightDirective],
  template: `
    <div [(searchHighlight)]="query" #search="searchHighlight">
      <p>Foo bar <b>FO</b>o</p>
      <p hidden>foo hidden</p>
      <input value="foo" />
      <p data-search-ignore>foo ignored</p>
      @if (more()) {
        <p>one more foo</p>
      }
    </div>
    <p>foo outside</p>
  `,
})
class Host {
  readonly query = signal('');
  readonly more = signal(false);
  readonly search = viewChild.required<SearchHighlightDirective>('search');
}

describe('SearchHighlightDirective', () => {
  async function setup() {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    return { fixture, host: fixture.componentInstance };
  }

  /** Lets the MutationObserver and the animation frame after it run. */
  async function frame() {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  it('finds matches only inside its element, ignoring case and hidden or ignored text', async () => {
    const { fixture, host } = await setup();
    host.query.set('FOO');
    await fixture.whenStable();
    const search = host.search();
    // "Foo" and "FO" + "o" across <b>; not hidden, input, data-search-ignore or outside.
    expect(search.total()).toBe(2);
    expect(search.position()).toBe(1);
  });

  it('moves through the matches and wraps around', async () => {
    const { fixture, host } = await setup();
    host.query.set('foo');
    await fixture.whenStable();
    const search = host.search();
    search.next();
    expect(search.position()).toBe(2);
    search.next();
    expect(search.position()).toBe(1);
    search.previous();
    expect(search.position()).toBe(2);
  });

  it('searches again when the text changes and keeps the selection', async () => {
    const { fixture, host } = await setup();
    host.query.set('foo');
    await fixture.whenStable();
    const search = host.search();
    search.next();
    host.more.set(true);
    await fixture.whenStable();
    await frame();
    expect(search.total()).toBe(3);
    expect(search.position()).toBe(2);
  });

  it('clear() empties the query and the counter', async () => {
    const { fixture, host } = await setup();
    host.query.set('foo');
    await fixture.whenStable();
    host.search().clear();
    await fixture.whenStable();
    expect(host.query()).toBe('');
    expect(host.search().total()).toBe(0);
    expect(host.search().position()).toBe(0);
  });

  it('honors searchCaseSensitive', async () => {
    @Component({
      imports: [SearchHighlightDirective],
      template: `<div searchHighlight="Foo" searchCaseSensitive #s="searchHighlight">Foo foo FOO</div>`,
    })
    class CaseHost {
      readonly s = viewChild.required<SearchHighlightDirective>('s');
    }
    const fixture = TestBed.createComponent(CaseHost);
    await fixture.whenStable();
    expect(fixture.componentInstance.s().total()).toBe(1);
  });
});
