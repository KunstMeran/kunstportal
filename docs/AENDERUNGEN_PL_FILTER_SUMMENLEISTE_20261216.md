# Änderungen 16.12.2026 – Projektansicht: PL-Filter und Summenleiste

## Anlass

Meeting „Controlling Update“ 16.12.2026, To-dos **D17** und **B7** in
`docs/TODO_Meeting_2026-12-16.md`:
- D17: Filter nach PL, um das Gesamtbudget pro PL zu sehen.
- B7: Die Summe steht nur auf der letzten Seite – „ziemlich unangenehm“.
  Gewünscht: oben, mit Geplant, IST und verfügbarem Betrag.

## Änderung

### PL-Filter (D17)

`public/app.html`: neues Feld `#fp-filter-pl` in der Filterzeile.

`public/js/app.js`
- `populateProjectFilters()` füllt die Optionen: PL1–PL3, wenn der PL ein
  Budget hat **oder** Kosten zugeordnet sind (Text über `plOptionText`,
  z. B. „Maria Rossi (PL1)“), dazu „Ohne PL“, wenn es Kosten ohne PL gibt.
- `gefilterteProjektKosten()`: neuer Abschnitt PL – vergleicht `plCategory`
  bei DATEV-Buchungen und manuellen Kosten gleich. `ohne` = kein PL1–3.
- Neue Konstanten `PL_SCHLUESSEL`, `PL_OHNE` und Hilfsfunktion
  `plBudget(project, 'PL1')` → `project.budgetPl1`.

### Summenleiste (B7)

`public/app.html`: `#fp-costs-summe` über der Massenbearbeitung/Tabelle.

`public/js/app.js` – neue Funktion `renderProjektKostenSumme()`, aufgerufen
in `renderProjectCostsPage()`:
- Summen über **alle gefilterten** Einträge (`allProjectCosts`), nicht nur
  die Seite: Geplant (Anzahl), IST (Anzahl), Gesamt.
- Budget und Verfügbar nur, wo der Vergleich stimmt:
  - nur PL-Filter gesetzt → Budget des PL
  - gar kein Filter → Projektbudget
  - andere Filter (Suche, Kategorie, Lieferant, Anzeigen, Kontrolle) →
    nur Summen + Hinweis
- **Verfügbar = Budget − IST − Geplant** (wie Kachel oben und
  „Budget pro PL“). Negativ in Rot.
- Die drei Summenzeilen am Ende der letzten Seite sind entfernt (sonst
  doppelt). Sie hatten außerdem fest deutsche Texte.

`public/js/translations/{de,it,en}.js` – neue Schlüssel unter
`projectDetails`: `plFilter`, `allPl`, `noPl`, `sumPlanned`, `sumActual`,
`sumTotal`, `sumBudget`, `sumBudgetPl`, `sumAvailable`, `sumEntries`,
`sumFilteredHint`.

`api/test/kostentyp-filter.test.js` – Mindestzahl der Zeilenvorlagen im
Renderer 4 → 3 (Summenzeilen entfernt). Die Spaltenprüfung bleibt.

`public/version.json` – zwei Punkte im Eintrag `20261216a`.

## Testen

1. Projekt mit PL-Budgets öffnen → Summenleiste oben: Geplant, IST,
   Gesamt, Budget, Verfügbar (= Kachel „Verfügbar“ oben).
2. PL-Filter auf PL1 → nur PL1-Kosten; Budget PL1, Verfügbar = Wert in
   „Budget pro PL“ für PL1.
3. „Ohne PL“ → nur Kosten ohne PL, ohne Budget.
4. Zusätzlich Kategorie wählen → Summen passen, Budget verschwindet,
   Hinweis erscheint.
5. Blättern → Summenleiste bleibt gleich; am Ende keine Summenzeilen mehr.
6. Sprache IT/EN → Texte übersetzt.
