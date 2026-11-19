# Kostentyp, Verknüpfen mit Teilbetrag, Preventivi (18.11.2026)

Gemeldet bzw. gewünscht:

1. „Bei den Strukturkosten bleibt der Kostentyp nicht.“
2. Projekte: mehr als 10 Bewegungen verknüpfen können.
3. Projekte: sehen, wie hoch der verknüpfte Betrag ist.
4. IST-Kosten: nur einen Teil einer Rechnung zuordnen; der Rest soll
   weiter als offen erscheinen (Beispiel: geplant „Tecnica Cuffie“
   300,00 €, Rechnung Huber Sophie 800,00 €).
5. Projektdetail: zu einer Sache beliebig viele Preventivi erfassen –
   Bezeichnung, Preis, Angebots-Anhang, Beschreibung.

Auf Rückfrage festgelegt: Die Preventivi hängen an der geplanten
Kostenposition. Je Position kann eines als das gewählte gekennzeichnet
werden; mit der Rechnung verknüpft wird weiterhin die Position.

**Mit zwei Migrationen.** Reihenfolge auf dem Server:

```bash
cd /var/www/kunstmeran/app
git pull origin main
cd api
npm run migrate          # 20261118b_kostentyp-an-der-buchung.sql
                         # 20261118c_preventivi.sql
                         # (und 20261118_einnahme-typ-beitragsart.sql,
                         #  falls der Stand von heute Vormittag noch
                         #  nicht eingespielt ist)
pm2 restart kunstmeran-api
```

Der Neustart ist nötig: Die API merkt sich je Prozess, welche Spalten es
gibt, und die neue Route `/api/v1/cost-preventivi` wird erst beim Start
eingehängt. `20261118c` legt eine Tabelle an und braucht die Verbindung
mit Eigentümerrechten (`MIGRATE_DATABASE_URL`, siehe
`scripts/server/README-migrationen.md`).

Ohne Migration `20261118c` funktioniert alles andere weiter; der Knopf
für die Preventivi zeigt dann 0 und das Speichern meldet einen Fehler.

---

## 1. Kostentyp bleibt nicht

### Ursache

Der Kostentyp stand an zwei Stellen:

| Eingabe | schrieb nach |
|---|---|
| Dropdown in der Bewegungsliste (Strukturkosten) | Buchung, `datev_bookings.kostentyp` |
| Massenzuweisung im Projektdetail, Zeilen mit PDF | Rechnung, `invoices.kostentyp` |

Angezeigt wurde bei jeder Zeile mit PDF aber nur der Wert der Rechnung
(`getRechnungenMitStatus` in `data-adapter.js` überschrieb den Wert der
Buchung mit `firstInvoice.kostentyp || ''`). Folge:

- In der Bewegungsliste gewählt oder entfernt → in der Buchung
  gespeichert → nach dem Neuladen stand wieder der Wert des PDFs da,
  oder nichts. Die Auswahl „blieb nicht“.
- Ein PDF hängt an allen Buchungszeilen derselben Rechnung. Eine auf
  mehrere Konten aufgeteilte Rechnung – bei den Strukturkosten der
  Normalfall – konnte nur einen Kostentyp haben.

### Umsetzung

Der Kostentyp steht an der Buchungszeile und nur dort.

- `public/js/data-adapter.js`, `getRechnungenMitStatus`: Der Wert der
  Rechnung wird nicht mehr übernommen.
- `public/js/app.js`, `applyMassKostentyp`: schreibt bei DATEV-Zeilen
  immer in die Buchung (`DataManager.setKostentyp`).
- `database/migrations/20261118b_kostentyp-an-der-buchung.sql`: zieht
  die Werte nach, die bisher nur an der Rechnung standen – sonst wären
  sie nach der Umstellung aus der Anzeige verschwunden. Nur Buchungen
  ohne eigenen Kostentyp werden gefüllt; die Rechnungen bleiben
  unverändert. Zugeordnet wird wie in der Anzeige: ausdrückliche
  Verknüpfung (`linked_booking_id`, `linked_invoice_id`), sonst
  Partita IVA und Belegnummer (ohne `/`). Die Migration meldet, wie
  viele Buchungen sie gefüllt hat, und ist wiederholbar.

`updateInvoiceKostentyp` gibt es im Adapter noch, wird aber nicht mehr
aufgerufen.

### Probelauf der Migration

Gegen eine PostgreSQL 16 mit nachgebauten Tabellen (Spalten laut
`database/migrations/001_All_tables_and_Columns.md`), elf Fälle:

| Buchung | Ausgangslage | Ergebnis |
|---|---|---|
| 1 | leer, PDF ausdrücklich verknüpft (5101) | 5101 |
| 2 | eigener Wert 2212, PDF sagt 5101 | 2212 bleibt |
| 3, 4 | aufgeteilte Rechnung `A/100`, PDF `A100` (2212) | beide 2212 |
| 5 | alte Verknüpfung über `linked_invoice_id` | 2111 |
| 6 | Buchung gelöscht | bleibt leer |
| 7 | Rechnung gelöscht | bleibt leer |
| 8 | zwei PDFs: eines über die Nummer, eines verknüpft | das verknüpfte (5103) |
| 9 | keine Rechnung | bleibt leer |
| 10 | ohne Partita IVA | bleibt leer |
| 11 | Kostentyp der Rechnung nur Leerzeichen | bleibt leer |

Zweiter Lauf: 0 Buchungen geändert.

Das war **nicht** die Datenbank des Kunsthauses und keine Kopie davon.
Wie viele Buchungen dort gefüllt werden, steht nach `npm run migrate`
in der Ausgabe („Kostentyp von der Rechnung an die Buchung
uebernommen: … Buchung(en).“).

---

## 2. Verknüpfen: Teilbetrag, Betrag sichtbar, keine Grenze von 10

### Vorher

- Eine Verknüpfung galt immer über die ganze Rechnung. 800 € Rechnung an
  eine geplante Position von 300 € gehängt: Die Rechnung war
  „verknüpft“ und verschwand aus der Liste der offenen.
- Die Spalte „Verknüpft“ im Projektdetail zeigte nur die Anzahl.
- Je Seite ließen sich höchstens 10 Positionen wählen.

Die Spalte `cost_links.amount` gab es schon; sie wurde nur nie
abgefragt und nie geprüft.

### Umsetzung

**Dialog „Kosten verknüpfen“** (`public/js/app.js`, Block ab
`// State für Cost Link Modal`; `public/app.html`):

- Nach der Auswahl steht je Paar aus geplanter Position und
  IST-Position ein Betragsfeld. Vorgeschlagen wird je geplanter
  Position höchstens, was ihr noch fehlt (Nachtrag 2, siehe unten).
- Unter jeder IST-Position steht, was nach der Eingabe offen bleibt
  („Rest offen: 500,00 €“, „ganz zugeordnet“ oder „zu viel
  zugeordnet“). Bei „zu viel“ ist der Knopf gesperrt.
- Paare mit Betrag 0 werden nicht angelegt.
- Eine IST-Position gilt erst als verknüpft, wenn ihr ganzer Betrag
  zugeordnet ist. Ist nur ein Teil zugeordnet, bleibt sie unter „Nur
  nicht verknüpfte“ stehen, mit der Marke „teilweise“ und den Beträgen
  „verknüpft: 300,00 € offen: 500,00 €“.
- Die Grenze von 10 je Seite ist weg.
- Gutschriften (negativer Betrag) werden mit negativem Betrag
  zugeordnet.
- Auch die **geplante** Position rechnet nach Betrag (Nachtrag, siehe
  unten): Sie gilt erst als verknüpft, wenn ihr geplanter Betrag durch
  zugeordnete IST-Kosten gedeckt ist.

**Projektdetail, Spalte „Verknüpft“** (`verknuepftAnzeige`):

| Zeile | Anzeige |
|---|---|
| IST, ganz zugeordnet | `1 · 800,00 €` |
| IST, nur ein Teil | `1 · 300,00 € von 800,00 €` (orange), Rest im Tooltip |
| geplant, gedeckt | `2 · 450,00 €` – Summe der zugeordneten IST-Kosten |
| geplant, erst ein Teil | `1 · 300,00 € von 450,00 €` (orange), was fehlt im Tooltip |
| geplant, über Plan | `1 · 340,00 €`, im Tooltip „über Plan: 40,00 €“ |

Im Popup mit den Verknüpfungen einer Zeile steht je Verknüpfung der
verknüpfte Betrag und im Kopf die Summe.

**API** (`api/routes/cost-links.js`):

- `POST /cost-links/bulk` prüft jetzt jede Anfrage in der Transaktion
  (`pruefeBetraege`): genau eine IST-Seite, Betrag vorhanden und nicht
  0, Vorzeichen wie die IST-Position, und die Summe je IST-Position
  nicht über ihrem offenen Rest. Die IST-Zeile wird dafür gesperrt
  (`FOR UPDATE`) – zwei Personen können denselben Rest nicht doppelt
  vergeben. Abgelehnt wird mit 400 und einer lesbaren Meldung, es wird
  dann nichts geschrieben.
- Gerechnet wird mit dem gültigen Betrag der Buchung
  (`COALESCE(betrag_effektiv, betrag)`), also mit dem von Hand
  korrigierten, wenn es einen gibt. Vorher stand im Dialog der
  DATEV-Betrag.
- Die Liste der Verknüpfungen liefert zusätzlich `datev_amount` und
  `datev_lieferant`.

Ältere Verknüpfungen ohne Betrag gelten wie bisher über den ganzen
Betrag der IST-Position.

Der Knopf „Verknüpfen“ im Projektdetail stand fest auf Deutsch in der
Seite; er ist jetzt übersetzt (it: „Collega“).

### Nachtrag: die geplante Seite rechnet auch nach Betrag

Im ersten Stand galt eine geplante Position als verknüpft, sobald
irgendeine Rechnung an ihr hing – auch wenn erst ein Teil ihres Betrags
gedeckt war. Auf Rückfrage gewünscht: auch hier nach Betrag.

- `markLinkedItems` rechnet je geplanter Position `verknuepftBetrag`
  (Summe der zugeordneten IST-Kosten), `offenBetrag`, `isTeilweise`,
  `isLinked` (gedeckt) und `ueberPlan`.
- Liste links im Dialog: eine teilweise gedeckte Position trägt die
  Marke „teilweise“ und „gedeckt: 300,00 € offen: 150,00 €“ und bleibt
  unter „Nur nicht verknüpfte“ stehen. Ist sie gedeckt, steht „gedeckt:
  …“ und, wenn mehr zugeordnet ist als geplant, „über Plan: …“.
- Filter „Nur verknüpfte“ zeigt auch die teilweise gedeckten.
- In der Zuordnung steht bei einer teilweise gedeckten Position, was
  ihr noch fehlt: „Lichttechnik (450,00 €, offen: 150,00 €)“.
- Spalte „Verknüpft“ im Projektdetail: siehe Tabelle oben.

Der geplante Betrag ist **keine Obergrenze**. Was eine Sache am Ende
kostet, darf über dem Plan liegen; die API prüft deshalb weiterhin nur
die IST-Seite. Eine alte Verknüpfung ohne Betrag zählt bei der geplanten
Position mit dem Betrag der Rechnung.

Keine Migration, keine Änderung an der API.

### Nachtrag 2: der Vorschlag im Betragsfeld

Im ersten Stand bekam eine einzelne geplante Position den ganzen
offenen Rest der Rechnung vorgeschlagen, bei mehreren ging der Rest an
die letzte. Im gemeldeten Beispiel (geplant 300, Rechnung 800) standen
800 im Feld, die 300 musste man eintragen. Auf Rückfrage geändert
(`costLinkVorschlag`):

Jede geplante Position bekommt höchstens, was ihr noch fehlt. Was dann
von der Rechnung übrig ist, bleibt offen.

| gewählt | Vorschlag |
|---|---|
| Rechnung 800, geplant 300 | 300, Rest offen 500 |
| Rechnung 800, geplant 300 und 500 | 300 und 500 |
| Rechnung 800, geplant 300 und 400 | 300 und 400, Rest offen 100 |
| Rechnungen 800 und 44,93, geplant 500 | 500 und 0 – die zweite bleibt offen |
| Rechnung 250, geplant 450 (davon 300 gedeckt) | 150, Rest offen 100 |

Zwei Ausnahmen:

- Fehlt **keiner** der gewählten geplanten Positionen mehr etwas (alle
  gedeckt oder ohne Betrag), geht der ganze offene Rest jeder Rechnung
  an die letzte. Wer eine gedeckte Position wählt, will ihr Mehrkosten
  zuordnen; ein Vorschlag von 0 wäre nur ein leeres Feld.
- Eine Gutschrift geht wie bisher ganz an die letzte geplante Position.

Der Vorschlag bleibt ein Vorschlag: Das Feld lässt sich überschreiben,
auch über den geplanten Betrag hinaus (340 für eine Position von 300).
Der Hinweistext über den Feldern ist angepasst (de/it/en).

### Nachtrag 3: der Dialog ist ganz übersetzt

Überschrift, Einleitung, Suche, Filter, die Überschriften der beiden
Listen und „Schließen“ standen fest auf Deutsch in `app.html`, ebenso
im Code die Hinweise bei leeren Listen, das Popup mit den
Verknüpfungen einer Zeile und die Rückfrage vor dem Löschen. Auf
Italienisch stand der Dialog halb deutsch da.

- `public/app.html`: alle Texte des Dialogs hängen an `data-i18n`; die
  Überschriften der Listen stehen in einem eigenen `span`, damit die
  Übersetzung den Zähler daneben nicht überschreibt. Auch der
  Spaltentitel „Verknüpft“ im Projektdetail ist übersetzt.
- `public/js/app.js`: Leermeldungen, Fehlertitel, Popup
  (`showCostLinkDetails`) und Rückfrage (`deleteCostLinkById`) nehmen
  ihre Texte aus den Übersetzungen.
- In der Rückfrage stand ein Ketten-Emoji, im Popup ein Papierkorb-Emoji
  als Rückfall. Beides ist weg; die Rückfrage zeigt das Symbol der
  Spalte „Verknüpft“.
- 20 neue Texte im Abschnitt `costLinks` (de/it/en).

Die Bezeichnungen aus den Daten (Beschreibung, Kategorie, Lieferant)
bleiben, wie sie erfasst sind.

### Nachtrag 5 (19.11.2026): beide Seiten sichtbar

Gewünscht: „dass man beim Verknüpfen sowohl von den IST als auch von
den Soll nur einen Teil nehmen kann.“

Gerechnet wurde das schon: Der Betrag einer Verknüpfung wird von der
Rechnung genommen **und** auf die geplante Position angerechnet. 300
von einer Rechnung über 800 an eine geplante Position über 450 heißt:
bei der Rechnung bleiben 500 offen, der Position fehlen noch 150. Im
Dialog war aber nur die Seite der Rechnung zu sehen („Rest offen“); ein
einzelnes Feld ohne Beschriftung sah aus, als ginge es nur um sie.

Jetzt (`updateCostLinkPreview`, `aktualisiereCostLinkReste`, neu
`costLinkPlanDanach`):

- Spaltenköpfe über den Feldern: **Geplante Position | Von der
  Rechnung | Geplant danach**.
- Rechts neben jedem Feld, beim Tippen aktualisiert: was die geplante
  Position nach dieser Zuordnung gedeckt hat und was ihr noch fehlt –
  oder „ganz gedeckt“ bzw. „über Plan“. Schon bestehende
  Verknüpfungen zählen mit; steht eine Position bei mehreren
  Rechnungen, zeigen alle Zeilen den gemeinsamen Stand.
- Der Hinweis sagt, dass von beiden Seiten nur ein Teil genommen
  werden kann.
- Neue Texte (de/it/en): `costLinks.colPlanned`, `colFromInvoice`,
  `colPlanAfter`, `fullyCovered`; `costLinks.hint` neu formuliert.

Unterschiedliche Beträge je Seite (z. B. 300 von der Rechnung, aber nur
250 auf die Position angerechnet) gibt es bewusst nicht: Eine
Verknüpfung ist ein Betrag, der von der einen Seite auf die andere geht.

Test: `api/test/kosten-verknuepfen-beide-seiten.test.js` (9 Tests, vor
der Änderung alle rot). Version `20261119a` mit Eintrag in „Was ist
neu“. Keine Migration, kein Neustart der API.

### Was sich dadurch im Alltag ändert

Eine Rechnung kann nicht mehr **in voller Höhe** an zwei geplante
Positionen gehängt werden – ihr Betrag wird aufgeteilt. Das ist die
Folge von Wunsch 4: Nur so lässt sich sagen, was von einer Rechnung noch
offen ist.

---

## 3. Preventivi

### Bedienung

In der Bewegungstabelle des Projekts hat jede **geplante** Position
einen Knopf mit Dokument-Symbol und der Anzahl ihrer Preventivi. Er ist
grün, sobald eines gewählt ist. Der Knopf öffnet ein Popup:

- oben: geplanter Betrag der Position, Anzahl, das günstigste, das
  gewählte;
- Liste der Preventivi mit Betrag, Beschreibung, Anhang;
- unten das Formular für ein weiteres: Bezeichnung / Anbieter (Pflicht),
  Betrag (Pflicht), Beschreibung, Anhang (PDF oder Bild).

„Wählen“ kennzeichnet ein Preventivo als das gewählte. Sein Betrag wird
der geplante Betrag der Position; Summen und Budget des Projekts rechnen
sofort damit. Ändert sich später der Preis des gewählten, zieht der
geplante Betrag mit. „Wahl aufheben“ lässt den Betrag stehen.

„Sache 2“ ist die nächste geplante Position: neue geplante Kosten
anlegen, dort wieder beliebig viele Preventivi.

Mit der Rechnung verknüpft wird die Position über „Verknüpfen“, siehe
Abschnitt 2.

### Umsetzung

- `database/migrations/20261118c_preventivi.sql`: Tabelle
  `cost_preventivi` (`cost_id` → `costs`, `bezeichnung`, `betrag`,
  `beschreibung`, `file_path`, `gewaehlt`, die üblichen Spalten für
  Bearbeiter und Papierkorb). Ein eindeutiger Teilindex lässt je
  Position höchstens ein gewähltes zu – die Datenbank erzwingt das,
  nicht nur die Oberfläche.
- `api/routes/cost-preventivi.js`, eingehängt in `api/server.js` unter
  `/api/v1/cost-preventivi`:

  | Route | Recht (Modul `projekte`) |
  |---|---|
  | `GET /project/:projectId` | lesen |
  | `GET /cost/:costId` | lesen |
  | `POST /cost/:costId` | schreiben |
  | `PUT /:id` | schreiben |
  | `PUT /:id/gewaehlt` | schreiben |
  | `DELETE /:id` | löschen (Papierkorb-Logik: `deleted_at`) |

  Jede Route prüft, ob das Projekt der Position für die angemeldete
  Person sichtbar ist (`projektZeileSichtbarSql`), sonst 404. Wählen
  läuft in einer Transaktion: Position sperren, bisherige Wahl aufheben,
  neue setzen, Betrag der Position schreiben. Der Betrag der Position
  wird nur geändert, solange sie geplant ist (`cost_type =
  'Provisorisch'`) – bei einer schon in IST-Kosten umgewandelten bleibt
  er.
  Der Anhang muss eine Datei direkt im Ordner `costs/` sein; andere
  Pfade werden abgelehnt.
- `public/js/api-client.js`: sechs Aufrufe (`getPreventiviForProject`,
  `getPreventivi`, `createPreventivo`, `updatePreventivo`,
  `setPreventivoGewaehlt`, `deletePreventivo`).
- `public/js/app.js`, Block `PREVENTIVI`; `public/app.html`,
  `#preventivi-modal`. Der Anhang wird nach dem Speichern als
  `costs/preventivo-<id>.<endung>` hochgeladen (derselbe Ablageort wie
  die Belege der Kosten). Scheitert der Upload, bleibt das Preventivo
  gespeichert und die Meldung sagt es.
- Texte in `de.js`, `it.js`, `en.js`: Abschnitte `costLinks` und
  `preventivi`.

### Nachtrag 4: Preventivi direkt im Popup „Kosten erfassen“

Gemeldet mit einem Bild des Popups: „Hier kann man noch immer nicht
mehrere Angebote eintragen.“ Die Preventivi gab es nur hinter dem Knopf
in der Zeile – also erst, nachdem die geplante Position gespeichert war.
Gesucht wurden sie aber dort, wo man geplante Kosten anlegt: Im Reiter
„Geplant“ heißt es „Angebotsbetrag“, „Angebotsnummer“, „Angebot (PDF)“ –
das Formular kannte genau ein Angebot.

**Bedienung.** Der Reiter „Geplant“ (beim Erfassen und beim Bearbeiten)
hat nach der Beschreibung einen Abschnitt „Preventivi“:

- „Preventivo hinzufügen“ hängt eine Zeile an: Bezeichnung / Anbieter,
  Betrag, Beschreibung, Anhang. Beliebig viele.
- „Wählen“ markiert eine Zeile als die gewählte (höchstens eine) und
  schreibt ihren Betrag in das Feld „Angebotsbetrag“. Ändert sich der
  Betrag der gewählten Zeile, zieht das Feld mit. Ein zweiter Klick hebt
  die Wahl auf.
- Das Papierkorb-Symbol entfernt eine Zeile.
- Gespeichert wird alles mit „Speichern“. „Abbrechen“ verwirft, was im
  Abschnitt geändert wurde – auch ein Entfernen.
- Eine angefangene Zeile ohne Bezeichnung oder Betrag hält das Speichern
  an („Preventivo 4: Bezeichnung und Betrag angeben“); eine ganz leere
  Zeile wird ignoriert.

Der Knopf in der Zeile der Bewegungstabelle und sein Popup bleiben – für
den schnellen Blick, ohne das Formular zu öffnen.

**Umsetzung.**

- `public/app.html`: Abschnitt `#cost-preventivi-group` im Formular
  `#cost-form`, sichtbar nur im Reiter „Geplant“ (`setCostMode`).
- `public/js/app.js`, Block `PREVENTIVI IM POPUP "KOSTEN ERFASSEN"`:
  Die Zeilen leben bis zum Speichern nur im Formular
  (`kostenFormPreventivi`). `saveCost` prüft sie, **bevor** etwas
  gespeichert wird (`kostenFormPreventiviFehler`), speichert die
  Position und danach die Zeilen (`kostenFormPreventiviSpeichern`):
  entfernte löschen, neue anlegen, geänderte ändern (nur die geänderten
  Felder), Anhänge hochladen, zuletzt die Wahl. Scheitert eine Zeile,
  laufen die anderen weiter, und die Meldung nennt, was fehlt.
- Der Upload des Anhangs steht jetzt einmal in
  `ladePreventivoAnhangHoch` und wird vom Popup der Zeile und vom
  Formular benutzt.
- **API** (`api/routes/cost-preventivi.js`): `PUT /:id/gewaehlt` und
  `PUT /:id` nehmen `betrag_uebernehmen: false` an. Dann bleibt der
  Betrag der Position, wie er ist. Das Formular schickt das immer mit:
  Es speichert den Betrag der Position selbst, mit seiner
  MwSt-Behandlung – bei „Netto“ ist das der Betrag des Angebots plus
  MwSt, und ein Überschreiben mit dem Betrag des Preventivo machte
  daraus wieder den Nettobetrag. Ohne die Angabe verhält sich die API
  wie bisher (Popup der Zeile).
- Die Symbole der App sind weiß gezeichnet, für ausgefüllte Knöpfe. In
  den Umriss-Knöpfen des Abschnitts wären sie unsichtbar; eine Regel in
  `app.html` macht sie dort dunkel.
- Sechs neue Texte im Abschnitt `preventivi` (de/it/en).

**Einspielen:** `git pull`, dann `pm2 restart kunstmeran-api` (wegen der
API). Keine Migration. Läuft noch die alte API, ignoriert sie die neue
Angabe: Bei „Brutto inkl. MwSt“ ist das Ergebnis dasselbe, bei einer
Netto-Behandlung stünde nach dem Speichern der Nettobetrag des gewählten
Preventivo in der Position.

---

## Tests

Neu:

| Datei | Tests | prüft |
|---|---|---|
| `api/test/kostentyp-an-der-buchung.test.js` | 12 | Anzeige und Schreiben nur noch über die Buchung, Text der Migration |
| `api/test/kosten-verknuepfen-teilbetrag.test.js` | 61 | offener Rest, Prüfung in `POST /bulk`, Dialog (u. a. 300 von 800), geplante Seite nach Betrag, Vorschlag, Spalte „Verknüpft“, kein fest deutscher Text und kein Emoji im Dialog, Texte |
| `api/test/preventivi.test.js` | 39 | Migration, Rechte und Eingabeprüfung der API, Wählen/Ändern/Löschen, Popup, Anhang, Texte |
| `api/test/preventivi-im-kostenformular.test.js` | 37 | Abschnitt im Reiter „Geplant“, beliebig viele Zeilen, Wählen und Angebotsbetrag, Prüfung vor dem Speichern, Speichern neu und beim Bearbeiten (nur Geändertes), Entfernen erst mit „Speichern“, Fehler einzelner Zeilen, `betrag_uebernehmen` in der API, Texte |

Angepasst: `api/test/kostentyp-filter.test.js` (erwartete noch das
Schreiben in die Rechnung).

Zusätzlich, nicht Teil von `npm test`:

- **Echte Routen gegen PostgreSQL 16** (nachgebaute Tabellen, siehe
  oben): 36 Prüfungen, alle bestanden (33 im ersten Stand, 3 für
  `betrag_uebernehmen` aus Nachtrag 4). Preventivi: anlegen, wählen,
  umwählen, Preis ändern, Wahl aufheben, löschen, Eingabefehler,
  kaputte Ids, IST-Position, zwei gewählte unmöglich, nicht sichtbares
  Projekt. Verknüpfen: 300 von 800, 600 auf den Rest von 500
  abgewiesen, restliche 500, korrigierte Buchung, Gutschrift, zwei
  Verknüpfungen in einer Anfrage über dem Betrag. Einnahmen: Typ und
  Beitragsart (Stand von heute Vormittag).
- **Im Browser** (Chrome, die echte `app.html`, `app.js`, `style.css`,
  Server durch Stellvertreter ersetzt), Deutsch und Italienisch:
  Verknüpfen-Dialog mit Teilbetrag, zu viel, Speichern, Rest bleibt
  offen, 12 Positionen je Seite; Preventivi-Popup leer, mit drei
  Einträgen, gewählt, bearbeiten; Bewegungstabelle mit Spalte
  „Verknüpft“ und Preventivi-Knopf. Dabei aufgefallen und behoben: Die
  Tabelle im Popup war breiter als das Popup, und „Wählen“ stand in
  Grün auf Schwarz. Für den Nachtrag: geplante Positionen offen,
  teilweise gedeckt, gedeckt und über Plan in allen drei Filtern. Für
  Nachtrag 2 und 3, zusätzlich auf Englisch: der gemeldete Fall
  (Vorschlag 300, Rest offen 500, ohne Eingabe gespeichert), alle
  sichtbaren Texte des Dialogs, leere Listen, Popup der Verknüpfungen,
  Rückfrage vor dem Löschen, Spaltentitel und Knopf im Projektdetail.
  Für Nachtrag 4 (Deutsch und Italienisch): im Popup „Kosten erfassen“
  drei Preventivi getippt, eines mit Anhang, eines gewählt (Betrag und
  Netto/MwSt/Gesamt ziehen mit), halb ausgefüllte Zeile hält das
  Speichern an, echtes Absenden; beim Bearbeiten Preis geändert, anderes
  gewählt, eines entfernt. Dabei aufgefallen und behoben: Die Symbole
  in den Umriss-Knöpfen waren weiß auf weiß.

Nicht geprüft: der Upload des Anhangs gegen den echten Speicher und die
Anzeige eines hochgeladenen PDFs – beides läuft über `StorageService`
und `previewPdfFromStorage`, die es schon gab.

## Nicht geändert

- Im Projektdetail stehen außerhalb des Verknüpfen-Dialogs noch feste
  deutsche Texte, z. B. der Spaltentitel „Bearbeiter“ und die
  Summenzeilen der Bewegungstabelle.
- `invoices.kostentyp` bleibt als Spalte bestehen und wird nicht
  geleert.
- Außerhalb des Verknüpfen-Dialogs gibt es noch acht Aufrufe von
  `showToast` mit vertauschten Angaben (Text und Art); die Meldungen
  erscheinen dort ohne Farbe.
- In `api/routes/cost-links.js` steht `DELETE /:id` vor `/bulk`; ein
  `DELETE /bulk` gibt es nicht, es stört also nichts.
- „Kosten bearbeiten“ speichert einen geänderten Projektbezug nicht
  (`updateCost` schickt kein `project_id`).
