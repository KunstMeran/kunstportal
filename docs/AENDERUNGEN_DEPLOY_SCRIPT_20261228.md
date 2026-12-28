# Änderungen 28.12.2026 – Deploy-Skript

## Anlass

Am 28.12.2026 ließen sich keine Kosten speichern („Interner
Serverfehler“). Ursache: Die API lief schon mit dem Code vom 22.12., die
Migration `20261222_kosten-person.sql` war aber nicht eingespielt. Im Log:

```
column "pl_person" of relation "costs" does not exist
```

Behoben durch Einspielen der Migration und Neustart der API. Am Code der
Kosten wurde nichts geändert.

Damit das nicht mehr vom Merken abhängt, gibt es `scripts/server/deploy.sh`.

## Benutzung

Als Benutzer `kunstmeran`, ohne `sudo` davor:

```bash
cd /var/www/kunstmeran/app
./scripts/server/deploy.sh
```

| Aufruf | Wirkung |
|---|---|
| `deploy.sh` | zeigt, was ansteht, fragt nach, spielt ein |
| `deploy.sh --pruefen` | zeigt nur an |
| `deploy.sh --ja` | ohne Rückfrage |

`npm test` läuft nicht auf dem Server, sondern vor dem Push lokal.

## Ablauf

1. Backup mit `backup.sh`
2. Code holen (nur Fast-Forward von `origin/main`)
3. `npm ci`, falls sich die Pakete geändert haben
4. offene Migrationen als `postgres`
5. API neu starten und warten, bis `/api/v1/health` antwortet

Schlägt ein Schritt fehl, bricht das Skript ab und meldet, in welchem
Zustand der Server ist. Vor Schritt 5 heißt das immer: Die API läuft mit
dem alten Code weiter. Ursache beheben und das Skript erneut aufrufen.

Es startet gar nicht erst, wenn auf dem Server Dateien geändert wurden
oder dort eigene Commits liegen.

## Technik

- Nach einem vollständigen Lauf steht der Commit in `.git/deploy-stand`.
  Weicht er vom aktuellen Stand ab, startet der nächste Lauf die API neu,
  auch wenn es nichts mehr zu holen gibt.
- Grenze: Die Oberfläche (`public/`) ist ab Schritt 2 ausgeliefert. Bis zum
  Neustart, oder nach einem Abbruch in Schritt 3 oder 4, läuft sie kurz
  gegen die alte API.
- Kein automatisches Zurückdrehen: Eingespielte Migrationen lassen sich
  nicht allgemein rückgängig machen, dafür ist das Backup da.

## Tests

`api/test/deploy-script.test.js` spielt den Ablauf und die Abbrüche in
einem Wegwerf-Repository mit Attrappen durch. Braucht Linux; unter Windows
werden diese Tests übersprungen.
