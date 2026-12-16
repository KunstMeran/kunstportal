# Änderungen 16.12.2026 – Kostentyp bei IST und Geplant gleich anzeigen

## Anlass

Meeting „Controlling Update“ 16.12.2026, To-do **B6**: Dieselbe
Kostenstelle sieht in der Projekttabelle verschieden aus – bei IST der
Code (z. B. 5105), bei Geplant „Produktionskosten“. „Die Kodexe sollten
gleich sein.“

## Ursache

- DATEV-Buchungen speichern in `datev_bookings.kostentyp` die ID aus
  `cost_types` (= Kostenstellennummer). Die Tabelle zeigte sie roh.
- Manuelle/geplante Kosten speichern in `costs.category` den Namen
  (meist klein geschrieben). Die Tabelle machte nur den ersten Buchstaben
  groß.

## Änderung (`public/js/app.js`)

- Neue Hilfsfunktionen:
  - `kostentypEintrag(wert)` – Eintrag aus `cost_types` über ID **oder**
    Namen (ohne Groß/Klein).
  - `kostentypName(wert)` – Name, sonst `DataManager.getKostentypName`,
    sonst der Wert.
  - `kostentypAnzeige(wert)` – „Code Name“, wenn der Code eine Nummer ist,
    sonst nur der Name.
- Projekttabelle: alle drei Arten (DATEV, manuelle IST, Geplant) über
  `kostentypAnzeige`. Badge jetzt mit `escapeHtml`.
- Kategorie-Filter (Optionen und Vergleich) über `kostentypName` –
  „produktionskosten“ und „Produktionskosten“ sind damit eine Option.

`api/test/kostentyp-filter.test.js` – Prüfung auf `this.kostentypName`
statt direkt `DataManager.getKostentypName`, PL-Filter in der Liste der
ausgewerteten Filter.

## Nicht geändert

Gespeichert wird wie bisher (DATEV: ID, manuell: Name). Eine
Vereinheitlichung der Daten selbst wäre eine Migration von
`costs.category` auf die ID.

## Testen

1. Projekt mit DATEV- und geplanten Kosten derselben Kostenstelle →
   beide zeigen „5105 Produktionskosten“.
2. Filter „Kategorie“ → eine Option je Kostentyp; Auswahl zeigt IST und
   Geplant.
