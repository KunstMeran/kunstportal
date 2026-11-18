# Kosten erfassen: Projekt-Auswahl blieb leer (18.11.2026)

Gemeldet: Im Popup „Kosten erfassen“ lässt sich unter „Projekt“ nichts
auswählen. Das Feld darunter (Lieferant) funktioniert.

**Keine Migration, kein API-Neustart.** Nur Frontend, über die neue
Cache-Version (`?v=20261118a`) kommt es automatisch in die Browser.

## Ursache

Das Popup nahm die Projekte aus `App.allProjectsUnfiltered`. Diese Liste
füllt nur die Ansicht „Projekte“ (`loadProjects`). Wer ein Projekt über
einen anderen Weg öffnet, hat sie nicht:

| Weg zum Projekt | Liste vorhanden | Projekt-Auswahl |
|---|---|---|
| Menü „Projekte“ → Details | ja | funktioniert |
| Dashboard (Startseite) → Klick auf das Projekt | nein | leer |
| Einnahmen → Klick auf den Projektnamen | nein | leer |

In der Auswahl stand dann nur „Bitte wählen…“. Weil das Feld Pflicht
ist, ließen sich die Kosten nicht speichern. Beim **Bearbeiten** einer
Buchung war die Auswahl ganz leer, auch dort ging das Speichern nicht.

Der Lieferant kommt aus einer Liste, die schon beim Start der Anwendung
geladen wird, deshalb fiel es nur beim Projekt auf.

Im Code seit dem 27.09.2026 (Commit `54bd410`, „showNewCostForm komplett
synchron“): Damit das Popup sofort aufgeht, wurde der Serveraufruf durch
die zwischengespeicherte Liste ersetzt.

## Umsetzung

`public/js/app.js`, zwei neue Funktionen vor `showNewCostForm`:

- `kostenProjektOptionen(projekte, gewaehlteId, mitLeer)` baut die
  Optionen. „Bitte wählen…“ kommt jetzt aus der Übersetzung
  (`modals.pleaseSelect`), vorher stand es fest auf Deutsch im Code.
- `fuelleKostenProjektAuswahl(gewaehlteId, mitLeer)` füllt die Auswahl:
  1. sofort aus der Liste der Ansicht „Projekte“, wenn es sie gibt. Das
     Popup steht wie bisher ohne Wartezeit.
  2. Fehlt die Liste oder das gewählte Projekt darin, wird vom Server
     nachgeladen (`DataManager.getProjects`). Das Ergebnis wird für das
     nächste Öffnen behalten (`kostenProjektListe`).
  3. Das Projekt, aus dem das Popup geöffnet wurde, ist immer wählbar.
     Liefert die Liste es nicht, wird es einzeln geholt.

`showNewCostForm` und `editCost` verwenden die neue Funktion. Nach dem
Nachladen wiederholt `showNewCostForm` die PL-Auswahl, damit die Namen
des Projekts und der Vorschlag für den angemeldeten PL stimmen.

Abgesichert sind zwei Fälle beim Nachladen: Wählt der Benutzer in der
Zwischenzeit selbst ein Projekt, bleibt seine Wahl stehen. Wird das Popup
inzwischen für eine andere Buchung geöffnet, überschreibt die späte
Antwort dessen Auswahl nicht.

`public/app.html`: Cache-Version für `app.js` auf `20261118a`.

**Test:** `api/test/kosten-projektauswahl.test.js` (13 Tests). Der erste
stellt den gemeldeten Fall nach und schlug vor der Korrektur fehl.
Gesamtlauf: 590 bestanden, 0 fehlgeschlagen.

## Nicht geändert

- Beim Bearbeiten einer Buchung wird das Projekt weiterhin nicht
  gespeichert: `DataAdapter.updateCost` schickt kein `project_id` mit.
  Ein anderes Projekt in der Auswahl zu wählen hat also keine Wirkung.
  Das war schon vorher so und ist ein eigener Punkt.
- Die übrigen Texte im Popup, die fest auf Deutsch im Code stehen
  („Projektleiter (PL)“, „Rechnungsbetrag (EUR)“, „Rechnungsnummer“),
  sind unverändert.
