# Projekt-Detailansicht – Änderungen vom 02.11.2026

Drei Punkte aus der Besprechung. Punkt 2 braucht eine Migration, die
anderen zwei sind reines Frontend.

| # | Punkt | Migration | Backend | Frontend |
|---|-------|-----------|---------|----------|
| 1 | Rechnungskontrolle steckt jetzt in der Bewegungstabelle | – | – | ja |
| 2 | Bezahlt markieren mit Zahlungsart, je Workspace freigegeben | `20261102b_zahlungsarten.sql` | ja | ja |
| 3 | Geplante Positionen: zugewiesene sind ausgeblendet | – | – | ja |
| 4 | Kontrollieren mit Knöpfen statt Auswahlfeld | – | – | ja |
| 5 | Sichtbarkeit je Projekt (Workspaces / nur Admins) | `20261102c_projekt-sichtbarkeit.sql` | ja | ja |

---

## 1. Eine Tabelle statt zwei

**Vorher:** Unter der Kostentabelle stand eine zweite Tabelle
„Rechnungskontrolle" mit denselben Zeilen – einmal zum Ansehen, einmal
zum Kontrollieren. Wer eine Rechnung abhaken wollte, musste sie unten
noch einmal suchen.

**Jetzt:** Beides in der Bewegungstabelle oben. Die Spalte „Bezahlt"
heißt „Kontrolle" und enthält den Stand als Auswahlfeld (Neu zu
kontrollieren / Kontrolliert / Bezahlt), daneben die neue Spalte
„Notiz". Bei bezahlten Zeilen stehen unter dem Auswahlfeld das
Zahldatum und die Zahlungsart.

Mitgewandert sind die drei Plaketten über der Tabelle (wie viele neu,
kontrolliert, bezahlt), der Statusfilter (jetzt „Kontrolle" in der
Filterzeile) und der Knopf zum Verschieben in ein anderes Projekt.

Zeilen ohne Rechnung – manuelle und geplante Kosten – zeigen in der
Spalte Kontrolle einen Strich; sie haben keinen Rechnungsstand.

Entfallen sind `renderProjectRechnungen`, `filterProjectRechnungen`,
`changeProjectRechnungStatus` und `markAsBezahltFromProject`.

## 2. Bezahlt markieren mit Zahlungsart

**Vorher:** Nur Admins konnten eine Rechnung auf „bezahlt" setzen, und
womit bezahlt wurde, stand nirgends.

**Jetzt:** Es gibt vier Zahlungsarten – Überweisung, Kreditkarte,
Bar/Kassa, SEPA-Lastschrift. Im Workspace-Dialog wird angekreuzt,
welche davon ein Workspace verwenden darf:

- **Wer mindestens eine angekreuzt hat, darf Rechnungen als bezahlt
  markieren** – aber nur mit diesen Arten.
- Ohne Haken ist „Bezahlt" im Auswahlfeld gesperrt.
- **Admins dürfen immer alles** und sehen alle vier Arten.

Beim Umstellen auf „bezahlt" kommt ein kleiner Dialog mit Zahldatum und
Zahlungsart. Vorausgewählt ist bei Admins die Überweisung, bei allen
anderen die Kreditkarte; wenn es etwas anderes war, kann umgestellt
werden – im Rahmen dessen, was der Workspace erlaubt.

Durchgesetzt wird das **auch serverseitig** in `api/routes/invoices.js`:
die Oberfläche bietet nur das Erlaubte an, die API weist alles andere
mit 403 zurück.

## 3. Geplante Positionen: nur die offenen

Im Dialog „Kosten verknüpfen" steht der Filter jetzt standardmäßig auf
**Nur nicht verknüpfte**. Eine geplante Position, die schon einer
IST-Buchung zugewiesen ist, ist erledigt und stand bisher trotzdem
jedes Mal wieder mit in der Liste. Über den Filter sind die anderen
beiden Ansichten weiterhin erreichbar.

---

## Deployment

```bash
# 1. Code
cd /var/www/kunstmeran/app && git pull origin main

# 2. Migration (als postgres, weil ALTER TABLE)
cd api
sudo -u postgres \
  MIGRATE_DATABASE_URL="postgresql:///kunstmeran?host=/var/run/postgresql" \
  node scripts/migrate.js
npm run migrate:status

# 3. API neu starten - NICHT vergessen
pm2 restart kunstmeran-api
```

Der Neustart ist hier Pflicht, nicht Kosmetik: die API merkt sich die
Spalten einer Tabelle pro Prozess (`api/middleware/spalten.js`). Ohne
Neustart kennt sie `zahlungsart` nicht und weist das Speichern mit
HTTP 400 ab, obwohl die Spalte in der Datenbank steht.

Danach im Browser einmal hart neu laden.

### Technisch

| Teil | Wo |
|------|-----|
| Zahlungsart-Schluessel | `ueberweisung`, `kreditkarte`, `bar`, `sepa` |
| Tabellen | `invoices.zahlungsart`, `workspaces.zahlungsarten` |
| Wertebereich | Hilfsfunktion `zahlungsart_schluessel()` in der Migration |
| Rechte | View `user_permissions.zahlungsarten` (Vereinigung aller Workspaces) |
| Session | `user.zahlungsarten` und `user.permissions.zahlungsarten` |
| Durchsetzung | `api/routes/invoices.js` (POST und PUT), Helfer in `api/middleware/auth.js` |
| Tests | `api/test/zahlungsarten.test.js` (18 Tests) |

## Danach prüfen

1. **Workspaces einrichten:** Konfiguration → Workspaces → bei der
   Kunstkuration „Kreditkarte" ankreuzen, speichern.
2. Projekt öffnen: in der Bewegungstabelle steht rechts die Spalte
   Kontrolle, darunter keine zweite Tabelle mehr.
3. Eine Zeile auf „Kontrolliert" stellen – die Plakette oben zählt mit.
4. Auf „Bezahlt" stellen: der Dialog kommt, als Admin mit Überweisung
   vorausgewählt und allen vier Arten zur Auswahl.
5. Mit einem Konto der Kunstkuration dasselbe: nur Kreditkarte zur
   Auswahl, Hinweis darunter.
6. Mit einem Konto ohne angekreuzte Zahlungsart: „Bezahlt" ist im
   Auswahlfeld gesperrt.
7. Verknüpfen-Dialog öffnen: links stehen nur noch die geplanten
   Positionen ohne Zuweisung.

---

## 4. Kontrollieren mit Knöpfen statt Auswahlfeld (Nachtrag)

Die Spalte „Kontrolle“ hatte zuerst ein Auswahlfeld. Auf Wunsch jetzt
dieselbe Bedienung wie in der Bewegungsliste: eine Plakette mit dem
Stand und daneben kleine Knöpfe — Haken für „kontrolliert“, Euro für
„bezahlt“ (öffnet den Dialog mit Zahldatum und Zahlungsart), und ein
Pfeil zurück auf „neu“. Der Euro-Knopf fehlt, wo keine Zahlungsart
freigegeben ist.

## 5. Sichtbarkeit je Projekt

In der Projektmaske steht neu **„Sichtbar für“** mit drei
Möglichkeiten:

| Einstellung | Wer sieht das Projekt |
|-------------|----------------------|
| Alle (Vorgabe) | jede*r mit Zugriff auf Projekte |
| Nur bestimmte Workspaces | die angekreuzten Workspaces |
| Nur Admins | nur Admins |

**Interne Projekte** (Art „Intern“, in der Datenbank
`ist_ausstellung = false`) stehen beim Anlegen auf „nur Admins“ —
umstellbar wie bei jedem anderen Projekt. Beim Einspielen der Migration
werden die bestehenden internen Projekte einmalig auf „nur Admins“
gesetzt. Admins sehen immer alles, und nur Admins dürfen die
Einstellung ändern.

Gefiltert wird serverseitig, nicht nur in der Liste: neben den
Projektrouten auch die Abfragen, die projektbezogene Daten liefern
(Kosten, Budget, Rechnungen, DATEV-Buchungen, Verknüpfungen,
Zeiterfassung, Liquidität, Förderungen). Ein Projekt, das jemand nicht
sehen darf, antwortet mit 404 statt 403 — sonst verriete die Antwort,
dass es das Projekt gibt. Zeilen ohne Projektbezug bleiben sichtbar.

Spalten: `projects.sichtbarkeit` ('alle' / 'workspaces' / 'admin') und
`projects.sichtbar_workspaces uuid[]`. Migration
`20261102c_projekt-sichtbarkeit.sql`. **Auch hier gilt: nach der
Migration die API neu starten**, sonst kennt sie die zwei Spalten nicht.

---

## Offener Punkt

`workspaces.access_rechnungen_bezahlt` (boolean) gibt es seit August;
die Spalte steht in keiner View und wird serverseitig nirgends
ausgewertet — nur das Frontend schreibt sie. Mit `zahlungsarten` ist
das jetzt doppelt belegt. Beim nächsten Mal entweder die alte Spalte
entfernen oder einmalig nach `zahlungsarten` überführen.
