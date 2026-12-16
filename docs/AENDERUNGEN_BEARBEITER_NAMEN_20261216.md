# Änderungen 16.12.2026 – Bearbeiter zeigt „System“ statt Namen

## Anlass

Meeting „Controlling Update“ 16.12.2026, To-do **E19** in
`docs/TODO_Meeting_2026-12-16.md`: Adriana sieht in der Projektansicht als
Bearbeiter bei allen Zeilen „System“. Bei Sophie (Admin) stehen die Namen.

## Ursache

Die Bearbeiter-Spalte löst `created_by`/`updated_by` über `resolveUserName()`
auf. Die Benutzerliste dafür (`App.allUsers`) kommt aus `GET /api/v1/users`,
und diese Route verlangt Leserecht auf das Modul **konfiguration**. Ohne das
Recht antwortet der Server mit 403, die Liste bleibt leer,
`resolveUserName()` findet niemanden und die Tabelle zeigt den Rückfall
„System“.

## Änderung

`api/routes/users.js`
- Neue Route `GET /api/v1/users/namen`: liefert nur `id`, `display_name`,
  `username` – keine E-Mail, keine Rolle, kein Stundensatz.
- Verlangt `requireAuth` + `requirePermission('projekte', 'read')` (jede
  Route braucht ein Modulrecht, siehe `test/routen-absicherung.test.js`).
- Steht vor dem CRUD-Router, damit `GET /:id` den Pfad nicht abfängt.
  Die übrigen `/users`-Routen sind unverändert.

`public/js/api-client.js`
- `ApiClient.getUserNamen()`.

`public/js/app.js`
- `App.benutzerNamen` + `App.ladeBenutzerNamen()`: lädt beim Start nach
  `allUsers`.
- `resolveUserName()`: sucht zuerst wie bisher in `allUsers`, findet es dort
  niemanden, in `benutzerNamen`. `allUsers`/`usersCache` bleiben unverändert
  – Rolle, Stundensatz usw. kommen weiter nur aus der vollen Liste.

`public/app.html`
- `app-version` und Skript-Versionen (`app.js`, `api-client.js`) auf
  `20261216a`.

`public/version.json`
- Punkt „Bearbeiter“ im Eintrag „Was ist neu“ `20261216a` (DE/IT/EN).

## Einschränkung

Wer „Projekte“ nicht lesen darf, sieht in anderen Modulen (z. B. Rechnungen)
weiter „System“, wenn ihm auch „Konfiguration“ fehlt. Eine Route ganz ohne
Modulrecht wäre eine Ausnahme im Sicherheitstest – bewusst nicht gemacht.

## Deployment

Server-Änderung: API nach dem Deploy neu starten, sonst gibt
`/users/namen` 404 und die Anzeige bleibt wie bisher (kein Fehler, nur
„System“).

## Testen

1. Als Benutzer **ohne** Konfiguration, aber mit Projekte-Leserecht
   anmelden (z. B. Adriana).
2. Projekt öffnen → Spalte Bearbeiter zeigt Namen statt „System“.
3. Als Admin → unverändert Namen.
4. Testsuite: `cd api && npm test` → alle grün.
