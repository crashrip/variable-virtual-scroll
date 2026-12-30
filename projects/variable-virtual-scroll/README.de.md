# variable-virtual-scroll

English: [README.md](README.md) · Installation: `npm install variable-virtual-scroll`, dann `node_modules/variable-virtual-scroll/styles/dynamic-height.css` in die `styles` der `angular.json` aufnehmen (oder `@import 'variable-virtual-scroll/styles/dynamic-height.css';` in einem globalen Stylesheet).

Virtual-Scroll-Strategy für `cdk-virtual-scroll-viewport` (Angular 21, CDK 21), deren Zeilen **unterschiedlich und vorab unbekannt hoch** sind. Ausgelegt ist sie auf **native Tabellen und Listen (z. B. Karten) mit Millionen Einträgen**.

- Die Zeilenhöhen werden nach dem Rendern gemessen. Für ungemessene Zeilen gilt eine Schätzung, die sich dem gemessenen Durchschnitt anpasst.
- Die Zeilen brauchen **kein Markup**. Sie dürfen aus `ng-template` + `ngTemplateOutlet` oder aus `ngComponentOutlet` stammen, auch aus einem anderen Template oder einer anderen Komponente. Ein Item darf aus mehreren `<tr>` bestehen, z. B. aus einer Zeile mit aufklappbarer Detailzeile.
- Offsets, Lookups und Updates laufen in O(log n), pro Frame gibt es keine O(n)-Arbeit.
- **Scroll-Anker:** Sichtbarer Inhalt springt nicht, wenn darüber liegende Zeilen gemessen werden oder ihre Höhe ändern.
- **Mehr als das Browser-Limit:** Browser begrenzen die Höhe eines Elements (Chrome ~33,5 Mio. px, Firefox ~17,9 Mio. px). Höherer Inhalt wird auf maximal 8 Mio. px komprimiert und bleibt komplett erreichbar. Das liegt auch unter der Grenze, ab der Firefox einen Sticky-Header verliert (~8,95 Mio. px Scrollposition). Mausrad, Touch und Tastatur scrollen trotzdem 1:1, nur die Scrollbar wird proportional abgebildet.
- Funktionierender **Sticky-Header** trotz des `translateY` des CDK.
- Optional: **Spalten** ändern, verschieben und sortieren, **Nachladen** kurz vor dem Ende mit Lade-Zeile, **Suche** mit Highlighting wie Strg+F (auch mehrere Treffer in einem sehr langen Eintrag), fertige Suchleiste.

Inhalt: [Verwendung](#verwendung) · [Listen und Karten](#listen-und-karten) · [Spalten](#spalten-breite-reihenfolge-sortierung) · [Nachladen](#nachladen) · [Suche](#suche) · [Texte und Sprache](#texte-und-sprache) · [Inputs](#inputs-cdk-virtual-scroll-viewportdynamicheight) · [API](#api-exportas-dynamicheight-oder-viewchilddynamicheightdirective)

## Verwendung

```ts
import { ScrollingModule } from '@angular/cdk/scrolling';
import { NgTemplateOutlet } from '@angular/common';
import { DYNAMIC_HEIGHT } from 'variable-virtual-scroll';

@Component({
  selector: 'app-table',
  imports: [ScrollingModule, NgTemplateOutlet, DYNAMIC_HEIGHT],
  template: `
    <cdk-virtual-scroll-viewport dynamicHeight [estimatedRowHeight]="48" class="viewport">
      <table class="grid">
        <thead class="dh-sticky">
          <ng-container *ngTemplateOutlet="headerTemplate()" />
        </thead>
        <tbody>
          <ng-container *cdkVirtualFor="let row of rows(); let i = index; trackBy: trackById">
            <ng-container *ngTemplateOutlet="rowTemplate(); context: { $implicit: row, index: i }" />
          </ng-container>
        </tbody>
      </table>
    </cdk-virtual-scroll-viewport>
  `,
})
export class AppTable { /* … */ }
```

Wichtig:

1. **`DYNAMIC_HEIGHT` gehört in die Komponente, deren Template `*cdkVirtualFor` enthält.** Es besteht aus der Viewport-Direktive `dynamicHeight`, aus `VirtualForObserver`, aus `statusRow` (siehe [Laden, keine Daten, Fehler](#laden-keine-daten-fehler)) und aus `*loadingRow`. `VirtualForObserver` hängt sich automatisch an jedes `*cdkVirtualFor` und liest die gerenderten Views direkt aus. Wird er vergessen, erscheint im Dev-Modus eine Warnung in der Konsole.
2. Es gilt dieselbe Regel wie für `cdkVirtualFor` selbst: `*cdkVirtualFor` muss im Template **innerhalb** des Viewports stehen. Wo die Zeilen-Templates deklariert sind, spielt keine Rolle.
3. Der Viewport braucht eine feste Höhe (CSS), wie beim CDK üblich.

### Apps mit NgModules

Ein `@NgModule` kann die Arrays `DYNAMIC_HEIGHT`, `DYNAMIC_HEIGHT_COLUMNS` und `DYNAMIC_HEIGHT_SEARCH` nicht importieren (TypeScript meldet `… is 'readonly' and cannot be assigned to the mutable type 'any[]'`). Stattdessen die passenden Module importieren; sie enthalten dieselben Direktiven:

```ts
import { ScrollingModule } from '@angular/cdk/scrolling';
import { DynamicHeightColumnsModule, DynamicHeightModule, DynamicHeightSearchModule } from 'variable-virtual-scroll';

@NgModule({
  declarations: [CustomerListComponent],
  imports: [ScrollingModule, DynamicHeightModule, DynamicHeightColumnsModule, DynamicHeightSearchModule],
})
export class CustomersModule {}
```

| Array (standalone) | Modul (`@NgModule`) |
|---|---|
| `DYNAMIC_HEIGHT` | `DynamicHeightModule` |
| `DYNAMIC_HEIGHT_COLUMNS` | `DynamicHeightColumnsModule` |
| `DYNAMIC_HEIGHT_SEARCH` | `DynamicHeightSearchModule` |

Die Regeln oben gelten pro Modul: Das Modul, das die Komponente mit `*cdkVirtualFor` deklariert, braucht `DynamicHeightModule`, und jedes Modul mit Spalten-Templates braucht `DynamicHeightColumnsModule`.

### Unterstützte Zeilenformen

| Form | Beispiel |
|---|---|
| direkt | `<tr *cdkVirtualFor="let row of rows">` |
| Template-Outlet mit mehreren `<tr>` | `<ng-template #row let-row><tr>…</tr>@if (open) {<tr class="detail">…</tr>}</ng-template>` |
| Komponente als `<tr>` | `@Component({ selector: 'tr[appRow]' })` per `ngComponentOutlet` |
| Komponente mit `display: contents` | Host mit `style: 'display: contents'`, die Komponente rendert `<tr>`s |

### Sticky-Header

Gib dem `<thead>` die Klasse `dh-sticky` und binde das mitgelieferte CSS ein:

```json
"styles": ["node_modules/variable-virtual-scroll/styles/dynamic-height.css", "src/styles.css"]
```

Alternativ im eigenen CSS: `th { position: sticky; top: var(--dh-sticky-offset, 0); }`.

Steht `*cdkVirtualFor` in einem `<tbody>`, fügt die Strategy dort unsichtbare Platzhalter-Zeilen `<tr class="dh-spacer" aria-hidden="true">` vor und hinter den gerenderten Zeilen ein. Dadurch reicht die Tabelle immer über die gesamte Scrollhöhe. Der obere Platzhalter besteht tief in der Liste aus mehreren Zeilen zu je höchstens 262.144 px, weil Browser größere CSS-Höhen ungenau umrechnen.

Das ist nötig, weil ein Sticky-Header nur innerhalb seiner Tabelle kleben kann. Chrome scrollt beim Ziehen der Scrollbar und beim schnellen Mausrad über den Compositor-Thread und malt dabei Frames, bevor irgendein Skript läuft. Umfasst die Tabelle nur die gerenderten Zeilen, verschwindet der Header in diesen Frames mit ihr. Mit Platzhaltern hält der Browser den Header selbst fest.

Folge für dein CSS: Die Platzhalter stehen am Anfang und am Ende des `<tbody>`. Selektoren wie `tr:nth-child(even)` oder `tr:first-child` zählen sie mit. Färbe Zeilen deshalb über den Index, z. B. `[class.odd]="i % 2"`, oder schließe die Platzhalter aus: `tr:nth-child(even of :not(.dh-spacer))`.

Für Listen gilt dasselbe mit `<div>`- bzw. `<li>`-Platzhaltern, siehe [Listen und Karten](#listen-und-karten).

### Empfohlenes Tabellen-CSS

```css
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
```

Mit `table-layout: fixed` bleiben die Spaltenbreiten stabil, egal welche Zeilen gerade gerendert sind. Bei `auto` würden sich Breiten und damit Zeilenhöhen beim Scrollen ständig ändern; Tabellen mit `[columns]` verhindern das selbst (siehe [Grenzen](#grenzen)).

## Listen und Karten

Ohne Tabelle funktioniert alles genauso: `*cdkVirtualFor` steht in einem Block-Container, etwa in einem `<div>` mit Karten oder in einem `<ul>`. Ein Eintrag darf beliebig hoch sein und seine Höhe später ändern (aufklappen).

```html
<cdk-virtual-scroll-viewport dynamicHeight [estimatedRowHeight]="120" class="viewport">
  <div class="list-head dh-sticky">Kunden</div>
  <div class="cards" role="list">
    <article *cdkVirtualFor="let c of customers; trackBy: trackById" class="card" role="listitem">
      <h3>{{ c.name }}</h3>
      <p>{{ c.notes }}</p>
    </article>
  </div>
</cdk-virtual-scroll-viewport>
```

- **Platzhalter statt `translateY`:** Hat der Container `display: block`, `flow-root` oder `list-item`, setzt die Strategy unsichtbare Platzhalter vor und hinter die gerenderten Einträge: `<div class="dh-spacer">`, in `<ul>`/`<ol>` `<li class="dh-spacer" role="presentation">`. Damit bleibt die Position auch tief in komprimierten Listen pixelgenau, und ein Sticky-Element davor klebt nativ.
- **Flex- und Grid-Container** (`display: flex | grid`) bekommen keine Platzhalter, weil `gap` und Grid-Zellen sie verfälschen würden. Dort verschiebt die Strategy den Inhalt wie das CDK per `translateY` und gleicht den Sticky-Header über `--dh-sticky-offset` aus.
- **Abstände zwischen Einträgen nur über `padding` oder `margin-bottom`**, nicht über `margin-top` oder `gap`. Der erste gerenderte Eintrag folgt direkt auf den oberen Platzhalter. Ein `margin-top` würde bei jedem Bereichswechsel an einer anderen Stelle wirken. `padding` am Container ist erlaubt.
- **Sticky-Kopf:** Jedes Element vor der Liste mit der Klasse `dh-sticky` klebt oben (`position: sticky` kommt aus `dynamic-height.css`). Alles, was vor dem ersten Eintrag steht (Kopf und `padding-top` des Containers), zählt als verdeckter Bereich. `scrollToIndex` setzt den Eintrag deshalb genau dorthin, wo Eintrag 0 ganz oben steht.
- **ARIA:** Ist der Container ein `<ul>`/`<ol>` oder hat er `role="list"` bzw. `role="feed"`, setzt die Strategy `aria-setsize` (Gesamtzahl) und `aria-posinset` auf das erste Element jedes Eintrags, statt `aria-rowindex`.
- Selektoren wie `:nth-child` zählen die Platzhalter mit. Färbe Einträge über den Index oder mit `:nth-child(even of :not(.dh-spacer))`.

## Spalten: Breite, Reihenfolge, Sortierung

Optional für Tabellen: Spaltenbreiten per Ziehen ändern, Spalten per Drag & Drop umsortieren, ausblenden und nach einer Spalte sortieren. Im Template markierst du nur, **welche Zelle zu welcher Spalte gehört**. Reihenfolge, Breiten, Sichtbarkeit, Handles und das Speichern übernimmt die Library.

```html
<table [columns]="columns" storageKey="kunden">
  <thead class="dh-sticky">
    <tr columnRow>
      <th *columnCell="'id'">ID</th>
      <th *columnCell="'name'">Name</th>
      <th *columnCell="'text'">Text</th>
    </tr>
  </thead>
  <tbody>
    <tr *cdkVirtualFor="let r of rows" columnRow>
      <td *columnCell="'id'">{{ r.id }}</td>
      <td *columnCell="'name'">{{ r.name }}</td>
      <td *columnCell="'text'">{{ r.text }}</td>
    </tr>
  </tbody>
</table>
```

```ts
import { DYNAMIC_HEIGHT_COLUMNS, ColumnDef } from 'variable-virtual-scroll';

@Component({ imports: [ScrollingModule, DYNAMIC_HEIGHT, DYNAMIC_HEIGHT_COLUMNS], /* … */ })
export class AppTable {
  columns: ColumnDef[] = [
    { key: 'id', width: 90, minWidth: 60 },
    { key: 'name', width: 160, sortable: true },
    { key: 'text', minWidth: 120 }, // ohne width: nimmt den restlichen Platz, bis sie geändert wird
  ];
}
```

- **`DYNAMIC_HEIGHT_COLUMNS` gehört in jede Komponente, deren Template `columns`, `columnRow` oder `*columnCell` enthält.** Das schließt Komponenten ein, in denen nur Header- oder Zeilen-Templates deklariert sind.
- **`columnRow`** kommt auf das `<tr>`. Bei einer Zeilen-Komponente, deren Host das `<tr>` ist (`tr[appRow]`), kommt es auf ein `<ng-container columnRow>` im Komponenten-Template, das die Zellen umschließt.
- **Header:** Ein `columnRow` im `<thead>` wird automatisch zur Kopfzeile. Jede Zelle bekommt am rechten Rand ein Resize-Handle, rechts ein Griff-Symbol ⠿ (nur wenn neben dem Titel Platz ist) und lässt sich ziehen.
- **Kein `columnRow`, keine Umsortierung:** Zeilen ohne `columnRow`, etwa Detailzeilen mit `colspan`, bleiben unverändert.
- **Zeilen in anderen Templates:** Zeilen, die per `ngTemplateOutlet` oder `ngComponentOutlet` aus einem anderen Template kommen, finden ihre Tabelle über das DOM. Dafür ist nichts weiter zu tun.

### Bedienung

| Aktion | Maus | Tastatur |
|---|---|---|
| Breite ändern | Trennstrich zwischen zwei Kopfzellen ziehen (Cursor `↔`, die Greiffläche liegt mittig auf der Grenze) | Handle fokussieren, `←`/`→` (±10 px), mit `Shift` ±50 px |
| Breite an den Inhalt anpassen | Doppelklick auf den Rand | Handle fokussieren, `Enter` |
| Breite zurücksetzen | `Umschalt` + Doppelklick auf den Rand | Handle fokussieren, `Umschalt+Enter` |
| Spalte verschieben | Kopfzelle ziehen: Griff-Symbol ⠿ rechts, falls Platz ist, Cursor „Verschieben“ neben dem Titel, beim Ziehen „greifende Hand“; die Drop-Linie zeigt das Ziel, `Esc` bricht ab | Kopfzelle fokussieren, `Alt` + `←`/`→` |
| Sortieren (sortierbare Spalten) | Klick auf die Kopfzelle (über Titel und Pfeil erscheinen Zeigehand und Sortierpfeil): aufsteigend ▲ → absteigend ▼ → unsortiert. Ein Klick nach dem Ziehen sortiert nicht. | Kopfzelle fokussieren, `Enter` oder `Leertaste` |

Beim ersten Resize werden alle Spalten ohne Breite auf ihre aktuelle Breite festgelegt. Die Tabelle bekommt dann die Summe als Breite: Eine breitere Spalte verbreitert die Tabelle (horizontales Scrollen), statt die anderen Spalten zu stauchen. Werden Zeilen durch eine schmalere Spalte höher, misst die Strategy sie automatisch neu, und die sichtbare Zeile bleibt stehen.

**Kein Leerraum rechts:** Ist die Summe der Spalten schmaler als der sichtbare Bereich (Spalte schmaler gezogen, Fenster breiter), wird die **rechte Spalte** so weit verbreitert, dass die Tabelle genau bis zum rechten Rand reicht. Der Zuschlag gilt nur für die Anzeige: `widths`, `layoutChange` und der gespeicherte Stand enthalten weiter die vom Nutzer gesetzte Breite. Nach einem Verschieben füllt automatisch die neue rechte Spalte auf. Ist die Summe breiter, scrollt die Tabelle wie bisher horizontal.

### Spalten ein- und ausblenden

Ein Menü dafür bringt die Library nicht mit, die App ruft `setColumnVisible` auf:

```html
<table [columns]="columns" storageKey="kunden" #cols="columns">…</table>

@for (key of cols.effectiveOrder(); track key) {
  <label>
    <input type="checkbox" [checked]="cols.isColumnVisible(key)" (change)="cols.setColumnVisible(key, $any($event.target).checked)" />
    {{ key }}
  </label>
}
```

- Zellen ausgeblendeter Spalten werden nicht gerendert. Die Spalte behält Position, Breite und Sortierung.
- `visible: false` in der `ColumnDef` blendet eine Spalte aus, bis der Nutzer sie einblendet.
- Zeilen mit `colspan` sollten die sichtbaren Spalten überspannen: `[attr.colspan]="cols.visibleColumns().length"`.

### Sortieren

Die Library schaltet nur den Zustand um und zeigt ihn an. **Sortieren muss die App die Daten selbst**, denn nur sie kennt sie (Server, Millionen Zeilen, eigene Vergleichsregeln).

```html
<table [columns]="columns" sortable [(sort)]="sort" storageKey="kunden">…</table>
```

```ts
readonly sort = signal<ColumnSort | null>(null); // { key: 'name', direction: 'asc' | 'desc' } oder null
readonly rows = computed(() => sortRows(this.allRows(), this.sort()));
```

- Sortierbar ist eine Spalte mit `sortable: true` in ihrer `ColumnDef`. Das Attribut `sortable` am `<table>` macht alle Spalten sortierbar, die nicht `sortable: false` haben.
- Es wird immer nach höchstens **einer Spalte** sortiert, mit drei Zuständen: aufsteigend → absteigend → unsortiert.
- Die Kopfzelle bekommt `aria-sort` (`ascending`/`descending`/`none`) und einen Indikator `.dh-sort-indicator` vor dem Titel.
- Wechselt die Sortierung, verwirft die Strategy beim nächsten Datenstand von `cdkVirtualFor` die gemessenen Höhen und scrollt nach oben. Das gilt auch, wenn die App `sort` von außen setzt. Für eigene Umsortierungen (Filter, „Umkehren“-Button) ruft die App vorher `expectReorder()` am Viewport auf.
- **Initiale Sortierung:** `[defaultSort]="{ key: 'name', direction: 'asc' }"`. Sie gilt beim Start (außer `[(sort)]` hat schon einen Wert), und `reset()` kehrt zu ihr zurück. Über `[(sort)]` bekommt die App sie wie eine Sortierung durch den Nutzer. Gespeichert wird die Sortierung nicht.

### Inputs und Outputs (`table[columns]`)

| Name | Typ | Bedeutung |
|---|---|---|
| `columns` | `ColumnDef[]` | Optional. `key`, `width`, `minWidth` (Default 40), `maxWidth`, `resizable` und `reorderable` (Default `true`), `sortable` (Default: Wert des Attributs `sortable`), `visible` (Default `true`). Ohne Definitionen gilt die Reihenfolge der Kopfzeile, und die Breiten kommen aus dem CSS. |
| `sortable` | `boolean` | Alle Spalten sortierbar, außer sie haben `sortable: false`. Default `false`. |
| `storageKey` | `string` | Speichert Reihenfolge, Breiten und Sichtbarkeit in `localStorage` unter genau diesem Key (ohne Präfix; er darf für nichts anderes verwendet werden), sobald der Nutzer etwas geändert hat, und lädt sie beim Start (siehe [Gespeicherter Stand](#gespeicherter-stand)). Ohne Änderungen (z. B. nach `reset()`) wird nichts gespeichert, dann gelten die Definitionen. |
| `[(order)]` | `string[]` | Two-Way-Binding der Reihenfolge. Unbekannte Keys werden ignoriert, fehlende hinten angehängt. |
| `[(widths)]` | `Record<string, number>` | Two-Way-Binding der vom Nutzer gesetzten Breiten (px, Border-Box). Sie haben Vorrang vor `columns[].width`. |
| `[(visibility)]` | `Record<string, boolean>` | Two-Way-Binding der vom Nutzer ein- oder ausgeblendeten Spalten. Hat Vorrang vor `columns[].visible`. |
| `[(sort)]` | `ColumnSort \| null` | Two-Way-Binding der Sortierung: `{ key, direction: 'asc' \| 'desc' }` oder `null`. |
| `defaultSort` | `ColumnSort \| null` | Sortierung beim Start und nach `reset()`. Default: unsortiert. |
| `(layoutChange)` | `ColumnsLayoutChange` | Nach jeder Änderung durch den Nutzer oder über die API (`reset`, `moveColumn`, `resizeColumn`, `setColumnVisible`, `sortBy`), nicht nach dem Laden oder Binden: `{ reason: 'resize' \| 'autofit' \| 'move' \| 'visibility' \| 'sort' \| 'reset', key?, order, widths, visibility, sort }`. |

API (`exportAs: 'columns'` oder `viewChild(ColumnsDirective)`): `reset()` (Reihenfolge, Breiten und Sichtbarkeit zurück zu den Definitionen, Sortierung zurück zu `defaultSort`; löscht den gespeicherten Stand), `getLayout()`, `moveColumn(key, index)`, `resizeColumn(key, px)`, `resetColumnWidth(key)`, `autoFitColumns({ keys?, maxWidth? })` und `autoFitColumn(key)` (siehe [An den Inhalt anpassen](#an-den-inhalt-anpassen)), `setColumnVisible(key, visible)`, `isColumnVisible(key)`, `visibleColumns()`, `sortBy(key, direction)` (`sortBy(null)` hebt die Sortierung auf), `isSortable(key)`.

#### An den Inhalt anpassen

`autoFitColumns()` macht jede Spalte so breit wie ihren Titel und ihre längste Zelle, wie in Excel; ein Doppelklick auf den Rand macht das für eine Spalte.

```html
<table #cols="columns" …>
<button (click)="cols.autoFitColumns()">Spalten optimieren</button>
<button (click)="cols.reset()">Zurücksetzen</button>
```

- Es zählen nur die **gerenderten Zeilen**, weil die anderen nicht im DOM sind. Weiter unten kann längerer Inhalt stehen, der dann umbricht; dort bei Bedarf noch einmal anpassen.
- Lange Texte enden bei `maxWidth` (Default 600 px) und brechen um. Hat die Tabelle noch Platz, bekommen ihn diese Spalten. `maxWidth` und `minWidth` der Definition gelten immer, und Spalten mit `resizable: false` bleiben, wie sie sind.
- Die Breiten werden wie von Hand gesetzte gespeichert. Zurück geht es mit `reset()` oder `resetColumnWidth(key)`.

#### Gespeicherter Stand

Gespeichert wird jede Spalte, in der Reihenfolge der Tabelle. `width` ist `null`, wenn das CSS die Breite bestimmt:

```json
{
  "columns": [
    { "id": "name", "visible": true, "width": 160 },
    { "id": "id", "visible": false, "width": 90 }
  ]
}
```

**Eigenes Format:** `provideColumnLayoutFormat` legt den gespeicherten JSON-Wert fest, `webStorage` den Namen des Eintrags. Beides kommt in die `providers` der App oder einer Komponente:

```ts
interface MeineSpalte { name: string; versteckt: boolean; px: number | null }

providers: [
  { provide: COLUMN_STORAGE, useValue: webStorage(() => localStorage, (key) => `meine-app.${key}`) },
  provideColumnLayoutFormat({
    write: ({ columns }) => ({
      spalten: columns.map((c): MeineSpalte => ({ name: c.id, versteckt: !c.visible, px: c.width })),
    }),
    read: (data) => {
      const { spalten } = data as { spalten: MeineSpalte[] };
      return { columns: spalten.map((c) => ({ id: c.name, visible: !c.versteckt, width: c.px })) };
    },
  }),
]
```

Die Reihenfolge von `columns` aus `read` ist die Reihenfolge in der Tabelle. `visible` und `width` dürfen fehlen, dann gelten die Definitionen. Wirft `read` einen Fehler oder liefert `null`, etwa bei einem Eintrag in einem älteren Format, wird der Eintrag ignoriert.

**Eigener Speicher:** Den Token `COLUMN_STORAGE` mit `{ load, save, remove }` überschreiben, z. B. `{ provide: COLUMN_STORAGE, useValue: webStorage(() => sessionStorage) }`. `load` ist synchron, weil das Layout vor dem ersten Rendern feststehen muss. Für einen Server das Layout vor dem Rendern der Tabelle laden und mit `[(order)]`, `[(widths)]`, `[(visibility)]` und `[(sort)]` binden statt `storageKey`; `save` darf asynchron senden.

**Styling:** Die Breite der Greiffläche pro Seite der Grenze lässt sich über `--dh-resize-grip` einstellen (Default `6px`). Die Cursor lassen sich über `--dh-drag-cursor` (Default `move`) und `--dh-dragging-cursor` (Default `grabbing`) ändern. Das Griff-Symbol hat die Klasse `.dh-drag-grip` (ausblenden mit `display: none`). Die Klassen `.dh-resize-handle`, `.dh-resize-handle-start`, `.dh-col-ghost`, `.dh-drop-indicator` und `.dh-col-source` stehen in `dynamic-height.css`. Die Akzentfarbe lässt sich über `--dh-accent` ändern. Der Sortierpfeil sieht aus wie der von Angular Material. Ein eigenes Icon (nach oben zeigend, für absteigend wird es gedreht) kommt über `--dh-sort-icon: url(…)`. Sortierbare Kopfzellen haben die Klasse `.dh-col-sortable`. Solange der Pfeil zu sehen ist, rückt der Titel nach rechts; passt er dann nicht mehr, endet er mit „…“.

### Grenzen

- Nur Spalten lassen sich verschieben, keine Zeilen.
- Ohne `table-layout: fixed` bekommen Spalten ohne `width` die Breite, die zu den ersten gerenderten Zeilen passt, und behalten sie beim Scrollen. Neu gemessen wird, wenn Spalten ein- oder ausgeblendet werden, nach `reset()` und wenn sich die sichtbare Breite ändert. Längerer Inhalt weiter unten bricht um. Sind die ersten Zeilen nicht typisch, `width` setzen. Die ersten Zeilen brauchen `columnRow`. Mit `table-layout: fixed` braucht die Tabelle auch eine `width`, z. B. `100%`.
- Die `*columnCell`-Zellen einer Zeile sollten statisch sein. Zellen in `@if` funktionieren, aber die erste Zelle einer Zeile darf nicht bedingt sein, weil die anderen Zellen in ihrem Container gerendert werden.
- `reorderable: false` verhindert nur das Ziehen dieser Spalte. Andere Spalten können trotzdem an ihr vorbei verschoben werden.
- Spalten-Keys sind statisch: Eine `*columnCell` liest ihren Key einmal. Um die Spalten zu ändern, `[columns]` ändern, nicht den Key einer bestehenden Zelle neu binden.
- Zellen nicht mit `@for` erzeugen; pro Spalte eine `*columnCell` schreiben.
- Nur Links-nach-rechts-Layouts. Bei `dir="rtl"` arbeiten Breite ändern und Verschieben verkehrt herum.

## Nachladen

Sind nicht alle Daten von Anfang an da, ruft die Library eine Funktion auf, sobald der Nutzer kurz vor dem Ende ist. Die App hängt die neuen Einträge an ihre Daten an.

```html
<cdk-virtual-scroll-viewport dynamicHeight [loadMore]="loadMore" [hasMore]="hasMore()">
  <table>
    <tbody>
      <tr *cdkVirtualFor="let row of rows()">…</tr>
      <tr statusRow></tr> <!-- Laden, keine Daten, Fehler -->
    </tbody>
  </table>
</cdk-virtual-scroll-viewport>
```

```ts
readonly rows = signal<Row[]>([]);
readonly hasMore = signal(true);
readonly loadMore = () =>
  this.api.fetch(this.rows().length, 100).then((page) => {
    this.rows.update((rows) => [...rows, ...page.rows]);
    this.hasMore.set(page.hasMore);
  });
```

- **`loadMore`** wird aufgerufen, wenn das Ende des gerenderten Bereichs höchstens `loadMoreThreshold` Einträge (Default 20) vor dem Datenende liegt. Bei einer leeren Liste also sofort. Die Funktion darf ein `Promise`, ein `Observable` oder nichts zurückgeben. Sie wird ohne `this` aufgerufen: Arrow-Function oder gebundene Methode verwenden.
- Solange ein Aufruf läuft, gibt es **keinen zweiten**. Er gilt als beendet, sobald das Promise erfüllt ist bzw. das Observable abgeschlossen hat und die neuen Daten da sind (die Datenlänge hat sich geändert, spätestens 100 ms später). Ein Aufruf ohne Rückgabewert endet, sobald sich die Datenlänge ändert.
- **Fehler:** Ein fehlgeschlagener Aufruf wird mit `console.error` geloggt und steht als Signal `loadError` bereit. Die Library versucht es nach 1 s erneut, dann mit Pausen, die sich bis 30 s verdoppeln, auch ohne Scrollen. `retryLoad()` versucht es sofort (z. B. über einen „Erneut versuchen“-Button in der Lade-Zeile). Ein erfolgreicher Aufruf setzt `loadError` auf `null`.
- **Neuer Datenstand:** Beginnen die Daten von vorn (Filter, Suche, Neu laden), eine neue `loadMore`-Funktion übergeben. Das Ergebnis eines noch laufenden Aufrufs der alten Funktion ignoriert die Library dann. Dein Callback sollte Zeilen eines alten Datenstands trotzdem verwerfen, denn ein Promise lässt sich nicht abbrechen.
- **`hasMore`** auf `false` setzen, wenn alles geladen ist.
- **Position bleibt stehen:** Wächst die Liste, bleibt der sichtbare Eintrag an seiner Stelle. Es gibt keinen Sprung ans neue Ende, auch wenn der Nutzer ganz unten war.
- **Lade-Zeile `*loadingRow`:** wird hinter das `*cdkVirtualFor` in denselben Container gestellt (`<tr>`, `<li>`, `<div>`). Sie erscheint nur, wenn das Laden länger als `loadingIndicatorDelay` (Default 300 ms) dauert **und** das Listenende gerendert ist. Ihre Höhe zählt automatisch zur Scrollhöhe. Ein schneller Server zeigt sie also nie. Gedacht für eigenes Markup ohne Texte und Fehlerbehandlung. Entweder `*loadingRow` oder `statusRow` (nächster Abschnitt) verwenden.
- Während des Ladens setzt der Viewport `aria-busy="true"`. Als Signal steht der Zustand über `loading` an der Direktive bereit.

## Laden, keine Daten, Fehler

`<tr statusRow></tr>` zeigt, was gerade los ist: in einer leeren Liste groß und mittig, unter vorhandenen Zeilen als eine Zeile mit Ladekringel oder Progressbar. Sie steht direkt nach `*cdkVirtualFor` im selben Container, in Listen als `<div statusRow></div>` oder `<li statusRow></li>`. Nötig ist `dynamic-height.css`.

```html
<cdk-virtual-scroll-viewport dynamicHeight [dataLoading]="loading()" [dataError]="error()">
  <table>
    <tbody>
      <tr *cdkVirtualFor="let row of rows()">…</tr>
      <tr statusRow [retry]="reload" [texts]="{ empty: 'Keine Kunden', emptyHint: 'Bitte den Filter allgemeiner gestalten.' }"></tr>
    </tbody>
  </table>
</cdk-virtual-scroll-viewport>
```

| Status | Wann |
|---|---|
| `loading` | `loadMore` läuft oder `[dataLoading]` ist `true`, länger als `loadingIndicatorDelay` (300 ms) |
| `error` | `loadMore` ist fehlgeschlagen oder `[dataError]` ist gesetzt |
| `empty` | Keine Zeilen, nichts lädt, und `loadMore` hat nichts mehr (`hasMore` ist `false` oder es gibt kein `loadMore`) |

- **Mit `loadMore`** geht alles von selbst; hat der Server keine Zeilen, `hasMore` auf `false` setzen. **Lädt die App die Daten selbst**, `[dataLoading]` binden (sonst steht „keine Daten“ da, bis sie ankommen) und `[dataError]`. Solange `dataLoading` `true` ist, wird `loadMore` nicht aufgerufen.
- **Texte für alle Tabellen:** `provideDynamicHeightLabels({ status: { loading, loadingMore, empty, emptyHint, error, errorHint, retry } })`, beliebige Teilmenge. **Für eine Tabelle:** `[texts]`, auch um die Sprache zur Laufzeit zu wechseln. `error` und `errorHint` dürfen Funktionen sein, die den Fehler bekommen: `error: (e) => …`.
- **Ladekringel oder Progressbar:** `<tr statusRow indicator="bar">`; Standard ist `spinner`, `none` zeigt nur den Text. Für alle Tabellen: `{ provide: LOADING_INDICATOR, useValue: 'bar' }`. Ist der Fortschritt bekannt, in Prozent binden: `[progress]="40"`; ohne ihn läuft der Balken einfach durch.
- **Button „Erneut versuchen“:** Nach einem Fehler von `loadMore` ruft er `retryLoad()` auf. Bei `dataError` erscheint er, wenn an `[retry]` eine Funktion gebunden ist (Aufruf ohne `this`: Pfeilfunktion verwenden).
- **Eigener Inhalt** pro Status: `<tr statusRow><ng-template statusTemplate="empty" let-text let-hint="hint">…</ng-template></tr>`. Außerdem verfügbar: `empty` (gar keine Zeilen), `error` und `retry`.
- **Styling:** `--dh-status-color`, `--dh-accent` (Ladekringel und Balken), `--dh-progress-height` (Default `4px`) und die Klassen `.dh-status`, `.dh-status-text`, `.dh-status-hint`, `.dh-status-retry`, `.dh-spinner`, `.dh-progress`; in einer leeren Liste hat die Zeile `.dh-status-empty`.
- Die Zeile geht über die sichtbaren Spalten bzw. die Zellen der Kopfzeile; `[colspan]` setzt eine andere Zahl. Den Status gibt es auch als Signal `status` an der Viewport-Direktive.

## Suche

Die Suche besteht aus zwei Teilen: Die **App** sagt, welche Einträge Treffer enthalten (nur sie kennt alle Daten, auch nicht gerenderte, nachgeladene oder Server-Daten). Die **Library** springt hin, markiert die Treffer im gerenderten DOM wie Strg+F und navigiert auch durch mehrere Treffer innerhalb eines Eintrags. Ist ein Eintrag höher als der Viewport, scrollt sie innerhalb des Eintrags zum nächsten Treffer.

```ts
import { DYNAMIC_HEIGHT_SEARCH, findHits, type SearchHit } from 'variable-virtual-scroll';

readonly query = signal('');
// Für Daten im Speicher: Treffer pro Eintrag, gleiche Normalisierung wie das Highlighting.
readonly hits = computed(() => findHits(this.rows(), this.query(), (row) => `${row.name}\n${row.text}`));
```

```html
<scroll-search-bar [search]="search" [(open)]="searchOpen" />

<cdk-virtual-scroll-viewport
  dynamicHeight
  [(scrollSearch)]="query"
  [searchHits]="hits()"
  #search="scrollSearch"
>
  …
</cdk-virtual-scroll-viewport>
```

- **`searchHits`**: `SearchHit[]` mit `{ index, count? }`, nach Index sortiert, nur Einträge mit Treffer. `count` ist die Zahl der Treffer im Eintrag (fehlt: 1) und dient für den Zähler („3 of 57“). Sobald ein Eintrag gerendert ist, zählt die Library im DOM nach und korrigiert. Maßgeblich ist der angezeigte Text, z. B. nach Währungsformatierung oder Spaltenumsortierung.
- **`searchPending`**: `true`, solange die App noch sucht (z. B. bei Millionen Zeilen in Etappen oder per Server). Die Leiste zeigt dann „Searching…“ statt „No matches“.
- Ohne `searchHits` (`null`) sucht die Library nur in den gerenderten Einträgen.
- Groß-/Kleinschreibung wird ignoriert, außer mit `searchCaseSensitive`; dieselbe Option an `findHits(…, { caseSensitive })` übergeben. Mehrere Leerzeichen und Zeilenumbrüche gelten als ein Leerzeichen. Treffer gehen über Inline-Elemente hinweg (`<b>`), aber nicht über Zellen- oder Blockgrenzen.
- Elemente mit dem Attribut **`data-search-ignore`** (z. B. Buttons, Icons) werden nicht durchsucht, ebenso wenig Text, den der Nutzer nicht sieht (`display: none`, `visibility: hidden`, ein geschlossenes `<details>`).
- Ein neuer Suchbegriff beginnt beim ersten Treffer ab dem ersten sichtbaren Eintrag. Ein Sprung zentriert den Treffer und scrollt nur, wenn er nicht schon sichtbar ist.
- Neue `searchHits` zum selben Suchbegriff (nachgeladene Daten, Treffer in Etappen) behalten den ausgewählten Treffer und scrollen nicht. Treffer jenseits der geladenen Daten werden beim Navigieren übersprungen.

**Suchleiste `<scroll-search-bar>`:** Eingabefeld, Zähler, Pfeile ↑/↓, Schließen. `Enter`/`Shift+Enter` und `F3` springen weiter/zurück, `Esc` schließt und entfernt die Markierung. Inputs: `[search]` (ein `[scrollSearch]` oder `[searchHighlight]`), `[(open)]`, `findShortcut`: `'viewport'` (Default; Strg/Cmd+F öffnet die Leiste, wenn der Fokus im durchsuchten Element oder in der Leiste liegt), `'global'` (fängt Strg/Cmd+F seitenweit ab) oder `'off'`.

**Eigene Suchleiste:** Beide Suchen (`[scrollSearch]` und `[searchHighlight]`, siehe unten) erfüllen `SearchController`: die Signale `query` (setzbar), `total`, `position` und `pending`, die Methoden `next()`, `previous()` und `clear()` sowie `host` (das durchsuchte Element). Die eigene Leiste wird über die Template-Referenz mit der Tabelle verknüpft; jede Tabelle kann ihre eigene Leiste haben:

```html
<div role="search">
  <input [value]="s.query()" (input)="s.query.set($any($event.target).value)"
         (keydown.enter)="s.next()" (keydown.shift.enter)="s.previous()" (keydown.escape)="s.clear()" />
  @if (s.total()) { {{ s.position() }} von {{ s.total() }} } @else if (s.query()) { Keine Treffer }
  <button (click)="s.previous()">Zurück</button>
  <button (click)="s.next()">Weiter</button>
</div>
<cdk-virtual-scroll-viewport dynamicHeight scrollSearch #s="scrollSearch">…</cdk-virtual-scroll-viewport>
```

`[scrollSearch]` bietet zusätzlich `active` (`{ index, occurrence }`). Um die eigene Leiste für mehrere Tabellen wiederzuverwenden, eine Komponente mit einem `SearchController`-Input bauen.

### Suche in beliebigen Elementen (`[searchHighlight]`)

Für Inhalte ohne Virtual Scroll (normale Tabelle, Liste, Textblock) macht `searchHighlight` dasselbe im DOM des Browsers. Durchsucht und markiert wird nur Text **innerhalb des eigenen Elements**; der Rest der Seite bleibt unberührt, und mehrere Elemente lassen sich gleichzeitig unabhängig durchsuchen.

```html
<scroll-search-bar [search]="tableSearch" [(open)]="searchOpen" />
<table searchHighlight #tableSearch="searchHighlight">…</table>

<!-- oder mit eigenem Signal für den Suchbegriff -->
<section [(searchHighlight)]="query" #notes="searchHighlight">…</section>
```

- `searchHighlight` ohne Klammern schreiben, wenn eine Suchleiste den Begriff setzt; `[(searchHighlight)]="query"` bindet ein eigenes Signal.
- Groß- und Kleinschreibung werden ignoriert (`searchCaseSensitive` ändert das).
- Übersprungen wird Text, den der Nutzer nicht sieht: `display: none`, `visibility: hidden`, `hidden`, der Inhalt eines geschlossenen `<details>`, Formularfelder und `data-search-ignore`.
- `next()`/`previous()` wählen einen Treffer und scrollen ihn mittig ins Bild, in allen Scroll-Containern darum herum und im Fenster. Ein neuer Suchbegriff wählt den ersten Treffer ab dem sichtbaren Bereich.
- Text, der sich später ändert (neue Zeilen, ein aufgeklapptes `<details>`, geänderte Bindings), wird neu durchsucht; der gewählte Treffer bleibt.
- Alle Daten müssen im DOM sein. Für einen `[dynamicHeight]`-Viewport `[scrollSearch]` nehmen, das auch nicht gerenderte Einträge findet.

**Highlighting** nutzt die [CSS Custom Highlight API](https://developer.mozilla.org/docs/Web/API/CSS_Custom_Highlight_API) (Chrome/Edge ab 105, Safari ab 17.2, Firefox ab 140) und ändert das DOM nicht. Ältere Browser springen und zählen trotzdem, nur ohne Markierung. Farben: `--dh-search-bg`, `--dh-search-color`, `--dh-search-current-bg`, `--dh-search-current-color`. Die Highlights heißen `dh-search` und `dh-search-current`, für eigenes CSS mit `::highlight(dh-search)`. Die Leiste lässt sich über `--dh-search-bar-bg`, `--dh-search-bar-border`, `--dh-search-bar-color` und `--dh-search-input-width` anpassen.

## Texte und Sprache

Alle Texte für Screenreader und Suchleiste sind englisch voreingestellt. Eigene Texte setzt `provideDynamicHeightLabels` (einzelne Felder genügen):

```ts
providers: [
  provideDynamicHeightLabels({
    resizeColumn: (column) => `Breite der Spalte ${column} ändern`,
    movableColumn: 'Alt+Links und Alt+Rechts verschieben die Spalte',
    columnMoved: (column, position, total) => `${column} an Position ${position} von ${total} verschoben`,
    searchPlaceholder: 'Suchen',
    searchPrevious: 'Vorheriger Treffer',
    searchNext: 'Nächster Treffer',
    searchClose: 'Suche schließen',
    searchNoMatches: 'Keine Treffer',
    searchPending: 'Suche läuft …',
    searchCount: (position, total) => `${position} von ${total.toLocaleString('de-DE')}`,
  }),
];
```

Die Texte werden beim Erzeugen einer Komponente gelesen. Um die Sprache zur Laufzeit zu wechseln, Tabellen und Suchleisten neu erzeugen (z. B. mit `@if` oder einem `@for` mit der Sprache als Key).

Texte nur für Screenreader stehen in Elementen mit der Klasse `.dh-visually-hidden` (in `dynamic-height.css`).

## Inputs (`cdk-virtual-scroll-viewport[dynamicHeight]`)

| Input | Default | Bedeutung |
|---|---|---|
| `estimatedRowHeight` | `48` | Höhe ungemessener Zeilen bis zur ersten Messung. Danach wird der gemessene Durchschnitt verwendet. |
| `minBufferPx` | `300` | Neu rendern, sobald weniger als so viele px über bzw. unter dem sichtbaren Bereich gerendert sind. |
| `maxBufferPx` | `700` | Beim Neu-Rendern so viele px über bzw. unter dem sichtbaren Bereich rendern. |
| `maxPhysicalHeight` | `8000000` | Maximale physische Scroll-Höhe; darüber wird komprimiert. Nicht über ~8,9 Mio. erhöhen, sonst verschwindet der Sticky-Header in Firefox im hinteren Teil der Liste. |
| `stickyHeader` | `'auto'` | Ob ein Sticky-Header den oberen Rand verdeckt (beeinflusst `scrollToIndex` und `scrolledIndexChange`). `'auto'` sucht nach `.dh-sticky`. |
| `containOverscroll` | `true` | Setzt `overscroll-behavior-y: contain`: Am Anfang und Ende der Liste wird nicht die Seite weitergescrollt. Ohne das bewegt sich die ganze Tabelle leicht, sobald die umgebende Seite scrollbar ist. |
| `ariaRowIndex` | `true` | Setzt `aria-rowindex` auf das erste `<tr>` jedes Items und `aria-rowcount` auf das `<table>`, in Listen `aria-posinset`/`aria-setsize`. Solange `loadMore` gesetzt und `hasMore` `true` ist, ist die Gesamtzahl unbekannt, und `aria-rowcount`/`aria-setsize` sind `-1`. |
| `loadMore` | `null` | Funktion zum Nachladen, siehe [Nachladen](#nachladen). |
| `loadMoreThreshold` | `20` | Nachladen, wenn das Ende des gerenderten Bereichs höchstens so viele Einträge vor dem Datenende liegt. |
| `hasMore` | `true` | `false`: alles geladen, `loadMore` wird nicht mehr aufgerufen. |
| `loadingIndicatorDelay` | `300` | Nach so vielen ms Laden zeigen `statusRow` oder `*loadingRow` es an. |
| `dataLoading` | `false` | Die App lädt die Daten gerade selbst. |
| `dataError` | `null` | Fehler beim eigenen Laden der App. |

`(scrolledIndexChange)` am Viewport liefert die erste sichtbare Zeile (unter dem Sticky-Header).

## API (`exportAs: 'dynamicHeight'` oder `viewChild(DynamicHeightDirective)`)

| Methode | Zweck |
|---|---|
| `scrollToIndex(index, behavior?)` | Scrollt die Zeile an den oberen Rand (unter den Sticky-Header) und korrigiert nach, sobald die Zeilen um das Ziel gemessen sind. Statt `behavior` geht auch ein Objekt `{ behavior, offset, height, align: 'start' \| 'center' }`: Ziel ist dann die Stelle `offset` px unterhalb der Oberkante des Eintrags (z. B. ein Treffer in einem langen Eintrag), mit `align: 'center'` und `height` mittig. |
| `expectReorder()` | Vor einer Umsortierung oder einem Filter aufrufen, bei dem sich die Einträge an einem Index ändern: Beim nächsten Datenstand werden die gemessenen Höhen verworfen, und die Liste springt nach oben. Für `[(sort)]` der Spalten passiert das automatisch. Es wartet bis zu 10 s auf die umsortierten Daten; nur angehängte Zeilen (Nachladen) zählen nicht. |
| `invalidateHeights(from = 0)` | Verwirft gemessene Höhen ab `from`, ohne zu scrollen. |
| `getRenderedRange()` / `getRenderedItems()` | Gerenderter Bereich bzw. die gerenderten Einträge mit Index und DOM-Knoten. |
| `firstVisibleIndex()` | Index des ersten sichtbaren Items (unter dem Sticky-Header). |
| `retryLoad()` | Ruft `loadMore` nach einem Fehler sofort erneut auf, ohne die Pause abzuwarten. |
| `getOffsetOfIndex(index)` | Logischer Offset einer Zeile. |
| `getMetrics()` | Zustand zum Debuggen: gerenderter Bereich, gemessene Zeilen, Schätzung, logische und physische Höhe, Kompressionsfaktor. |

Signale: `status` (`'loading'`, `'empty'`, `'error'` oder `null`, siehe [Laden, keine Daten, Fehler](#laden-keine-daten-fehler)), `loading` (ein `loadMore`-Aufruf läuft oder `dataLoading` ist gesetzt), `loadingRowVisible` (die Lade-Zeile ist zu sehen), `loadError` (Fehler des letzten fehlgeschlagenen `loadMore`-Aufrufs, sonst `null`).

## Hinweise und Grenzen

- Gemessene Höhen werden **nach Index** gespeichert. Ändert sich die Länge, bleiben sie erhalten, was für nachgeladene Daten passt. Bei Sortieren oder Filtern vorher `expectReorder()` aufrufen (bei `[(sort)]` der Spalten automatisch).
- Für ein Array übergibt `cdkVirtualFor` intern `Array.from(...)`, also eine Kopie in O(n), aber nur bei Datenänderung. Mit einem `Observable<T[]>` oder einer `DataSource` gibt es keine Kopie. `cdkVirtualFor` nutzt nur `length` und `slice()`, daher reicht auch ein Array-ähnliches Objekt (siehe Demo).
- Im komprimierten Modus richtet sich die Scrollbar-Position 150 ms nach dem Scrollen neu aus; der Inhalt bewegt sich dabei nicht. `scrollToIndex(…, 'smooth')` springt dort direkt.
- Beim sehr schnellen Ziehen der Scrollbar kann der Zeilenbereich in Chrome für einen Frame leer sein. Der Compositor zeigt die neue Position, bevor das Skript Zeilen liefern kann. Das betrifft jede Virtual-Scroll-Lösung mit nativer Scrollbar. Der Header bleibt dabei stehen.
- Neue Zeilen werden beim Scrollen **im selben Frame** gerendert, nicht erst in der nächsten Change Detection wie beim Standard-CDK. Dazu ruft die Strategy `detectChanges()` auf der View auf, die `*cdkVirtualFor` enthält. Deshalb gibt es auch beim Ziehen der Scrollbar keine leeren Frames, und der Sticky-Header bleibt stehen. Halte diese View schlank, denn sie wird bei jedem Bereichswechsel geprüft.
- **Fokus:** Scrollt der Nutzer eine fokussierte Zeile aus dem gerenderten Bereich, wird sie entfernt, und der Fokus landet auf `<body>`. Tastaturnavigation zwischen Zeilen ist Sache der App.
- **Selektoren ohne Präfix:** Die Direktiven haben kurze Namen (`dynamicHeight`, `columns`, `columnRow`, `scrollSearch`). `*loadingRow` und `*columnCell` greifen nur auf `<ng-template>` (die `*`-Form), `scrollSearch` nur auf einem Viewport, der auch `dynamicHeight` hat, und `columns` nur auf `<table>`. Nutzt eine andere Library dasselbe Attribut am selben Element, greifen beide Direktiven; dann in den betroffenen Komponenten nur die benötigten Teile importieren (`DYNAMIC_HEIGHT`, `DYNAMIC_HEIGHT_COLUMNS`, `DYNAMIC_HEIGHT_SEARCH`).
- Nicht unterstützt: horizontale Orientierung, `appendOnly`, externe Scroll-Container (`cdkVirtualScrollingElement`, Window-Scrolling).
- Automatisiert getestet in Chrome, Edge und Firefox (Playwright-Build). Safari ist bisher nur manuell zu prüfen.

## Funktionsweise (kurz)

- **`HeightIndex`:** Zwei Fenwick-Trees für die Summe und die Anzahl der gemessenen Höhen. `offset(i) = Summe_gemessen + (i − Anzahl_gemessen) · Schätzung`. Damit ist eine neue Schätzung O(1), und `findIndex` arbeitet per Binary Lifting in O(log n).
- **`ScrollMapper`:** Unterscheidet logische Position (echte Pixel) und physische Position (`scrollTop`). Kleine Bewegungen gelten relativ (1:1), Scrollbar-Drags proportional. Der entstehende Drift wird im Leerlauf abgebaut.
- **`ItemMeasurer`:** Liest `rootNodes` und `context.index` der Views von `cdkVirtualFor`, steigt bei `display: contents` in die Kind-Elemente ab und misst die Höhe als Abstand zur Oberkante des nächsten Items. Ein ResizeObserver und ein MutationObserver erkennen spätere Änderungen.
- **`FlowSpacers`:** Platzhalter vor und hinter den gerenderten Einträgen (`<tr>`, `<li>` oder `<div>`, je nach Container), in Stücken zu höchstens 262.144 px.
- **Anker:** Vor jeder Höhenänderung wird die erste sichtbare, bereits gemessene Zeile gemerkt. Danach wird die Scroll-Position so korrigiert, dass diese Zeile an derselben Bildschirmposition bleibt.
