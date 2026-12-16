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

## Übersetzung vervollständigt (Version 20261216c)

- Alle bisher festen deutschen Texte in `public/app.html` (rund 540 verschiedene: Reporting, Liquiditätsplan, Budgetplanung, Shop, Inventar, Konfiguration, Import, Formulare) haben jetzt einen Schlüssel `ui.<name>` (`data-i18n`, `data-i18n-placeholder`, `data-i18n-title`; bei gemischtem Inhalt ein `<span data-i18n>`).
- Die Texte stehen in `public/js/translations/{de,en,it}.js` im Abschnitt `ui` (am Dateiende angehängt).
- In `app.js` nutzen die Budget-Bezeichnungen (Budget-Protokoll, Hinweis bei Budgetänderung) und der Hinweis „Überschreitet Gesamtbudget“ jetzt die Übersetzungen.
- Noch offen: Meldungen (Toasts, Rückfragen) und einige zur Laufzeit erzeugte Texte in `app.js` sind teilweise noch deutsch.

## Meldungen in app.js übersetzt (ebenfalls 20261216c)

- Rund 1.190 feste deutsche Texte in `public/js/app.js` (Toasts, `confirm`/`alert`, Fehlermeldungen, zur Laufzeit gebaute Tabellen und Dialogtitel) laufen jetzt über `App.tx('txt.<name>', "deutscher Text", [Werte])`. Platzhalter `{0}`, `{1}` werden mit den Werten gefüllt; fehlt eine Übersetzung, gilt der deutsche Text.
- Die Texte stehen in `translations/{de,en,it}.js` im Abschnitt `txt` (am Dateiende).
- Nicht angefasst: Vergleichswerte und Codes (z. B. `'ist'`, `'bezahlt'`), CSS, IDs, CSV-Exporte, Formeln und Konstanten direkt im App-Objekt (z. B. `BES_ART`).
- `showToast` sortiert jetzt die Argumente, wenn der Typ zuletzt übergeben wird (`showToast('Gespeichert', 'success')`). Vorher erschien in rund 190 Meldungen „success“/„error“ als Titel.
- `uebersetzungen-vollstaendig.test.js` prüft jetzt auch alle `App.tx`-Schlüssel.

## Spalten der Kostentabelle: Reihenfolge (Version 20261216d)

- In der Liste „Spalten“ (Projektseite, Kostentabelle) hat jede Spalte jetzt Pfeile nach vorne/hinten und einen Ziehgriff; die Reihenfolge lässt sich auch per Ziehen ändern.
- Gespeichert pro Benutzer im Browser zusammen mit Breiten und ausgeblendeten Spalten (`fpKostenSpalten_<Benutzer>`, neues Feld `reihenfolge`). „Standard wiederherstellen“ setzt auch die Reihenfolge zurück.
- Umgestellt werden die Zellen im DOM (Kopf und alle Zeilen mit voller Zellenzahl); ein MutationObserver auf dem tbody ordnet neu gezeichnete Zeilen sofort um. Auswahl (vorne) und Aktionen (hinten) bleiben fest. Kommt eine neue Spalte dazu, erscheint sie an ihrer Stelle aus app.html.
- `style.css` wird jetzt mit Versionsparameter geladen, damit neue Styles nicht aus dem Browser-Cache kommen.
- Münter: Budgetposten laut Projektbeschreibung eingetragen (10 Posten, 61.700 €; PL1 43.900, PL2 14.000, PL3 2.800, Dokumentation 5110 ohne PL).

## Karten einklappen und weitere Filter (Version 20261216e)

### Karten der Projektseite einklappen
- Jede Karte der Projektseite (Projektinformationen, Budget-Übersicht, Nach Kostentyp, Budget pro PL, Kosten, Zeiterfassung, Einnahmen, Budget-Protokoll) hat vor dem Titel einen Pfeil; Klick auf Pfeil oder Titel klappt sie ein und wieder auf.
- Im Kopf der Projektseite: „Alle einklappen“ / „Alle aufklappen“.
- Gespeichert pro Benutzer im Browser (`fpKartenZu_<Benutzer>`), gilt für alle Projekte.
- Code: `App.richteEinklappbareKartenEin()`, `wendeFpKartenAn()`, `schalteFpKarte()`, `schalteAlleFpKarten()`; CSS `.card.eingeklappt`.

### Weitere Filter der Kostentabelle
- Leiste „Weitere Filter“ unter den bisherigen Filtern: Feld wählen → Bedingung → Wert → „+ Filter“. Beliebig viele Bedingungen, sie gelten zusammen (UND); jede steht als Chip mit × darunter.
- Felder: Datum, Art (Geplant/IST), PL, Quelle, Lieferant, Beschreibung, Kostentyp, Notiz, Betrag, Kontrolle, Verknüpft, Bearbeiter, Dokument-Nr., Zahlungsart, Bezahlt am, Kontrolliert am, Erfasst am.
- Bedingungen je nach Art: Text (enthält, enthält nicht, ist, ist nicht, beginnt mit, leer, nicht leer), Auswahl (ist, ist nicht, leer, nicht leer – Werte aus den Zeilen des Projekts), Betrag (ist, ist nicht, größer als, mindestens, kleiner als, höchstens; Eingabe 1.234,56), Datum (am, vor, nach, ab, bis, leer, nicht leer).
- Kombination unter einem Namen speichern, über „Gespeicherte Filter“ wieder laden oder löschen. Gespeichert pro Benutzer im Browser (`fpKostenFilter_<Benutzer>`); gleicher Name überschreibt.
- Gefiltert wird in `displayProjectCosts` auf den fertigen Zeilen (`allProjectCosts`), nach Suche/Kategorie/Lieferant/PL/Anzeigen/Kontrolle. Summen und Seiten folgen dem Filter.
- Ist mindestens ein weiterer Filter gesetzt, zeigt die Tabelle alle Treffer auf einer Seite (`fpKostenProSeite()`); ohne diese Filter gilt wieder 20/50/100 pro Seite.
- Code: `fpFilterFelder()`, `erfuelltFpFilter()`, `zeichneFpFilterBau()`, `fuegeFpFilterHinzu()`, `speichereFpFilterKombi()`, `ladeGespeichertenFpFilter()`, `loescheGespeichertenFpFilter()`.

## Einstellungen pro Benutzer, Filter-Bedienung, Zeilen pro Seite (Version 20261216f)

### Einstellungen pro Benutzer (Server)
- Neue Tabelle `benutzer_einstellungen` (Migration `20261216e_benutzer-einstellungen.sql`, als `postgres` einspielen) und Route `/api/v1/einstellungen` (GET alle eigenen, PUT/DELETE je Schlüssel). Erlaubte Schlüssel: `projektKostenSpalten`, `projektKarten`, `projektKostenFilter`, `projektKostenProSeite`.
- Die Oberfläche liest zuerst vom Server, sonst aus dem Browser; gespeichert wird immer in beidem (`App.einstellung()`, `App.setzeEinstellung()`, Server kurz gesammelt). Bisher nur im Browser gespeicherte Werte werden beim ersten Laden einmal hochgeladen.
- Speichern auf dem Server verlangt Schreibrecht auf „Projekte“ (wie alle schreibenden Routen); wer nur lesen darf, behält die Einstellungen im Browser.

### Filter
- Knopf heißt jetzt „+ Filter anwenden“ und filtert sofort.
- Gespeicherte Filter stehen als Knöpfe in der Leiste: Klick wendet an, × löscht. Der aktive ist hervorgehoben.
- Neben den aktiven Bedingungen steht „n von m Einträgen“.

### Spaltenbreite und Zeilen pro Seite
- Der Griff am rechten Rand jeder Überschrift ist beim Überfahren sichtbar und etwas breiter; in der Liste „Spalten“ steht ein Hinweis dazu.
- Zeilen pro Seite: 5, 10, 20, 50, 100 – Standard 10, pro Benutzer gespeichert.
