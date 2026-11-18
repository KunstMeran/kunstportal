# Einnahmenplanung und Inventar (18.11.2026)

Gemeldet bzw. gewünscht:

1. Einnahme: statt „Name / Bezeichnung“ eine Auswahl (Sponsoring, Spende,
   Öffentlicher Beitrag, Crowdfunding, Anderes), eine eigene Bezeichnung
   nur noch bei „Anderes“. Dieselbe Liste im Typ-Filter, „Zuschuss
   Provinz / Gemeinde …“ entfällt.
2. Einnahme: zusätzlich wählbar Publikation, Investition oder
   Ordentlicher Beitrag.
3. Status: was der Filter anbietet, konnte man nicht eingeben.
4. Geber: einmal eingetragen, danach auswählbar.
5. Jahr in der Einnahmenplanung soll sich selbst aktualisieren.
6. Inventar – Kunstgüter: Kategorie, Zustand, Standort auf Deutsch statt
   „komisch englisch“.

**Mit Migration.** Reihenfolge auf dem Server:

```bash
cd /var/www/kunstmeran/app
git pull origin main
cd api
npm run migrate          # 20261118_einnahme-typ-beitragsart.sql
pm2 restart kunstmeran-api
```

Die Migration ändert die Tabelle (`ALTER TABLE`) und braucht deshalb die
Verbindung mit Eigentümerrechten, siehe
`scripts/server/README-migrationen.md` (`MIGRATE_DATABASE_URL`).

Erst migrieren, dann neu starten: Die neue API prüft Spaltennamen gegen
das Schema und weist `typ` / `beitragsart` sonst mit HTTP 400 ab. In den
Minuten zwischen `git pull` und Neustart läuft noch die alte API. Sie
kennt die beiden Felder nicht und lässt sie weg; eine in dieser Zeit
gespeicherte Einnahme hat danach den Typ „Anderes“ und ihren Namen als
Bezeichnung.

Das Frontend kommt über die neuen Cache-Versionen (`20261118a`,
`app.js` `20261118b`) von selbst in die Browser.

## Was vorher war

- **Typ-Filter:** Er filterte auf ein Feld, das es in der Tabelle
  `funding_sources` nicht gab. Die angebotenen Werte konnte man nirgends
  eingeben. Wer einen Typ wählte, sah eine leere Liste.
- **Status-Filter:** Er bot Bestätigt / Erwartet / Unsicher / Abgesagt
  an. Das Formular speichert Offen / Beantragt / Zugesagt / Eingegangen /
  Abgelehnt. Auch dieser Filter fand nie etwas. Im Formular stand
  zusätzlich an zwei Stellen der Schlüsselname statt des Texts
  („status.applied“, „status.received“), und „Zugesagt“ wurde als
  „Genehmigt“ angezeigt.
- **Jahr-Filter:** 2026, 2025 und 2024 standen fest im HTML. Eine
  Einnahme für 2027 ließ sich seit dem 26.10. anlegen, aber nicht
  ansehen.
- **Inventar:** In den Auswahlfeldern standen die Namen der
  Übersetzungsschlüssel („inventory.categoryTech“,
  „inventory.conditionGood“). `app.html` verweist auf diese Schlüssel,
  in den Sprachdateien gab es sie nie, und `I18n` schrieb bei einem
  fehlenden Schlüssel dessen Namen über den deutschen Text aus dem HTML.

## Entscheidungen (Rückfrage vom 18.11.2026)

| Frage | Entscheidung |
|---|---|
| Wann gibt es das Feld „Bezeichnung“? | Nur beim Typ „Anderes“, dort Pflicht |
| Bei welchen Einnahmen die Beitragsart? | Bei allen Typen, freiwillig |
| Welche Status gelten? | Die aus dem Formular, überall |

## 1 bis 3: Typ, Beitragsart, Status

### Datenbank

`database/migrations/20261118_einnahme-typ-beitragsart.sql`, zwei neue
Spalten auf `funding_sources`:

| Spalte | Werte | Vorgabe |
|---|---|---|
| `typ` | `sponsoring`, `spende`, `oeffentlicher_beitrag`, `crowdfunding`, `anderes` | `anderes`, Pflicht |
| `beitragsart` | `publikation`, `investition`, `ordentlich` | leer (keine Angabe) |

Beide mit `CHECK`. Die Migration ist wiederholbar.

**Bestehende Einnahmen** bekommen den Typ `anderes`. Ihr bisheriger Name
ist damit die Bezeichnung und bleibt unverändert. Es wird nichts
umbenannt und kein Typ aus dem Namen geraten. Wer eine alte Einnahme
einem der vier festen Typen zuordnen will, stellt sie im Formular um.

### Der gespeicherte Name

`funding_sources.name` bleibt Pflicht und wird weiter überall verwendet,
wo eine Einnahme ohne ihre übrigen Felder erscheint: als Abgabestelle bei
Rechnungen, auf der Projektseite, in der Liquiditätsplanung.

- Typ „Anderes“: Der Name ist die eingegebene Bezeichnung.
- Feste Typen: Der Name wird beim Speichern aus Typ, Geber und
  Beitragsart gebildet, zum Beispiel
  `Öffentlicher Beitrag – Autonome Provinz Bozen (Investition)`.
  So bleiben drei Beiträge desselben Gebers unterscheidbar, und der
  Vorjahresvergleich (gleicher Name) findet den richtigen.

Der Name ist immer deutsch, auch wenn die Oberfläche italienisch ist.
Sonst hieße dieselbe Einnahme je nach Bearbeiter anders.

### API: `api/routes/funding-sources.js`

- `FS_FELDER` um `typ` und `beitragsart` erweitert.
- `EINNAHME_TYPEN`, `EINNAHME_BEITRAGSARTEN`: die erlaubten Werte.
- `fsWertFehler(daten)`: Ein unbekannter Wert wird mit HTTP 400
  beantwortet und erreicht die Datenbank nicht.
- Leere Beitragsart = keine Angabe (`NULL`). Leerer Typ = nicht
  mitgeschickt (beim Anlegen gilt die Vorgabe, beim Ändern bleibt der
  bisherige Typ).
- Greift doch einmal der `CHECK` der Tabelle (23514), ist das ein 400
  und kein 500.

### Frontend

`public/app.html`, Popup „Neue Einnahme“:

- Neu: Auswahl **Typ** (Pflicht, anfangs „Bitte wählen…“).
- **Bezeichnung** erscheint nur beim Typ „Anderes“.
- Neu: Auswahl **Beitragsart** neben „Quelle / Geber“.
- Status mit eigenen Texten (`revenueStatus.*`).

`public/app.html`, Filter: Typ und Status bieten dieselben Werte an wie
das Formular.

`public/js/app.js`:

- `EINNAHME_TYPEN`, `EINNAHME_BEITRAGSARTEN`, `EINNAHME_STATUS`: Werte,
  deutscher Text, Übersetzungsschlüssel.
- `einnahmeName(typ, bezeichnung, geber, beitragsart)`: der gespeicherte
  Name.
- `einnahmeAnzeige(e)`: Spalte „Name / Quelle“ in der Liste. Oben der
  Typ (bei „Anderes“ die Bezeichnung), darunter Geber und Beitragsart.
- `einnahmeTypGeaendert()`: blendet „Bezeichnung“ ein und aus.
- `einnahmeText(liste, wert)`: Text in der Sprache der Oberfläche. Die
  Statusplakette in der Liste verwendet ihn jetzt auch.
- `saveEinnahme` meldet „Typ fehlt“ bzw. „Bezeichnung fehlt“, statt in
  einen Datenbankfehler zu laufen.
- CSV-Export: Spalten **Typ** und **Beitragsart** hinten angefügt, die
  bisherigen Spalten bleiben am alten Platz.

`public/js/data-adapter.js`: `einnahmeTypFelder(fs)` bildet `typ` auf
`type` ab. Fehlt der Typ (alte API, Migration noch nicht eingespielt),
gilt „Anderes“.

Die Typen stehen an vier Stellen: Migration, API, `app.js`, HTML. Der
Test prüft, dass alle vier dieselben Werte in derselben Reihenfolge
nennen.

## 4: Geber vorschlagen

Am Feld „Quelle / Geber“ hängt eine Vorschlagsliste (`datalist`) mit
allen Gebern, die es schon gibt, aus allen Jahren. Das Feld bleibt ein
Textfeld: Ein neuer Geber wird hingeschrieben und steht ab dem nächsten
Öffnen in der Liste.

- `einnahmeGeberListe(einnahmen)`: jeder Geber einmal, alphabetisch.
  Groß-/Kleinschreibung und Leerzeichen machen keinen zweiten Geber.
- `befuelleEinnahmeGeberVorschlaege()`: füllt die Liste beim Öffnen
  (neu und bearbeiten).

## 5: Jahr-Filter

`befuelleEinnahmenJahrFilter(auswahl)` baut die Liste bei jedem Laden
auf: vom kommenden Jahr zurück bis 2024, mindestens aber drei Jahre
zurück. Vorgewählt ist das laufende Jahr, eine getroffene Auswahl bleibt
stehen. Jedes Jahr, das das Formular anbietet, gibt es auch im Filter.

Nach dem Speichern stellt sich die Liste auf das Jahr der Einnahme. Wer
bei 2026 eine Einnahme für 2027 anlegt, sieht sie sofort.

## 6: Inventar und fehlende Übersetzungen

**Sprachdateien** (`de.js`, `it.js`, `en.js`): 17 Schlüssel nachgetragen,
14 unter `inventory` (Kategorie, Standort, Zustand, Inventar-Nr.,
Anschaffungsdatum), dazu `actions.select`, `actions.actions`,
`placeholders.autoAssigned`. Ansicht und Popup „Inventar“ haben damit in
allen drei Sprachen jeden Text.

**`public/js/i18n.js`:** Gibt es für einen Schlüssel in keiner Sprache
einen Text, bleibt jetzt der Text aus dem HTML stehen (Texte,
Platzhalter, Tooltips). Bisher stand dort der Schlüsselname. Das betraf
nicht nur das Inventar: `app.html` verwendete 247 Schlüssel ohne Text,
vor allem in Shop, Kursen, Anwesenheit, Mitgliedern und Kontakten.

`I18n.t()` für Aufrufe aus dem Code ist unverändert.

## Tests

| Datei | Tests |
|---|---|
| `api/test/einnahme-typ-beitragsart.test.js` | 45 |
| `api/test/einnahme-geber-vorschlag.test.js` | 9 |
| `api/test/einnahmen-jahrfilter.test.js` | 8 |
| `api/test/inventar-texte.test.js` | 4 |
| `api/test/uebersetzung-rueckfall.test.js` | 9 |

Gesamtlauf: 669 Tests, 665 bestanden, 0 fehlgeschlagen, 4 übersprungen
(dieselben vier wie vorher).

Dazu im Browser (Chrome, lokal mit Stellvertreter-Daten statt Server)
geprüft: Popup Inventar, Popup Einnahme deutsch und italienisch mit
Wechsel des Typs und Absenden, Einnahmenplanung mit Jahr-, Typ- und
Status-Filter, Bearbeiten.

Nicht geprüft: die Migration gegen eine echte Datenbank und das Portal
auf dem Server.

## Nicht geändert

- **224 Schlüssel ohne Übersetzung** bleiben (Shop 75, Platzhalter 43,
  Formulare 23, Kurse 20, Dialoge 14, Anwesenheit 13, Mitglieder 9,
  Kontakte 7, Länder 5, Budget 5, Projektdetail 4, Status 4, je 1 bei
  Aktionen und Meldungen). Sie zeigen jetzt den deutschen Text aus dem
  HTML, auch im italienischen und englischen Portal.
- Die Kacheln über der Liste („Zugesagt“, „Offen/Beantragt“, …) und der
  Titel des Popups stehen weiter fest auf Deutsch im Code.
- Der Hinweis „*empfohlen“ am Bestätigungsdokument hängt weiter an einem
  Status „bestaetigt“, den es nicht gibt. Der Dokument-Upload der
  Einnahme ist ohnehin noch nicht umgesetzt.
- Die Spaltenüberschrift „Name / Quelle“ in der Liste.

## Nebenbei behoben

Im CSV-Export stand die Spalte „Abgabestelle“ immer auf „Nein“: Sie las
`is_abgabestelle`, der Adapter liefert `isAbgabestelle`.
