# Projektdetail: Schalter „Anzeigen“ und Löcher zwischen den Karten (18.11.2026)

Gewünscht bzw. gemeldet:

1. „Bitte einstellen, ob man zugeordnete, geplante oder IST-Spesen sehen
   möchte … und man sollte geplante und zugeordnete auch gleichzeitig
   filtern können.“
2. „Hier sind komische Löcher“ – zwei Bildschirmfotos des
   Projektdetails: unter „Projektinformationen“ und unter
   „Zeiterfassung / Arbeitsstunden“.

Auf Rückfrage festgelegt: Mehrere Schalter zeigen ihre Gruppen
**nebeneinander** („Geplant“ + „Zugeordnet“ = alle geplanten Positionen
und dazu die zugeordneten Rechnungen). Dazu als vierter Schalter „Nicht
zugeordnet“.

**Keine Migration, keine Änderung an der API.** Einspielen: `git pull`.

---

## 1. Schalter „Anzeigen“

### Vorher

Über der Bewegungstabelle stand das Auswahlfeld „Typ“ mit Alle /
IST-Kosten / Provisorisch – eines von dreien, und von der Zuordnung
wusste es nichts.

### Jetzt

An derselben Stelle stehen fünf Schalter:

| Schalter | zeigt |
|---|---|
| Alle | alles (aktiv, solange kein anderer eingeschaltet ist) |
| Geplant | die geplanten Positionen |
| IST | alle IST-Kosten: Rechnungen und von Hand erfasste |
| Zugeordnet | IST-Kosten, die einer geplanten Position zugeordnet sind – auch teilweise |
| Nicht zugeordnet | IST-Kosten ohne Zuordnung oder mit offenem Rest |

Regel: Gezeigt wird, was zu **mindestens einem** eingeschalteten
Schalter gehört. Ein zweiter Klick schaltet wieder aus; „Alle“ schaltet
alle aus.

| eingeschaltet | Tabelle |
|---|---|
| Geplant + Zugeordnet | alle geplanten Positionen und die zugeordneten IST-Kosten |
| Geplant + Nicht zugeordnet | der Plan und was noch zuzuordnen ist |
| Zugeordnet + Nicht zugeordnet | alle IST-Kosten |
| IST + Zugeordnet | alle IST-Kosten („IST“ schließt die zugeordneten ein) |

Eine Rechnung, von der erst ein Teil zugeordnet ist (300 von 800),
gehört zu „Zugeordnet“ **und** zu „Nicht zugeordnet“ – wie im Dialog
„Kosten verknüpfen“. Eine alte Verknüpfung ohne Betrag gilt über den
ganzen Betrag.

Die Schalter gelten zusammen mit Suche, Kategorie, Lieferant und
Kontrolle. Sie bleiben stehen, solange die Seite offen ist, auch beim
Wechsel in ein anderes Projekt – wie die anderen Filter.

„Zugeordnet“ ist dasselbe wie „verknüpft“ in der Spalte daneben: Die
Schalter rechnen mit denselben Funktionen wie die Spalte „Verknüpft“
(`costLinkLinkBetrag`, `costLinkOffenerRest`).

### Umsetzung

- `public/app.html`: Schalter `#fp-filter-anzeige` statt
  `#fp-filter-type`; Stil `.filter-chips` / `.filter-chip` im
  Stil-Block der Seite (neben `.filter-row`), aktiv ist ausgefüllt.
- `public/js/app.js`:
  - `PROJEKT_KOSTEN_ANZEIGEN`, `projektKostenAnzeige` (Zustand),
    `schalteProjektKostenAnzeige`, `zeigeProjektKostenAnzeige`.
  - `istKostenZuordnung()`: Zuordnungsstand je IST-Position.
  - `gefilterteProjektKosten()`: sucht die Zeilen heraus (bisher Teil
    von `wendeProjektKostenFilterAn`, das jetzt nur noch auf Seite 1
    springt und zeichnet).
- Texte: 11 neue im Abschnitt `projectDetails` (de/it/en), mit
  Erklärung als Tooltip an jedem Schalter.

### Zwei Fehler auf demselben Weg, mit behoben

Die Schalter benutzen den Filterweg der Tabelle. Dort fiel auf:

- **Einnahmen in der Kostentabelle.** Sobald irgendein Filter benutzt
  wurde – auch nur ein Buchstabe in der Suche –, standen die Einnahmen
  des Projekts (Buchungen auf Ertragskonten) wieder in der Kostentabelle
  und in der IST-Summe. Beim Öffnen des Projekts werden sie seit dem
  27.10.2026 ausgelassen („das sind Einnahmen, keine Kosten“); der
  Filterweg nahm weiter alle Buchungen. Jetzt lässt
  `gefilterteProjektKosten()` sie als Erstes aus.
- **Nach dem Neuladen stand wieder alles da.** `loadProjectDetails()`
  zeichnete die Tabelle ohne Filter, während die Filter noch auf ihrem
  Wert standen – z. B. nach dem Verknüpfen. Jetzt zeichnet es mit dem
  Ergebnis von `gefilterteProjektKosten()`; die Seite der Tabelle bleibt
  dabei stehen.

---

## 2. Löcher zwischen den Karten

### Ursache

Die Karten des Projektdetails stehen in einem Raster mit festen Zeilen
(Stil `.fullpage-grid` in `app.html`).

1. `align-items: start` – jede Karte war so hoch wie ihr Inhalt. Neben
   der höheren Karte (Budget-Übersicht, Nach Kostentyp) blieb unter der
   niedrigeren (Projektinformationen, Zeiterfassung) ein Loch.
2. „Budget pro PL“ hatte eine eigene Zeile neben der Karte
   „Rechnungskontrolle“. Die gibt es seit dem 02.11.2026 nicht mehr –
   links von „Budget pro PL“ war die Zeile leer.

### Jetzt

| Zeile | links | rechts |
|---|---|---|
| 1 | Projektinformationen | Budget-Übersicht |
| 2 | Kosten (volle Breite) | |
| 3 | Zeiterfassung | Budget pro PL, darunter Nach Kostentyp |
| 4 | Zugeordnete Einnahmen (volle Breite) | |
| 5 | Budget-Protokoll (volle Breite) | |

Die Karten einer Zeile sind gleich hoch (`align-items: stretch`). Die
niedrigere Karte reicht also bis zur Unterkante der höheren; der freie
Platz liegt in der Karte, nicht mehr als grauer Streifen dazwischen.
„Budget pro PL“ und „Nach Kostentyp“ stehen in einem gemeinsamen
Behälter (`.fp-seite`); ist „Budget pro PL“ ausgeblendet, füllt „Nach
Kostentyp“ die Spalte.

Im schmalen Fenster (unter 1024 px) stehen alle Karten untereinander,
in der Reihenfolge wie bisher.

---

## Tests

Neu:

| Datei | Tests | prüft |
|---|---|---|
| `api/test/projekt-kosten-anzeige.test.js` | 25 | jeder Schalter für sich, die Kombinationen, Umlegen, zusammen mit Suche und Kontrolle, Einnahmen nie in der Tabelle, Neuladen behält die Filter, Seite, Texte |
| `api/test/projekt-layout.test.js` | 6 | jede Zeile des Rasters ist voll, keine Regel für eine Karte, die es nicht gibt, jede Karte hat einen Platz, rechte Spalte, schmales Fenster |

Angepasst: `api/test/kostentyp-filter.test.js` (kannte noch das
Auswahlfeld „Typ“), `api/test/einnahmen-keine-kosten.test.js` und
`api/test/preventivi.test.js` (prüften den alten Aufruf beim Öffnen).

Ohne die Änderung scheitern 30 der 31 neuen Tests.

Zusätzlich im Browser (Chrome, die echte `app.html`, `app.js`,
`style.css`; Server durch Stellvertreter ersetzt):

- Schalter auf Deutsch und Italienisch durchgeklickt: jeder einzeln und
  „Geplant“ + „Zugeordnet“; die Einnahme-Buchung der Testdaten erschien
  in keiner Ansicht. Die Schalter sind so hoch wie die Felder daneben
  und stehen bei 1900 px in einer Reihe.
- Raster ausgemessen bei 1850, 1300 und 900 px, mit und ohne „Budget
  pro PL“: Ober- und Unterkanten der Karten einer Zeile gleich, 24 px
  zwischen den Zeilen, „Kosten“ über die volle Breite; schmal alles
  untereinander ohne Überlappung.

## Nicht geändert

- Die Auswahlfelder „Kategorie“ und „Lieferant“ über der
  Bewegungstabelle bieten nur „Alle …“ an: `populateProjectFilters()`,
  das sie füllen würde, wird nirgends aufgerufen.
- Die Kachel „Nach Kostentyp“ zeigt den gespeicherten Wert des
  Kostentyps (z. B. „5110“), nicht seinen Namen.
- Die Summenzeilen der Tabelle rechnen mit den angezeigten Zeilen und
  dem vollen Betrag jeder Rechnung – bei „Zugeordnet“ also 800 für eine
  Rechnung, von der 300 zugeordnet sind.
- Spalte „Status“ (Geplant / IST), Summenzeilen und „Bearbeiter“ stehen
  fest auf Deutsch.
