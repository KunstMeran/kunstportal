# Änderungen 16.12.2026 – Projekt-Kostentabelle: Spalten ausblenden und Breite ziehen

## Anlass

Meeting „Controlling Update“ 16.12.2026, To-do **B8** in
`docs/TODO_Meeting_2026-12-16.md`: Bei vielen Positionen muss man in der
Projektansicht seitlich scrollen (dafür erst nach unten zur Scrollleiste).
Gewünscht: Spalten in der Breite ändern und ausblenden, jede Person nach
Bedarf.

## Änderung

`public/app.html`
- Kostentabelle hat `id="fp-costs-tabelle"`, jede Überschrift einen festen
  Schlüssel `data-spalte` (auswahl, nr, datum, pl, quelle, lieferant,
  beschreibung, kostentyp, status, verknuepft, kontrolle, notiz, betrag,
  bearbeiter, aktionen).
- Knopf „Spalten“ (`#fp-spalten-knopf`) mit Auswahlliste
  (`#fp-spalten-auswahl`) neben „Verknüpfen“.

`public/js/app.js`
- Neue gemeinsame Funktion `spalteZiehbarMachen(th, beiEnde)` – Griff am
  rechten Rand, min. 50 px. `setupResizableColumns()` (Rechnungen) nutzt sie
  jetzt auch, statt eigenem Code. Neu: ein Klick auf den Griff sortiert
  nicht mehr.
- Neuer Abschnitt „SPALTEN DER PROJEKT-KOSTENTABELLE“:
  - `richteFpSpaltenEin()` – beim Öffnen eines Projekts; legt die Griffe
    einmal an, merkt die Standardbreiten aus app.html, wendet die
    Einstellung an.
  - `wendeFpSpaltenAn()` – Breiten setzen; ausgeblendete Spalten über eine
    CSS-Regel (`<style id="fp-spalten-stil">`, `nth-child`), damit auch neu
    gezeichnete Zeilen sofort passen.
  - `schalteFpSpaltenAuswahl()`, `setzeFpSpalteSichtbar()`,
    `setzeFpSpaltenZurueck()` – Liste mit Häkchen + „Standard
    wiederherstellen“, schließt bei Klick daneben.
  - Immer sichtbar und nicht ziehbar: Auswahl-Häkchen und Aktionen
    (`FP_SPALTEN_FEST`).
- Speicherung: `localStorage` unter `fpKostenSpalten_<Benutzer-ID>` als
  `{ breiten: {schluessel: px}, versteckt: [schluessel] }` – über Schlüssel,
  nicht Position, damit neue Spalten die Einstellung nicht verschieben.

`public/css/style.css` – `position: relative` für die Überschriften
(Griff), Stil der Auswahlliste.

`public/js/translations/{de,it,en}.js` – `projectDetails.columns`,
`columnsHint`, `columnsReset`.

`public/version.json` – Punkt unter „Projekte“ im Eintrag `20261216a`.

## Grenzen

- Pro Benutzer **und Browser**: Auf einem anderen Gerät gilt der Standard.
  Für geräteübergreifend bräuchte es eine Spalte in der Datenbank.
- Spaltenreihenfolge lässt sich (noch) nicht ändern.

## Testen

1. Projekt öffnen → „Spalten“ → z. B. Quelle und Bearbeiter abhaken →
   verschwinden sofort, auch nach Blättern/Filtern/Sortieren.
2. Rand einer Überschrift ziehen → Breite ändert sich; danach nicht sortiert.
3. Projekt schließen, anderes öffnen, Seite neu laden → Einstellung bleibt.
4. Anderer Benutzer im selben Browser → eigene Einstellung.
5. „Standard wiederherstellen“ → alles wie vorher.
6. Rechnungen-Seite: Spalten ziehen funktioniert wie bisher.
