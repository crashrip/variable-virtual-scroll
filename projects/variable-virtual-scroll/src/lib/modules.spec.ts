import { ScrollingModule } from '@angular/cdk/scrolling';
import { Component, NgModule, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DynamicHeightDirective } from './dynamic-height.directive';
import { DynamicHeightColumnsModule, DynamicHeightModule, DynamicHeightSearchModule } from './modules';
import { SearchHighlightDirective } from './search/search-highlight.directive';
import { ColumnsDirective } from './columns/columns.directive';

/** A component declared in an NgModule (not standalone), as in module-based apps. */
@Component({
  selector: 'module-host',
  standalone: false,
  template: `
    <cdk-virtual-scroll-viewport dynamicHeight style="display: block; height: 200px">
      <div *cdkVirtualFor="let x of items">{{ x }}</div>
    </cdk-virtual-scroll-viewport>
    <table columns><tbody><tr><td>cell</td></tr></tbody></table>
    <p searchHighlight="foo" #s="searchHighlight">foo and foo</p>
  `,
})
class ModuleHost {
  readonly items = ['a', 'b', 'c'];
  readonly scroller = viewChild.required(DynamicHeightDirective);
  readonly columns = viewChild.required(ColumnsDirective);
  readonly search = viewChild.required<SearchHighlightDirective>('s');
}

@NgModule({
  declarations: [ModuleHost],
  imports: [ScrollingModule, DynamicHeightModule, DynamicHeightColumnsModule, DynamicHeightSearchModule],
})
class HostModule {}

describe('NgModules', () => {
  it('make the directives usable in a component declared in an NgModule', async () => {
    TestBed.configureTestingModule({ imports: [HostModule] });
    const fixture = TestBed.createComponent(ModuleHost);
    await fixture.whenStable();
    const host = fixture.componentInstance;
    expect(host.scroller()).toBeInstanceOf(DynamicHeightDirective);
    expect(host.columns()).toBeInstanceOf(ColumnsDirective);
    expect(host.search().total()).toBe(2);
  });
});
