# Änderungen 22.12.2026 – Shop: Depot geht bei Verkauf zurück

Version 20261222b

## Anlass

Hinweis Helga zu den **Loqi Taschen** („Kunsthandwerk und Objekte im
Besitz“): Die Stückzahl reduziert sich beim Verkauf nicht.

## Ursache

Bei sechs der sieben Loqi-Zeilen (Excel 142–147) stand das Depot in der
Excel **von Hand eingetippt** statt als Formel. Der Import übernahm es als
festen Wert (`depot_fest`), und der hatte im Portal Vorrang vor der
Rechnung. Ein erfasster Verkauf erhöhte „Verkauf“, das Depot blieb stehen.
Derselbe Fehler wie am 14.12.2026 bei der Kommission
(`AENDERUNGEN_KOMMISSION_TOTALE_20261214.md`).

| Loqi Tasche | Stückzahl | Verkauf | Depot vorher | Depot jetzt |
|---|---:|---:|---:|---:|
| Paul Gernes Target | 6 | 0 | 6 | 6 |
| Poul Gernes Reflective Dots | 6 | 1 | 6 | 5 |
| Hilma af Klimt Childhood | 6 | 0 | 6 | 6 |
| Gefaltete orangefarbene | 6 | 4 | 5 | 2 |
| Gefaltete Kaokao | 6 | 2 | 6 | 4 |
| Gefaltete Moka Bag Red | 6 | 6 | 5 | 0 |
| Gefaltete schwarzfarbene | 6 | 6 | 5 | 0 |

„Stückzahl“ (Spalte D) bleibt die eingekaufte Menge, wie in der Excel.
Was zurückgeht, ist „Depot“ (F = D − E).

## Änderung

`public/js/shop-listen.js` – das Depot wird immer gerechnet, ein fester
Wert zählt nicht mehr:

| Liste | Formel | Zeilen mit festem Depot im Import |
|---|---|---|
| im Besitz | F = D − E | 7 (6 × Loqi, Zeile 127) |
| Bücher auf Kommission, Blatt „2026“ | H = F − G | 10 |
| Bücher im Besitz | I = G − H − J (bzw. G − H) | 1 (Zeile 128) |

Im **Archiv** der Bücher auf Kommission bleiben feste Werte stehen
(abgeschlossen), wie bei der Kommission.

`public/js/app.js`, `public/app.html`:

- Masken „im Besitz“ und „Bücher im Besitz“: kein Feld für ein festes
  Depot mehr. Bücher auf Kommission: Feld heißt „(nur Archiv)“.
- Ein alter fester Wert in „im Besitz“ wird beim nächsten Speichern der
  Zeile gelöscht. Er wirkt aber auch vorher nicht mehr.
- Excel-Export „im Besitz“: Totale VP und Warenwert blieben bei den
  Loqi-Zeilen leer, weil sie in der Excel leer waren. Jetzt steht dort der
  gerechnete Wert wie in der Liste.

## Nicht geändert

Fest eingetippte **Beträge** (Totale EP, Totale VP, Warenwert) haben
weiterhin Vorrang, auch in den beiden Bücherlisten. Mit Helga zu klären ist
der Warenwert in „im Besitz“ (Stand Import 02.11.2026):

| Zeile | Objekt | Depot | Warenwert fest | gerechnet |
|---|---|---:|---:|---:|
| 51 | Welcome II rot | 0 | 43,08 | 0,00 |
| 52 | Welcome II gold | 2 | 43,08 | 86,10 |
| 53 | Welcome II grün | 0 | 43,08 | 0,00 |
| 58 | BEN | 0 | 30,14 | 0,00 |
| 81 | Miniaturen | 2 | 0,00 | 480,48 |
| 86 | Ostereier aus Silberdraht | 0 | 25,00 | 0,00 |

## Server

Nur statische Dateien: `git pull origin main` genügt, keine Migration,
kein Neustart.

## Tests

`api/test/shop-depot-gerechnet.test.js` (6 Tests, Zahlen aus Helgas Liste).
