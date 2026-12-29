# To-dos Portal Kunst Meran – Controlling Update 16.12.2026

Quelle: Meeting 1 + 2 (Transkripte in `Meeting20261216/`), Teilnehmer: Adriana Ghimp, Anna Zinelli, Barbara Wielander, Martina Oberprantacher, Sophie Gamper.
Status: [ ] offen · [x] erledigt · [~] in Arbeit

## Beschlüsse
- PL-Struktur bleibt projektabhängig; Kategorien bilden den PL, eine Kategorie gehört nur zu einem PL.
- Geplant-Budget bleibt bis Projektende änderbar.
- Budget braucht keine eigene Liste – Budget pro Projekt/PL in der Übersicht reicht.
- Strukturkosten in der Stundenerfassung sind bereits möglich; außergewöhnliche Fälle → eigenes Projekt.

## A. Rechte & Budget-Erfassung
- [~] A1 Budget-Erfassung / Ändern der Importe nur für Martina (Rolle/Recht einschränken)
- [~] A2 Budget-Erfassung: jede Position bekommt einen PL, PL-Summe wird automatisch berechnet (statt Summen in der Beschreibung)
- [~] A3 Budget-Übersicht oben: Positionen bearbeitbar + Budget pro PL und pro Cost Type

## B. Ansicht im Projekt
- [~] B4 Zwei getrennte Listen: oben Geplant/Budget, darunter Ist (DATEV-Rechnungen)
- [~] B5 Ist-Liste: Spalte "Source" entfernen; Beschreibung = verknüpfte Plan-Position statt Import-Beschreibung
- [~] B6 Cost Types Geplant/Ist vereinheitlichen (Ist zeigt Code z. B. 5.105, Geplant "Produktionskosten")
- [~] B7 Summen oben statt nur auf letzter Seite: Geplant / Ist / verfügbar
- [~] B8 Spalten resize- und ausblendbar, pro Benutzer gespeichert (horizontales Scrollen)
- [~] B9 Sprache vereinheitlichen (DE/EN-Mix) – Übersetzungen Kostenstellen/Kostentypen kommen von Kunst Meran → **wartet auf Übersetzungen**; neue Texte von heute sind schon DE/IT/EN
- [~] B10 Browser-Zurück soll nicht alles schließen, sondern zurück ins Tool

## C. Verknüpfung Geplant ↔ Ist
- [~] C11 Aktion "Verknüpfen" an der Geplant-Position, mehrere Ist-Rechnungen (2–4) zuordnen
- [~] C12 Nach Verknüpfung klickbar → zur Rechnung springen (auch bei unbezahlten Positionen)
- [~] C13 Lieferant automatisch übernehmen bei Verknüpfung
- [~] C14 Notizen bei Verknüpfung / Geplant-Positionen bearbeitbar (derzeit nur bei DATEV-Einträgen)
- [~] C15 Rechnung beim Verknüpfen auf mehrere PL/Positionen aufteilen (z. B. 400 € Technik / 400 € Print)

## D. Filter
- [~] D16 Bug: Filter "Kategorie" und "Supplier" zeigen keine Optionen
- [~] D17 Neuer PL-Filter mit Gesamtbudget pro PL
- [ ] D18 "Assigned/Unassigned" vorerst lassen, Sinn in neuer Ansicht prüfen → laut Meeting bleibt er; nach B4 (getrennte Blöcke) mit Adriana prüfen

## E. Sonstiges
- [~] E19 Bug: Bearbeiter zeigt immer "System" statt der ändernden Person
- [~] E20 PDF-Vorschau geht bei Adriana nicht → ggf. in neuem Fenster/Tab öffnen (offen, ob nötig)
- [~] E21 Master-Projekt als Vorlage duplizieren + mehrere Geplant-Positionen in anderes Projekt kopieren
- [ ] E22 Falsch zugeordneten Einkauf aus Projekt herauslösen (mit Notiz) – Button derzeit nur für Barbara; Adriana klärt mit Barbara, ob PL das auch dürfen → **wartet auf Entscheidung**, bis dahin Notiz an der Rechnung (sieht Barbara)
- [~] E23 Wiederkehrende Einträge in der Stundenerfassung (auch Wunsch von Helga)
- [ ] E24 Später: Positionen ohne PL ("offene Position")

## Bei Kunst Meran (nicht Portal)
- [ ] Offizielle Übersetzungen Kostenstellen/Kostentypen liefern (für B9)
- [ ] Barbara (mit Adriana): falsche Projektzuordnungen in DATEV über Kostenstelle korrigieren
- [ ] Budgetplanung "Zelt" separat anschauen

## Offen / zu klären
- Meeting 2, 21:17 "ich mache eine Änderung und gebe euch Bescheid" – Wer (Sophie oder Barbara)?

## Zusätzlich gefunden
- [x] "Neue Version"-Hinweis verschwand nach "Aktualisieren" nicht: seit 30.11. live version.json 20261130a, app.html meta 20261119a → im aktuellen Stand beide 20261216a (behoben mit dem nächsten Deploy)

## Deployment (Stand 16.12.2026)
Reihenfolge:
1. Migrationen: `cd api && npm run migrate` – neu: 20261216_projekt-budget-recht, 20261216b_budget-positionen, 20261216c_kosten-notiz, 20261216d_zeiterfassung-vorlagen
2. API neu starten (neue Routen: /users/namen, /budget-positionen, /projects/:id/duplizieren, /costs/kopieren, /zeiterfassung/vorlagen)
3. Frontend ausliefern (Version 20261216a – "Was ist neu" mit allen Punkten DE/IT/EN)
4. Im Workspace von Martina "Projektbudget ändern" anhaken

Legende [~] = umgesetzt, im Portal noch zu testen. Testschritte stehen in den AENDERUNGEN_*_20261216.md.

## Nachmittag 16.12.2026 (Version 20261216b) – siehe AENDERUNGEN_NACHMITTAG_20261216.md
- [~] Bearbeiter wird bei IST-Zeilen (PL, Kostentyp, Status, Notiz) jetzt gespeichert
- [~] Alle Auswertungen oben; Kostentyp-Karte mit Budget/Geplant/IST/Verfügbar; IST-Kachel inkl. manueller IST
- [~] Übersetzungen: 224 fehlende Schlüssel + feste Texte in DE/IT/EN
- [~] In Projekt kopieren: auch manuelle IST-Kosten
- [ ] Münter: Budgetpositionen aus der Beschreibung übernehmen – nach der Migration, Zuordnung Dokumentation (1.000 €) klären

## Mail Adriana 22.12.2026 (Version 20261222a) – siehe AENDERUNGEN_BUDGETLISTE_RECHNUNGEN_20261222.md
- [~] Budgetliste (Geplant/IST) und Rechnungen als zwei getrennte Listen nach ihrer Excel (löst B4 ab, D18 bleibt bei den Rechnungen)
- [~] „Budget pro PL“ auch ohne PL-Budgets sichtbar (Stadtraum Meran)
- [~] Kosten einer frei eingetragenen Person zuordnen (Teil von E24)
- [ ] Stadtraum Meran: Budget je Kostenstelle und PL eintragen (Martina)
- [x] Entscheidung: „Verfügbar“ = Budget − Geplant (Adriana, 22.12.2026)
- [x] Entscheidung: PL erfassen keine IST-Kosten mehr von Hand (Adriana, 22.12.2026) – Umsetzung siehe Paket 2

## Antwort Adriana 22.12.2026, 17:15 und 17:27 Uhr
### Paket 1: Anzeige (Version 20261228a) – siehe AENDERUNGEN_BUDGET_ANZEIGE_20261228.md
- [~] Budgetliste: Spalte „Verknüpft“ heißt „Rechnung“, neue Spalte „Offene Kosten“
- [~] „Verfügbar“ = Budget − Geplant, Leiste über der Budgetliste in ihrer Reihenfolge
- [~] Kostenstellen: Spalte und Filter PL / Person
- [~] Kostenformular: Kostenstelle mit Nummer statt Kategorie
### Paket 2: Rechte (Version 20261228b) – siehe AENDERUNGEN_IST_KOSTEN_RECHT_20261228.md
- [~] Reiter IST für PL entfernen, auch in der API gesperrt – Recht „IST-Kosten erfassen“ am Workspace
- [ ] Nach dem Deploy: Häkchen „IST-Kosten erfassen“ im Workspace von Barbara setzen
- [~] Preventivi löschen mit Schreibrecht (bisher Löschrecht auf Projekte)
- [ ] Befristetes Recht „Projektbudget ändern“ für Adriana zum Testen – mit Martina klären
### Paket 3: Preventivi (Version 20261228c) – siehe AENDERUNGEN_PREVENTIVI_20261228.md
- [~] Mehrere Preventivi wählen und summieren
- [~] Erster eingegebener Betrag bleibt als eigenes Preventivo erhalten

## Mail Adriana 28.12.2026, 17:04 Uhr (Version 20261229a) – siehe AENDERUNGEN_VERFUEGBAR_ZWEI_SICHTEN_20261229.md
- [~] Verknüpfungen löschen mit Schreibrecht; gelöschte Budgetposition gibt ihre Rechnungen frei
- [~] Budget-Übersicht in zwei Sichten, einheitliche Begriffe „Verfügbar (geplant)“ / „Verfügbar (IST)“
- [~] Projektliste: Spalten wählbar
- [~] Kostenstellen 5101–5204 auf Englisch
- [ ] Kostenstellen auf Italienisch: Texte im PDF der Mail abgeschnitten, nur 5102 und 5105 vollständig
- [ ] Übersetzung der übrigen Kostenstellen (2xxx–4xxx, 6000) – von Kunst Meran noch nicht geliefert
