# Änderungen 16.12.2026 – Projektansicht: Filter Kategorie und Lieferant

## Anlass

Meeting „Controlling Update“ 16.12.2026 (Adriana Ghimp), To-do **D16** in
`docs/TODO_Meeting_2026-12-16.md`: In der Projektansicht zeigen die Filter
„Kategorie“ und „Lieferant“ keine Optionen, nur „Alle …“.

## Ursache

`App.populateProjectFilters()` (füllt `#fp-filter-category` und
`#fp-filter-supplier`) wurde nirgends aufgerufen. Die Dropdowns behielten
nur die Option „Alle …“ aus `app.html`.

## Änderung

`public/js/app.js`

- `loadProjectDetails()` ruft `populateProjectFilters()` auf, sobald
  `currentProjectRechnungen` und `currentProjectManuelleKosten` gesetzt sind
  – also beim Öffnen und bei jedem Neuladen des Projekts.
- `populateProjectFilters()` neu geschrieben:
  - Optionen kommen aus dem **Projekt** (DATEV-Buchungen ohne Erlöse +
    manuelle/geplante Kosten), nicht mehr aus allen Kostentypen bzw. allen
    ~600 Lieferanten.
  - Kategorie: Kostentyp-Name (`getKostentypName(r.kostentyp)` bzw.
    `costTypeName`/`category`).
  - Lieferant: Wert = Name in Kleinbuchstaben, Anzeige = erste Schreibweise.
  - Sortierung alphabetisch (de, ohne Groß/Klein).
  - Gewählte Option bleibt nach dem Neuladen stehen, wenn es sie im Projekt
    noch gibt; sonst zurück auf „Alle“.
  - Text „Alle …“ über I18n (`forms.allCategories`, `forms.allSuppliers`).
- Neue Hilfsfunktion `lieferantNameVonBuchung(r)`: `fornitoreName`, sonst
  Name über die Partita IVA aus dem Lieferanten-Cache.
- `gefilterteProjektKosten()`, Abschnitt Lieferant: Vergleich jetzt über den
  Namen für DATEV-Buchungen **und** manuelle Kosten (vorher Partita IVA bei
  DATEV, Name bei manuellen). So trifft eine Option beide Arten desselben
  Lieferanten.

`public/version.json`: Version `20261216a` mit Eintrag „Was ist neu“
(DE/IT/EN).

## Testen

1. Projekt mit DATEV-Buchungen und geplanten Kosten öffnen.
2. „Kategorie“ aufklappen → nur Kostentypen des Projekts.
3. Kategorie wählen → Tabelle zeigt nur diese; Summen passen.
4. „Lieferant“ wählen → DATEV-Buchungen und manuelle Kosten dieses
   Lieferanten.
5. Projekt neu laden (z. B. nach PL-Wechsel) → Auswahl bleibt.
6. Anderes Projekt öffnen → Filter stehen wieder auf „Alle“, wenn die
   Option dort nicht vorkommt.
