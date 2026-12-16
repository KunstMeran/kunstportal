# Änderungen 16.12.2026 nachmittags – Test im Portal, Statistiken, Übersetzungen

Anlass: Test im Live-Portal (Version 20261216a) und Rückmeldung Sophie:
„die ganzen Statistiken sollen oben sein, auch die zu den Kostentypen, mit
Geplant, IST, Budget“, „überall gut übersetzt (Englisch: Status,
Gesamtbudget)“, „Zeilen in ein anderes Projekt kopieren“, „Adriana sieht
den Bearbeiter nicht“. Version jetzt **20261216b**.

## 1. Bearbeiter wird bei IST-Zeilen nicht gespeichert

Befund im Portal: von 2.000 DATEV-Buchungen hatten 1.986 weder
`created_by` noch `updated_by`. Die Namensauflösung (E19) funktioniert –
es gab schlicht nichts aufzulösen.

Ursache: `PUT /datev/:id`, `POST /datev/bulk-status`,
`POST /datev/bulk-status-by-dokument` und `PUT /invoices/:id` schrieben
`updated_by` nur, wenn das Frontend es mitschickte – das tat es bei PL,
Kostentyp, Stand, Notiz und „bezahlt“ nie.

Änderung: `ergaenzeAudit(db, tabelle, daten, userId)` in
`api/middleware/spalten.js` setzt `updated_at`/`updated_by` aus der
Session, wenn die Tabelle die Spalten hat und der Request sie nicht selbst
setzt. Benutzt in den vier Routen. Alte Änderungen bleiben leer.
Test: `api/test/bearbeiter-mitschreiben.test.js`.

## 2. Alle Auswertungen oben

- Raster der Projektansicht (`public/app.html`):
  Zeile 1 Projektinfo | Budget-Übersicht · Zeile 2 **Nach Kostentyp:
  Budget, Geplant, IST** | **Budget brutto pro PL** · Zeile 3 Kosten ·
  Zeile 4 Zeiterfassung · Zeile 5 Einnahmen · Zeile 6 Budget-Protokoll.
- Ohne PL-Budgets wird „Budget pro PL“ ausgeblendet; die Kostentyp-Karte
  nimmt dann die ganze Breite (`.fullpage-grid.ohne-pl`).
- Die alte Karte „Nach Kostentyp“ (nur IST-Balken) ist entfernt;
  `renderCategoryBreakdown` gelöscht, `loadCategoryBreakdown` (älterer
  Aufrufweg) tut ohne Karte nichts.
- `renderBudgetPositionen`: zeigt jetzt auch **ohne** Budgetpositionen alle
  Kostentypen mit Geplant und IST; Budget/Verfügbar dann „–“, in der
  Gesamtzeile das Projektbudget. Kostentypen ohne Position haben Budget
  „–“ statt 0 (sonst sah jede überzogen aus).
- **IST-Kachel** in der Budget-Übersicht zählt jetzt DATEV-Buchungen
  **und** manuelle IST-Kosten (vorher nur DATEV – bei Münter 31,05 € oben
  gegenüber 966,05 € in der Summenleiste).
- Tests angepasst: `projekt-layout.test.js` (neues Raster),
  `einnahmen-keine-kosten.test.js` (Kategorie-Auswertung ist jetzt
  `renderBudgetPositionen`).

## 3. Übersetzungen

- 224 Schlüssel, die `app.html` benutzt, fehlten in **allen drei**
  Sprachdateien (Shop, Kurse, Anwesenheit, Formulare, Platzhalter,
  Finanzierung …) → überall stand der deutsche HTML-Text. Nachgetragen in
  DE/IT/EN als Block „Ergaenzungen 16.12.2026“ am Ende jeder Sprachdatei
  (füllt nur fehlende Schlüssel). Dabei im Deutschen „Faelligkeitsdatum“,
  „Bestaetigt“, „Buero“ u. ä. korrigiert.
- Fest deutsche Texte in `app.js`/`app.html` jetzt übersetzt (Abschnitt
  `projectView`): Projektstatus (Planung/Laufend/Abgeschlossen) über
  `statusText()`, „N Rechnungen“, „IST:“, „Alle Jahre“, „Zeige x–y von n
  Projekten“, Stunden („Std.“/„h“), Kontroll-Plaketten, „Kostentyp
  zuweisen“, Budgetbalken (IST/Geplant/Frei), PL-Karte, Budget-Protokoll,
  Quelle/Typ-Plaketten, Notiz-Platzhalter, Seitenzähler, „Gesamtbudget
  (brutto)“, „Bearbeiter“, „Einnahme zuordnen“.
- Bleibt deutsch: Namen der Kostenstellen aus der Datenbank (B9 – wartet
  auf die Übersetzungen von Kunst Meran) und Inhalte (Beschreibungen).
- Tests: neu `uebersetzungen-vollstaendig.test.js` (ganzer Schlüssel, alle
  drei Sprachen, HTML und plText); in `uebersetzungen.test.js` Obergrenze
  128 → 0.

## 4. Zeilen in ein anderes Projekt kopieren

`POST /costs/kopieren` kopiert jetzt geplante **und** manuell erfasste
IST-Kosten (`kopiereGeplanteKosten(..., arten)`). DATEV-Rechnungen werden
nicht kopiert (Buchhaltung, ein Projekt) – dafür gibt es „Verschieben“;
der Dialog sagt, wie viele ausgewählte DATEV-Zeilen bleiben.
Bedienung: Zeilen anhaken → Leiste oben → „In Projekt kopieren“.

## 5. Budgetposten „Allgemein“ (Puffer)

Wunsch Sophie: „man sollte auch einen allgemeinen Posten, praktisch einen
Puffer, erstellen können – wir nennen es Allgemein“.

- Im Budget-Editor steht über den Kostenstellen die Auswahl **Allgemein**
  (IT „Generale“, EN „General“). Gespeichert als
  `kostentyp_id = 'ALLGEMEIN'` (`App.BUDGET_ALLGEMEIN`) – die Tabelle hat
  bewusst keinen Fremdschlüssel auf `cost_types`, die API nimmt den Wert
  ohne Änderung an.
- Betrag und optional PL wie bei jeder Position; zählt ins Gesamtbudget
  und ins Budget des gewählten PL. Einmal je Projekt (wie jede
  Kostenstelle).
- Auf „Allgemein“ werden keine Kosten gebucht – in „Nach Kostentyp“ bleibt
  sein Betrag deshalb „Verfügbar“.
- `kostentypName('ALLGEMEIN')` → „Allgemein“ in der Sprache des Portals.
- Tests in `budget-positionen.test.js`.

## 6. Zeilenenden

Nach dem Push lagen die Dateien des Commits mit Windows-Zeilenenden (CRLF)
im Arbeitsordner (vermutlich `core.autocrlf` im Windows-Git), mehrere Tests
schlugen dadurch fehl. Auf LF zurückgesetzt. Empfehlung: `.gitattributes`
mit `* text=auto eol=lf`.

## Deployment

Unverändert gilt: zuerst `cd api && npm run migrate` (die vier Migrationen
vom Vormittag sind auf dem Server **noch nicht** eingespielt – Budget
bearbeiten und wiederkehrende Stunden liefern deshalb einen Serverfehler),
dann API neu starten, dann Frontend.
