# Shop-Listen aus der Excel ins Portal

Die beiden Excel-Listen „Kunsthandwerk und Objekte auf Kommission" und
„Kunsthandwerk und Objekte im Besitz" werden im Portal 1:1 nachgebaut —
Spalten, Rechenformeln, Zellfarben, Zahlenformate, Notizen neben der
Tabelle und die Fotodokumentation. Diese Datei beschreibt den Weg von
der Excel bis zur fertigen Liste im Portal.

Der Weg hat drei Schritte, und nur der mittlere ist Handarbeit:

```
Excel  ──(1) python3 import_shop_*.py──►  Ordner mit SQL + Fotos
                                              │
                                        (2) scp auf den Server
                                              │
       ◄──(3) shop-liste-import.sh ───────────┘   Portal
```

---

## 1. Ordner erzeugen (am eigenen Rechner)

```bash
cd database/import
python3 import_shop_besitz.py       "<Pfad>/2026_Kunsthandwerk und Objekte im Besitz.xlsx"
python3 import_shop_kommission.py   "<Pfad>/2026_Kunsthandwerk und Objekte auf Kommission.xlsx"
python3 import_buecher_kommission.py "<Pfad>/.2026_Bücher auf KOMMISSION.xlsx"
python3 import_buecher_besitz.py     "<Pfad>/.2026_Bücher im BESITZ.xlsx"
```

Der Ausgabeordner liegt immer unter `data/shop-import/` im Projekt, egal
aus welchem Ordner das Skript aufgerufen wird. Ein anderer Ort geht als
zweites Argument.

Gebraucht werden `openpyxl` und `Pillow`. Ergebnis landet unter
`data/shop-import/<liste>/`:

| Datei | Inhalt |
|-------|--------|
| `<liste>_import.sql` | alle Zeilen als INSERT, beginnt mit DELETE der Liste |
| `fotos/` | die Bilder aus der Spalte Fotodokumentation, auf max. 1600 px verkleinert |
| `Pruefbericht_<Liste>.md` | **vor dem Einspielen lesen** |

Das Script rechnet jede Rechenspalte nach und vergleicht sie mit dem
Wert, den die Excel anzeigt. Steht im Prüfbericht „alle identisch", ist
die Umrechnung sauber. Was dort zusätzlich auffällt:

- **Fest eingetippt statt Formel** — in der Excel steht in einer
  Rechenspalte eine Zahl von Hand. Die bleibt im Portal so stehen und
  ist dort mit oranger Kante markiert. Die Liste im Prüfbericht ist
  die Gelegenheit, diese Werte einmal durchzusehen.
- **Formel mit Korrektur** — z. B. `=SUM(J12*E12)-102`. Der Abzug wird
  als Korrektur der Zeile übernommen, die Formel bleibt eine Formel.
- **Notizen rechts neben der Tabelle** — stehen in der Excel außerhalb
  der eigentlichen Spalten und landen im Portal klein unter
  „Zusatzinfo" bzw. „Info".

`data/` ist nicht im Git (steht in `.gitignore`) — die erzeugten Ordner
bleiben lokal.

---

## 2. Auf den Server kopieren

Vom eigenen Rechner, z. B. aus PowerShell:

```powershell
scp -r "data\shop-import\besitz" kunstmeran@<server>:~/shop-import-besitz
```

Das Einspielskript kennt alle vier Listen; welche es ist, liest es am
Namen der SQL ab (`besitz_import.sql`, `kommission_import.sql`,
`buecher_kommission_import.sql`, `buecher_besitz_import.sql`).

---

## 3. Einspielen

```bash
cd /var/www/kunstmeran/app && git pull
sudo bash scripts/server/shop-liste-import.sh ~/shop-import-besitz
```

Der Aufruf geht bewusst über `bash` statt über `./`: das Repository wird
von einem Windows-Rechner aus bearbeitet, und über OneDrive geht das
Ausführungsrecht verloren. Mit `bash` davor ist es egal.

Das Script macht der Reihe nach:

1. **prüft** — genau eine `*_import.sql`, kein `DROP`/`ALTER`/`TRUNCATE`
   darin, und jedes in der SQL genannte Foto liegt auch wirklich im
   Ordner. Stimmt etwas nicht, bricht es ab, **bevor** irgendetwas
   angefasst wird.
2. **fragt nach** und nennt dabei, wie viele Einträge ersetzt werden.
3. **Backup** über `scripts/server/backup.sh`. Schlägt es fehl, wird
   nicht eingespielt.
4. **Fotos zuerst**, dann die Datenbank. Diese Reihenfolge mit Absicht:
   so zeigt nie ein Eintrag auf ein Bild, das noch nicht da ist.
5. **zählt nach** — stimmen die Zeilen in der Datenbank nicht mit denen
   in der SQL überein, meldet es das.

Die SQL ersetzt **die ganze Liste** (sie beginnt mit `DELETE`).
Änderungen, die seit dem Erzeugen des Ordners im Portal an den **Daten**
gemacht wurden, sind danach weg. Deshalb: Ordner frisch erzeugen und
zeitnah einspielen, nicht einen zwei Wochen alten nachschieben.

### Fotos aus dem Portal überleben das

Fotos sind die Ausnahme. Die Excel-Fotos kommen beim Einspielen neu mit,
aber Fotos, die jemand im Portal oder am Handy nachgetragen hat, stehen
in keiner Excel — sie wären mit dem `DELETE` weg. Die SQL macht deshalb
vor dem Löschen Folgendes:

1. Sie merkt sich jedes Foto, das aus dem Portal stammt, zusammen mit der
   Bezeichnung seiner Zeile. Woran man sie erkennt: der Import benennt
   seine Dateien `kom_<id>_1.jpg`, die API hängt beim Hochladen einen
   Zeitstempel an (13 Stellen).
2. Nach dem Einspielen hängt sie jedes dieser Fotos wieder an seine
   Zeile. Wiedergefunden wird die Zeile über ihre Bezeichnung
   (Kunsthandwerker\*in + Objekt + Beschreibung bzw. Objekt +
   Hersteller\*in + Beschreibung), **nicht** über die Zeilennummer der
   Excel — die verschiebt sich zwischen zwei Ständen.
3. Was sich nicht zuordnen lässt (die Zeile wurde umbenannt oder gibt es
   nicht mehr), geht nicht verloren: die Bilddatei bleibt im Storage, der
   Eintrag wandert in die Tabelle `shop_fotos_verwaist` mit dem Namen der
   alten Zeile. Die Kontroll-SELECTs am Ende der SQL geben aus, wie viele
   das waren — steht dort eine Zahl > 0, lohnt ein Blick:

   ```sql
   SELECT liste, herkunft, dateiname FROM shop_fotos_verwaist ORDER BY verwaist_am DESC;
   ```

### Voraussetzung: die Tabellen müssen es geben

```bash
cd api && npm run migrate:status
```

`create-shop-listen.sql` (Kommission + `shop_fotos`) und
`create-shop-besitz.sql` müssen als eingespielt stehen, für die
Bücher-Listen zusätzlich `20261102_buecher-listen.sql` (die bringt auch
`shop_fotos_verwaist` mit, ohne die der Import nicht durchläuft). Sonst
vorher `npm run migrate`.

---

## Danach prüfen

Im Portal unter **Shop → Kommission** bzw. **Shop → Besitz**:

- Die Zeilenzahl unten rechts stimmt mit dem Prüfbericht überein.
- In der Spalte Fotodokumentation sind Bilder zu sehen, ein Klick öffnet
  die Lightbox. Bleiben sie leer, siehe
  [AENDERUNGEN_20261026.md, Abschnitt 9](AENDERUNGEN_20261026.md) —
  `shop-fotos` muss in `api/routes/storage.js` als erlaubter Ordner
  stehen und die API seither neu gestartet worden sein.
- Ein Doppelklick auf eine Zahlenzelle öffnet die Bearbeitung, `=5+5`
  rechnet wie in der Excel.
- Die Summenzeile am Ende entspricht dem Prüfbericht.

---

## Stand

| Liste | Einträge | Fotos | Ordner erzeugt |
|-------|---------:|------:|----------------|
| Kommission (Bestand / Rückgabe / Archiv) | 251 / 92 / 25 | 195 | 02.11.2026 |
| Besitz | 169 | 114 | 02.11.2026 |
| Bücher auf Kommission (2026 / Archiv) | 108 / 49 | – | 02.11.2026 |
| Bücher im Besitz | 235 | – | 02.11.2026 |

Die Bücher-Listen haben keine Fotospalte in der Excel — Fotos kommen
dort erst im Portal dazu. Mehr zu den zwei Listen:
[BUECHER_LISTEN.md](BUECHER_LISTEN.md)

Die Zahlen stammen aus den beiden Prüfberichten unter
`data/shop-import/`. Weichen sie von dem ab, was das Portal zeigt, ist
der jeweilige Ordner noch nicht eingespielt.

---

## Fotos am Handy nachtragen

`https://portal.kunstmeranoarte.org/foto.html`

Eine eigene, bewusst karge Seite neben der Hauptanwendung. **Drei
Schritte, mehr nicht:**

1. **Produkt auswählen** — ein Suchfeld, eine Liste, sonst nichts.
2. **Foto aufnehmen** — ein Hauptknopf; die Galerie ist ein Link
   darunter, kein gleichwertiger zweiter Weg.
3. **Ansehen und bestätigen** — das Bild groß, darunter „Hochladen"
   und „Verwerfen". Erst der Druck auf „Hochladen" schickt es weg.

Die erste Fassung hatte Filterchips, einen Trefferzähler, zwei
gleichwertige Knöpfe und lud sofort hoch, ohne das Bild zu zeigen.
Rückmeldung: *„ist leider nicht so angenehm"*.

- **Anmeldung** wie im Portal (Microsoft). Wer nicht angemeldet ist,
  landet auf der Anmeldeseite und kommt danach hierher zurück
  (`?weiter=foto.html`, feste Liste erlaubter Ziele in `js/auth.js`).
- **Beide Listen** in einer Ansicht, umschaltbar über Kommission /
  Besitz. Die Suche findet über Objekt, Künstler*in bzw. Hersteller*in
  und Blatt bzw. Standort; mehrere Wörter in beliebiger Reihenfolge.
- **Fotos** werden im Browser auf max. 1600 px verkleinert, bevor sie
  hochgeladen werden — aus 4 MB werden rund 300 KB. Mehrere Bilder auf
  einmal gehen.
- **Rechte:** Modul „Einnahmen" mit Schreibrecht. Wer nur lesen darf,
  sieht die Liste und bekommt einen Hinweis statt der Knöpfe.

Die Seite lädt `css/tokens.css` und `js/config.js` und sonst nichts —
nicht `app.js` (1,1 MB). Sie steht damit auch bei schlechtem Empfang.

**Zum Einrichten am Handy:** Seite aufrufen, anmelden, dann im Browser
„Zum Home-Bildschirm" — danach ist sie ein Icon wie eine App.

### Technisch

| Teil | Wo |
|------|-----|
| Seite | `public/foto.html` (alles in einer Datei) |
| Liste | `GET /api/v1/shop-listen/fotoliste` — schlanke Felder beider Listen |
| Upload | `POST /api/v1/shop-listen/fotos/:liste/:eintragId` (schon vorhanden) |
| Rückweg nach dem Anmelden | `Auth.zielSeite()` in `public/js/auth.js` |
| Tests | `api/test/foto-handy.test.js` |

`fotoliste` ist mit Absicht eine eigene Route: `GET /kommission` und
`GET /besitz` liefern jede Spalte samt Rechenregeln und
jsonb-Markierungen — rund das Zwanzigfache dessen, was die Seite
braucht.

---

## Kassabuch einspielen

`DATEV Exporte/Shop/KASSABUCH <jahr>.xlsm` ist das Tagesinkassobuch
(Registro dei corrispettivi): ein Blatt pro Monat, eine Zeile pro Tag,
Spalten nach Steuersatz getrennt. Es wandert nach `shop_tagesinkasso`.

Warum eine eigene Tabelle und nicht `shop_kassenabschluss`: jene gehört
zum alten Shop-Modul, das leer ist und dessen Schreibwege serverseitig
scheitern ([Durchsicht](SHOP_DURCHSICHT_20261027.md), Abschnitt 2).
Diese Tabelle hängt an nichts davon.

```bash
# 1. am eigenen Rechner
cd database/import
python3 import_kassabuch.py "../../DATEV Exporte/Shop/KASSABUCH 2026.xlsm"

# 2. Prüfbericht lesen: data/kassabuch/Pruefbericht_Kassabuch.md

# 3. auf den Server
scp -r "data\kassabuch" kunstmeran@2.28.22.217:~/kassabuch

# 4. dort einspielen (Migration 20261028_kassabuch muss durch sein)
cd /var/www/kunstmeran/app
sudo bash scripts/server/kassabuch-import.sh ~/kassabuch
```

Das Script prüft die SQL, zieht ein Backup, fragt nach, spielt ein und
zählt nach. Am Ende gibt es die Monatssummen aus — die müssen mit dem
Blatt „Zusammenfassung" der Excel übereinstimmen.

### Gegen eine echte Datenbank geprüft

Die vier Import-SQLs wurden vor der Übergabe gegen ein frisch
aufgesetztes PostgreSQL 16 mit den echten Migrationen laufen gelassen:
alle vier laufen durch, die Zeilenzahlen stimmen mit den Prüfberichten
überein. Ebenfalls getestet: ein im Portal nachgetragenes Foto wird nach
dem Neu-Einspielen wieder an seiner Zeile gefunden, und ein Foto an einer
Zeile, die es in der Excel nicht mehr gibt, landet in
`shop_fotos_verwaist` statt im Nichts.

### Was der Prüfbericht nachrechnet

Nicht nur die Zeilen zählen, sondern die Excel nachrechnen:

| Kontrolle | Rechnung |
|-----------|----------|
| Summe Tagesinkasso (M) | B + C + D + E + F + G + H + I + J |
| Kassa-Eingänge (Y) | Summe − POS-Inkasso + andere Eingänge |
| Kassastand (AC) | Vortag + Eingänge − Bankeinlage − Barzahlung |
| Monatssumme | Zeile 41 jedes Blatts |
| Jahresübersicht | Blatt „Zusammenfassung" |

Weicht der Kassastand an einem Tag ab, folgt die Rechnung danach wieder
der Excel — sonst meldet ein einziger Fehler alle Folgetage als falsch.

**Stand 28.10.2026:** 128 Tage vom 02.01. bis 12.08.2026, Saldovortrag
1.027,35 €, Jahresinkasso 22.241,00 €, **null Abweichungen**.
