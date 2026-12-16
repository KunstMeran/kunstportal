# Änderungen 16.12.2026 – Projekt duplizieren, Positionen kopieren

## Anlass

Meeting „Controlling Update“ 16.12.2026, To-do **E21**: „ein
Master-Projekt haben, um jedes neue Projekt zu duplizieren und zu
kopieren“ – und im Geplanten mehrere Positionen auswählen und in Projekt X
übernehmen.

## API

### `POST /api/v1/projects/:id/duplizieren` (`api/routes/projects.js`)
- projekte:write + Sichtbarkeit des Quellprojekts.
- Body `{ name, mit_geplanten, mit_budget }` (Standard: beides ja).
- In einer Transaktion:
  - Projektzeile kopieren – Spalten aus dem Schema, **ohne** ID,
    `datev_id` (muss je Projekt eindeutig sein), Start/Ende, Audit- und
    Löschspalten; Name aus dem Body, Status „Planung“.
  - Budget/PL-Budgets und Budgetpositionen nur mit Recht „Projektbudget
    ändern“ (A1) und `mit_budget`, sonst bleiben sie 0.
  - Geplante Positionen über `kopiereGeplanteKosten`.
- Antwort `{ id, geplante, positionen, mit_budget }`.

### `POST /api/v1/costs/kopieren` (`api/routes/costs.js`)
- projekte:write; Body `{ cost_ids: [uuid], ziel_project_id }`
  (höchstens 500). Ziel- und Quellprojekte müssen sichtbar sein.
- Kopiert nur geplante Positionen (`cost_type = 'Provisorisch'`).

### `kopiereGeplanteKosten(client, …)` (exportiert aus costs.js)
Spalten aus dem Schema, ohne ID, Projekt, Audit/Löschen, `file_path`,
`invoice_number`, `budget_item_id`. Preventivi werden nicht kopiert.

## Oberfläche
- Projektkopf: **„Duplizieren“** (wie Excel-Export nur mit Schreibrecht).
  Dialog: Name (vorbelegt „… (Kopie)“), Häkchen „Geplante Positionen“ und
  „Budget“ (ohne Recht gesperrt), Hinweis, was nicht kopiert wird. Danach
  öffnet sich das neue Projekt.
- Massenbearbeitung: **„In Projekt kopieren“** – nur die ausgewählten
  geplanten Positionen, Zielprojekt wählen.
- Texte DE/IT/EN im Abschnitt `projectCopy`.

## Nicht kopiert
DATEV-Projekt, Start/Ende, Rechnungen/Buchungen, Verknüpfungen,
Preventivi, Stunden, Einnahmen, Projekt-Konten (interne Projekte).

## Tests
`api/test/projekt-duplizieren.test.js`.

## Testen
1. Master-Projekt öffnen → „Duplizieren“ → Name → OK → neues Projekt mit
   geplanten Positionen und Budget; kein DATEV-Projekt, keine Daten.
2. Ohne Recht „Projektbudget ändern“: Häkchen Budget gesperrt, neues
   Projekt hat Budget 0.
3. Geplante Positionen auswählen → „In Projekt kopieren“ → Ziel → im
   Zielprojekt stehen die Positionen.
4. IST-Zeilen in der Auswahl werden nicht kopiert.
