# Änderungen 16.12.2026 – Verknüpfen aus der Zeile, Lieferant, Notizen

## Anlass

Meeting „Controlling Update“ 16.12.2026, To-dos **C11–C14** in
`docs/TODO_Meeting_2026-12-16.md`:
- C11: Am Link eine Aktion, um die Kostenstelle/Rechnung direkt zu
  verbinden (mehrere möglich).
- C12: Nach dem Verbinden klicken und zur Rechnung kommen (auch bei
  unbezahlten Positionen).
- C13: Lieferant automatisch, wenn verbunden.
- C14: Notizen bei geplanten Positionen bearbeitbar (vorher nur bei
  DATEV-Einträgen).

## Änderung

### C11 – `public/js/app.js`
- `verknuepfenKnopf(k)`: Ketten-Symbol in „Aktionen“ bei geplanten
  Positionen und DATEV-Rechnungen (nur mit Schreibrecht Projekte).
- `verknuepfeAusZeile(art, id)`: öffnet den bestehenden Dialog, stellt den
  Filter auf „Alle anzeigen“ und wählt die Zeile vor. Mehrere Rechnungen
  und Teilbeträge wie bisher im Dialog (seit 18.11.2026).

### C12
- `verknuepfteRechnungKnoepfe(link)` in den Verknüpfungsdetails:
  „Zur Zeile“ (`zeigeVerknuepfteRechnung`: Details zu, Suche auf die
  Dokumentnummer, Tabelle in Sicht) und „PDF“, wenn eines hängt.

### C13
- `displayProjectCosts()`: Lieferanten der verknüpften Rechnungen je
  geplanter Position (`datev_lieferant` der Verknüpfung). Hat die Position
  keinen eigenen Lieferanten, steht dieser grau in der Spalte (Tooltip).
  Gespeichert wird nichts – nur Anzeige.

### C14
- Migration `database/migrations/20261216c_kosten-notiz.sql`:
  `costs.notiz text`.
- `data-adapter.js` – `convertCostFromSupabase` liefert `notiz`.
- `notizZelle(k)`: bei geplanten und manuellen IST-Kosten ein Eingabefeld
  (Schreibrecht Projekte) → `speichereKostenNotiz(costId, wert)` →
  `PUT /api/v1/costs/:id { notiz }` (Spalte wird dort gegen das Schema
  geprüft).

Texte DE/IT/EN: `costLinks.linkThisRow`, `costLinks.showRow`,
`projectDetails.supplierFromLink`, `projectDetails.noteSaved`.

## Deployment

Migration `20261216c_kosten-notiz.sql` vor dem Frontend – sonst lehnt
die API das Speichern einer Notiz mit „unbekannte Spalte“ ab.

## Testen

1. Geplante Position → Ketten-Symbol → Dialog, Position ist gewählt;
   Rechnung wählen, Betrag aufteilen, speichern.
2. DATEV-Rechnung → Ketten-Symbol → Rechnung ist gewählt.
3. Verknüpft-Badge → Details → „Zur Zeile“ filtert auf die Rechnung;
   „PDF“ öffnet sie.
4. Geplante Position ohne Lieferant, verknüpft → Lieferant grau.
5. Notiz bei einer geplanten Position eintippen → gespeichert, bleibt nach
   Neuladen.
