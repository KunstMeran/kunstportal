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

## Die drei Ebenen

Stand 26.10.2026 greifen drei voneinander unabhängige Sicherungen. Sie
decken verschiedene Schadensfälle ab und ersetzen einander nicht:

| Ebene | Was | Schützt gegen | Schützt **nicht** gegen |
|-------|-----|---------------|-------------------------|
| **Hetzner Cloud Backup** | täglicher Server-Snapshot, 7 Slots, 18:46 UTC, ca. 1,4 GB | Serververlust, Plattendefekt, verkorkstes System | einzelne zerschossene Tabelle (nur ganzer Server zurück, alles seither verloren); Ausfall oder Accountproblem bei Hetzner |
| **`backup.sh` auf dem Server** | täglicher `pg_dump`, wöchentlich Storage | Fehlimport, gelöschte Datensätze, "wie war das letzte Woche" – einzelne Tabellen wiederherstellbar, transaktionskonsistent | Serververlust (liegt mit drauf) |
| **`Backup-Abholen.ps1` am Arbeitsplatz** | zieht die Dumps nach OneDrive | Totalausfall bei Hetzner, Accountproblem | nichts weiter – das ist die letzte Rückfalllinie |

Ein Snapshot im laufenden Betrieb ist nur absturzkonsistent: PostgreSQL
kommt damit in aller Regel klar, garantiert ist es nicht. Der `pg_dump`
ist die verlässliche Quelle für die Daten, der Snapshot die schnelle
Quelle für den ganzen Server.

---

## Offsite: Kopie auf den Arbeitsplatz

Server-Sicherung und Hetzner-Snapshot liegen bei derselben Partei. Diese
dritte Ebene holt die Dumps auf den Windows-Rechner, von wo OneDrive sie
zu Microsoft synchronisiert.

Bewusst in dieser Richtung: der Arbeitsplatz holt, der Server schickt
nicht. So liegen keine fremden Zugangsdaten auf dem Server – wird er
übernommen, kommt der Angreifer nicht an die Offsite-Kopie.

### Voraussetzung auf dem Server

Die Sicherungen liegen mit `700`/`600` unter `/var/backups/kunstmeran`.
`backup.sh` setzt den Besitzer auf `kunstmeran` (Variable
`BACKUP_BESITZER`), damit `scp` sie lesen kann. Die Rechte bleiben
unverändert – niemand sonst kommt heran.

```bash
# Nach dem naechsten Backup-Lauf pruefen
sudo ls -l /var/backups/kunstmeran/db | head
# Besitzer muss kunstmeran sein, Rechte 600
```

### Einrichtung am Arbeitsplatz

```powershell
# 1) Ist der OpenSSH-Client da?
where.exe ssh

# 2) Verbindung ohne Passwort testen
ssh -i "$env:USERPROFILE\.ssh\id_hetzner" kunstmeran@2.28.22.217 "ls /var/backups/kunstmeran/db"

# 3) Trockenlauf - uebertraegt nichts, zeigt nur was passieren wuerde
cd "<Repo>\scripts\windows"
.\Backup-Abholen.ps1 -NurTesten

# 4) Echter Lauf, einmal mit Storage
.\Backup-Abholen.ps1 -MitStorage
```

Kommt bei Schritt 2 eine Passwortabfrage, ist der Schlüssel nicht
hinterlegt oder der Pfad ein anderer – dann `-SshSchluessel` setzen. Das
Script bricht bei einer Passwortabfrage bewusst ab (`BatchMode=yes`),
damit es als geplante Aufgabe nicht unbemerkt hängen bleibt.

Standard-Zielordner:
`%OneDrive%\A_Controlling Solutions\Projekte\Kunsthaus Meran\Kostenanalyse\Backups`
– bewusst außerhalb des Git-Repos. Daneben liegt `backup-abholen.log`.

### Als geplante Aufgabe

In PowerShell **als Administrator**:

```powershell
$skript = "<Repo>\scripts\windows\Backup-Abholen.ps1"

$aktion = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$skript`" -MitStorage"

# Werktags 12:30 - mittags laeuft der Rechner eher als frueh morgens
$zeitplan = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At 12:30

# Verpasste Laeufe nachholen, falls der Rechner aus war
$einstellungen = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable

Register-ScheduledTask -TaskName "Kunst Meran Backup abholen" `
    -Action $aktion -Trigger $zeitplan -Settings $einstellungen `
    -Description "Holt die Datenbank-Sicherungen des Portals vom Hetzner-Server nach OneDrive"
```

Prüfen:

```powershell
Get-ScheduledTask -TaskName "Kunst Meran Backup abholen" | Get-ScheduledTaskInfo
Get-Content "$env:OneDrive\A_Controlling Solutions\Projekte\Kunsthaus Meran\Kostenanalyse\Backups\backup-abholen.log" -Tail 20
```

Das Script meldet im Protokoll eine Warnung, wenn der neueste Dump älter
als 48 Stunden ist. Das ist die Stelle, an der auffällt, dass auf dem
Server etwas nicht mehr läuft – ohne diese Prüfung merkt man den Ausfall
einer Sicherung erst, wenn man sie braucht.

### Alternative: Hetzner Storage Box

Wenn der Arbeitsplatz zu selten läuft, geht auch der direkte Weg vom
Server. Dann liegen allerdings Zugangsdaten auf dem Server, und die Box
ist wieder Hetzner:

```bash
sudo ssh-keygen -t ed25519 -f /root/.ssh/id_storagebox -N ""
# Oeffentlichen Key im Hetzner-Interface der Storage Box hinterlegen
sudo ssh -p 23 -i /root/.ssh/id_storagebox <benutzer>@<benutzer>.your-storagebox.de ls
```

Im Cron-Eintrag ergänzen, das Script überträgt dann selbst:

```cron
17 3 * * * BACKUP_OFFSITE_ZIEL=<benutzer>@<benutzer>.your-storagebox.de:./kunstmeran/ BACKUP_OFFSITE_PORT=23 BACKUP_OFFSITE_SSH_OPTS="-i /root/.ssh/id_storagebox" /usr/local/bin/kunstmeran-backup.sh >> /var/log/kunstmeran-backup.log 2>&1
```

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
