# Änderungen 28.12.2026 – Recht „IST-Kosten erfassen“

Version **20261228b**. Paket 2 aus der Antwort von Adriana Ghimp vom
22.12.2026 („la possibilità di inserire costi effettivi dovrebbe essere
eliminata per i PL“, „non ho il permesso di cancellare i preventivi“).

## Recht „IST-Kosten erfassen“

Neues Häkchen am Workspace (`workspaces.ist_kosten_erfassen`, Standard aus),
gebaut wie „Projektbudget ändern“. Admins dürfen immer.

| Ohne das Recht | |
|---|---|
| IST-Kosten von Hand anlegen | nein – kein Reiter „IST“, kein „+ Kosten hinzufügen“, API: 403 |
| Geplante Kosten in IST umwandeln | nein, 403 |
| Betrag, Datum, Beschreibung … vorhandener IST-Kosten ändern | nein, 403 |
| IST-Kosten in ein anderes Projekt kopieren | nein, 403 |
| PL/Person, Kostentyp, Notiz an IST-Kosten | ja |
| Rechnungen verknüpfen, geplante Kosten erfassen | ja |

Löschen hängt weiter am Löschrecht auf Projekte. Vorhandene IST-Kosten
bleiben unverändert.

Geprüft wird in `api/routes/costs.js` (`pruefeIstRecht`); die Oberfläche
blendet nur zusätzlich aus.

## Nebenbei behoben

Knöpfe mit `hidden` blieben sichtbar, weil `.btn` ein eigenes `display`
setzt. Betroffen war auch „Budget bearbeiten“: Der Knopf war ohne Recht zu
sehen, das Speichern lehnte die API ab. (Regel in `app.html`, ausgeliefert
mit 20261228c)

## Preventivi löschen

`DELETE /cost-preventivi/:id` braucht jetzt Schreibrecht auf Projekte statt
Löschrecht. Gelöscht wird weiterhin weich.

## Deployment

1. `./scripts/server/deploy.sh` – spielt
   `20261228_ist-kosten-recht.sql` mit ein.
2. **Im Workspace von Barbara „IST-Kosten erfassen“ anhaken.** Bis dahin
   dürfen es nur Admins. Das Recht gilt für alle Mitglieder des Workspace.
3. Barbara meldet sich einmal ab und wieder an, damit Reiter und Knopf
   erscheinen.

## Testen

1. Als PL: „+ Position hinzufügen“ → kein Reiter „IST“; bei den Rechnungen
   kein „+ Kosten hinzufügen“; Preventivo löschen geht.
2. Als PL: PL und Notiz an einer Rechnung ändern → geht.
3. Als Barbara und als Admin: IST-Kosten erfassen und bearbeiten → geht.

Tests: `api/test/ist-kosten-recht.test.js`.
