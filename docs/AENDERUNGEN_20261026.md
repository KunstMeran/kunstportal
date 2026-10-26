# Änderungen 26.10.2026 – Sicherheit, Tests, Betrieb

Ergebnis eines Reviews der Projektsoftware. Zwei kritische Befunde, dazu
Tests und Betriebsscripts. Diese Datei beschreibt, **was geändert wurde**
und **in welcher Reihenfolge deployed werden muss**.

> **Wichtig:** Backend und Frontend müssen gemeinsam aktualisiert werden.
> Ein altes Frontend mit neuem Backend kann sich nicht anmelden.

---

## 1. Kritisch: Anmeldung ohne Microsoft-Login war möglich

### Befund

`POST /api/v1/auth/login` nahm die Identität aus dem Request-Body
(`email`, `name`, `microsoft_id`) und legte dafür eine Session an. Das
ID-Token aus dem MSAL-Login im Browser wurde nie mitgesendet und nie
geprüft. Der SSO-Login war damit reine Dekoration:

```
POST /api/v1/auth/login
{"email":"<admin-adresse>","name":"x","microsoft_id":"x"}
→ gültige Session mit der Rolle dieses Benutzers aus der Datenbank
```

Ein einzelner Request ohne jeden Login genügte für eine Admin-Session.

### Behebung

| Datei | Änderung |
|-------|----------|
| `api/middleware/entra-token.js` | **neu** – verifiziert ID-Tokens gegen das JWKS des Tenants (Signatur, `iss`, `aud`, Ablauf) |
| `api/routes/auth.js` | `/login` verlangt `id_token`, Identität ausschließlich aus verifizierten Claims; Body-Felder werden ignoriert |
| `public/js/api-client.js` | `login(idToken)` sendet nur noch `{ id_token }` |
| `public/js/auth.js` | übergibt `msalResponse.idToken` |
| `api/package.json` | neue Abhängigkeit `jose@6.1.0` |
| `.env.example` | neu: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` |

Zusätzlich:
- **Rate-Limit auf `/login`**: 20 Versuche pro IP und 15 Minuten,
  erfolgreiche Logins zählen nicht mit.
- **Session-Regeneration** nach erfolgreichem Login (Session Fixation).
- **Logout** löscht zusätzlich das `connect.sid`-Cookie.

Die API startet bewusst **nicht**, wenn `AZURE_TENANT_ID` oder
`AZURE_CLIENT_ID` fehlen – andernfalls würde sie ungeprüft anmelden.

---

## 2. Kritisch: PATCH ohne Authentifizierung + SQL-Injection

### Befund A – Auth-Bypass

In `api/middleware/crud.js` war PATCH so registriert:

```js
router.patch('/:id', router.stack.find(l => l.route?.path === '/:id'
    && l.route?.methods?.put)?.route?.stack[2]?.handle);
```

Das zog aus dem PUT-Stack nur den Handler an Index 2 – also **ohne**
`requireAuth` (Index 0) und **ohne** `requirePermission` (Index 1).
Nachgewiesen mit Express 4.18.2: `PUT` → 401, `PATCH` → 200.

Betroffen: `users`, `members`, `projects`, `suppliers`. Ein
`PATCH /api/v1/users/<id>` mit `{"role":"admin"}` war ohne Login möglich.

### Befund B – Injection über Spaltennamen

Werte waren parametrisiert, **Namen** nicht:

```js
conditions.push(`${key} = $${values.length}`);   // key aus req.query
columns.join(', ')                               // Spalten aus req.body
```

### Behebung

`api/middleware/crud.js` neu geschrieben:

- PATCH und PUT werden regulär mit kompletter Middleware-Kette
  registriert und teilen einen gemeinsamen Handler.
- Alle von außen kommenden Spaltennamen werden gegen das echte
  Tabellenschema geprüft (`information_schema`, pro Tabelle gecacht) und
  als Identifier gequotet. Unbekannte Spalte → **400**, nicht
  stillschweigend verworfen (ein verworfener Filter würde mehr Daten
  ausliefern als gewollt).
- `limit`/`offset` werden als Ganzzahlen geparst, `limit` auf 5000
  begrenzt.
- Rohe Datenbankfehler gehen nur außerhalb von `NODE_ENV=production` an
  den Client.
- `RETURNING *` → `RETURNING <selectColumns>`: der Spaltenfilter (z. B.
  Ausschluss von `password_hash` in `routes/users.js`) gilt jetzt auch
  für schreibende Antworten.

> Die alte Datei liegt als `api/middleware/crud.js.bak-20261026` daneben
> und kann nach erfolgreichem Deployment gelöscht werden.

**Hinweis zum Spalten-Cache:** Nach einer Migration mit neuen Spalten die
API neu starten (`pm2 restart kunstmeran-api`).

---

## 3. Tests

Vorher gab es keine. Neu, ohne zusätzliche Abhängigkeiten über
`node:test`:

| Datei | Läuft wo | Inhalt |
|-------|----------|--------|
| `api/test/crud-router.test.js` | überall, ohne DB | 7 Tests: 401 für alle Methoden ohne Session (Regression PATCH), PATCH mit Session, abgewiesene Injection in Query und Body, Paging-Grenzen, 403 bei zu niedriger Berechtigung |
| `api/test/migrate.test.js` | überall, ohne DB | 6 Tests für den Migrations-Runner inkl. Rollback bei Fehler |
| `api/test/api-auth-smoke.test.js` | gegen laufende API | jeder Endpunkt × jede Methode ohne Session muss 401 liefern; Login ohne und mit erfundenem Token muss 401 liefern |

```bash
cd api
npm test                                                  # ohne DB, Smoke-Tests werden übersprungen
API_BASE_URL=http://localhost:3000/api/v1 npm run test:smoke   # auf dem Server
```

Der Smoke-Test hätte den PATCH-Befund sofort gefunden. Er ist rein
lesend: alle Anfragen gehen ohne Session raus und müssen vor der
Business-Logik abgewiesen werden.

---

## 4. Backups

`scripts/server/backup.sh` – täglicher `pg_dump` (Custom-Format,
komprimiert, selektiv wiederherstellbar) plus optional der
Storage-Ordner. Jeder Dump wird nach dem Schreiben mit `pg_restore
--list` auf Lesbarkeit geprüft; ein nicht wiederherstellbares Backup
lässt das Script fehlschlagen. Aufbewahrung: 14 Tage Datenbank,
8 Wochen Storage.

Einrichtung: `docs/BACKUP_ANLEITUNG.md`

Bisher lag nur ein einzelnes JSON vom Juni unter `data/backups/`, kein
automatischer Dump.

---

## 5. Migrations-Tracking

In `database/migrations/` liegen 67 SQL-Dateien, teils nummeriert, teils
`fix-*.sql`. Es war nicht feststellbar, was auf dem Server eingespielt
ist.

`api/scripts/migrate.js` führt eine Tabelle `schema_migrations`
(Dateiname, SHA-256, Zeitpunkt, Benutzer):

```bash
cd api
npm run migrate:status     # Was ist eingespielt, was offen?
npm run migrate:baseline   # EINMALIG: vorhandene Dateien als eingespielt markieren
npm run migrate            # offene Dateien einspielen, jede in eigener Transaktion
```

Ändert sich eine bereits eingespielte Datei nachträglich, meldet
`--status` eine Checksummen-Abweichung. Dann keine Korrektur in der alten
Datei, sondern eine neue Migration. Neue Dateien bitte mit Präfix
`YYYYMMDD_` benennen.

---

## 6. Kleinigkeiten

- `.env.example` enthielt noch Supabase-Variablen; jetzt die tatsächlich
  verwendeten inkl. Kommentaren.
- `.gitignore`: `__pycache__/`, `*.pyc`, `*.bak-*` ergänzt; die bisher
  getrackte `.pyc`-Datei aus dem Index genommen.

---

## 7. Deployment

Reihenfolge einhalten – Schritt 3 und 4 gehören zusammen.

```bash
# 1) Backup ziehen, VOR allem anderen
sudo /usr/local/bin/kunstmeran-backup.sh --storage
#    (falls noch nicht eingerichtet: docs/BACKUP_ANLEITUNG.md)

# 2) Azure-Werte in die .env des Backends eintragen
sudo nano /var/www/kunstmeran/api/.env
#    AZURE_TENANT_ID=801f19ef-56c9-4e5f-ae6d-e851ac1141d8
#    AZURE_CLIENT_ID=93c31057-015b-4c34-87c4-dd5bae1d4e90
#    (Werte aus public/js/config.js, keine Geheimnisse)

# 3) Code holen (Frontend und Backend im selben Zug)
cd /var/www/kunstmeran/app
sudo git pull
sudo chown -R www-data:www-data .

#    WICHTIG - Server-Struktur (geprueft am 26.10.2026):
#    /var/www/kunstmeran/app/  ist der Git-Klon
#    /var/www/kunstmeran/api/  ist KEIN Git-Klon, sondern separat angelegt
#    Der Pull aktualisiert also nur das Frontend. Die Backend-Dateien
#    muessen aus dem Klon kopiert werden:

#    Erst die package.json vergleichen, damit keine server-eigenen
#    Abhaengigkeiten verloren gehen:
diff /var/www/kunstmeran/app/api/package.json /var/www/kunstmeran/api/package.json

sudo cp /var/www/kunstmeran/app/api/middleware/crud.js        /var/www/kunstmeran/api/middleware/
sudo cp /var/www/kunstmeran/app/api/middleware/entra-token.js /var/www/kunstmeran/api/middleware/
sudo cp /var/www/kunstmeran/app/api/routes/auth.js            /var/www/kunstmeran/api/routes/
sudo cp -r /var/www/kunstmeran/app/api/scripts                /var/www/kunstmeran/api/
sudo cp -r /var/www/kunstmeran/app/api/test                   /var/www/kunstmeran/api/
sudo cp /var/www/kunstmeran/app/api/package.json              /var/www/kunstmeran/api/

#    Mittelfristig besser: api/ ebenfalls aus dem Repo versorgen
#    (sparse checkout oder zweiter Klon), damit das Kopieren entfaellt
#    und Frontend und Backend nicht auseinanderlaufen koennen.

# 4) Abhängigkeit installieren und API neu starten
cd /var/www/kunstmeran/api
sudo npm install          # zieht jose@6.1.0
sudo pm2 restart kunstmeran-api
sudo pm2 logs kunstmeran-api --lines 30
#    Startet die API nicht, fehlen die AZURE_-Werte aus Schritt 2.

# 5) Prüfen
curl -s http://localhost:3000/api/v1/health

#    Login ohne Token muss 401 liefern (vorher: gültige Session):
curl -s -o /dev/null -w "%{http_code}\n" -X POST \
  http://localhost:3000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"test@example.org","name":"x","microsoft_id":"x"}'

#    PATCH ohne Session muss 401 liefern (vorher: 200):
curl -s -o /dev/null -w "%{http_code}\n" -X PATCH \
  http://localhost:3000/api/v1/users/1 \
  -H 'Content-Type: application/json' -d '{}'

#    Vollständiger Smoke-Test:
API_BASE_URL=http://localhost:3000/api/v1 npm run test:smoke

# 6) Im Browser einmal richtig anmelden (Microsoft-Popup) und prüfen,
#    dass Dashboard, Projekte und Rechnungen laden.

# 7) Migrations-Tracking einführen (einmalig)
npm run migrate:status
npm run migrate:baseline
npm run migrate:status     # danach: 0 offen
```

### Rollback

```bash
# Frontend
cd /var/www/kunstmeran/app && sudo git reset --hard <vorheriger-commit>

# Backend: aus der Sicherung zurueck, die vor dem Deployment angelegt wurde
sudo rm -rf /var/www/kunstmeran/api
sudo cp -a /var/www/kunstmeran/api.bak-<datum> /var/www/kunstmeran/api

sudo pm2 restart kunstmeran-api
```

Deshalb gehoert zu Schritt 1 zwingend:

```bash
sudo cp -a /var/www/kunstmeran/api /var/www/kunstmeran/api.bak-$(date +%Y%m%d)
```

Datenbankänderungen gibt es bei diesem Deployment nicht – außer der
Tabelle `schema_migrations`, die beim ersten `migrate`-Aufruf entsteht und
unabhängig vom Code ist.

---

## 8. Weiter offen

Nicht Teil dieser Änderung, aus dem Review:

| Thema | Warum |
|-------|-------|
| **Security-Header auf dem Server prüfen** | `server/Caddyfile.security` liegt nur als Vorlage im Repo. Ist sie im Caddyfile importiert? Falls ja: `script-src` enthält `'unsafe-inline'` und entschärft die CSP gegen genau das XSS-Risiko, um das es geht. |
| **`innerHTML` + Escaping** | 407 Stellen in `app.js`, kein DOMPurify |
| **Datenspiegel in localStorage** | kompletter Geschäftsdatensatz im Klartext im Browser, quer zur Rollentrennung |
| **`app.js` aufteilen** | 23.372 Zeilen in einer Datei |
| **45 `SupabaseService`-Aufrufe** in `data-adapter.js` | scheitern zur Laufzeit still |
| **`multer@1.4.5-lts.1`** | deprecated, offene Advisories – Update auf 2.x bewusst nicht mit eingebaut, braucht eigenen Test der Uploads |
| **Root-Login deaktivieren, Monitoring, Supabase archivieren** | aus `TODO_MIGRATION.md` |

---

*Review und Umsetzung: 26.10.2026*
