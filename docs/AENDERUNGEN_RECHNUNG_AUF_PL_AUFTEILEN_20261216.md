# Änderungen 16.12.2026 – Rechnung auf mehrere PL aufteilen

## Anlass

Meeting „Controlling Update“ 16.12.2026, To-do **C15**: Beim Verbinden
soll eine Rechnung auf mehrere PL/Positionen aufgeteilt werden können –
Beispiel „400 Euro Technik für PL1, 400 Euro Print für PL2“. „Im Moment
kann man nur das Geplante reduzieren.“

## Ausgangslage

Teilbeträge beim Verknüpfen gibt es seit 18.11.2026 (`cost_links.amount`,
geprüft in `api/routes/cost-links.js`). In den Summen zählte aber die
ganze Rechnung zum PL der Buchung (`plCategory`) – die Aufteilung war
nur in den Verknüpfungen sichtbar.

## Änderung (`public/js/app.js`)

- Neue Funktion `istAnteile(manuelleKosten, kostenBuchungen)`: zerlegt die
  IST-Kosten (DATEV-Buchungen + manuelle IST) in Anteile
  `{ pl, kostentyp, betrag }`:
  - jeder verknüpfte Teil → PL und Kostenstelle der geplanten Position
  - der nicht verknüpfte Rest → PL und Kostentyp der Rechnung
  - Verknüpfung ohne Betrag (alte Zeilen) = ganzer Betrag
    (`costLinkLinkBetrag`)
- `renderPlBudgetBreakdown()` („Budget brutto pro PL“): IST je PL über
  `istAnteile`.
- `renderBudgetPositionen()` („Budget nach Kostenstellen“): IST je
  Kostenstelle über `istAnteile`.
- `loadProjectDetails()`: Verknüpfungen werden jetzt **vor** den Karten
  geladen.

## Abgrenzung

- Die Kostentabelle und ihre Summenleiste (B7) zeigen die Rechnung
  weiter als eine Zeile mit ihrem eigenen PL; der PL-Filter filtert nach
  dem PL der Zeile. Die Aufteilung steht in den beiden Karten.
- Die PL-Auswahl an der Rechnung bleibt, sie gilt für den nicht
  verknüpften Rest.

## Tests

`api/test/ist-anteile-pl.test.js` – führt `istAnteile` aus app.js aus:
800/400/400, Rest, ohne Verknüpfung, manuelle IST, alte Verknüpfung
ohne Betrag; beide Karten benutzen die Funktion.

## Testen

1. Rechnung 800 € (PL1) mit geplanter Position „Technik“ (PL1) 400 € und
   „Print“ (PL2) 400 € verknüpfen.
2. „Budget brutto pro PL“: IST PL1 400 €, PL2 400 €.
3. „Budget nach Kostenstellen“: IST je 400 € bei den Kostenstellen der
   beiden Positionen.
