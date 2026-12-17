# Änderungen 14.12.2026 – Kommission: Totale Künstler nur für verkaufte Ware

## Anlass

Hinweis Helga: Bei **Former Angelika** zeigte die Summe „Totale Künstler
(Einkauf)“ **1.269,00 €**. Richtig sind **372,00 €**, der Wert der
verkauften Ware.

## Ursache

Kein Fehler in der Formel `J = Künstlerpreis × verkaufte Stück`, sondern
in den Daten aus der Excel: Bei den neun Keum-Boo-Stücken (Lieferung
01.11.2026) standen die Preise **fest eingetippt** in den Spalten J
(Totale Künstler), N (VK TOTALE) und G (Depot), obwohl nichts verkauft
war. Im Portal hatten fest eingetippte Werte Vorrang vor der Rechnung.
Deshalb:

| | Wert | Zusammensetzung |
|---|---:|---|
| angezeigt | 1.269,00 € | 4 verkaufte Stück 285,00 € + 9 Keum Boo (fest) 984,00 € |
| richtig | 372,00 € | 4 verkaufte Stück 285,00 € + 1 im Portal verkaufter Keum-Boo-Ring 87,00 € |

Auch ein im Portal erfasster Verkauf änderte nichts an den Werten, weil der
feste Wert stehen blieb. Derselbe Fehler steckte in „Verkauf“ (2.199,00 €
statt 644,00 €) und im Depot (9 statt 8 Stück).

## Änderung

`public/js/shop-listen.js` → `berechneKommission()`:

- **Blatt „Bestand“** (laufende Kommission) und neue Zeilen: G, J und N
  werden **immer gerechnet**, ein fester Wert zählt dort nicht.
  - `G = E − F`
  - `J = H × F` (bzw. `I × F`, wenn die Regel auf I steht; leere Regel = H)
  - `N = M × F` (bzw. `L × F`; ist M leer, wird L genommen)
- **Rückgabe und Archiv** bleiben wie in der Excel: Dort sind feste Werte
  abgeschlossene Abrechnungen, und im Archiv steht in Spalte N das Datum
  „Abrechnung verschickt“.
- `regelText()` zeigt die Regel entsprechend an (Tooltip).
- Neue Hilfsfunktion `istLaufendeKommission(z)`.

`public/app.html`: Hinweistexte unter der Liste und in der Maske
angepasst. Die Felder „fest“ bleiben in der Maske, damit Rückgabe-/Archiv-
Zeilen bearbeitbar bleiben. Im Bestand wirken sie bei G, J und N nicht mehr.

Die Datenbank wird nicht geändert. Die alten festen Werte bleiben stehen,
werden im Bestand aber nicht mehr verwendet.

Test: `api/test/kommission-totale-bestand.test.js` (Former Angelika mit
den Zahlen aus dem Import: J 372, N 644, Depot 8, verkauft 5).

## Weitere Zeilen, die sich im Bestand ändern (bitte mit Helga prüfen)

Gerechnet mit den Daten aus dem Import vom 02.11.2026:

| Kunsthandwerker*in | Objekt | verkauft | vorher | jetzt |
|---|---|---:|---|---|
| Fuchs Christiane | Orecchini HAMMER | 1 | N 0 € | N 60 € |
| JASMIN GLAS | lange Gliederkette | 2 | N leer | N 190 € |
| JASMIN GLAS | Halsreif mit Perle | 1 | J leer | J 12 € |
| PETRA POLLI | Lithografie | 0 | N 240 € | N 0 € |
| Rier Andreas | Vase (2 Zeilen) | 0 | N je 180 € | N 0 € |
| TRAU.DI Rainer | 2 kleine Pochette | 0 | J 14,63 € / N 25 € | 0 € |
| TRAU.DI Rainer | 1 Pochette | 0 | J 17 € | 0 € |

Bei **Fuchs „Orecchini HAMMER“** stand in der Excel N = 0, obwohl 1 Stück
verkauft ist. Falls das Absicht war (z. B. verschenkt), muss Helga die
Zeile anpassen.

## Hinweis Keum Boo Ring

Zwei Keum-Boo-Ringe hatten in J fest 87 €, aber unterschiedliche
Künstlerpreise (H 87 € „klein“, H 96 € „mittel“). Helgas 372 € passen zum
kleinen Ring. Wurde der mittlere verkauft, rechnet das Portal jetzt
381,00 € (H × F = 96 €). Dann bitte den Künstlerpreis der Zeile prüfen.

## Deployment

Nur statische Dateien:

```
public/js/shop-listen.js
public/app.html
```

Danach im Browser hart neu laden (Strg+F5).

## Danach prüfen

1. Shop → Kommission → Filter „Former Angelika“: Totale Künstler (Einkauf)
   **372,00 €**, Verkauf **644,00 €**, Depot **8**, verkauft **5**.
2. Eine Keum-Boo-Zeile öffnen → Vorschau zeigt J und N = 0,00 € ohne
   „(fest eingetippt)“.
3. Blatt „Archiv Verkauf“: Spalte N bleibt leer bzw. Datum wie bisher.

## Nachtrag 17.12.2026: Cache-Version von shop-listen.js

Hinweis Helga (17.12.2026): Die Zahlen stimmten "immer noch nicht" – im
Excel-Export standen bei Former Angelika weiter 1.284,00 € statt 372,00 €
und beim verkauften Keum Boo Ring Depot 1 statt 0.

Ursache: Beim Fix vom 14.12. wurde `public/js/shop-listen.js` geändert,
die Version im Script-Tag von `public/app.html` aber nicht hochgezählt
(`?v=20261005e`). Browser, die die Datei schon im Cache hatten, rechneten
deshalb weiter mit der alten Logik (Liste und Excel-Export).

Änderung: `public/app.html` → `js/shop-listen.js?v=20261217a`.
An der Rechnung selbst ändert sich nichts.

Nach dem Deploy: Seite einmal neu laden (Strg+F5), Export neu ziehen.
Erwartet bei Former Angelika (ohne Suchfilter): 13 Objekte, verkauft 5 Stk.,
Totale Künstler 372,00 €.

Merkregel: Wenn eine Datei unter `public/js/` geändert wird, immer auch
ihr `?v=` in `public/app.html` hochzählen.
