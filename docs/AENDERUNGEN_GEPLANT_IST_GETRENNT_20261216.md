# Änderungen 16.12.2026 – Geplant und IST getrennt, Beschreibung aus dem Plan

## Anlass

Meeting „Controlling Update“ 16.12.2026, To-dos **B4** und **B5** in
`docs/TODO_Meeting_2026-12-16.md`:
- B4: Die Standardansicht mischt geplante und IST-Kosten und ist „sehr
  konfus“. Gewünscht: oben die geplante Liste, darunter die IST-Kosten.
- B5: In der IST-Liste ist „Quelle“ überflüssig; die importierte
  Einkaufsbeschreibung sagt zu wenig – besser die Beschreibung der
  verknüpften geplanten Position („Transport – Transport“).

## Entscheidung

Statt zwei eigener Tabellen (Filter, Sortierung, Seiten, Auswahl und
Massenbearbeitung doppelt) **eine Tabelle in zwei Blöcken**: erst
„Geplant“, dann „IST“, jeweils mit Überschriftzeile. Alle Filter,
Summen (B7), Spalten (B8) und Aktionen gelten unverändert.

## Änderung (`public/js/app.js`)

- `displayProjectCosts()`:
  - Sortierung zuerst nach Block (Geplant vor IST), innerhalb nach der
    gewählten Spalte.
  - Aus den Verknüpfungen (`planned_description` von
    `/cost-links/links/:projectId`) je DATEV-Buchung bzw. manueller
    IST-Kosten die Beschreibung(en) der geplanten Position(en) →
    `planBeschreibung`.
- `renderProjectCostsPage()`: Überschriftzeile „Geplant · n Einträge“ bzw.
  „IST · n Einträge“, wenn ein Block beginnt – auch oben auf jeder Seite.
  `colspan="15"` wie die Tabelle.
- Neue Funktion `beschreibungZelle(k)`: bei verknüpften IST-Positionen
  oben die Plan-Beschreibung, darunter klein der Text aus DATEV.
- Spalten (B8): `FP_SPALTEN_STANDARD_VERSTECKT = ['quelle']` – gilt, solange
  jemand keine eigene Einstellung hat. „Standard wiederherstellen“ entfernt
  die eigene Einstellung.
- Text DE/IT/EN: `projectDetails.linkedPlanHint`.

## Testen

1. Projekt mit geplanten und IST-Kosten → oben „Geplant · n“, darunter
   „IST · n“; Sortieren nach Betrag sortiert in jedem Block.
2. Blättern → auf jeder Seite steht oben, in welchem Block man ist.
3. Verknüpfte Rechnung → Beschreibung der geplanten Position oben,
   DATEV-Text klein darunter.
4. „Quelle“ ist ausgeblendet; über „Spalten“ einblendbar; „Standard
   wiederherstellen“ blendet sie wieder aus.
