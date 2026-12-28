# Änderungen 22.12.2026 – Budgetliste und Rechnungen getrennt, Person statt PL

Version **20261222a**.

## Anlass

Mail von Adriana Ghimp vom 22.12.2026 und ihre Excel „Controlling proposal
and doubts“ (Ordner Kostenanalyse, nicht im Repository):

1. Budget und Rechnungen deutlicher trennen: eine **Budgetliste** mit
   Geplant und IST nach dem Aufbau der Excel, und ein eigener Bereich für
   die **Rechnungen**.
2. „L'overview del budget per PL non risulta visibile, ad esempio nel
   progetto Stadtraum Meran.“
3. Eine Ausgabe auch einer **Person** zuordnen können, deren Name von Hand
   eingetragen wird – auch wenn sie kein PL ist.

Das ersetzt B4 vom 16.12.2026 (eine Tabelle mit zwei Blöcken,
`AENDERUNGEN_GEPLANT_IST_GETRENNT_20261216.md`).

## 1. Zwei Listen

| | Budgetliste (`.fp-kosten`) | Rechnungen (`.fp-rechnungen`) |
|---|---|---|
| Zeilen | geplante Positionen | DATEV-Rechnungen und von Hand erfasste IST-Kosten |
| Spalten | Nr., Datum*, PL / Person, Beschreibung, Kostentyp, Lieferant, Verknüpft, Notiz, **Geplant, IST**, Bearbeiter, Aktionen | Nr., Datum, PL / Person, Quelle, Beschreibung, Kostentyp, Lieferant, Verknüpft, Kontrolle, Notiz, Betrag, Bearbeiter, Aktionen |
| Anzeigen | Alle / Mit Rechnung / Ohne Rechnung | Alle / Zugeordnet / Nicht zugeordnet |
| Neu erfassen | „+ Position hinzufügen“ (Reiter Geplant) | „+ Kosten hinzufügen“ (Reiter IST) |

\* standardmäßig ausgeblendet („da mantenere ma non è utile in questa
visualizzazione“), über „Spalten“ einblendbar.

Aus den Kommentaren der Excel:

| Kommentar | Umsetzung |
|---|---|
| Source, Status, Control im Budget nicht nötig | nur noch bei den Rechnungen bzw. weg |
| IST amount „deve essere il risultato delle fatture collegate“ | Spalte IST = Summe der verknüpften Rechnungen, rot wenn über Plan |
| Linked „dovrebbe essere un bottone attivo“ | Knopf „Verknüpfen“ in der Spalte „Verknüpft“ |
| „aprire il link e andare al IST COST“ | Plakette → Verknüpfungen → „Zur Rechnung“ (und zurück „Zur Budgetposition“) |
| Rechnungen: Betrag im Link nicht nötig | dort steht die Budgetposition; der Betrag nur bei Teilbeträgen |
| Rechnungen: Link als Action | Knopf bleibt unter Aktionen |

Beschreibung bei den Rechnungen bleibt wie in B5: oben die Budgetposition,
klein darunter der Text aus DATEV.

### Berechnung

- **Geplant** = Betrag der geplanten Position (`costs.amount`)
- **IST einer Position** = Summe ihrer Verknüpfungen (`cost_links.amount`)
- **IST gesamt** = alle Rechnungen und manuellen IST-Kosten, auch ohne
  Verknüpfung
- **Verfügbar** = Budget − IST gesamt − Geplant (unverändert, überall gleich)
  – **seit 28.12.2026: Budget − Geplant**, siehe
  `AENDERUNGEN_BUDGET_ANZEIGE_20261228.md`
- Summenleiste der Budgetliste: Budget und Verfügbar nur ohne Filter
  (Projekt) oder mit reinem PL-Filter (Budget des PL)
- Summenleiste der Rechnungen: Summe, davon verknüpft, noch nicht verknüpft

**Entschieden am 22.12.2026 (Verfügbar = Budget − Geplant). Damals offen:** Ist eine Position mit einer Rechnung
verknüpft, wird in „Verfügbar“ beides abgezogen – der geplante Betrag und
die Rechnung. Bisher wurde der geplante Betrag von Hand reduziert. Soll er
stehen bleiben, müsste „Verfügbar“ nur noch den offenen Teil von Geplant
abziehen (Geplant − verknüpft, mindestens 0).

### Technik

- `App.FP_LISTEN` beschreibt die beiden Listen, `App.fpZustand` ihren
  Zustand (Zeilen, Seite, Sortierung, Schalter, weitere Filter). Alle
  Funktionen gibt es einmal, mit der Liste als erstem Parameter
  (`'budget'` | `'rechnungen'`). Elemente: gleiche ids mit Präfix `fp-b-`
  bzw. `fp-`, geholt über `App.fpEl(liste, name)`.
- `displayProjectCosts()` baut die Zeilen, `zeichneFpListe()` zeichnet eine
  Liste, `budgetZeileHtml()` / `rechnungsZeileHtml()` eine Zeile.
- `springeZuFpZeile()`: Karte aufklappen, Seite suchen, hinscrollen,
  hervorheben; blendet ein Filter die Zeile aus, wird er zurückgesetzt.
- Einstellungen je Benutzer: neu `projektBudgetSpalten`,
  `projektBudgetFilter`, `projektBudgetProSeite`. Die bisherigen
  (`projektKosten…`) gelten für die Rechnungen weiter. Gespeicherte Filter
  mit „Art ist Geplant“ wandern einmalig zur Budgetliste
  (`verteileAlteFpFilter`).
- Tabellen dichter, lange Texte brechen um – in der Budgetliste sind Geplant
  und IST bei 1500 px Fensterbreite ohne Scrollen zu sehen.

## 2. „Budget brutto pro PL“ immer sichtbar

Ursache: Die Karte war ausgeblendet, solange im Projekt kein PL-Budget
eingetragen ist – bei „Stadtraum Meran“ gibt es nur das Gesamtbudget.

Jetzt ist sie immer da. Ohne PL-Budget zeigt sie IST und Geplant je PL und
einen Hinweis. Damit dort **Budget und Frei** stehen, unter „Budget
bearbeiten“ je Kostenstelle Betrag und PL eintragen.

Dazu je eine Zeile für andere Personen und „Ohne PL“ – die Summe der Zeilen
ist das IST bzw. Geplant des Projekts.

## 3. Kosten einer Person zuordnen

- Neue Spalte `pl_person` (Text, höchstens 120 Zeichen) an `costs` und
  `datev_bookings`: `database/migrations/20261222_kosten-person.sql`. Eine
  Zeile gehört entweder einem PL oder einer Person – die API leert das
  jeweils andere Feld (`api/middleware/pl-zuordnung.js`), eine
  CHECK-Bedingung sichert es ab.
- In den Listen: Spalte „PL / Person“ → „Andere Person …“ → Name eintippen
  (mit Vorschlägen). Danach steht die Person in der Auswahl dieses Projekts.
- Im Kostenformular: gleiche Auswahl mit Namensfeld.
- Filter „PL / Person“, „Weitere Filter“ und „Budget brutto pro PL“ kennen
  die Personen. Verknüpfte Teile einer Rechnung zählen zur Person der
  Budgetposition, wie beim PL (C15).
- Gleicher Name in anderer Groß-/Kleinschreibung: es gilt die vorhandene
  Schreibweise.
- Nicht dabei: ein eigenes **Budget** für eine Person. Budgetpositionen
  kennen weiterhin PL1–PL3 oder „Ohne PL“.

## Nebenbei behoben

- **„Kostentyp zuweisen“** für mehrere Zeilen scheiterte bei geplanten und
  manuellen Kosten: `DataManager.updateCost()` erwartet die ganze Position,
  der Betrag kam leer an. Jetzt wird nur `category` gesendet.
- Nach dem Wechsel in ein Projekt mit weniger Zeilen konnte die Tabelle leer
  sein, weil die alte Seitenzahl galt.

## Tests

Neu `api/test/kosten-person.test.js`; angepasst u. a.
`projekt-kosten-anzeige`, `kostentyp-filter`, `projekt-layout`,
`kosten-verknuepfen-teilbetrag`, `ist-anteile-pl`,
`benutzer-einstellungen`. Zusätzlich im Browser mit Testdaten durchgespielt
(DE/IT/EN) und die Migration auf einer leeren PostgreSQL-16-Datenbank
eingespielt.

## Deployment (Reihenfolge wichtig)

1. Backup.
2. `git pull` – das Frontend ist damit ausgeliefert, deshalb 3 und 4 gleich
   danach.
3. Migration (als `postgres`, siehe `scripts/server/README-migrationen.md`).
4. API neu starten: `pm2 restart kunstmeran-api` – sie merkt sich die Spalten
   der Tabellen, ohne Neustart kennt sie `pl_person` nicht.

Ohne Migration schlägt **jedes** Anlegen von Kosten nach dem API-Neustart
fehl (Spalte `pl_person` fehlt).

## Testen

1. Stadtraum Meran öffnen → „Budget brutto pro PL“ ist da, mit Hinweis.
2. Budgetliste: „Verknüpfen“ an einer Position → Rechnung wählen → IST steht
   in der Zeile; Plakette → „Zur Rechnung“ → Zeile ist hervorgehoben.
3. Rechnungen: Plakette → „Zur Budgetposition“.
4. Position → „Andere Person …“ → Name → erscheint unter „Budget brutto pro
   PL“ und im Filter „PL / Person“; wieder auf PL1 stellen → Person weg.
5. Dasselbe an einer DATEV-Rechnung und im Kostenformular.
6. Spalten in einer Liste ausblenden → die andere bleibt gleich; neu
   anmelden → Einstellung noch da.
7. Sprache IT und EN.
