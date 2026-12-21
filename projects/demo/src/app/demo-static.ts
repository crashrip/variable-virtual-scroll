import { CurrencyPipe } from '@angular/common';
import { Component, signal } from '@angular/core';
import { DYNAMIC_HEIGHT_SEARCH } from 'variable-virtual-scroll';
import { createRow } from './data';

/**
 * Search without virtual scrolling: `[searchHighlight]` on a normal table and on a block of
 * text. The table has its own search bar built from the `SearchController` API, the text uses
 * the ready-made `<scroll-search-bar>`. Each search only marks text inside its own element.
 */
@Component({
  selector: 'demo-static',
  imports: [CurrencyPipe, DYNAMIC_HEIGHT_SEARCH],
  template: `
    <section class="static-block">
      <h2>Normale Tabelle mit eigener Suchleiste</h2>
      <!-- Own search bar: linked to the table through the template reference #tableSearch. -->
      <div class="custom-search" role="search" data-test="custom-search">
        <input
          type="search"
          placeholder="In der Tabelle suchen"
          aria-label="In der Tabelle suchen"
          [value]="tableSearch.query()"
          (input)="tableSearch.query.set($any($event.target).value)"
          (keydown.enter)="$event.preventDefault(); tableSearch.next()"
          (keydown.shift.enter)="$event.preventDefault(); tableSearch.previous()"
          (keydown.escape)="tableSearch.clear()"
          data-test="custom-search-input"
        />
        <span class="custom-search-count" aria-live="polite" data-test="custom-search-count">
          @if (tableSearch.total()) {
            Treffer {{ tableSearch.position() }} von {{ tableSearch.total() }}
          } @else if (tableSearch.query()) {
            Keine Treffer
          }
        </span>
        <button type="button" (click)="tableSearch.previous()" [disabled]="!tableSearch.total()" data-test="custom-search-previous">
          Zurück
        </button>
        <button type="button" (click)="tableSearch.next()" [disabled]="!tableSearch.total()" data-test="custom-search-next">
          Weiter
        </button>
      </div>
      <div class="static-scroll" data-test="static-scroll">
        <table class="static-table" searchHighlight #tableSearch="searchHighlight" data-test="static-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Name</th>
              <th>Text</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            @for (row of rows; track row.id) {
              <tr [attr.data-index]="row.id">
                <td>{{ row.id }}</td>
                <td>{{ row.name }}</td>
                <td>
                  {{ row.short }}
                  <details>
                    <summary>mehr</summary>
                    {{ row.text }}
                  </details>
                </td>
                <td>{{ row.amount | currency: 'EUR' }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </section>

    <section class="static-block notes" searchHighlight #notesSearch="searchHighlight" data-test="notes">
      <div class="search-row">
        <h2>Text mit fertiger Suchleiste</h2>
        <scroll-search-bar [search]="notesSearch" [(open)]="notesOpen" />
        @if (!notesOpen()) {
          <button type="button" (click)="notesOpen.set(true)" data-test="notes-open">Suchen</button>
        }
      </div>
      <p>
        Die Suche markiert nur Text in diesem Abschnitt. Treffer in der Tabelle darüber bleiben
        unberührt, obwohl beide <b>Felix</b> enthalten. Felix sucht hier, Felix sucht dort.
      </p>
      <p>Eingeklappter Text in der Tabelle zählt nicht als Treffer, bis die Zeile aufgeklappt ist.</p>
    </section>
  `,
})
export class DemoStatic {
  protected readonly rows = Array.from({ length: 300 }, (_, id) => {
    const row = createRow(id);
    return { ...row, short: row.text.split(' ').slice(0, 6).join(' ') };
  });
  protected readonly notesOpen = signal(false);
}
