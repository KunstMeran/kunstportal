# Projektleiter mit Namen (07.11.2026)

Gewünscht: „da wo sie den PL auswählen direkt im Projekt das mit Namen
machen … weil das wird ja immer festgelegt".

Nur Frontend, **keine Migration**, kein API-Neustart nötig.

## Prinzip

Gespeichert bleibt der Code `PL1` / `PL2` / `PL3`
(`costs.pl_category`, `datev_bookings.pl_category`). Wer dahintersteht,
legt das Projekt fest (`projects.pl1..3` = username). Der Name wird erst
beim Anzeigen aus dem Projekt geholt — wechselt der PL im Projekt,
ziehen alle Buchungen automatisch mit, ohne dass eine Buchung angefasst
wird.

Angezeigt wird der volle Name (`users.display_name` aus Entra), wenn
keiner da ist der username — gleiche Reihenfolge wie `resolveUserName`.

## Was sich ändert

| Stelle | Vorher | Jetzt |
|---|---|---|
| Projektdetail, Bewegungstabelle, Spalte PL | `PL1` | `Anna Rossi (PL1)` |
| Popup „Kosten erfassen" | `PL1` | `Anna Rossi (PL1)`, passend zum gewählten Projekt |
| Kachel „Budget brutto pro PL" | `PL1 - Ausstellung` | `PL1 - Ausstellung · Anna Rossi` |
| Projekt-Popup, Budgetfelder | `Budget PL1` | `Budget PL1 (Anna Rossi)` |
| Projekt-Popup, Auswahl der PL | username | voller Name (Wert bleibt username) |
| Projektansicht, Verantwortliche | username | voller Name |

Ein PL ohne Zuweisung im Projekt steht als `PL3 – nicht zugewiesen`
(it: `non assegnato`, en: `not assigned`) in der Auswahl. Ohne gewähltes
Projekt bleibt es bei `PL1` / `PL2` / `PL3`.

## Nebenbei behoben

Nach einem PL-Wechsel in der Bewegungstabelle sollte die Kachel
„Budget pro PL" neu rechnen. Das lief nie: `App.currentProject` wurde
nirgends gesetzt. Jetzt setzt `loadProjectDetails` es, und die neue
Funktion `aktualisierePlBudgetNachWechsel` rechnet wie beim Laden nur mit
Kostenbuchungen (ohne Erlöse). Bei DATEV-Buchungen wird dazu der Cache
nachgezogen, bei manuellen Kosten war das schon so.

## Code

`public/js/app.js`, neue Funktionen vor `renderPlBudgetBreakdown`:

- `PL_SCHLUESSEL`, `PL_FARBEN`
- `benutzerAnzeigename(username)`
- `plName(project, 'PL1')`
- `plOptionText(project, 'PL1')` → `Anna Rossi (PL1)`
- `fuellePlAuswahl(projectId)` → Kosten-Popup, Auswahl bleibt erhalten
- `aktualisierePlBudgetBeschriftung()` → Projekt-Popup
- `aktualisierePlBudgetNachWechsel()`
- `plText(key, rueckfall)` → I18n mit Rückfall (für die Tests)

`public/app.html`: `onchange` an `project-pl1..3`, Platzhalter
`project-budget-pl1..3-name`.

Übersetzungen: neuer Abschnitt `pl.unassigned` in `de.js`, `it.js`, `en.js`.

Test: `api/test/pl-namen.test.js` (9 Tests). Gesamte Suite: 572 Tests,
0 Fehler.
