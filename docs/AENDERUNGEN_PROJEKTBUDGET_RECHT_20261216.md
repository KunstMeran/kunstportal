# Änderungen 16.12.2026 – Recht „Projektbudget ändern“

## Anlass

Meeting „Controlling Update“ 16.12.2026, To-do **A1** in
`docs/TODO_Meeting_2026-12-16.md`: Das Budget eines Projekts erfasst nur
Martina. Adriana (Projektleiterin, Schreibrecht auf Projekte) konnte die
Beträge („importi“) trotzdem ändern.

## Änderung

### Datenbank – `database/migrations/20261216_projekt-budget-recht.sql`
- `workspaces.projekt_budget_aendern boolean NOT NULL DEFAULT false`
- Sicht `user_permissions` neu, zusätzlich
  `projekt_budget_aendern = BOOL_OR` über alle aktiven Workspaces
  (sonst wie in `20261102b_zahlungsarten.sql`).

### API
- `api/routes/projects.js` – `pruefeBudgetRecht(db, req)`:
  - Felder `budget`, `budget_pl1`, `budget_pl2`, `budget_pl3`.
  - Admin oder `projekt_budget_aendern` → alles erlaubt.
  - Sonst Vergleich mit dem gespeicherten Wert auf den Cent:
    unverändert → Feld wird entfernt (das Formular schickt sie immer mit),
    geändert → **403** „Das Projektbudget darf nur ändern, wer das Recht
    „Projektbudget ändern“ hat.“
  - Neues Projekt: Budget > 0 nur mit Recht.
  - Aufgerufen in `POST /projects` und im `vorUpdate` (PUT/PATCH).
- `api/middleware/spalten.js` – `antworteFehler` reicht jetzt 400, 403,
  404 und 409 mit eigener Meldung durch (vorher nur 400).
- `api/routes/auth.js` – Admins bekommen in der Session
  `projekt_budget_aendern: true`.

### Oberfläche
- Workspace-Dialog: Häkchen „Projektbudget ändern“
  (`#workspace-projekt-budget-aendern`), in der Workspace-Liste angezeigt.
- `DataManager.darfProjektbudgetAendern()` (data-adapter.js).
- Projektformular: `App.sperreBudgetFelderOhneRecht()` beim Öffnen (neu
  und bearbeiten) – ohne Recht sind die vier Budgetfelder schreibgeschützt
  (grau, Hinweis darunter). Alles andere bleibt bearbeitbar.
- Texte DE/IT/EN: `modals.workspaceBudgetRight`, `modals.budgetNoRight`.

### Tests
- `api/test/projekt-budget-recht.test.js` (9 Tests, ohne Datenbank).

## Deployment – Reihenfolge wichtig

1. **Migration einspielen** (`20261216_projekt-budget-recht.sql`). Ohne
   sie lehnt das Speichern eines Workspace die unbekannte Spalte ab.
2. API neu starten, Frontend ausliefern.
3. **Im Workspace von Martina „Projektbudget ändern“ anhaken.** Sonst
   darf das Budget nur noch ein Admin ändern.

## Testen

1. Als Adriana Projekt bearbeiten → Budgetfelder grau, Hinweis; Name,
   Datum usw. speicherbar.
2. Direkt per API ein geändertes Budget schicken → 403.
3. Als Martina (Häkchen gesetzt) → Budget änderbar, Budget-Protokoll
   wie bisher.
4. Admin → änderbar.
