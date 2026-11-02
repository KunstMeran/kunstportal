#!/usr/bin/env bash
# =====================================================================
# Shop-Liste aus der Excel ins Portal einspielen
# =====================================================================
# Spielt einen von database/import/import_shop_*.py erzeugten Ordner
# ein: die SQL-Datei in die Datenbank, die Fotos nach
# STORAGE_PATH/shop-fotos.
#
# Der Ordner sieht so aus (so legt ihn das Python-Script an):
#
#     <ordner>/
#       besitz_import.sql     (oder kommission_import.sql)
#       fotos/                bes_*.jpg bzw. kom_*.jpg
#       Pruefbericht_*.md
#
# ACHTUNG: Die SQL-Datei ersetzt ALLE Eintraege ihrer Liste - sie
# beginnt mit DELETE. Aenderungen, die seit dem Erzeugen im Portal
# gemacht wurden, gehen damit verloren. Deshalb zieht das Script vorher
# ein Backup und fragt nach.
#
# Aufruf auf dem Server:
#   cd /var/www/kunstmeran/app
#   sudo ./scripts/server/shop-liste-import.sh ~/shop-import/besitz
#
# Ohne Rueckfrage (z.B. im Protokoll eines geplanten Laufs):
#   sudo ./scripts/server/shop-liste-import.sh --ja ~/shop-import/besitz
#
# Stand: 27.10.2026
# =====================================================================

set -euo pipefail

ENV_DATEI="${ENV_DATEI:-/var/www/kunstmeran/app/api/.env}"
STORAGE_DIR="${STORAGE_DIR:-/var/www/kunstmeran/storage}"
FOTO_DIR="$STORAGE_DIR/shop-fotos"
BACKUP_SCRIPT="${BACKUP_SCRIPT:-$(dirname "$0")/backup.sh}"
# Besitzer wie beim uebrigen Storage: Caddy und die API lesen ueber die
# Gruppe, schreiben tut der Dienstbenutzer.
DATEI_BESITZER="${DATEI_BESITZER-kunstmeran:www-data}"

OHNE_RUECKFRAGE=0
if [ "${1:-}" = "--ja" ]; then OHNE_RUECKFRAGE=1; shift; fi
ORDNER="${1:-}"

log()    { echo "[shop-import $(date '+%H:%M:%S')] $*"; }
fehler() { echo "[shop-import] FEHLER: $*" >&2; exit 1; }

# --- Vorbedingungen --------------------------------------------------
[ -n "$ORDNER" ]   || fehler "Kein Ordner angegeben. Aufruf: $0 [--ja] <ordner>"
[ -d "$ORDNER" ]   || fehler "Ordner nicht gefunden: $ORDNER"
command -v psql >/dev/null || fehler "psql nicht gefunden"
[ -r "$ENV_DATEI" ] || fehler "Env-Datei nicht lesbar: $ENV_DATEI"

# Genau eine *_import.sql muss im Ordner liegen.
mapfile -t SQL_DATEIEN < <(find "$ORDNER" -maxdepth 1 -name '*_import.sql' | sort)
[ "${#SQL_DATEIEN[@]}" -eq 1 ] \
    || fehler "Es muss genau eine *_import.sql im Ordner liegen, gefunden: ${#SQL_DATEIEN[@]}"
SQL_DATEI="${SQL_DATEIEN[0]}"
LISTE="$(basename "$SQL_DATEI" _import.sql)"

case "$LISTE" in
    besitz|kommission|buecher_kommission|buecher_besitz) ;;
    *) fehler "Unbekannte Liste '$LISTE' - erwartet besitz, kommission, buecher_kommission oder buecher_besitz" ;;
esac

# Die SQL darf nur die eigene Liste anfassen. Das ist die Gegenprobe
# dazu, dass die Datei von Hand bearbeitet worden sein koennte.
if grep -qiE '^[[:space:]]*(DROP|ALTER|TRUNCATE)[[:space:]]' "$SQL_DATEI"; then
    fehler "Die SQL enthaelt DROP/ALTER/TRUNCATE - bitte von Hand pruefen: $SQL_DATEI"
fi

EINTRAEGE="$(grep -c "^INSERT INTO shop_${LISTE} " "$SQL_DATEI" || true)"
# Nur die Fotos aus der Excel zaehlen: die SQL haengt am Ende auch die
# Fotos wieder an, die im Portal dazugekommen sind - das ist ein
# INSERT ... SELECT ohne eigene Datei und darf hier nicht mitzaehlen.
FOTO_ZEILEN="$(grep -c '^INSERT INTO shop_fotos .*VALUES (' "$SQL_DATEI" || true)"
FOTO_DATEIEN=0
[ -d "$ORDNER/fotos" ] && FOTO_DATEIEN="$(find "$ORDNER/fotos" -maxdepth 1 -type f | wc -l)"

[ "$EINTRAEGE" -gt 0 ] || fehler "Keine INSERT-Zeilen fuer shop_${LISTE} gefunden"
if [ "$FOTO_ZEILEN" -ne "$FOTO_DATEIEN" ]; then
    fehler "Die SQL erwartet $FOTO_ZEILEN Fotos, im Ordner fotos/ liegen $FOTO_DATEIEN"
fi

# Jede in der SQL genannte Datei muss es auch wirklich geben - sonst
# stehen hinterher Eintraege in der Datenbank, deren Bild 404 liefert.
FEHLENDE=0
while IFS= read -r name; do
    [ -f "$ORDNER/fotos/$name" ] || { echo "  fehlt: $name"; FEHLENDE=$((FEHLENDE + 1)); }
done < <(grep -o "shop-fotos/[^']*" "$SQL_DATEI" | sed 's|shop-fotos/||' | sort -u)
[ "$FEHLENDE" -eq 0 ] || fehler "$FEHLENDE in der SQL genannte Fotos fehlen im Ordner"

# --- DB-Zugangsdaten (wie backup.sh: lesen, nicht ausfuehren) --------
hole_wert() {
    sed -n "s/^[[:space:]]*${1}[[:space:]]*=[[:space:]]*//p" "$ENV_DATEI" \
        | tail -1 | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}
DB_HOST="$(hole_wert DB_HOST)"; DB_PORT="$(hole_wert DB_PORT)"
DB_NAME="$(hole_wert DB_NAME)"; DB_USER="$(hole_wert DB_USER)"
DB_PASSWORD="$(hole_wert DB_PASSWORD)"
[ -n "$DB_NAME" ] || fehler "DB_NAME fehlt in $ENV_DATEI"

export PGPASSWORD="$DB_PASSWORD"
PSQL=(psql -v ON_ERROR_STOP=1 -h "${DB_HOST:-localhost}" -p "${DB_PORT:-5432}" -U "$DB_USER" -d "$DB_NAME")

# Gibt es die Zieltabellen ueberhaupt? Ohne diese Pruefung bricht das
# Script weiter unten mit einem rohen psql-Fehler ab
# ("relation shop_besitz does not exist") und sagt nicht, was zu tun
# ist. Genau so ist es am 27.10.2026 passiert: die Migration
# create-shop-besitz.sql war nie eingespielt.
for TABELLE in "shop_${LISTE}" shop_fotos shop_fotos_verwaist; do
    VORHANDEN="$("${PSQL[@]}" -tAc "SELECT to_regclass('${TABELLE}') IS NOT NULL")"
    if [ "$VORHANDEN" != "t" ]; then
        cat >&2 <<HINWEIS
[shop-import] FEHLER: die Tabelle ${TABELLE} gibt es in der Datenbank ${DB_NAME} nicht.

Die passende Migration ist noch nicht eingespielt:

    shop_besitz                  -> database/migrations/create-shop-besitz.sql
    shop_kommission, shop_fotos  -> database/migrations/create-shop-listen.sql
    shop_buecher_*               -> database/migrations/20261102_buecher-listen.sql
    shop_fotos_verwaist          -> database/migrations/20261102_buecher-listen.sql

So pruefen und nachholen:

    cd /var/www/kunstmeran/app/api
    npm run migrate:status          # steht die Datei als "offen"?
    npm run migrate

Steht sie faelschlich als eingespielt (z.B. durch ein frueheres
migrate:baseline), dann die Datei einmal von Hand einspielen - sie legt
die Tabelle mit IF NOT EXISTS an und ist gefahrlos wiederholbar:

    sudo -u postgres psql -d ${DB_NAME} -f ../database/migrations/create-shop-besitz.sql

Danach dieses Script noch einmal aufrufen. Es wurde nichts veraendert.
HINWEIS
        exit 1
    fi
done

VORHER="$("${PSQL[@]}" -tAc "SELECT COUNT(*) FROM shop_${LISTE}")"

# --- Rueckfrage ------------------------------------------------------
cat <<INFO

  Liste:              $LISTE
  SQL:                $SQL_DATEI
  Eintraege neu:      $EINTRAEGE   (im Portal jetzt: $VORHER - die werden ersetzt)
  Fotos:              $FOTO_DATEIEN
  Datenbank:          $DB_NAME auf ${DB_HOST:-localhost}
  Fotos landen in:    $FOTO_DIR

INFO
if [ "$OHNE_RUECKFRAGE" -eq 0 ]; then
    read -r -p "Einspielen? Die $VORHER vorhandenen Eintraege werden geloescht. [tippe JA] " antwort
    [ "$antwort" = "JA" ] || { log "Abgebrochen."; exit 1; }
fi

# --- Backup ----------------------------------------------------------
# Ueber bash aufrufen statt direkt: das Ausfuehrungsrecht geht verloren,
# wenn das Repository ueber einen Windows- oder OneDrive-Pfad bearbeitet
# wird. Lesbar genuegt.
if [ -r "$BACKUP_SCRIPT" ]; then
    log "Backup..."
    bash "$BACKUP_SCRIPT" >/dev/null || fehler "Backup fehlgeschlagen - nichts eingespielt"
else
    fehler "Backup-Script nicht lesbar: $BACKUP_SCRIPT (mit BACKUP_SCRIPT= anderen Pfad angeben)"
fi

# --- Fotos zuerst ----------------------------------------------------
# Reihenfolge mit Absicht: erst die Dateien, dann die Datenbank. Dann
# gibt es nie einen Moment, in dem ein Eintrag auf ein Bild zeigt, das
# noch nicht da ist. Ueberzaehlige alte Dateien bleiben liegen - sie
# stoeren nicht und sind die billigere Variante als ein Loeschlauf.
log "Fotos kopieren nach $FOTO_DIR ..."
mkdir -p "$FOTO_DIR"
if [ "$FOTO_DATEIEN" -gt 0 ]; then
    cp -rf "$ORDNER/fotos/." "$FOTO_DIR/"
fi
if [ -n "$DATEI_BESITZER" ]; then
    chown -R "$DATEI_BESITZER" "$FOTO_DIR"
fi
chmod 755 "$FOTO_DIR"
find "$FOTO_DIR" -maxdepth 1 -type f -exec chmod 644 {} +

# --- Datenbank -------------------------------------------------------
# Die SQL bringt ihr eigenes BEGIN/COMMIT mit: entweder alles oder nichts.
#
# app.shop_import schaltet den Soft-Delete-Trigger fuer diese Sitzung ab
# (Migration 20261027e). Ohne das wuerde das DELETE am Anfang der
# Import-SQL nichts mehr entfernen: die alten Zeilen blieben als
# "geloescht" stehen, und der Import legte die neuen daneben.
# Das SET gilt nur fuer diese eine psql-Sitzung.
log "SQL einspielen..."
"${PSQL[@]}" -c "SET app.shop_import = 'an'" -f "$SQL_DATEI"

NACHHER="$("${PSQL[@]}" -tAc "SELECT COUNT(*) FROM shop_${LISTE}")"
FOTOS_DB="$("${PSQL[@]}" -tAc "SELECT COUNT(*) FROM shop_fotos WHERE liste = '${LISTE}'")"
# Fotos aus dem Portal tragen einen Zeitstempel im Dateinamen, Fotos aus
# der Excel eine laufende Nummer.
FOTOS_PORTAL="$("${PSQL[@]}" -tAc "SELECT COUNT(*) FROM shop_fotos WHERE liste = '${LISTE}' AND dateiname ~ '_[0-9]{12,}\.'")"
FOTOS_VERWAIST="$("${PSQL[@]}" -tAc "SELECT COUNT(*) FROM shop_fotos_verwaist WHERE liste = '${LISTE}'")"

[ "$NACHHER" -eq "$EINTRAEGE" ] \
    || fehler "Nach dem Einspielen stehen $NACHHER Eintraege in der Datenbank, erwartet waren $EINTRAEGE"
# Erwartet werden die Fotos aus der Excel plus die, die aus dem Portal
# wieder angehaengt wurden.
ERWARTET_FOTOS=$((FOTO_ZEILEN + FOTOS_PORTAL))
[ "$FOTOS_DB" -eq "$ERWARTET_FOTOS" ] \
    || fehler "Nach dem Einspielen stehen $FOTOS_DB Fotos in der Datenbank, erwartet waren $ERWARTET_FOTOS ($FOTO_ZEILEN aus der Excel, $FOTOS_PORTAL aus dem Portal)"

log "Fertig: $NACHHER Eintraege, $FOTOS_DB Fotos in der Liste '$LISTE' ($FOTO_ZEILEN aus der Excel, $FOTOS_PORTAL im Portal nachgetragen)."
if [ "$FOTOS_VERWAIST" -gt 0 ]; then
    log "Hinweis: $FOTOS_VERWAIST Foto(s) aus dem Portal liessen sich keiner Zeile mehr zuordnen."
    log "         Die Dateien liegen weiter im Storage, die Zuordnung steht in shop_fotos_verwaist:"
    log "         SELECT herkunft, dateiname FROM shop_fotos_verwaist WHERE liste = '${LISTE}';"
fi
log "Im Portal unter Shop nachsehen (Browser einmal neu laden)."
