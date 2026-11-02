# Shop-Listen Kommission und Besitz – Änderungen vom 02.11.2026

Drei Punkte, beide Listen betroffen. Nur Frontend, **keine Migration**,
**kein Neustart der API** nötig.

| # | Punkt | Commit | Dateien |
|---|-------|--------|---------|
| 1 | Maske (Popup) scrollt wieder | `2361c81` | `public/app.html` (CSS) |
| 2 | Excel-Export nimmt nur, was der Filter zeigt | `1233c3a` | `public/js/app.js`, `public/app.html` |
| 3 | Übersicht zeigt verkaufte Stück und den Einkaufspreis | dieser Commit | `public/js/app.js`, `public/app.html` |
| 4 | Filter und Suche (Nachtrag) | siehe Git-Log | `public/js/app.js`, `public/app.html` |

Die Begründung steht jeweils in der Commit-Nachricht, nicht hier —
dort steht sie beim Code und veraltet nicht getrennt von ihm.

---

## 1. Maske scrollt

**Vorher:** In der Detailmaske war unten alles abgeschnitten – die
Fotodokumentation, der Aktionsblock und die Fußzeile mit
Speichern/Löschen waren nicht erreichbar.

**Grund:** `.modal` ist ein Flex-Container (Spalte) mit `max-height: 85vh`
und `overflow: hidden`; `.modal-body` holt sich mit `flex: 1` den Platz
und scrollt. Zwischen beiden steht in diesen zwei Masken aber ein
`<form>`, und das war selbst kein Flex-Container. Dadurch griff `flex: 1`
im Body ins Leere, das Formular wurde so hoch wie sein Inhalt und der
Überhang wurde von `overflow: hidden` einfach abgeschnitten.

**Jetzt:** Das `<form>` ist selbst Flex-Spalte (`flex: 1 1 auto;
min-height: 0`), Kopf und Fußzeile bleiben stehen (`flex: 0 0 auto`),
der Mittelteil scrollt (`overflow-y: auto`). Am Handy nutzen beide
Masken die volle Höhe – die Besitz-Maske war dort bisher nicht
berücksichtigt.

Geprüft mit einem isolierten Nachbau: vorher kein Scrollbalken im Body
und die Fußzeile außerhalb der Maske, nachher Scrollbalken da und
Fußzeile sichtbar.

## 2. Excel-Export folgt dem Filter

Die Filterung steckte bisher mitten im Rendern der Tabelle, der Export
las direkt die Rohdaten – also immer alles.

Die Filterung ist jetzt je Liste eine eigene Funktion, die Tabelle und
Export gemeinsam nutzen:

- `App.komFilter()` / `App.komFilterAktiv()` – Suche, Kunsthandwerker\*in,
  Abrechnung
- `App.besFilter()` / `App.besFilterAktiv()` – Suche, Hersteller\*in, Art,
  Standort, „nur mit Depot"

Was in der Liste steht, steht damit auch in der Datei. Bei Kommission
heißt das: **ist gefiltert, kommt nur das angezeigte Blatt in die
Datei** — die anderen zwei würden denselben Filter zeigen, ohne dass
man sie gesehen hat. Ohne gesetzten Filter ist der Export wie bisher
die ganze Liste mit allen drei Blättern (Bestand, Rückgabe, Archiv
Verkauf).

Zusätzlich: Ist gefiltert, bekommt die Datei `_gefiltert` in den Namen
und es erscheint eine Rückmeldung mit der Zeilenzahl. Trifft der Filter
auf keine Zeile, wird keine leere Datei erzeugt, sondern ein Hinweis
gezeigt.

## 3. Übersicht: verkaufte Stück und Einkaufspreis

**Kommission** – neue Spalten „Verkauft", „Einkauf/St." und „Totale
Künstler", die bisherige Spalte „Totale" heißt jetzt „Totale VK":

| Spalte | Rechnung (wie in der Excel) |
|--------|------------------------------|
| Bestand | `G = E − F` (geliefert − verkauft) |
| Verkauft | `F` |
| Einkauf/St. | `H` (Künstlerpreis) |
| Totale Künstler | `J = H × F` |
| Verkaufspreis | `M` (vereinbart), sonst `L` (berechnet) |
| Totale VK | `N = Verkaufspreis × F` |

In der Zwischenüberschrift je Kunsthandwerker\*in steht zusätzlich, wie
viele Stück für wie viel verkauft wurden.

**Besitz** – neue Spalten „Verkauft", „EP/St.", „Totale EP" und
„Totale VP":

| Spalte | Rechnung (wie in der Excel) |
|--------|------------------------------|
| Bestand | `F = D − E` (Stückzahl − verkauft) |
| Verkauft | `E` |
| EP/St. | `H` (Einkaufspreis inkl. IVA) |
| Totale EP | `I = D × H` |
| VP/St. | `J` |
| Totale VP | `K = J × E` |
| Warenwert | `L = F × H` |

Fest eingetippte Werte haben in beiden Listen weiterhin Vorrang vor der
Rechnung. Unter beiden Tabellen steht die Kurzlegende mit den Formeln,
jede Spaltenüberschrift hat den Hinweis als Tooltip.

**Nebenbei behoben:** In der Fußzeile der Kommissionsliste stand unter
„Depot" die Summe der *verkauften* Stück (`F` statt `G`). Jetzt steht
dort das Depot, die verkauften Stück stehen daneben.

---

## 4. Filter und Suche (Nachtrag)

Die Werte in den Excel-Listen sind von Hand gepflegt und deshalb nicht
einheitlich. Das schlug bis jetzt voll auf die Filter durch:

| Spalte | in der Excel | Auswahlfeld vorher | jetzt |
|--------|--------------|--------------------|-------|
| Abrechnung | `RE-IVA` 53×, `Re-IVA` 25× | zwei Zeilen, jede fand nur ihre Schreibweise | eine Zeile „Rechnung ohne IVA", findet alle 78 |
| Abrechnung | `Re+IVA` 26×, `RE+IVA` 26× | zwei Zeilen | eine Zeile |
| Verkaufsart | `rv` 43×, `rV` 3× | zwei Zeilen | eine Zeile |
| Standort | `Shop`, `Shop und SKS`, `Keller+Shop` | drei Zeilen, „Shop" fand die anderen nicht | je Standort eine Zeile, „Shop" findet alle drei |

Verglichen wird jetzt klein geschrieben und ohne Leerzeichen am Rand
(`App.shopNorm`), und zusammengesetzte Standorte werden an `+`, `,`,
`/`, `&` und „und" zerlegt (`App.shopZerlege`).

Dazu zwei Dinge an der Suche:

- **Mehrere Wörter in beliebiger Reihenfolge.** Vorher war die Suche
  eine zusammenhängende Zeichenfolge: „paloma kette" fand nichts, weil
  es nirgends genau so dasteht. Jetzt müssen alle Wörter vorkommen, die
  Reihenfolge ist egal.
- **Der Klartext zählt mit.** Gesucht wird auch in dem, was am
  Bildschirm steht: „Rechnung ohne IVA" findet die Zeilen mit `Re-IVA`,
  „Flohmarkt" die mit `f`.

Ist ein Filter gesetzt, erscheint neben dem Excel-Export der Knopf
**Filter zurücksetzen** — er leert Suche und Auswahlfelder auf einmal.

Alles vier gilt für alle vier Listen.

---

## Deployment

Nur statische Dateien, in beliebiger Reihenfolge:

```
public/app.html
public/js/app.js
```

Danach im Browser einmal hart neu laden (Strg+F5), damit die alte
`app.js` nicht aus dem Cache kommt.

## Danach prüfen

1. Shop → Kommission → auf eine Zeile klicken: Maske scrollt bis zur
   Fotodokumentation und zum Aktionsblock, Speichern/Löschen immer
   sichtbar. Dasselbe bei Besitz.
2. Kommission: Kunsthandwerker\*in filtern → Excel-Export → Datei heißt
   `..._gefiltert_...` und enthält nur diese Person, auf allen drei
   Blättern.
3. Besitz: Standort filtern oder „nur mit Depot" setzen → Export
   enthält nur diese Zeilen.
4. Beide Listen: Spalten „Verkauft" und Einkauf/Totale gegen die Excel
   gegenrechnen, am besten an einer Zeile mit Teilverkauf.
