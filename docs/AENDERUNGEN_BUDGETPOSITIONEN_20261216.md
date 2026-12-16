# Änderungen 16.12.2026 – Budget nach Kostenstellen (Budgetpositionen)

## Anlass

Meeting „Controlling Update“ 16.12.2026, To-dos **A2** und **A3** in
`docs/TODO_Meeting_2026-12-16.md`:
- A2: Das Budget wurde als Text in die Beschreibung geschrieben; die Summe
  dort stimmte nicht immer mit den PL-Budgets überein. Vorschlag: jede
  Position bekommt einen PL, die Summe entsteht automatisch.
- A3: Oben im Projekt Budget pro PL und pro Cost Type, Positionen
  bearbeitbar.
- Beschlüsse: PL-Struktur projektabhängig, eine Kategorie gehört zu genau
  einem PL; als Positionen dienen die Kostenstellen (Meeting 2).

## Datenmodell – `database/migrations/20261216b_budget-positionen.sql`

Tabelle `projekt_budget_positionen`: `project_id`, `kostentyp_id`
(= `cost_types.id`, wie `datev_bookings.kostentyp`), `pl_category`
(PL1–PL3 oder leer), `betrag ≥ 0`, `notiz`, `sortierung`, Audit- und
Lösch-Spalten. Eindeutig: eine Kostenstelle je Projekt (Teilindex ohne
gelöschte). Kein Fremdschlüssel auf `cost_types` (weich gelöscht).

## API – `api/routes/budget-positionen.js` (`/api/v1/budget-positionen`)

- `GET /project/:projectId` – projekte:read + Sichtbarkeit.
- `PUT /project/:projectId` – projekte:write + Sichtbarkeit + Recht
  „Projektbudget ändern“ (A1), sonst 403.
  - Body `{ positionen: [{kostentyp_id, pl_category, betrag, notiz}], grund }`
  - Prüfung: Kostenstelle Pflicht und eindeutig, PL gültig, Betrag ≥ 0,
    Notiz ≤ 500, höchstens 200 Positionen → sonst 400.
  - In einer Transaktion: bisherige Positionen weich löschen, neue anlegen,
    `projects.budget` = Gesamtsumme, `budget_pl1..3` = Summen je PL.
    Positionen ohne PL zählen nur ins Gesamtbudget.
  - Budget-Protokoll: `app.budget_grund` (Grund oder „Budgetpositionen
    geändert“) und `updated_by` → Trigger `fn_log_budget_aenderung`.
  - Leere Liste: Positionen weg, Budget bleibt wie zuletzt.
- `darfProjektbudgetAendern(req)` liegt jetzt in `middleware/auth.js` und
  wird auch von `routes/projects.js` benutzt.
- Eingehängt in `api/server.js`.

## Oberfläche

- Neue Karte **„Budget nach Kostenstellen“** (`.fp-budgetpos`) über der
  Kostentabelle, volle Breite (Raster: neue Zeile 2, die übrigen eine
  Zeile tiefer).
  - Je PL eine Summenzeile, darunter die Kostenstellen: Budget, Geplant,
    IST, Verfügbar (= Budget − Geplant − IST, wie überall im Projekt).
  - Geplant/IST werden über den Kostentyp zugeordnet (`kostentypName`,
    siehe B6).
  - Kosten auf Kostenstellen ohne Position: Gruppe „Ohne
    Budgetposition“; am Ende „Gesamt“.
  - Ohne Positionen: Hinweistext.
- Knopf **„Budget bearbeiten“** (nur mit Recht) → Dialog
  `#budgetpos-modal`: Zeilen mit Kostenstelle (gruppiert, wie im
  Kostenformular), PL, Betrag (deutsches Zahlenformat), Notiz; Summen je
  PL und gesamt laufend; doppelte Kostenstelle rot; Grund der Änderung.
- Projektformular: Gibt es Positionen, sind die vier Budgetfelder nur
  Anzeige mit Hinweis „Ergibt sich aus den Budgetpositionen …“.
- Texte DE/IT/EN im neuen Abschnitt `budgetPositions`.

## Tests

`api/test/budget-positionen.test.js` – Eingabeprüfung, Summen, Rechte,
Protokoll, Server-Einbindung, Migration.

## Deployment

1. Migration `20261216b_budget-positionen.sql` (nach `20261216_…`).
2. API neu starten.

## Testen

1. Projekt ohne Positionen → Karte mit Hinweis; „Budget bearbeiten“ nur mit
   Recht sichtbar.
2. Positionen anlegen (z. B. 5105 → PL1 6.000,00; Druck → PL2 2.000,00) →
   Speichern → Kacheln oben: Budget 8.000,00, PL1 6.000,00, PL2 2.000,00;
   Budget-Protokoll hat einen Eintrag mit Grund.
3. Gleiche Kostenstelle zweimal → rot, Speichern abgelehnt.
4. Geplante/IST-Kosten auf 5105 → erscheinen in der Zeile 5105; Kosten auf
   einer Kostenstelle ohne Position → „Ohne Budgetposition“.
5. Projekt bearbeiten → Budgetfelder nur Anzeige.
