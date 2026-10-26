# Änderungen aus der Besprechung mit Barbara, 26.10.2026

Sechs Punkte aus dem Gespräch, je ein Commit. Diese Datei sagt, **was
zu tun ist, um sie in Betrieb zu nehmen** und **was danach zu prüfen
ist**.

| # | Punkt | Commit | Migration | Frontend |
|---|-------|--------|-----------|----------|
| 1 | Rechnungsbetrag von Hand korrigieren | `195e60d` | `20261026h` | ja |
| 2 | Rechnungsnummer bearbeiten trifft die richtige Zeile | `563711c` | – | ja |
| 3 | Bezahlt-Status und Zahldatum änderbar | `c1b9761` | `20261026i` | ja |
| 4 | Lieferant als Privatperson anlegbar | `434305b` | `20261026j` | ja |
| 5 | Einnahmeplanung sagt, warum nicht gespeichert wurde | `8672e12` | – | ja |
| 6 | Strukturkosten im Reporting sichtbar | `51f38b9` | – | ja |

Die Begründung steht jeweils in der Commit-Nachricht, nicht hier —
dort steht sie beim Code und veraltet nicht getrennt von ihm.

---

## Deployment

Reihenfolge ist wichtig: **Migration vor Neustart, Neustart vor
Frontend-Nutzung.** Grund steht unten.

```bash
cd /var/www/kunstmeran/app && git pull
cd api
npm test                          # muss durchlaufen: 240 Tests, 3 übersprungen
../scripts/server/backup.sh       # oder der Cron-Stand von heute Nacht
npm run migrate:status            # h, i und j müssen als "offen" stehen
npm run migrate
pm2 restart kunstmeran-api
```

Migration `h` und `j` brauchen `ALTER TABLE`, `i` zusätzlich `DROP
COLUMN` — das darf nur der Eigentümer der Tabelle. Wenn der Runner mit
`must be owner of table` abbricht, den Weg mit eigener Verbindung
nehmen, siehe `scripts/server/README-migrationen.md`.

**Warum der Neustart nicht optional ist:** `api/middleware/spalten.js`
cacht die Spalten jeder Tabelle pro Prozess. Ohne Neustart kennt die
API `betrag_korrigiert` und `typ` nicht und antwortet auf jeden
Schreibversuch mit `400 Unbekannte Spalte`. Umgekehrt: läuft die API
mit neuem Code gegen die alte Datenbank, scheitert das Speichern des
korrigierten Betrags.

**Frontend:** Versionsparameter steht auf `20261026i`
(`public/app.html`). Ohne das Hochzählen holen Browser die alte
Fassung aus dem Cache — die schreibt noch `bezahlt_am`, eine Spalte,
die Migration `i` entfernt.

### Reihenfolge innerhalb der Migrationen

`h`, `i`, `j` sind voneinander unabhängig und mehrfach einspielbar.
Alle drei wurden zweimal hintereinander gegen eine PostgreSQL-16-Instanz
mit nachgebautem Schema durchgespielt.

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

---

## Nicht enthalten

Aus dem Gespräch offen, bewusst nicht in diesen sechs Punkten:

- **Kontenmapping konfigurierbar** (welche Konten synchronisiert
  werden, Personal und Steuern separat).
- **Bankspesen** — Barbara entscheidet noch, ob über ein Bilanzkonto
  oder als Lieferant "Sparkasse"/"Nexi".
- **Kategorien/Unterkategorien** aus Barbaras Excel-Liste — die Liste
  kommt noch von ihr.
- **Raten bei öffentlichen Beiträgen** (Gesamtbeitrag mit Dekretnummer,
  Zahlungen in Teilbeträgen) und die Spalten "geplant / effektiv
  eingegangen / zugeordnete Kosten" in der Einnahmeplanung.
- **Umbenennungen**: "Fixkosten" → "Strukturkosten",
  Modul "Rechnungen" → "Bewegungen".
- **Lieferanten-Zelle in der Rechnungsliste** hat dieselbe
  Id-Kollision wie die Rechnungsnummer vor Punkt 2; dort liest
  `filterLieferantDropdown` die rechnungId aus dem DOM-Namen zurück
  und braucht einen eigenen Umbau.
- **Projekt zuweisen aus der Detailmaske** kommt nicht in der Datenbank
  an (`setRechnungStatus` bildet `projektId` auf keine Spalte ab). Seit
  Punkt 3 wird es wenigstens gemeldet statt still zu scheitern.
