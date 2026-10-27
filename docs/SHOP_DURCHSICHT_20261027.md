# Shop-Modul: Durchsicht vom 27.10.2026

Bestandsaufnahme vor dem nächsten Schritt. Diese Datei sagt, **was im
Shop-Modul steht**, **wo es sich widerspricht** und **welche Wege es
gibt**. Sie entscheidet nichts — das ist eine fachliche Frage.

---

## Die Lage in einem Satz

Der Shop sind zwei Systeme nebeneinander, die voneinander nichts
wissen: der Nachbau der beiden Excel-Listen (Kommission, Besitz) mit
allen Daten darin, und das ältere eigene Shop-Modul (Inventar,
Verkäufe, Einkäufe, Rechnungen, Kasse, Interne Ausgaben), das leer ist.

---

## 1. Dieselben Begriffe, zwei Mal

| Was | Excel-Nachbau | Altes Shop-Modul |
|-----|---------------|------------------|
| Gegenstand | `shop_besitz.objekt`, `shop_kommission.objekt` | `shop_artikel.name` |
| Wer es gemacht hat | `hersteller` (Besitz), `kuenstler` (Kommission) | `hersteller`, `autor` |
| Wo es liegt | `standort` — SKS, Shop, Keller, WS | `standort` — Shop, Bücherkeller |
| Was da ist | `stueckzahl − verkauf` (Spalte Depot, gerechnet) | `bestand_aktuell` (Zahl) |
| Einkaufspreis | `ep` | `einkaufspreis` |
| Verkaufspreis | `vp` bzw. `vk_vereinbart` | `verkaufspreis` |
| Ein Verkauf | `+1` auf die Spalte, Datum als **Text** | Zeile in `shop_verkaeufe` mit Datum, Uhrzeit, MwSt |
| Schlüssel | `uuid` | `bigserial` |

Ein Objekt, das im Shop steht, gehört fachlich in beide Welten:
„Keksdose Mary Biscuit" ist ein Eintrag der Besitz-Liste **und** ein
Artikel, den man über die Kasse verkauft. Heute müsste man ihn zweimal
anlegen und zweimal pflegen.

Der Verkauf selbst zeigt das am deutlichsten. In der Besitz-Liste
(`api/routes/shop-listen.js`):

```sql
UPDATE shop_besitz
SET verkauf = COALESCE(verkauf, 0) + $1,
    datum_ausgang = ... || E'\n' || $2
```

Das ist die Excel, nachgebaut: eine Zahl hoch, ein Datum als Text
hinten angehängt. Es entsteht **kein** Verkauf in `shop_verkaeufe`,
keine Kassenbewegung, keine Einnahme.

## 2. Das alte Shop-Modul ist leer

Aus `docs/TODO_MIGRATION.md`, Stand der Migration:

| Tabelle | Zeilen |
|---------|-------:|
| `shop_artikeltypen` | 6 (die Vorgabewerte) |
| `shop_artikel` | **1** |

`shop_verkaeufe`, `shop_einkaeufe`, `shop_kassenabschluss` und
`shop_ausgaben` kommen in der Liste der importierten Daten gar nicht
vor. Sechs der acht Tabs sind also Oberfläche über leeren Tabellen,
während die echten Daten — 346 Kommissions- und 162 Besitz-Einträge —
in den beiden neuen Listen stehen.

Das ist keine Kritik am alten Modul: es wurde gebaut, bevor klar war,
dass die beiden Excel-Listen das eigentliche Arbeitsmittel sind. Aber
es erklärt das Gefühl, dass man im Shop nie weiß, wo etwas hingehört.

## 3. Der Shop hängt an nichts

Keine andere Route liest `shop_*`:

```
$ grep -rl "shop_" api/routes/ | grep -v shop
(nichts)
```

Weder Reporting noch Liquiditätsplanung noch Einnahmenplanung sehen
einen Shop-Verkauf. Was im Shop passiert, kommt nur über den
DATEV-Import wieder herein — als Buchung auf Kostenstelle 2699, ohne
Bezug zum Artikel.

## 4. Shop → Rechnungen zeigt auf eine Tabelle, die es nicht gibt

`api/routes/shop.js` fragt `shop_rechnungen` ab:

```js
const result = await pool.query("SELECT * FROM shop_rechnungen ORDER BY datum DESC");
```

Diese Tabelle wird in keiner Migration angelegt — im ganzen Projekt
kommt der Name nur in diesen drei Zeilen vor. Die beiden Endpunkte
`GET /shop/rechnungen` und `POST /shop/rechnungen` laufen also in einen
Fehler, sobald sie jemand aufruft.

Gutmütigerweise ruft sie niemand auf: der Tab „Rechnungen" im Shop
filtert in `app.js` die normalen Rechnungen nach Kostenstelle 2699.
Die beiden Routen sind toter Code mit einem 500er als einziger
möglicher Antwort.

## 5. Löschen im Shop ist endgültig

Der Papierkorb (`api/routes/papierkorb.js`) kennt zwei Tabellen:
`datev_bookings` und `invoices`. Keine der Shop-Tabellen hat ein
`deleted_at`. Wer in der Kommissions- oder Besitz-Liste eine Zeile
löscht, löscht sie wirklich — samt Fotos, wie die Rückfrage auch sagt.
Bei 346 Zeilen, die aus einer Excel kommen und an denen mehrere Leute
arbeiten, ist das die Stelle, an der irgendwann ein Nachmittag
verlorengeht.

## 6. Kleinkram, aber echt

**Doppelte Schlüssel in den Übersetzungen.** In JavaScript gewinnt bei
einem Objekt der letzte Schlüssel — ohne Fehlermeldung:

| Datei | Schlüssel | Erster Wert | Tatsächlich angezeigt |
|-------|-----------|-------------|------------------------|
| `de.js` 441/455 | `shop.cash` | „Kasse" | **„Bar"** |
| alle drei | `modals.noProject` | „-- Kein Projekt (allgemein) --" | „-- Kein Projekt --" |
| alle drei | `modals.selectDatevBooking` | „DATEV-Buchung auswählen" | „… (Konto 6401550)" |

Der erste erklärt, warum der Kassen-Tab im deutschen Portal „Bar"
heißt.

**Kommission und Besitz sind nicht übersetzt.** Die sechs alten Tabs
haben `data-i18n`, die beiden neuen nicht — im italienischen Portal
bleibt die Hälfte des Shops deutsch.

---

## Wege

### A — Das alte Shop-Modul abschalten

Die sechs leeren Tabs verschwinden, der Shop sind die zwei Listen.
Wenig Arbeit, sofort weniger Verwirrung. Preis: keine Kasse, kein
Kassenabschluss, keine Artikelverkäufe über das Portal. Das wäre
ehrlich nur dann richtig, wenn die Kasse ohnehin woanders läuft.

### B — Die zwei Listen bleiben die Stammdaten, der Verkauf wird eins

Kommission und Besitz bleiben, wie sie sind — sie sind die Arbeitsweise
des Hauses und funktionieren. Der Verkauf aus beiden Listen schreibt
zusätzlich eine Zeile in `shop_verkaeufe`, statt nur eine Spalte
hochzuzählen. `shop_artikel` entfällt; ein Verkauf zeigt auf den
Listeneintrag. Damit gibt es eine Kasse, einen Tagesabschluss und
Zahlen, die ins Reporting können — ohne dass jemand etwas doppelt
anlegt.

Mehr Arbeit, aber der einzige Weg, bei dem am Ende eine Zahl steht,
der man trauen kann.

### C — Lassen und beschriften

Nur das offensichtlich Kaputte reparieren (Punkt 4, 6), die leeren Tabs
mit einem Hinweis versehen, sonst nichts. Richtig, wenn der Shop gerade
nicht die wichtigste Baustelle ist.

**Mein Vorschlag:** C sofort, B als nächstes Thema mit Barbara — und
zwar bevor jemand anfängt, die leeren Tabs zu befüllen. Danach ist der
Umbau teurer.

---

## Was sich ohne Diskussion sofort machen lässt

Klein, risikoarm, unabhängig von der Richtung:

1. `shop.cash` und die beiden `modals`-Doppelten entwirren — drei
   Zeilen, behebt den „Bar"-Tab.
2. Die zwei toten `shop_rechnungen`-Routen entfernen.
3. `data-i18n` für die Tabs Kommission und Besitz nachziehen.
4. Soft-Delete (`deleted_at`) für `shop_kommission` und `shop_besitz`,
   gelöschte Zeilen in den Papierkorb.

Punkt 4 ist der einzige mit Migration.
