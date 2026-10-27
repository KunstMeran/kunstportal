# Shop-Modul: Durchsicht vom 27.10.2026

Bestandsaufnahme vor dem nächsten Schritt. Diese Datei sagt, **was im
Shop-Modul steht**, **wo es sich widerspricht** und **welche Wege es
gibt**. Sie entscheidet nichts — das ist eine fachliche Frage.

---

## Die Lage in zwei Sätzen

Der Shop sind zwei Systeme nebeneinander, die voneinander nichts
wissen: der Nachbau der beiden Excel-Listen (Kommission, Besitz) mit
allen Daten darin, und das ältere eigene Shop-Modul (Inventar,
Verkäufe, Einkäufe, Rechnungen, Kasse, Interne Ausgaben).

Das zweite ist nicht nur leer — es ist in fast jedem Schreibweg
kaputt, und an mehreren Stellen meldet es trotzdem Erfolg. Das ist
der wichtigste Befund dieser Durchsicht und steht in Abschnitt 2.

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

## 2. Das alte Shop-Modul schreibt kaum noch irgendwo hin

Jede Zeile hier ist am Code nachgeprüft; die Spaltennamen stammen aus
`database/migrations/001_All_tables_and_Columns.md`, dem Abzug des
laufenden Schemas.

| Was die Nutzerin tut | Fundstelle | Was passiert |
|---|---|---|
| Artikel verkaufen | `api/routes/shop.js:117` | `UPDATE shop_artikel SET bestand = bestand - $1` — die Spalte heißt `bestand_aktuell`. Der Fehler steckt **in der Transaktion**, also wird der ganze Verkauf zurückgerollt: **HTTP 500, nichts gespeichert.** Eintritt und Mitgliedsbeitrag gehen durch, die haben keine `artikel_id`. |
| „+ Neuer Artikel" | `api/routes/shop.js:26` | `INSERT INTO shop_artikel (name, typ_id, preis, bestand, isbn, beschreibung)` — von den sechs Spalten gibt es zwei. |
| Artikel bearbeiten | `public/js/data-adapter.js:4081` | sendet bei jedem Speichern `durchschnitt_ek`. Die Spalte gibt es nirgends; `pruefeSpalten` antwortet mit **400 Unbekannte Spalte**. Deshalb stehen „Ø EK" und „Marge" im Inventar dauerhaft auf `-`. |
| Entnahme / Einlage | `api/routes/shop.js:238` | schreibt `beschreibung`, die Spalte heißt `grund`. Das Frontend schickt korrekt `grund` — die Route wirft es weg. |
| Interne Ausgabe speichern | `api/routes/shop.js:313` | `await pruefeSpalten(client, ...)` — in diesem Handler gibt es kein `client`, nur `pool`. **ReferenceError**, der Tab kann nie speichern. |

Dazu drei Stellen, die **stillschweigend in den Browser-Speicher
schreiben** statt in die Datenbank. Ursache ist überall dieselbe:
`public/js/data.js` (die alte localStorage-Fassung) wird vor
`data-adapter.js` geladen, und der Adapter überschreibt nur einen Teil
der Methoden. Was er nicht überschreibt, landet im `localStorage` des
jeweiligen Browsers:

| Funktion | Nur in | Folge |
|---|---|---|
| `erstelleKassenabschluss`, `setzeAnfangsbestand` | `data.js:3422`, `3458` | Der Kassenabschluss landet im Browser. Die Oberfläche meldet **„Kassenabschluss erstellt"**. `ApiClient.upsertShopKassenabschluss` und `POST /shop/kassenabschluss` sind fertig gebaut — und werden von niemandem aufgerufen. |
| `importShopArtikelFromExcel` | `data.js:3559` | Der Excel-Import meldet „n Artikel importiert" und lädt danach aus der API neu, wo nichts angekommen ist. |
| `updateShopEinkauf` | `data.js:3047` | „Bearbeiten" im Tab Einkäufe und „Rechnung verknüpfen" melden Erfolg. Für Einkäufe gibt es serverseitig gar kein `PUT`. |
| `getAllShopVerkaeufe` | `data.js:2921` | Die Besucherstatistik rechnet auf einem leeren Browser-Speicher. |

Und zwei Stellen, die ohne Fehlermeldung nichts anzeigen:

- `public/js/app.js:22667` — `DataManager.getShopVerkaeufe(datum)` ohne
  `await`, die Funktion ist `async`. Das Promise geht weiter, der
  `forEach` darauf wirft, der `catch` schreibt nur in die Konsole. Die
  Bewegungsliste der Kasse bleibt stumm leer.
- `loadShopKasse` liest `saldo.anfangsbestandBar`, `einlagenBar`,
  `ausgaengeBar`, `endbestandBarSoll`. Der Adapter liefert
  `anfangsbestand`, `einlagen`, `entnahmen`, `saldoBar`. Vier von
  sieben Zeilen der Kassensaldo-Kachel stehen deshalb immer auf
  `0,00 EUR`. Die alten Namen stammen aus `data.js` — der Adapter wurde
  umbenannt, der Aufrufer nicht.

### Warum das so lange niemandem aufgefallen ist

Aus `docs/TODO_MIGRATION.md`, Stand der Migration:

| Tabelle | Zeilen |
|---------|-------:|
| `shop_artikeltypen` | 6 (die Vorgabewerte) |
| `shop_artikel` | **1** |

`shop_verkaeufe`, `shop_einkaeufe`, `shop_kassenabschluss` und
`shop_ausgaben` kommen in der Liste der importierten Daten gar nicht
vor. Es hat schlicht nie jemand ernsthaft damit gearbeitet — die
echten Daten, 346 Kommissions- und 162 Besitz-Einträge, stehen in den
beiden neuen Listen.

Das ist keine Kritik an dem, was damals gebaut wurde: es entstand,
bevor klar war, dass die beiden Excel-Listen das eigentliche
Arbeitsmittel sind. Aber es heißt, dass sechs der acht Tabs Oberfläche
über leeren und teils unerreichbaren Tabellen sind — und dass man sich
auf nichts verlassen darf, was dort „gespeichert" meldet.

### Der Bestand wird dreifach gebucht

Wo der Verkauf nicht ohnehin scheitert, buchen drei Stellen
gleichzeitig denselben Bestand ab:

1. ein **Datenbank-Trigger** (`create-shop-tables.sql:258`),
2. die **API-Route** (`shop.js:117`, die mit der falschen Spalte),
3. das **Frontend** (`data-adapter.js:4267`), das liest, rechnet und
   zurückschreibt — ohne Sperre.

Beim Storno dasselbe Muster, dort gibt der Trigger zurück **und** der
Client gibt zurück. Selbst nach dem Reparieren der Spaltennamen wäre
das noch falsch: es braucht genau eine Stelle, die den Bestand führt.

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

**Ein Schlüssel, der lügt.** `app.html:1879` beschriftet die Kasse mit
`data-i18n="shop.invoiceManagement"`. Der Wert ist in allen drei
Sprachen die Kasse („Kassenführung", „Gestione Cassa", „Cash
Management") — nur der Schlüsselname sagt Rechnungsverwaltung.

**Dieselbe DOM-ID zweimal.** `app.html:3357` und `3390` sind beide
`id="shop-artikeltypen-list"`. Das zweite Element findet
`getElementById` nie.

**„Verkauf" heißt drei verschiedene Dinge.** In derselben Besitz-Tabelle
ist Spalte E `verkauf` die verkaufte **Stückzahl** und Spalte O
`verkaufsart` ebenfalls mit „Verkauf" beschriftet, meint aber die
**Art** (f / rv / av). Dazu der Tab „Verkäufe" = Kassenvorgänge.

**Vier Vokabulare für dieselbe Menge:** „Bestand" (Inventar),
„Stückzahl" (Besitz D), „Lief.Stk." (Kommission E), „Depot" (beide,
gerechnet). Und für den Preis: „VK" / „VP/St" / „VERKAUFSPREIS
vereinbart" / „VERKAUFS-PREIS lt Berechnung", einkaufsseitig „Ø EK" /
„EP / St." / „Künstlerpreis/Stück". Im Italienischen zusätzlich auf
„Ø PA" und „PV" abgekürzt — das errät niemand.

**Zwei Standort-Vokabulare.** Der Inventar-Filter kennt `Shop` und
`Bücherkeller`, das Besitz-Formular `Shop`, `SPS`, `Keller`, `WS`. Ein
Filter nach Standort findet die jeweils anderen Einträge nie.

**Ein Eingabefeld, dessen Wert verworfen wird.** `app.js:22071` schickt
`tageszeit` beim Eintrittsverkauf mit; `data-adapter.js:4223` baut die
Daten ohne dieses Feld zusammen, obwohl die Spalte `tageszeit` in
`shop_verkaeufe` existiert. Beim Bearbeiten steht es dann leer da.

---

## Wege

Die Durchsicht verschiebt die Gewichte. „Das Kaputte schnell
reparieren" ist keine kleine Aufgabe mehr: es sind fünf falsche
Schreibwege, vier Funktionen, die in den Browser-Speicher schreiben,
eine dreifache Bestandsbuchung und zwei stumme Anzeigefehler — in
einem Modul, in dem genau ein Artikel steht. Man würde also einiges
reparieren, das niemand benutzt.

### A — Das alte Shop-Modul abschalten

Die sechs Tabs verschwinden, der Shop sind die zwei Listen. Wenig
Arbeit, sofort weniger Verwirrung, und niemand kann mehr auf einen
Knopf drücken, der „Erfolg" sagt und nichts tut. Preis: keine Kasse,
kein Kassenabschluss, keine Artikelverkäufe über das Portal. Richtig,
wenn die Kasse ohnehin woanders läuft — das müsste Barbara sagen.

### B — Die zwei Listen werden die Stammdaten, der Verkauf wird eins

Kommission und Besitz bleiben, wie sie sind — sie sind die Arbeitsweise
des Hauses und funktionieren. Der Verkauf aus beiden Listen schreibt
zusätzlich eine Zeile in `shop_verkaeufe`, statt nur eine Spalte
hochzuzählen. `shop_artikel` entfällt, ein Verkauf zeigt auf den
Listeneintrag, und der Bestand wird an **einer** Stelle geführt — am
besten im Trigger, nicht im Browser. Damit gibt es eine Kasse, einen
Tagesabschluss und Zahlen, die ins Reporting können, ohne dass jemand
etwas doppelt anlegt.

Mehr Arbeit, aber der einzige Weg, bei dem am Ende eine Zahl steht,
der man trauen kann. Und: die Tabs Verkäufe/Kasse müssten dabei
ohnehin neu geschrieben werden — wer B geht, repariert A nicht erst.

### C — Lassen und beschriften

Nur das Stumme laut machen: die Knöpfe abschalten, die Erfolg melden
und nichts tun, die leeren Tabs mit einem Hinweis versehen. Keine
Reparatur, nur keine Lüge mehr. Richtig, wenn der Shop gerade nicht
die wichtigste Baustelle ist — aber dann bitte wirklich mit Hinweis,
nicht so lassen.

**Mein Vorschlag:** C sofort (ein Nachmittag), B als Thema mit Barbara.
A nur, wenn sie sagt, dass die Kasse nie im Portal laufen soll. Was
auf keinen Fall passieren sollte: dass jemand anfängt, die leeren Tabs
zu befüllen — danach ist jeder Umbau teurer, und die Hälfte der
Eingaben käme ohnehin nie an.

---

## Was sich ohne Diskussion sofort machen lässt

Klein, risikoarm, unabhängig von der Richtung:

1. **Die vier Erfolgsmeldungen entschärfen**, die in den
   Browser-Speicher schreiben (Kassenabschluss, Anfangsbestand,
   Excel-Import, Einkauf bearbeiten). Entweder Knopf abschalten oder
   ehrliche Meldung. Das ist der einzige Punkt, der heute aktiv
   schaden kann: Barbara könnte glauben, ein Kassenabschluss existiert.
2. `shop.cash` und die beiden `modals`-Doppelten entwirren — drei
   Zeilen, behebt den „Bar"-Tab.
3. Die zwei toten `shop_rechnungen`-Routen entfernen.
4. Die doppelte DOM-ID `shop-artikeltypen-list` auflösen.
5. `data-i18n` für die Tabs Kommission und Besitz nachziehen.
6. Soft-Delete (`deleted_at`) für `shop_kommission` und `shop_besitz`,
   gelöschte Zeilen in den Papierkorb.

Punkt 6 ist der einzige mit Migration. Die Spaltenfehler aus
Abschnitt 2 stehen bewusst **nicht** auf dieser Liste — sie zu
reparieren heißt, sich für Weg B oder C zu entscheiden.

---

## Wie das geprüft wurde

Alle Fundstellen sind am Code nachgelesen, die Spaltennamen gegen
`database/migrations/001_All_tables_and_Columns.md` (Abzug des
laufenden Schemas) gehalten. Nicht geprüft wurde gegen die laufende
Datenbank — vom Entwicklungsrechner gibt es keinen Zugang zum Server.
Zwei Dinge wären dort gegenzuprüfen:

- Ob `shop_rechnungen` doch von Hand angelegt wurde.
- Ob die Trigger aus `create-shop-tables.sql` tatsächlich eingespielt
  sind. Davon hängt ab, ob die dreifache Bestandsbuchung heute zwei-
  oder dreifach bucht.
