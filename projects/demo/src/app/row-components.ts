import { CurrencyPipe } from '@angular/common';
import { Component, inject, input } from '@angular/core';
import { DYNAMIC_HEIGHT_COLUMNS } from 'variable-virtual-scroll';
import { DemoState, Row } from './data';

/** Row component whose host element is the `<tr>` itself (rendered via ngComponentOutlet). */
@Component({
  selector: 'tr[demoRow]',
  imports: [CurrencyPipe, DYNAMIC_HEIGHT_COLUMNS],
  host: { '[class.odd]': 'index() % 2 === 1', '(click)': 'state.toggle(row().id)' },
  template: `
    <!-- The host is the <tr>: the cells sit in an ng-container with columnRow. -->
    <ng-container columnRow>
      <td *columnCell="'num'" class="num">{{ index() }}</td>
      <td *columnCell="'name'">{{ row().name }}</td>
      <td *columnCell="'text'" class="text">
        {{ row().text }}
        @if (state.isExpanded(row().id)) {
          <div class="inline-detail">Expanded inside the row: {{ row().text }}</div>
        }
      </td>
      <td *columnCell="'amount'" class="amount">{{ row().amount | currency: 'EUR' }}</td>
      <td *columnCell="'status'">
        <span class="status" [class]="row().status">{{ row().status }}</span>
      </td>
    </ng-container>
  `,
})
export class TrRowComponent {
  readonly row = input.required<Row>();
  readonly index = input.required<number>();
  protected readonly state = inject(DemoState);
}

/** Component with a `display: contents` host that renders one or two `<tr>`s. */
@Component({
  selector: 'demo-contents-row',
  imports: [CurrencyPipe, DYNAMIC_HEIGHT_COLUMNS],
  host: { style: 'display: contents' },
  template: `
    <tr columnRow [class.odd]="index() % 2 === 1" (click)="state.toggle(row().id)">
      <td *columnCell="'num'" class="num">{{ index() }}</td>
      <td *columnCell="'name'">{{ row().name }}</td>
      <td *columnCell="'text'" class="text">{{ row().text }}</td>
      <td *columnCell="'amount'" class="amount">{{ row().amount | currency: 'EUR' }}</td>
      <td *columnCell="'status'">
        <span class="status" [class]="row().status">{{ row().status }}</span>
      </td>
    </tr>
    @if (state.isExpanded(row().id)) {
      <tr class="detail">
        <td [attr.colspan]="state.columnCount()">
          Detail row (display: contents component) for {{ row().name }}: {{ row().text }}
        </td>
      </tr>
    }
  `,
})
export class ContentsRowComponent {
  readonly row = input.required<Row>();
  readonly index = input.required<number>();
  protected readonly state = inject(DemoState);
}
