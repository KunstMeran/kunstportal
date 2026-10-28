# Änderungen aus der Besprechung mit Barbara, 26./27.10.2026

Sechs Punkte aus dem Gespräch, dazu fünf Nachträge vom 27.10.2026 — je
ein Commit. Diese Datei sagt, **was zu tun ist, um sie in Betrieb zu
nehmen** und **was danach zu prüfen ist**.

| # | Punkt | Commit | Migration | Frontend |
|---|-------|--------|-----------|----------|
| 1 | Rechnungsbetrag von Hand korrigieren | `195e60d` | `20261026h` | ja |
| 2 | Rechnungsnummer bearbeiten trifft die richtige Zeile | `563711c` | – | ja |
| 3 | Bezahlt-Status und Zahldatum änderbar | `c1b9761` | `20261026i` | ja |
| 4 | Lieferant als Privatperson anlegbar | `434305b` | `20261026j` | ja |
| 5 | Einnahmeplanung sagt, warum nicht gespeichert wurde | `8672e12` | – | ja |
| 6 | Strukturkosten im Reporting sichtbar | `51f38b9` | – | ja |

Nachträge vom 27.10.2026:

| # | Punkt | Commit | Migration | Frontend |
|---|-------|--------|-----------|----------|
| 7 | Lieferanten-Zelle trifft die richtige Zeile | `6199a23` | – | ja |
| 8 | Detailmaske: Projekt zuweisen kommt an | `d5214e6` | – | ja |
| 9 | Kostenkategorien aus der Excel (alle außer 5xxx) | `c8c88de` | `20261027` | ja |
| 10 | Projektart Ausstellung / intern | `528ca04` | – | ja |
| 11 | Synchronisation: Konten und Zeitraum wählbar | `3d59045` | – | ja |
| 12 | Interne Projekte ziehen Buchungen über Bilanzkonten | `9fce7ad` | `20261027b` | ja |
| 13 | Kostentypen passen zur Art des Projekts | `0727f02` | – | ja |
| 14 | Modul heißt „Bewegungen" statt „Rechnungen" | `c2d9aa3` | – | ja |
| 15 | DATEV-Kostenstelle hat Vorrang | `051429b` | `20261027c` | ja |
| 16 | Projektkosten ohne Kostenstelle, Kostentyp in der Liste | `b89af10` | – | ja |

Die Begründung steht jeweils in der Commit-Nachricht, nicht hier —
dort steht sie beim Code und veraltet nicht getrennt von ihm.

---

## Deployment

Reihenfolge ist wichtig: **Migration vor Neustart, Neustart vor
Frontend-Nutzung.** Grund steht unten.

```bash
cd /var/www/kunstmeran/app && git pull
cd api
npm test                          # muss durchlaufen: 390 Tests, 3 übersprungen
../scripts/server/backup.sh       # oder der Cron-Stand von heute Nacht
npm run migrate:status            # h, i, j, 20261027, 20261027b und 20261027c müssen als "offen" stehen
npm run migrate
pm2 restart kunstmeran-api
```

Migration `h`, `j`, `20261027` und `20261027c` brauchen `ALTER TABLE`,
`i` zusätzlich `DROP COLUMN`, `20261027b` ein `CREATE TABLE` — das darf
nur der Eigentümer der Tabelle. Wenn der Runner mit
`must be owner of table` abbricht, den Weg mit eigener Verbindung
nehmen, siehe `scripts/server/README-migrationen.md`.

**Warum der Neustart nicht optional ist:** `api/middleware/spalten.js`
cacht die Spalten jeder Tabelle pro Prozess. Ohne Neustart kennt die
API `betrag_korrigiert`, `typ`, `gruppe` und `projekt_quelle` nicht
und antwortet auf jeden Schreibversuch mit `400 Unbekannte Spalte`. Umgekehrt: läuft die API
mit neuem Code gegen die alte Datenbank, scheitert das Speichern des
korrigierten Betrags.

**Frontend:** Versionsparameter steht auf `20261027j`
(`public/app.html`). Ohne das Hochzählen holen Browser die alte
Fassung aus dem Cache — die schreibt noch `bezahlt_am`, eine Spalte,
die Migration `i` entfernt.

### Reihenfolge innerhalb der Migrationen

`h`, `i`, `j`, `20261027`, `20261027b` und `20261027c` sind voneinander
unabhängig und mehrfach einspielbar. Alle sechs wurden zweimal
hintereinander gegen eine PostgreSQL-16-Instanz mit nachgebautem Schema
durchgespielt.

`20261027b` legt eine neue Tabelle an (`project_konten`) und vergibt
die Rechte dafür ausdrücklich — ohne das ist sie für die Anwendung
unsichtbar und der Fehler zeigt sich erst, wenn jemand die Funktion
benutzt.

`20261027` legt 49 Kostenstellen an und überschreibt nichts
(`ON CONFLICT DO NOTHING`) — ein von Hand geänderter Name bleibt also
stehen. Beim Einspielen meldet sie, wie viele Kostentypen es danach
gibt und wie sie sich auf die Gruppen verteilen.

`i` entfernt drei Spalten (`kontrolliert_am`, `kontrolliert_von`,
`bezahlt_am`). Sie zieht vorhandene Werte vorher nach
`kontrolled_at`/`kontrolled_by`/`paid_at` um und meldet als WARNING,
wenn in beiden Spalten verschiedene Datumswerte standen — in diesem
Fall gilt der Wert aus `kontrolled_at`/`paid_at`. **Diese WARNINGs beim
Einspielen mitlesen**, sie sind die einzige Stelle, an der diese
Migration eine Information verwirft.

---

## Danach prüfen

Mit Barbara, in dieser Reihenfolge — die Punkte bauen aufeinander auf:

1. **Betrag korrigieren.** In der Rechnungsliste auf einen
   Netto-Betrag klicken, `43,78` eintippen, Enter. Der Betrag steht mit
   Stern da, der Tooltip nennt den Wert aus DATEV. Feld leeren setzt
   zurück. Gegenprobe: denselben DATEV-Export nochmal importieren —
   die korrigierte Zeile muss als "bereits vorhanden" übersprungen
   werden, nicht doppelt hereinkommen.
2. **Rechnungsnummer.** Eine Rechnung mit mehreren Konten-Zeilen
   suchen, in der *unteren* Zeile auf den Stift klicken. Das
   Eingabefeld muss in dieser Zeile aufgehen, nicht in der ersten. Nach
   dem Speichern meldet es, wie viele Buchungen umbenannt wurden.
3. **Bezahlt zurücknehmen.** Eine bezahlte Rechnung anklicken: es
   kommt eine Rückfrage, danach steht sie auf "kontrolliert" und das
   Zahldatum ist weg. Dann in der Detailmaske ein Zahldatum von Hand
   setzen, Seite neu laden — das Datum muss noch da sein. Genau das
   ging vorher nicht.
4. **Privatperson.** Neuer Lieferant → Art "Privatperson", Steuernummer
   eintragen. Danach eine Rechnung von Hand mit diesem Lieferanten
   erfassen.
5. **Einnahmeplanung.** Eine Einnahme mit einem Code anlegen, den es im
   Jahr schon gibt: die Meldung nennt den Code und den Namen des
   Eintrags, der ihn hat. Und: 2027 muss im Jahr-Dropdown stehen.
6. **Reporting.** Projektübersicht: unter dem Vergleich steht der Block
   "Nicht im Projektvergleich" mit den Strukturkosten. In der Spalte
   DATEV-ID steht bei jedem Projekt eine Nummer oder "keine" — bei
   "keine" bleiben die IST-Kosten zwangsläufig 0, dann fehlt dem
   Projekt die DATEV-Nummer.

### Nachträge vom 27.10.2026

7. **Lieferant in der Rechnungsliste.** Eine Rechnung mit mehreren
   Konten-Zeilen: in der *unteren* Zeile auf den Stift klicken, tippen,
   einen Lieferanten auswählen. Das Feld muss in dieser Zeile aufgehen,
   die Auswahl muss diese Rechnung treffen, und das Dropdown muss sich
   danach schließen.
8. **Projekt in der Detailmaske.** Rechnung öffnen, Projekt wählen,
   Seite neu laden — die Zuweisung muss bleiben. Das ging vorher nie.
9. **Kostenkategorien.** Im Filter „Kostentyp/Konto" stehen jetzt
   Gruppen (1000 Personal, 2200 Betriebsspesen …) mit Nummer und Namen.
   Unter Konfiguration → Kostentypen eine neue Kategorie anlegen, mit
   Gruppe; ein schon vergebener Code wird vorher abgefangen.
10. **Projektart.** Ein Projekt auf „Intern" stellen: in der
    Projektliste steht „Intern" unter dem Namen, im Reporting steht es
    im eigenen Abschnitt mit Zwischensumme.
13. **Kostentypen.** Eine Bewegung in einer Ausstellung öffnen: zur
    Auswahl stehen nur die 5xxx. Eine Bewegung in einem internen
    Projekt: nur die davor, plus 6000 Investitionen. Ohne Projekt
    steht die ganze Liste da.
14. **Bewegungen.** Der Menüpunkt und der Seitentitel heißen jetzt so,
    ebenso die Massenaktionen. Papierkorb und Shop sprechen weiter von
    Rechnungen — dort sind Rechnungen gemeint.
15. **DATEV-Kostenstelle.** Eine Datei zweimal importieren, beim
    zweiten Mal mit gefüllter Spalte „Centro di costo": die Buchung
    wird nicht doppelt angelegt, aber die Kostenstelle wird
    nachgetragen. Eine von Hand zugewiesene Bewegung bleibt, und die
    Importmeldung sagt, wie viele übergangen wurden.
16. **Kosten eines internen Projekts.** Das Projekt „Strukturkosten"
    öffnen: die zugewiesenen Bewegungen stehen jetzt als IST-Kosten
    da — vorher 0, obwohl die Zuweisungen in der Liste zu sehen
    waren. Dasselbe im Dashboard, in der Projektliste, im CSV-Export
    und im Forecast. Und: in der Bewegungsliste ist der Kostentyp
    direkt wählbar, bei einer Ausstellung nur die 5xxx, bei einem
    internen Projekt alle.
12. **Interne Projekte und ihre Konten.** Ein internes Projekt
    öffnen: DATEV-ID und Verantwortlichkeiten sind weg, dafür stehen
    die Bilanzkonten da. Ein Konto hinzufügen (z. B. `22%` für alle
    Betriebsspesen), speichern, „Buchungen jetzt zuordnen" — die
    Meldung nennt, wie viele zugeordnet wurden und wie viele schon zu
    einem anderen Projekt gehören. Danach stehen die Kosten in der
    Projektübersicht; vorher waren sie bei einem Projekt ohne
    DATEV-ID nie zu sehen. Gegenprobe: nochmal zuordnen ergibt 0.
11. **Synchronisation.** DATEV-Datei wählen → „Datei prüfen". Es
    kommt eine Tabelle je Konto mit Anzahl, Summe und „davon neu",
    Zeitraum von/bis vorbelegt. Ein Konto abwählen, importieren — die
    abgewählten Zeilen stehen danach mit Grund in der Liste der
    übersprungenen Zeilen. Gegenprobe: „Alles importieren" verhält
    sich wie vorher.

---

## Nachträge vom 27./28.10.2026

Nach dem ersten Deployment-Plan dazugekommen — dieselbe Reihenfolge
gilt: **Migration vor Neustart.**

| # | Punkt | Commit | Migration | Frontend |
|---|-------|--------|-----------|----------|
| 17 | Projekt-Filter in Bewegungen zeigt auch interne Projekte | `ae594a0` | – | ja |
| 18 | Einnahmen zählen nicht mehr als IST-Kosten | `8e8dc06` | – | ja |
| 19 | Interne Projekte: Kontenbereiche von–bis | `19b1539` | `20261027d` | ja |
| 20 | Projekt zeigt seine Finanzierung aus der Einnahmenplanung | `a8c4644` | – | ja |
| 21 | Konten ankreuzen, alte Zuordnungen lösen | `b3bfa4e` | – | ja |
| 22 | Mitarbeiter umbenennen | `ff561a1` | `20261028b` | ja |
| 23 | Fehlende Spalte macht keine leere Liste mehr | `0ddc22d` | – | – |

### Was dabei zu prüfen ist

17. **Bewegungen → Filter „Projekt"**: Die Liste führt zwei Gruppen,
    *Ausstellungen* und *Interne Projekte*. Ein internes Projekt
    wählen — die Liste zeigt dessen Buchungen, auch wenn das Projekt
    keine DATEV-Kostenstelle hat.
18. **Projekt mit einer Förderung**, z. B. die 36.100 € der
    Aut.Prov.Bozen: Die Buchung steht nicht mehr in der Kostenliste
    und nicht mehr im IST, sondern unter *Gebuchte Einnahmen (DATEV)*
    in der Einnahmen-Tabelle. Gegenprobe: Die IST-Summe ist um genau
    diesen Betrag kleiner als vorher.
19. **Internes Projekt → Bilanzkonten**: „Bereich von 600000 bis
    679999" eintragen, speichern, wieder öffnen — der Bereich steht
    als eigener Eintrag da. Zuordnen laufen lassen und stichprobenweise
    prüfen, dass 6800er Konten *nicht* mitgekommen sind.
20. **Projekt mit zugeordneter Einnahme**: In der Budget-Übersicht
    steht *Finanzierung* mit geplant/zugesagt, davon gebucht, Deckung
    und der Aufschlüsselung nach Geldgeber. Ein abgelehnter Antrag
    darf nirgends mitzählen. Knopf *Einnahme zuordnen* legt eine
    Einnahme mit vorausgefülltem Projekt an und kommt danach auf die
    Projektseite zurück.
21. **Konten ankreuzen**: Suchfeld, Haken rein, Haken raus — die
    Auswahl darunter zieht mit. Dann ein Konto entfernen und
    speichern: Die Rückfrage muss kommen („Zuordnung entfernen?"), und
    *nur* die über die Regel zugeordneten Buchungen dürfen sich lösen.
    Gegenprobe: eine von Hand zugeordnete Buchung bleibt beim Projekt.
22. **Konfiguration → Mitarbeiter → Bearbeiten**: Das Namensfeld ist
    offen, die E-Mail nicht. Umbenennen, speichern — der Name steht in
    der Liste. Danach muss die betroffene Person sich einmal anmelden:
    Der Name darf *nicht* wieder auf den Eintrag aus dem Microsoft-
    Verzeichnis zurückspringen.
23. Kein eigener Prüfschritt — greift, wenn eine Migration fehlt:
    Statt einer leeren Liste fehlt dann nur die eine Spalte, und im
    Log steht, welche. Nach jeder Migration trotzdem neu starten.

---

## Nicht enthalten

Aus dem Gespräch offen, bewusst nicht in diesen sechs Punkten:

- **Personal und Steuern separat erfassen** bzw. aus dem normalen
  Rechnungsimport ausschließen. Die Kontenauswahl aus Punkt 11 deckt
  das für einen einzelnen Import ab, die Kontenzuordnung aus Punkt 12
  bündelt sie danach in einem Projekt; eine dauerhaft gespeicherte
  Regel ("diese Konten nie importieren") gibt es noch nicht.
- **Bankspesen** — Barbara entscheidet noch, ob über ein Bilanzkonto
  oder als Lieferant "Sparkasse"/"Nexi".
- **Raten bei öffentlichen Beiträgen** (Gesamtbeitrag mit Dekretnummer,
  Zahlungen in Teilbeträgen) und die Spalten "geplant / effektiv
  eingegangen / zugeordnete Kosten" in der Einnahmeplanung.
- **Umbenennungen**: "Fixkosten" → "Strukturkosten",
  Modul "Rechnungen" → "Bewegungen".
- **Doppelte Bewegungen** aus DATEV (Zahlungen und
  Verbindlichkeitsauflösungen kommen teils zweimal herein) — Barbara
  wollte das erst weiter beobachten.
- **Geteilte Rechnung**: das Hakerl in der Detailmaske und das Badge
  GETEILT in der Liste hängen an keiner Spalte — nicht in
  `datev_bookings`, nicht in `invoices`, und der Adapter liest sie auch
  nicht. Ein nicht fertig gebautes Feature; was es tun soll, muss erst
  geklärt werden.
- **Bestandsdaten ohne bekannte Herkunft**: `projekt_quelle` ist bei
  allen heute vorhandenen Zuordnungen `NULL` und wird deshalb nie von
  DATEV überschrieben. Wenn eine dieser Zuordnungen falsch ist, muss
  sie einmal von Hand korrigiert werden — danach steht `hand` drin.
- **Deckungsbeitragsrechnung** rechnet weiter nur über Ausstellungen
  (`ist_ausstellung`). Seit Punkt 10 lässt sich das Merkmal überhaupt
  pflegen; ob interne Projekte dort mit hinein sollen, ist eine
  fachliche Frage.
