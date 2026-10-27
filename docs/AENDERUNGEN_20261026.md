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

> Diese Fassung ist am 26.10.2026 beim tatsächlichen Deployment geprüft
> und korrigiert worden. Zwei frühere Fassungen dieses Abschnitts waren
> falsch, weil sie die Pfade aus `TODO_MIGRATION.md` übernommen hatten
> statt den `script path` von pm2.

### Tatsächliche Server-Struktur

| Was | Wo |
|-----|-----|
| **Laufende API** | `/var/www/kunstmeran/app/api/server.js` — also **im Git-Klon** |
| **Laufende .env** | `/var/www/kunstmeran/app/api/.env` |
| Frontend (Caddy `root`) | `/var/www/kunstmeran/app/public` |
| Storage (PDFs) | `/var/www/kunstmeran/storage` |
| Prozessverwaltung | pm2 des Users `kunstmeran` (`/home/kunstmeran/.pm2`) — **nicht** root, `sudo pm2` findet den Prozess nicht |
| `/var/www/kunstmeran/api/` | Altlast aus der Migration, wird nicht ausgeführt |

Der normale Ablauf ist deshalb kurz:

```bash
cd /var/www/kunstmeran/app
git pull                      # ohne sudo - sonst gehoeren die Dateien root/www-data
pm2 restart kunstmeran-api    # ohne sudo - sudo pm2 ist ein anderer Daemon
```

`npm install` nur, wenn eine Abhängigkeit dazukommt, und zwar in
`/var/www/kunstmeran/app/api`.

### Für dieses Deployment zusätzlich

```bash
# 1) Backup, vor allem anderen
sudo -u postgres pg_dump -Fc kunstmeran -f /tmp/vor_deployment_$(date +%Y%m%d).dump

# 2) AZURE-Werte in die laufende .env
sudo grep -c AZURE /var/www/kunstmeran/app/api/.env || true
#    Falls 0, anhaengen (Werte aus public/js/config.js, keine Geheimnisse):
#      AZURE_TENANT_ID=801f19ef-56c9-4e5f-ae6d-e851ac1141d8
#      AZURE_CLIENT_ID=93c31057-015b-4c34-87c4-dd5bae1d4e90
#    Achtung: Die Datei muss fuer den Benutzer kunstmeran LESBAR sein,
#    sonst scheitert dotenv still und ALLE Variablen fehlen - inklusive
#    SESSION_SECRET und der DB-Zugangsdaten. Erkennbar an der Meldung
#    "express-session deprecated req.secret" im Fehlerlog.
sudo chown kunstmeran:www-data /var/www/kunstmeran/app/api/.env
sudo chmod 640 /var/www/kunstmeran/app/api/.env

# 3) Code holen und Abhaengigkeit installieren
cd /var/www/kunstmeran/app
git pull
cd api && sudo npm install     # zieht jose@6.1.0

#    WICHTIG bei Frontend-Aenderungen: Versionsparameter hochzaehlen.
#    public/app.html und public/index.html haengen an jede lokale
#    Script-Einbindung ein ?v=<datum>. Ohne Hochzaehlen holen Browser
#    die zwischengespeicherte alte Fassung, und die Aenderung erreicht
#    nur, wer zufaellig mit Strg+F5 neu laedt.
#
#    Das ist kein Schoenheitsfehler: als auth.js am 26.10.2026 auf die
#    serverseitige Token-Pruefung umgebaut wurde, konnte sich mit einer
#    alten gecachten Fassung niemand mehr anmelden - kein ID-Token im
#    Request, 401, und ohne erkennbaren Grund.
#
#    Ein Test (api/test/cache-versionen.test.js) prueft, DASS ein
#    Parameter vorhanden ist. Ob er nach einer Aenderung hochgezaehlt
#    wurde, kann er nicht wissen - das bleibt dieser Schritt hier.

# 4) Neustart
pm2 restart kunstmeran-api
pm2 list
curl -s http://localhost:3000/api/v1/health; echo

# 5) Pruefen - beides muss 401 liefern
curl -s -o /dev/null -w "Login ohne Token:   %{http_code}\n" -X POST \
  http://localhost:3000/api/v1/auth/login \
  -H 'Content-Type: application/json' -d '{"email":"test@example.org"}'

curl -s -o /dev/null -w "PATCH ohne Session: %{http_code}\n" -X PATCH \
  http://localhost:3000/api/v1/users/1 \
  -H 'Content-Type: application/json' -d '{}'

API_BASE_URL=http://localhost:3000/api/v1 npm run test:smoke

# 6) Im Browser anmelden und Dashboard, Projekte, Rechnungen pruefen.
#    Erst damit ist das Deployment abgenommen - die Schritte davor zeigen
#    nur, dass falsche Logins abgewiesen werden.

# 7) Migrations-Tracking einfuehren (einmalig)
npm run migrate:status
npm run migrate:baseline
npm run migrate:status     # danach: 0 offen
```

### Frontend-Aenderungen: Versionsparameter

Geaenderte Datei unter `public/js/` → in `public/app.html` und, falls
dort eingebunden, in `public/index.html` den Parameter hochzaehlen:

```html
<script src="js/app.js?v=20261026"></script>
```

Betroffen sind alle lokalen Einbindungen. `index.html` hatte bis zum
26.10.2026 gar keine Parameter — das ist behoben, aber beim Hinzufuegen
neuer Scripts daran denken.

Pruefen laesst sich das Ergebnis in der Browser-Konsole: dort steht
hinter jedem geladenen Script die Version, mit der es geholt wurde.

### Was beim Deployment schiefgegangen ist

Zur Warnung für das nächste Mal:

| Fehler | Folge | Lehre |
|--------|-------|-------|
| Pfade aus `TODO_MIGRATION.md` statt `pm2 describe` | `.env` und `npm install` im unbenutzten Verzeichnis, API 50 Minuten im Crash-Loop | Vor dem Deployment `pm2 describe <app>` lesen, `script path` ist die Wahrheit |
| `sudo chown -R www-data:www-data` auf dem Klon | `.env` für den Dienstbenutzer unlesbar, dotenv scheitert still; zusätzlich `git pull` nur noch mit sudo | Besitzer `kunstmeran:www-data`, Caddy braucht nur Leserechte über die Gruppe |
| `sudo pm2 restart` | startete einen zweiten, leeren pm2-Daemon unter root | pm2 ohne sudo, als der User, dem der Prozess gehört |
| Statuscode statt Inhalt geprüft (`curl -o /dev/null`) | SPA-Fallback als `.git`-Exposure fehlinterpretiert | Bei SPA-Fallback immer den Rumpf ansehen |
| Versionsparameter der Frontend-Dateien nicht hochgezählt | Änderungen hätten nur Nutzer mit Strg+F5 erreicht; mit alter `auth.js` im Cache wäre keine Anmeldung mehr möglich gewesen | Bei jeder Änderung unter `public/js/` den Parameter in beiden HTML-Dateien mitziehen |

### Rollback

```bash
cd /var/www/kunstmeran/app
git log --oneline -5
git reset --hard <vorheriger-commit>
pm2 restart kunstmeran-api
```

Datenbankänderungen gibt es bei diesem Deployment nicht — außer der
Tabelle `schema_migrations`, die beim ersten `migrate`-Aufruf entsteht und
unabhängig vom Code ist.

## 8. Weiter offen

Nicht Teil dieser Änderung, aus dem Review:

| Thema | Warum |
|-------|-------|
| ~~Security-Header~~ | **erledigt 26.10.2026**: HSTS, Referrer-Policy, Permissions-Policy, `-Server` und eine CSP im Report-Only-Modus sind im Caddyfile gesetzt (Sicherung: `/etc/caddy/Caddyfile.bak-20261026`). Die CSP braucht `'unsafe-inline'` bei `script-src`, weil `app.html` 497 Inline-`onclick`-Handler hat - sie schuetzt daher **nicht** gegen XSS, sondern begrenzt nur Skript-Hosts und `connect-src`. Nach einigen Tagen ohne Verstoesse in der Browser-Konsole `-Report-Only` aus dem Header-Namen nehmen. |
| **Inline-Handler und innerHTML** | Der eigentliche XSS-Fix: 497 `onclick`-Attribute auf Event-Delegation umstellen und die 407 `innerHTML`-Stellen escapen. Erst danach ist eine CSP ohne `'unsafe-inline'` moeglich. |
| **CDN-Skripte selbst ausliefern** | `msal-browser` und `xlsx` kommen von fremden CDNs ohne SRI. Per npm holen und aus `public/` ausliefern - entfernt die Abhaengigkeit und erlaubt eine engere CSP. |
| **pm2-Autostart** | `pm2-kunstmeran.service` war `inactive dead` - nach einem Reboot kaeme die API nicht hoch. |
| **`innerHTML` + Escaping** | 407 Stellen in `app.js`, kein DOMPurify |
| **Datenspiegel in localStorage** | kompletter Geschäftsdatensatz im Klartext im Browser, quer zur Rollentrennung |
| **`app.js` aufteilen** | 23.372 Zeilen in einer Datei |
| **45 `SupabaseService`-Aufrufe** in `data-adapter.js` | scheitern zur Laufzeit still |
| **`multer@1.4.5-lts.1`** | deprecated, offene Advisories – Update auf 2.x bewusst nicht mit eingebaut, braucht eigenen Test der Uploads |
| **Root-Login deaktivieren, Monitoring, Supabase archivieren** | aus `TODO_MIGRATION.md` |

---

## 9. Nachtrag 27.10.2026: Fotodokumentation im Shop blieb leer

### Befund

Die Härtung von `api/routes/storage.js` (Punkt 2) hat eine Positivliste
der erlaubten Ordner eingeführt: `invoices`, `costs`, `inventar`,
`documents`. Die Fotos der Shop-Listen liegen aber in `shop-fotos` —
`api/routes/shop-listen.js` legt sie dort ab und das Portal lädt sie
über `/api/v1/storage/shop-fotos/<datei>`. Dieser Ordner stand in
keiner der beiden Listen, deshalb kam auf jedes Bild:

```
GET /api/v1/storage/shop-fotos/kom_a1b2c3d4_1761550000000.jpg
→ 400 {"error":"Unbekannter Ordner: shop-fotos"}
```

Im Portal waren das die leeren Bild-Platzhalter in der Spalte
FOTODOKUMENTATION. Hochgeladen wurden die Fotos weiterhin korrekt, nur
das Ausliefern scheiterte — die Dateien auf dem Server sind alle da.

Zweiter, kleinerer Punkt: der Upload nimmt WebP an, `CONTENT_TYPES`
kannte die Endung nicht. Solche Fotos gingen als
`application/octet-stream` raus und wurden vom Browser ebenfalls nicht
angezeigt.

### Behebung

| Datei | Änderung |
|-------|----------|
| `api/routes/storage.js` | `shop-fotos` in `ERLAUBTE_ORDNER`, in `ORDNER_MODUL` auf das Modul `einnahmen` gelegt (dieselbe Berechtigung, die der Upload prüft), `.webp` in `CONTENT_TYPES` |
| `api/test/storage.test.js` | Test „shop-fotos ist ein erlaubter Ordner" — inklusive Gegenprobe, dass der Ausbruch über `..` im Ordner weiterhin abgewiesen wird |

Die Segment- und Pfadprüfungen gelten unverändert: `shop-fotos` ist nur
ein weiterer erlaubter oberster Ordner, kein Weg daran vorbei.

### Deployment

Nur Backend, keine Migration:

```bash
cd /var/www/kunstmeran/app && git pull
cd api && npm test
pm2 restart kunstmeran-api
```

Danach im Portal unter Shop → Kommission bzw. Besitz prüfen: die
vorhandenen Fotos müssen in der Spalte Fotodokumentation erscheinen,
ein Klick öffnet die Lightbox.

---

## 10. Nachtrag 27.10.2026: Projekte, Bilanzkonten, Shop-Meldungen

Drei Änderungen am selben Tag, unabhängig voneinander. Alle drei nur
Frontend und API, **keine Migration**.

### Projekte lassen sich löschen (`3210ee6`)

Der Knopf gab es, er bewirkte nichts: keine Leseabfrage beachtete
`deleted_at`. Der CRUD-Router kann jetzt Soft-Delete
(`softDeleteSpalte`), eingeschaltet nur für `projects`.

**Danach prüfen:** ein Testprojekt anlegen, löschen — es muss aus der
Liste verschwinden und nach einem Neuladen verschwunden bleiben. In
der Datenbank steht es weiterhin, mit `deleted_at` und `deleted_by`:

```sql
SELECT name, deleted_at, deleted_by FROM projects WHERE deleted_at IS NOT NULL;
```

Gegenprobe, dass sonst nichts betroffen ist: ein Lieferant und ein
Mitglied lassen sich weiterhin löschen (dort bleibt es beim harten
DELETE).

### Bilanzkonten: Auswahl statt Auswendigwissen (`a61a829`)

`GET /budget/konto-bezeichnungen` sortierte nach `konto` statt
`konto_nr` und antwortete deshalb immer mit 500. Das Feld im
Projektformular ist jetzt ein Auswahlfeld mit „Nummer – Bezeichnung";
das Freitextfeld daneben bleibt für Muster wie `22%`.

**Danach prüfen:** ein internes Projekt öffnen — im Auswahlfeld müssen
die Konten des Kontenplans stehen. Eines wählen, „Hinzufügen": in der
Liste darunter steht Nummer **und** Bezeichnung. Dann `22%` ins
Freitextfeld, „Hinzufügen" — muss auch gehen.

### Shop: keine falschen Erfolgsmeldungen mehr (`aa14fe1`)

Kassenabschluss, Anfangsbestand, Excel-Import und „Einkauf bearbeiten"
schrieben in den Browser-Speicher und meldeten Erfolg. Sie melden
jetzt, dass es die Funktion im Portal nicht gibt. Warum nicht
repariert: [SHOP_DURCHSICHT_20261027.md](SHOP_DURCHSICHT_20261027.md),
Abschnitt 2.

**Danach prüfen:** Shop → Kasse → „Abschließen" muss eine rote Meldung
mit Grund bringen, keine grüne.

### Deployment

```bash
cd /var/www/kunstmeran/app && git pull
cd api && npm test
pm2 restart kunstmeran-api
```

Der Versionsparameter in `public/app.html` steht auf `20261027m`.

---

## 11. Nachtrag 27.10.2026: Löschen in den Shop-Listen ist umkehrbar

### Befund

In Kommission und Besitz entfernte `DELETE` die Zeile wirklich,
löschte die Einträge in `shop_fotos` **und verwarf die Dateien im
Storage**. Der Papierkorb kannte nur `datev_bookings` und `invoices`.
In den beiden Listen stehen 346 bzw. 162 aus einer Excel übernommene
Zeilen, an denen mehrere Leute arbeiten — ein Fehlklick kostete eine
Zeile samt Fotos, ohne jeden Weg zurück.

### Behebung (`Migration 20261027e`)

| Teil | Änderung |
|------|----------|
| `20261027e_soft-delete-shop-listen.sql` | `deleted_at` / `deleted_by` auf beide Tabellen, dazu ein `BEFORE DELETE`-Trigger als Sicherheitsnetz für jeden Code-Pfad, der später dazukommt |
| `api/routes/shop-listen.js` | `DELETE` setzt `deleted_at`; **die Fotos bleiben stehen**. Jede Leseabfrage, auch die Handy-Fotoliste, blendet gelöschte Zeilen aus; bearbeiten und Fotos anhängen geht nur bei aktiven Zeilen |
| `api/routes/papierkorb.js` | `GET /papierkorb/shop-listen` und `POST /papierkorb/shop-listen/:liste/:id/wiederherstellen` |
| `public/js/papierkorb.js`, `app.html` | dritter Abschnitt „Shop-Listen" mit Liste, Objekt, Künstler*in/Hersteller*in und Anzahl Fotos |
| `scripts/server/shop-liste-import.sh` | setzt `app.shop_import` — sonst würde das `DELETE` am Anfang der Import-SQL nichts mehr entfernen und der Import legte die neuen Zeilen neben die alten |

Die Fotos bleiben mit Absicht liegen: ein wiederhergestellter Eintrag
ohne seine Fotos wäre nur die halbe Wiederherstellung, und eine
gelöschte Datei ist endgültig weg.

### Deployment

**Mit Migration**, also Reihenfolge beachten:

```bash
cd /var/www/kunstmeran/app && git pull
cd api
npm test
bash ../scripts/server/backup.sh
npm run migrate                      # 20261027e
pm2 restart kunstmeran-api
```

`ALTER TABLE` braucht den Tabelleneigentümer. Bricht der Runner mit
`must be owner of table` ab, den Weg mit eigener Verbindung nehmen:
`scripts/server/README-migrationen.md`.

### Danach prüfen

1. In **Shop → Besitz** eine Zeile mit Foto anklicken und löschen. Sie
   verschwindet aus der Liste.
2. **Papierkorb** öffnen: unter „Shop-Listen" steht sie, mit Objekt,
   Hersteller*in und der Anzahl ihrer Fotos.
3. „Wiederherstellen": die Zeile ist zurück — **mit ihren Fotos**. Das
   ist der eigentliche Punkt.
4. Gegenprobe Import: `shop-liste-import.sh` noch einmal mit demselben
   Ordner laufen lassen. Danach müssen es wieder genau 162 Einträge
   sein, nicht 324.

---

*Review und Umsetzung: 26.10.2026, Nachträge 27.10.2026*
