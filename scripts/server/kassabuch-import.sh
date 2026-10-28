#!/usr/bin/env bash
# =====================================================================
# Kassabuch (Tagesinkasso) ins Portal einspielen
# =====================================================================
# Spielt einen von database/import/import_kassabuch.py erzeugten Ordner
# ein. Der Ordner enthaelt:
#
#     <ordner>/
#       kassabuch_import.sql
#       Pruefbericht_Kassabuch.md
#
# ACHTUNG: Die SQL ersetzt alle Tage des betreffenden Jahres - sie
# beginnt mit DELETE. Deshalb zieht das Script vorher ein Backup und
# fragt nach.
#
# Aufruf auf dem Server:
#   cd /var/www/kunstmeran/app
#   sudo bash scripts/server/kassabuch-import.sh ~/kassabuch
#
# Stand: 28.10.2026
# =====================================================================

set -euo pipefail

ENV_DATEI="${ENV_DATEI:-/var/www/kunstmeran/app/api/.env}"
BACKUP_SCRIPT="${BACKUP_SCRIPT:-$(dirname "$0")/backup.sh}"

OHNE_RUECKFRAGE=0
if [ "${1:-}" = "--ja" ]; then OHNE_RUECKFRAGE=1; shift; fi
ORDNER="${1:-}"

log()    { echo "[kassabuch $(date '+%H:%M:%S')] $*"; }
fehler() { echo "[kassabuch] FEHLER: $*" >&2; exit 1; }

[ -n "$ORDNER" ] || fehler "Kein Ordner angegeben. Aufruf: $0 [--ja] <ordner>"
[ -d "$ORDNER" ] || fehler "Ordner nicht gefunden: $ORDNER"
command -v psql >/dev/null || fehler "psql nicht gefunden"
[ -r "$ENV_DATEI" ] || fehler "Env-Datei nicht lesbar: $ENV_DATEI"

SQL_DATEI="$ORDNER/kassabuch_import.sql"
[ -r "$SQL_DATEI" ] || fehler "kassabuch_import.sql fehlt in $ORDNER"

if grep -qiE '^[[:space:]]*(DROP|ALTER|TRUNCATE)[[:space:]]' "$SQL_DATEI"; then
    fehler "Die SQL enthaelt DROP/ALTER/TRUNCATE - bitte von Hand pruefen"
fi

TAGE="$(grep -c '^INSERT INTO shop_tagesinkasso ' "$SQL_DATEI" || true)"
[ "$TAGE" -gt 0 ] || fehler "Keine INSERT-Zeilen gefunden"
JAHR="$(sed -n 's/.*EXTRACT(YEAR FROM datum) = \([0-9]\{4\}\).*/\1/p' "$SQL_DATEI" | head -1)"
[ -n "$JAHR" ] || fehler "Jahr nicht aus der SQL lesbar"

# --- DB-Zugangsdaten (wie backup.sh: lesen, nicht ausfuehren) --------
hole_wert() {
    sed -n "s/^[[:space:]]*${1}[[:space:]]*=[[:space:]]*//p" "$ENV_DATEI" \
        | tail -1 | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}
DB_HOST="$(hole_wert DB_HOST)"; DB_PORT="$(hole_wert DB_PORT)"
DB_NAME="$(hole_wert DB_NAME)"; DB_USER="$(hole_wert DB_USER)"
export PGPASSWORD="$(hole_wert DB_PASSWORD)"
[ -n "$DB_NAME" ] || fehler "DB_NAME fehlt in $ENV_DATEI"
PSQL=(psql -v ON_ERROR_STOP=1 -h "${DB_HOST:-localhost}" -p "${DB_PORT:-5432}" -U "$DB_USER" -d "$DB_NAME")

# Gibt es die Tabellen? Ohne diese Pruefung bricht es mit einem rohen
# psql-Fehler ab und sagt nicht, was zu tun ist.
for TABELLE in shop_tagesinkasso shop_kassa_vortrag; do
    if [ "$("${PSQL[@]}" -tAc "SELECT to_regclass('${TABELLE}') IS NOT NULL")" != "t" ]; then
        cat >&2 <<HINWEIS
[kassabuch] FEHLER: die Tabelle ${TABELLE} gibt es in ${DB_NAME} nicht.

Die Migration ist noch nicht eingespielt:

    cd /var/www/kunstmeran/app/api
    npm run migrate:status      # 20261028_kassabuch.sql muss offen stehen
    npm run migrate

Danach dieses Script noch einmal aufrufen. Es wurde nichts veraendert.
HINWEIS
        exit 1
    fi
done

VORHER="$("${PSQL[@]}" -tAc "SELECT COUNT(*) FROM shop_tagesinkasso WHERE EXTRACT(YEAR FROM datum) = ${JAHR}")"

cat <<INFO

  Jahr:            $JAHR
  Tage neu:        $TAGE   (im Portal jetzt: $VORHER - die werden ersetzt)
  Datenbank:       $DB_NAME auf ${DB_HOST:-localhost}
  Pruefbericht:    $ORDNER/Pruefbericht_Kassabuch.md

INFO
if [ "$OHNE_RUECKFRAGE" -eq 0 ]; then
    read -r -p "Einspielen? Die $VORHER vorhandenen Tage des Jahres $JAHR werden ersetzt. [tippe JA] " antwort
    [ "$antwort" = "JA" ] || { log "Abgebrochen."; exit 1; }
fi

if [ -r "$BACKUP_SCRIPT" ]; then
    log "Backup..."
    bash "$BACKUP_SCRIPT" >/dev/null || fehler "Backup fehlgeschlagen - nichts eingespielt"
else
    fehler "Backup-Script nicht lesbar: $BACKUP_SCRIPT"
fi

log "SQL einspielen..."
"${PSQL[@]}" -f "$SQL_DATEI"

NACHHER="$("${PSQL[@]}" -tAc "SELECT COUNT(*) FROM shop_tagesinkasso WHERE EXTRACT(YEAR FROM datum) = ${JAHR}")"
[ "$NACHHER" -eq "$TAGE" ] \
    || fehler "Nach dem Einspielen stehen $NACHHER Tage in der Datenbank, erwartet waren $TAGE"

log "Fertig: $NACHHER Tage im Jahr $JAHR."
"${PSQL[@]}" -c "SELECT TO_CHAR(datum,'YYYY-MM') AS monat, COUNT(*) AS tage,
                        SUM(COALESCE(eintritte,0)+COALESCE(bild_vermietung,0)+COALESCE(shop_4,0)
                           +COALESCE(shop_art74,0)+COALESCE(shop_22,0)+COALESCE(veranstaltungen,0)
                           +COALESCE(bartaetigkeit,0)+COALESCE(unterhaltung,0)+COALESCE(workshop,0)) AS inkasso
                   FROM shop_tagesinkasso WHERE EXTRACT(YEAR FROM datum) = ${JAHR}
                  GROUP BY 1 ORDER BY 1"
