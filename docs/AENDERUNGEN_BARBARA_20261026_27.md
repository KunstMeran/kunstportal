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

Die Begründung steht jeweils in der Commit-Nachricht, nicht hier —
dort steht sie beim Code und veraltet nicht getrennt von ihm.

---

## Deployment

Reihenfolge ist wichtig: **Migration vor Neustart, Neustart vor
Frontend-Nutzung.** Grund steht unten.

```bash
cd /var/www/kunstmeran/app && git pull
cd api
npm test                          # muss durchlaufen: 302 Tests, 3 übersprungen
../scripts/server/backup.sh       # oder der Cron-Stand von heute Nacht
npm run migrate:status            # h, i, j und 20261027 müssen als "offen" stehen
npm run migrate
pm2 restart kunstmeran-api
```

Migration `h`, `j` und `20261027` brauchen `ALTER TABLE`, `i`
zusätzlich `DROP COLUMN` — das darf nur der Eigentümer der Tabelle. Wenn der Runner mit
`must be owner of table` abbricht, den Weg mit eigener Verbindung
nehmen, siehe `scripts/server/README-migrationen.md`.

**Warum der Neustart nicht optional ist:** `api/middleware/spalten.js`
cacht die Spalten jeder Tabelle pro Prozess. Ohne Neustart kennt die
API `betrag_korrigiert`, `typ` und `gruppe` nicht und antwortet auf
jeden Schreibversuch mit `400 Unbekannte Spalte`. Umgekehrt: läuft die API
mit neuem Code gegen die alte Datenbank, scheitert das Speichern des
korrigierten Betrags.

**Frontend:** Versionsparameter steht auf `20261027e`
(`public/app.html`). Ohne das Hochzählen holen Browser die alte
Fassung aus dem Cache — die schreibt noch `bezahlt_am`, eine Spalte,
die Migration `i` entfernt.

### Reihenfolge innerhalb der Migrationen

`h`, `i`, `j` und `20261027` sind voneinander unabhängig und mehrfach
einspielbar. Alle vier wurden zweimal hintereinander gegen eine
PostgreSQL-16-Instanz mit nachgebautem Schema durchgespielt.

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
11. **Synchronisation.** DATEV-Datei wählen → „Datei prüfen". Es
    kommt eine Tabelle je Konto mit Anzahl, Summe und „davon neu",
    Zeitraum von/bis vorbelegt. Ein Konto abwählen, importieren — die
    abgewählten Zeilen stehen danach mit Grund in der Liste der
    übersprungenen Zeilen. Gegenprobe: „Alles importieren" verhält
    sich wie vorher.

---

## Nicht enthalten

Aus dem Gespräch offen, bewusst nicht in diesen sechs Punkten:

- **Personal und Steuern separat erfassen** bzw. aus dem normalen
  Rechnungsimport ausschließen. Die Kontenauswahl aus Punkt 11 deckt
  das für einen einzelnen Import ab; eine dauerhaft gespeicherte Regel
  ("diese Konten nie synchronisieren") gibt es noch nicht.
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
- **Deckungsbeitragsrechnung** rechnet weiter nur über Ausstellungen
  (`ist_ausstellung`). Seit Punkt 10 lässt sich das Merkmal überhaupt
  pflegen; ob interne Projekte dort mit hinein sollen, ist eine
  fachliche Frage.
