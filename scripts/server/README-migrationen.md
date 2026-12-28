# Migrationen einspielen

Im Normalfall erledigt das `scripts/server/deploy.sh` mit (seit
28.12.2026, siehe `docs/AENDERUNGEN_DEPLOY_SCRIPT_20261228.md`).

Von Hand:

```bash
cd /var/www/kunstmeran/app && git pull
cd api
npm test                    # erst wenn die Tests durch sind
./../scripts/server/backup.sh   # oder der Cron-Stand von heute Nacht
npm run migrate:status      # was ist offen?
npm run migrate
pm2 restart kunstmeran-api
```

Jede Migration läuft in ihrer eigenen Transaktion. Bricht eine ab, ist
sie vollständig zurückgerollt und **nicht** als eingespielt vermerkt –
der Stand bleibt also sauber, und die vorherigen Migrationen bleiben
eingespielt.

---

## Bricht der Runner ab: NICHT neu starten

```
Fehler: Migration 20261027e_... fehlgeschlagen: must be owner of table shop_kommission
```

Die abgebrochene Migration ist vollständig zurückgerollt — der
Datenbankstand ist sauber. **Der Reflex, danach trotzdem
`pm2 restart` zu tippen, ist der Fehler.** Dann läuft neuer Code gegen
die alte Datenbank, und was die neue Spalte braucht, antwortet mit
`400 Unbekannte Spalte` oder, wenn der Code auf die Spalte *filtert*,
mit `500`. Am 27.10.2026 waren so zweimal Funktionen für eine
Viertelstunde tot — beim zweiten Mal die kompletten Shop-Listen.

Richtige Reihenfolge nach einem Abbruch:

1. Den laufenden Prozess **in Ruhe lassen**. Er läuft mit dem alten
   Code gegen die alte Datenbank und ist in sich stimmig.
2. Die Migration nachziehen (siehe unten).
3. Erst dann `pm2 restart kunstmeran-api`.

Wer schon neu gestartet hat: nicht schlimm, nichts kaputt, aber bis
die Migration durch ist, sind die betroffenen Funktionen nicht
benutzbar. Also zügig Schritt 2.

---

## Rechte: "must be owner of table"

```
Fehler: Migration 20261026_... fehlgeschlagen: must be owner of table datev_bookings
```

`ALTER TABLE`, `CREATE TRIGGER`, `DROP INDEX` und `ALTER COLUMN` darf in
PostgreSQL nur der **Eigentümer** der Tabelle. Der Anwendungsbenutzer aus
`api/.env` ist das nicht – ihm wurden seine Rechte per `GRANT` gegeben.
Solche Migrationen brauchen deshalb eine Verbindung mit mehr Rechten.

### Weg 1: Runner mit eigener Verbindung (bevorzugt)

```bash
cd /var/www/kunstmeran/app/api
sudo -u postgres \
  MIGRATE_DATABASE_URL="postgresql:///kunstmeran?host=/var/run/postgresql" \
  node scripts/migrate.js
```

`MIGRATE_DATABASE_URL` hat Vorrang vor den `DB_*`-Werten aus `.env`. Die
Form ohne Host-Angabe nutzt den Unix-Socket, dort greift Peer-Auth –
deshalb kein Passwort nötig, und deshalb muss es `sudo -u postgres` sein.

`.env` wird dabei nicht gebraucht und auch nicht gelesen (der Benutzer
`postgres` darf sie wegen `chmod 640` ohnehin nicht lesen – das ist
richtig so).

### Weg 2: von Hand, dann vermerken

Wenn Weg 1 scheitert (kein `node` im Pfad von `postgres`, Verzeichnis
nicht lesbar):

```bash
sudo -u postgres psql -d kunstmeran \
  -v ON_ERROR_STOP=1 \
  -f /var/www/kunstmeran/app/database/migrations/<datei>.sql
```

**Danach unbedingt vermerken**, sonst versucht der Runner es beim
nächsten Mal erneut:

```bash
cd /var/www/kunstmeran/app/api
npm run migrate -- --mark <datei>.sql
```

`--mark` schreibt nur den Eintrag mit Checksumme, es führt nichts aus.
Genau dieser Schritt ist am 26.10.2026 vergessen worden: zwei
Migrationen liefen per psql, bevor es den Runner gab, und standen danach
als "offen" in der Liste.

> `--mark` ist nicht `--baseline`. `--baseline` markiert **alle**
> vorhandenen Dateien und ist nur beim erstmaligen Einführen richtig.

---

## Neue Tabellen brauchen GRANTs

Wird eine Tabelle als `postgres` angelegt, gehört sie `postgres`. Ein
früher einmal erteiltes

```sql
GRANT ALL ON ALL TABLES IN SCHEMA public TO kunstmeran;
```

gilt **nur für die damals vorhandenen** Tabellen, nicht für später
angelegte. Eine neue Tabelle ist für die Anwendung dann unsichtbar, und
der Fehler zeigt sich erst, wenn jemand die Funktion benutzt:

```
permission denied for table <name>
```

Deshalb gehört in jede Migration, die eine Tabelle oder eine Sequenz
anlegt, ein ausdrücklicher GRANT – siehe `20261026b_import-laeufe.sql`
als Vorlage.

Auf diesem Server heißt die Anwendungsrolle **`kunstmeran_app`**, die
Tabellen gehören **`postgres`**, und die Rechte sind pro Tabelle erteilt.
Stand 26.10.2026 gab es keine Default-Privilegien – das hat
`20261026g_rechte-nachziehen.sql` nachgeholt. Die Migration meldet dabei
als WARNING, welche Tabellen vorher nicht lesbar waren; diese Liste ist
die eigentliche Diagnose.

Dauerhaft lösen lässt sich das mit Default-Privilegien:

```sql
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO kunstmeran;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO kunstmeran;
```

Das wirkt für alles, was `postgres` ab dann anlegt. Für Objekte, die ein
anderer Benutzer anlegt, braucht es einen eigenen Block – die
Default-Privilegien hängen am erzeugenden Benutzer, nicht an der
Datenbank.

---

## Vor dem Einspielen prüfen

```bash
npm run migrate:status
```

Vier Zustände:

| Anzeige      | Bedeutung                                                  |
|--------------|------------------------------------------------------------|
| `offen`      | wird beim nächsten `npm run migrate` ausgeführt             |
| `ABWEICHUNG` | Datei nach dem Einspielen geändert – nicht korrigieren, neue Migration schreiben |
| `verwaist`   | in der Datenbank vermerkt, Datei fehlt – meist ein unvollständiger `git pull` |
| (nichts)     | eingespielt                                                 |

## Neue Migrationen schreiben

- Dateiname mit `JJJJMMTT`-Präfix, damit die alphabetische Reihenfolge
  der zeitlichen entspricht. Bei mehreren am selben Tag: `b`, `c`, `d`.
- **Kein `BEGIN;` / `COMMIT;`.** Der Runner fasst die Datei ein, und dann
  sind Migration und Eintrag in `schema_migrations` in *einer*
  Transaktion. Bringt die Datei ihre eigene Transaktion mit, verwaltet
  sie sich selbst – PostgreSQL kennt keine verschachtelten
  Transaktionen, das `COMMIT` der Datei würde sonst die äußere beenden.
  Beides funktioniert, der Runner erkennt es; das Einfassen durch den
  Runner ist die sauberere Variante. Die sieben Migrationen vom
  26.10.2026 bringen ihr `BEGIN`/`COMMIT` mit und bleiben so, weil eine
  Änderung ihre Checksumme verändern würde.
- Wiederholbar schreiben: `IF NOT EXISTS`, `CREATE OR REPLACE`,
  `DROP TRIGGER IF EXISTS` vor `CREATE TRIGGER`, und Fremdschlüssel
  gegen `pg_constraint` prüfen. Ein zweiter Lauf soll fehlerfrei
  durchlaufen und nichts verändern.
- Bei neuen Tabellen die GRANTs nicht vergessen (siehe oben).
- Oben hinschreiben, **warum** die Migration existiert – welches
  Fehlerbild sie behebt. Das ist in sechs Monaten mehr wert als die
  Beschreibung, was sie tut.
- Diagnose mit `RAISE NOTICE` / `RAISE WARNING` ausgeben. Der Runner
  reicht beides durch und wiederholt alle WARNINGs am Ende noch einmal.

## Migrationen vorher trocken durchspielen

Vor dem Einspielen auf dem Server lohnt ein Lauf gegen eine leere
PostgreSQL-Instanz mit nachgebautem Schema – zweimal hintereinander,
damit auch die Wiederholbarkeit geprüft ist. Am 26.10.2026 hat das zwei
Fehler gefunden, die auf dem Server abgebrochen wären: eine
Zählvariable, die mit einem Spaltenalias kollidierte, und eine fehlende
Rechtevergabe.

---

## "Eingespielt" heisst nicht immer eingespielt

`migrate:baseline` hakt **alle** Dateien im Ordner als eingespielt ab,
ohne sie auszufuehren. Das ist beim Einfuehren des Runners auf einem
bestehenden Server richtig — aber jede Datei, die damals im Ordner lag
und noch *nicht* gelaufen war, gilt seither faelschlich als erledigt.
`migrate:status` meldet sie nie wieder als offen.

Am 27.10.2026 ist genau das aufgefallen: `create-shop-besitz.sql`
(vom 05.10.) stand unter den 72 eingespielten, die Tabelle
`shop_besitz` gab es aber nicht. Der Import der Besitz-Liste brach ab
mit `relation "shop_besitz" does not exist`.

### Gegenprobe

Welche Tabellen fehlen, die laut den `create-*.sql` existieren
muessten? Die Liste stammt aus den Migrationsdateien selbst:

```bash
cd /var/www/kunstmeran/app
sudo -u postgres psql -d kunstmeran -v ON_ERROR_STOP=1 <<SQL
SELECT t FROM unnest(ARRAY[$(
    grep -h -o 'CREATE TABLE \(IF NOT EXISTS \)\?[a-z_]*' database/migrations/create-*.sql \
      | sed 's/.*[ ]//' | sort -u | sed "s/.*/'&'/" | paste -sd,
)]) AS t
WHERE to_regclass(t) IS NULL;
SQL
```

`(0 rows)` heisst: alles da. Sonst die genannte Migration von Hand
einspielen — die `create-*.sql` legen mit `IF NOT EXISTS` an und sind
gefahrlos wiederholbar:

```bash
sudo -u postgres psql -d kunstmeran -f database/migrations/create-<name>.sql
```

Ein Eintrag in `schema_migrations` ist danach nicht noetig: die Datei
steht ja schon drin. Falsch ist nur gewesen, dass sie drinstand, bevor
sie gelaufen war.

### Beim naechsten Baseline

`migrate:baseline` nur auf einem Stand aufrufen, von dem man weiss,
dass er wirklich eingespielt ist — und danach einmal die Gegenprobe
oben laufen lassen.
