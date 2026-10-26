# Backup einrichten

Stand: 26.10.2026

Gesichert werden die PostgreSQL-Datenbank und der Storage-Ordner
(Rechnungs-PDFs, Inventar). Script: `scripts/server/backup.sh`

---

## Was das Script macht

| Schritt | Detail |
|---------|--------|
| Datenbank | `pg_dump` im Custom-Format (`-Fc`, komprimiert). Einzelne Tabellen lassen sich daraus wiederherstellen. |
| Prüfung | Jeder Dump wird mit `pg_restore --list` gelesen. Schlägt das fehl, bricht das Script mit Fehler ab – ein nicht wiederherstellbares Backup ist kein Backup. |
| Storage | Nur mit `--storage`: `tar` mit zstd (Fallback gzip), danach vollständig durchgelesen. |
| Rotation | 14 Tage Datenbank, 8 Wochen Storage. |
| Zugangsdaten | Werden aus `/var/www/kunstmeran/app/api/.env` gelesen, ohne die Datei auszuführen. |

Ablage: `/var/backups/kunstmeran/db/` und `/var/backups/kunstmeran/storage/`,
Rechte 700 bzw. 600.

---

## Installation

Das Script liegt nach einem `git pull` bereits auf dem Server unter
`/var/www/kunstmeran/app/scripts/server/backup.sh`:

```bash
sudo cp /var/www/kunstmeran/app/scripts/server/backup.sh /usr/local/bin/kunstmeran-backup.sh
sudo chown root:root /usr/local/bin/kunstmeran-backup.sh
sudo chmod 700 /usr/local/bin/kunstmeran-backup.sh

# Optional, deutlich kleinere Archive:
sudo apt install zstd -y

# Erster Lauf von Hand
sudo /usr/local/bin/kunstmeran-backup.sh --storage
```

Erwartete Ausgabe endet mit `Backup abgeschlossen`. Danach prüfen:

```bash
ls -lh /var/backups/kunstmeran/db/
ls -lh /var/backups/kunstmeran/storage/
```

---

## Cron einrichten

```bash
sudo crontab -e
```

```cron
# Datenbank täglich um 03:17
17 3 * * * /usr/local/bin/kunstmeran-backup.sh >> /var/log/kunstmeran-backup.log 2>&1

# Storage sonntags um 03:47
47 3 * * 0 /usr/local/bin/kunstmeran-backup.sh --storage >> /var/log/kunstmeran-backup.log 2>&1
```

Log-Rotation ergänzen:

```bash
sudo tee /etc/logrotate.d/kunstmeran-backup > /dev/null <<'EOF'
/var/log/kunstmeran-backup.log {
    monthly
    rotate 12
    compress
    missingok
    notifempty
}
EOF
```

---

## Offsite – wichtig

Ein Backup auf derselben Maschine schützt nicht gegen Serververlust. Bei
einem einzelnen Hetzner-VPS mit 7.000+ DATEV-Buchungen und 342
Rechnungs-PDFs ist das der eigentliche Punkt.

Mit einer Hetzner Storage Box:

```bash
# Einmalig: SSH-Key für die Storage Box
sudo ssh-keygen -t ed25519 -f /root/.ssh/id_storagebox -N ""
# Öffentlichen Key im Hetzner-Interface der Storage Box hinterlegen

# Verbindung testen
sudo ssh -p 23 -i /root/.ssh/id_storagebox <benutzer>@<benutzer>.your-storagebox.de ls
```

Dann im Cron-Eintrag die Umgebungsvariablen setzen – das Script überträgt
anschließend selbst:

```cron
17 3 * * * BACKUP_OFFSITE_ZIEL=<benutzer>@<benutzer>.your-storagebox.de:./kunstmeran/ BACKUP_OFFSITE_PORT=23 BACKUP_OFFSITE_SSH_OPTS="-i /root/.ssh/id_storagebox" /usr/local/bin/kunstmeran-backup.sh >> /var/log/kunstmeran-backup.log 2>&1
```

Ohne `BACKUP_OFFSITE_ZIEL` schreibt das Script einen Hinweis ins Log und
sichert nur lokal.

---

## Wiederherstellung

**Vorher prüfen, welcher Dump gebraucht wird:**

```bash
ls -lh /var/backups/kunstmeran/db/
pg_restore --list /var/backups/kunstmeran/db/kunstmeran_20261026_0317.dump | head -40
```

### Einzelne Tabelle

```bash
# Beispiel: nur invoices zurückholen
sudo -u postgres pg_restore \
    --dbname=kunstmeran \
    --table=invoices \
    --data-only \
    --disable-triggers \
    /var/backups/kunstmeran/db/kunstmeran_20261026_0317.dump
```

### Komplette Datenbank

```bash
sudo pm2 stop kunstmeran-api

sudo -u postgres psql -c "ALTER DATABASE kunstmeran RENAME TO kunstmeran_alt_$(date +%Y%m%d);"
sudo -u postgres psql -c "CREATE DATABASE kunstmeran OWNER kunstmeran_app;"

sudo -u postgres pg_restore \
    --dbname=kunstmeran \
    --no-owner \
    --role=kunstmeran_app \
    /var/backups/kunstmeran/db/kunstmeran_20261026_0317.dump

sudo pm2 start kunstmeran-api
```

Die alte Datenbank bleibt unter `kunstmeran_alt_<datum>` liegen, bis
geprüft ist, dass alles läuft. Erst danach löschen.

### Storage

```bash
sudo tar --extract --file=/var/backups/kunstmeran/storage/storage_20261026_0347.tar.zst \
    -C /var/www/kunstmeran/
sudo chown -R www-data:www-data /var/www/kunstmeran/storage
```

---

## Zweimal im Jahr: Rückspielprobe

Ein Backup, das nie zurückgespielt wurde, ist eine Vermutung. Einmal pro
Halbjahr einen Dump in eine Wegwerf-Datenbank einspielen:

```bash
sudo -u postgres createdb kunstmeran_probe
sudo -u postgres pg_restore --dbname=kunstmeran_probe --no-owner \
    /var/backups/kunstmeran/db/<neuester>.dump
sudo -u postgres psql -d kunstmeran_probe -c \
    "SELECT count(*) FROM datev_bookings; SELECT count(*) FROM invoices;"
sudo -u postgres dropdb kunstmeran_probe
```

Die Zahlen mit dem Portal vergleichen. Stand 21.08.2026: 7.010
DATEV-Buchungen, 163 Rechnungen.
