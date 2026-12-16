# Änderungen 16.12.2026 – Wiederkehrende Stunden

## Anlass

Meeting „Controlling Update“ 16.12.2026, To-do **E23** (auch Wunsch von
Helga): wiederkehrende Stunden eintragen können – eine feste,
projektbezogene Zuordnung, die man „für heute“ per Klick einträgt. Wer
nicht da oder krank war, soll nichts löschen müssen – deshalb wird nichts
im Voraus erzeugt.

## Datenbank – `database/migrations/20261216d_zeiterfassung-vorlagen.sql`

Tabelle `zeiterfassung_vorlagen`: `user_id`, `project_id`, `hours`
(0–24), `description`, `wochentage smallint[]` (ISO 1 = Mo … 7 = So),
`aktiv`, Zeitstempel, `deleted_at`.

## API – `api/routes/zeiterfassung.js` (vor `GET /:id`)

- `GET /zeiterfassung/vorlagen` – eigene Vorlagen.
- `POST /zeiterfassung/vorlagen` – `{ project_id, hours, description, wochentage }`.
- `DELETE /zeiterfassung/vorlagen/:id` – nur eigene (weich).
- `POST /zeiterfassung/vorlagen/eintragen` – `{ datum }`: legt für jede
  eigene aktive Vorlage mit passendem Wochentag einen Eintrag an; gibt es
  schon einen gleichen (Person, Projekt, Datum, Beschreibung), wird er
  übersprungen. Antwort `{ eingetragen }`.
- Immer `req.user.id` – auch Admins haben nur eigene Vorlagen.

## Oberfläche

- Zeiteintrag (neu, Mitarbeiter): Häkchen **„Als wiederkehrend merken“**,
  darunter Wochentage (vorgewählt: Tag des Datums). Nach dem Speichern wird
  die Vorlage angelegt – nur für eigene Stunden. Beim Bearbeiten
  ausgeblendet.
- Zeiterfassung, Karte „Meine Zeiteinträge“: Knopf **„Wiederkehrende“** →
  Dialog mit Datum (heute), „Für dieses Datum eintragen“ und Liste der
  Vorlagen (Projekt, Beschreibung, Stunden, Tage, Löschen).
- Texte DE/IT/EN im Abschnitt `recurring`.

## Nicht nötig (Meeting)

Strukturkosten in der Stundenerfassung (intern/extern) gibt es schon:
Personal & Stunden → externer Mitarbeiter → Projekt „Strukturkosten“.
Außergewöhnliches → eigenes Projekt anlegen.

## Tests

`api/test/zeiterfassung-vorlagen.test.js`.

## Testen

1. Neuer Zeiteintrag: Projekt, 2 h, „Aufsicht“, Häkchen, Mo+Mi →
   Speichern → Meldung „Als wiederkehrend gemerkt“.
2. „Wiederkehrende“ → Vorlage steht in der Liste.
3. Datum auf einen Montag → „Eintragen“ → 1 Eintrag; nochmal → 0.
4. Datum auf einen Dienstag → 0.
5. Vorlage löschen → weg.
