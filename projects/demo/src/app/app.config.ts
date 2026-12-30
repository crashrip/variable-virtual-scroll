import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideDynamicHeightLabels } from 'variable-virtual-scroll';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // The library's defaults are English; the demo shows how to translate them.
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
      searchCount: (position, total) =>
        `${position.toLocaleString('de-DE')} von ${total.toLocaleString('de-DE')}`,
      status: {
        loading: 'Daten werden geladen …',
        loadingMore: 'Lade weitere Einträge …',
        empty: 'Keine Daten gefunden!',
        emptyHint: 'Bitte den Filter allgemeiner gestalten!',
        error: 'Fehler beim Laden!',
        errorHint: (error) => (error instanceof Error ? error.message : ''),
        retry: 'Erneut versuchen',
      },
    }),
  ],
};
