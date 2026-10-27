#!/usr/bin/env bash
# =====================================================================
# Backup Projektsoftware Kunst Meran
# =====================================================================
# Sichert taeglich die PostgreSQL-Datenbank und wochentlich den
# Storage-Ordner (Rechnungs-PDFs, Inventar).
#
# Laeuft auf dem Hetzner-Server. Installation siehe
# docs/BACKUP_ANLEITUNG.md
#
# Aufruf:
#   sudo /usr/local/bin/kunstmeran-backup.sh            # Datenbank
#   sudo /usr/local/bin/kunstmeran-backup.sh --storage   # zusaetzlich Storage
#
# Stand: 26.10.2026
# =====================================================================

set -euo pipefail

# --- Konfiguration ---------------------------------------------------
# Die API laeuft aus dem Git-Klon (pm2 script path:
# /var/www/kunstmeran/app/api/server.js), dort liegt auch die .env.
# /var/www/kunstmeran/api/ ist eine Altlast aus der Migration.
ENV_DATEI="${ENV_DATEI:-/var/www/kunstmeran/app/api/.env}"
STORAGE_DIR="${STORAGE_DIR:-/var/www/kunstmeran/storage}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/kunstmeran}"

# Aufbewahrung
DB_TAGE=14        # Datenbank-Dumps
STORAGE_WOCHEN=8  # Storage-Archive

# Besitzer der fertigen Sicherungen.
# Das Script laeuft als root (Cron), die Dateien sollen aber von einem
# normalen Benutzer per scp abgeholt werden koennen - sonst ist keine
# Kopie ausserhalb des Servers moeglich. Die Rechte bleiben 600 bzw. 700,
# es aendert sich nur der Besitzer. Leer lassen, um das abzuschalten.
# Hinweis: ${VAR-...} ohne Doppelpunkt - damit bleibt ein bewusst leer
# gesetztes BACKUP_BESITZER="" auch wirklich leer (mit :- wuerde der
# Standardwert greifen und die Abschaltung waere wirkungslos).
BACKUP_BESITZER="${BACKUP_BESITZER-kunstmeran}"

ZEITSTEMPEL="$(date +%Y%m%d_%H%M)"
LOG_PRAEFIX="[kunstmeran-backup $(date '+%Y-%m-%d %H:%M:%S')]"

log()   { echo "$LOG_PRAEFIX $*"; }
fehler() { echo "$LOG_PRAEFIX FEHLER: $*" >&2; exit 1; }

# --- Vorbedingungen --------------------------------------------------
command -v pg_dump >/dev/null || fehler "pg_dump nicht gefunden"
[ -r "$ENV_DATEI" ] || fehler "Env-Datei nicht lesbar: $ENV_DATEI"

# DB-Zugangsdaten aus der .env lesen, ohne die Datei auszufuehren
# (sie kann Kommentare und Sonderzeichen enthalten).
hole_wert() {
    local schluessel="$1"
    sed -n "s/^[[:space:]]*${schluessel}[[:space:]]*=[[:space:]]*//p" "$ENV_DATEI" \
        | tail -1 \
        | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

DB_HOST="$(hole_wert DB_HOST)"
DB_PORT="$(hole_wert DB_PORT)"
DB_NAME="$(hole_wert DB_NAME)"
DB_USER="$(hole_wert DB_USER)"
DB_PASSWORD="$(hole_wert DB_PASSWORD)"

[ -n "$DB_NAME" ] || fehler "DB_NAME fehlt in $ENV_DATEI"
[ -n "$DB_USER" ] || fehler "DB_USER fehlt in $ENV_DATEI"

mkdir -p "$BACKUP_DIR/db" "$BACKUP_DIR/storage"
chmod 700 "$BACKUP_DIR"

# --- Datenbank -------------------------------------------------------
DB_ZIEL="$BACKUP_DIR/db/${DB_NAME}_${ZEITSTEMPEL}.dump"

log "Sichere Datenbank $DB_NAME -> $DB_ZIEL"

# Custom-Format (-Fc): komprimiert und mit pg_restore selektiv
# wiederherstellbar (einzelne Tabellen moeglich).
PGPASSWORD="$DB_PASSWORD" pg_dump \
    --host="${DB_HOST:-localhost}" \
    --port="${DB_PORT:-5432}" \
    --username="$DB_USER" \
    --dbname="$DB_NAME" \
    --format=custom \
    --compress=9 \
    --file="$DB_ZIEL"

chmod 600 "$DB_ZIEL"

# Dump auf Lesbarkeit pruefen - ein nicht wiederherstellbares Backup
# ist kein Backup.
PGPASSWORD="$DB_PASSWORD" pg_restore --list "$DB_ZIEL" >/dev/null \
    || fehler "Dump ist nicht lesbar: $DB_ZIEL"

GROESSE="$(du -h "$DB_ZIEL" | cut -f1)"
log "Datenbank gesichert ($GROESSE), Dump lesbar"

# Alte Dumps entfernen
ANZ_ALT="$(find "$BACKUP_DIR/db" -name '*.dump' -mtime +"$DB_TAGE" | wc -l)"
if [ "$ANZ_ALT" -gt 0 ]; then
    find "$BACKUP_DIR/db" -name '*.dump' -mtime +"$DB_TAGE" -delete
    log "$ANZ_ALT Dump(s) aelter als $DB_TAGE Tage entfernt"
fi

# --- Storage (nur mit --storage) -------------------------------------
if [ "${1:-}" = "--storage" ]; then
    if [ -d "$STORAGE_DIR" ]; then
        # Kompressionsverfahren vor dem Logging festlegen, damit Meldung
        # und tatsaechlicher Dateiname uebereinstimmen.
        if command -v zstd >/dev/null; then
            STORAGE_ZIEL="$BACKUP_DIR/storage/storage_${ZEITSTEMPEL}.tar.zst"
            TAR_KOMPRESSION="--zstd"
        else
            STORAGE_ZIEL="$BACKUP_DIR/storage/storage_${ZEITSTEMPEL}.tar.gz"
            TAR_KOMPRESSION="--gzip"
        fi

        log "Sichere Storage $STORAGE_DIR -> $STORAGE_ZIEL"
        tar --create "$TAR_KOMPRESSION" --file="$STORAGE_ZIEL" \
            -C "$(dirname "$STORAGE_DIR")" "$(basename "$STORAGE_DIR")"

        chmod 600 "$STORAGE_ZIEL"

        # Archiv wirklich durchlesen - erkennt abgebrochene Schreibvorgaenge
        tar --list --file="$STORAGE_ZIEL" >/dev/null \
            || fehler "Storage-Archiv ist nicht lesbar: $STORAGE_ZIEL"

        log "Storage gesichert ($(du -h "$STORAGE_ZIEL" | cut -f1)), Archiv lesbar"

        find "$BACKUP_DIR/storage" -name 'storage_*' -mtime +"$((STORAGE_WOCHEN * 7))" -delete
    else
        log "Storage-Ordner nicht gefunden, uebersprungen: $STORAGE_DIR"
    fi
fi

# --- Besitzer setzen -------------------------------------------------
# Damit die Sicherungen per scp vom Arbeitsplatz abgeholt werden koennen.
if [ -n "$BACKUP_BESITZER" ] && id "$BACKUP_BESITZER" >/dev/null 2>&1; then
    chown -R "$BACKUP_BESITZER":"$BACKUP_BESITZER" "$BACKUP_DIR"
    log "Besitzer der Sicherungen: $BACKUP_BESITZER (Rechte unveraendert 700/600)"
elif [ -n "$BACKUP_BESITZER" ]; then
    log "Warnung: Benutzer $BACKUP_BESITZER existiert nicht, Besitzer unveraendert"
fi

# --- Offsite ---------------------------------------------------------
# Ein Backup auf derselben Maschine schuetzt nicht gegen Serververlust.
# Sobald eine Storage Box oder ein anderes Ziel eingerichtet ist, hier
# aktivieren (siehe docs/BACKUP_ANLEITUNG.md):
#
# rsync -az --delete -e "ssh -p 23 -i /root/.ssh/id_storagebox" \
#     "$BACKUP_DIR/" <benutzer>@<benutzer>.your-storagebox.de:./kunstmeran/
#
if [ -n "${BACKUP_OFFSITE_ZIEL:-}" ]; then
    log "Uebertrage nach $BACKUP_OFFSITE_ZIEL"
    rsync -az --delete -e "ssh -p ${BACKUP_OFFSITE_PORT:-22} ${BACKUP_OFFSITE_SSH_OPTS:-}" \
        "$BACKUP_DIR/" "$BACKUP_OFFSITE_ZIEL"
    log "Offsite-Uebertragung abgeschlossen"
else
    log "Hinweis: kein Offsite-Ziel gesetzt (BACKUP_OFFSITE_ZIEL)"
fi

log "Backup abgeschlossen"
