#!/usr/bin/env bash
# =====================================================================
# Update des Portals auf dem Server einspielen
# =====================================================================
# Reihenfolge: Backup -> git pull -> Pakete -> Migrationen -> API neu
# starten -> pruefen. Scheitert ein Schritt, bricht das Script ab und
# die API wird NICHT neu gestartet.
#
# Anlass (28.12.2026): Das Update vom 22.12. war eingespielt und die API
# neu gestartet, die Migration 20261222_kosten-person.sql aber nicht
# gelaufen. Neue Kosten liessen sich deshalb nicht speichern
# ("Interner Serverfehler").
#
# Aufruf auf dem Server, als Benutzer kunstmeran (nicht mit sudo, pm2
# laeuft unter diesem Benutzer):
#   cd /var/www/kunstmeran/app
#   ./scripts/server/deploy.sh             # zeigt an, fragt nach, spielt ein
#   ./scripts/server/deploy.sh --pruefen   # zeigt nur an, aendert nichts
#   ./scripts/server/deploy.sh --ja        # ohne Rueckfrage
#
# Beschreibung: docs/AENDERUNGEN_DEPLOY_SCRIPT_20261228.md
# Stand: 28.12.2026
# =====================================================================

set -euo pipefail

APP_DIR="${APP_DIR:-/var/www/kunstmeran/app}"
ZWEIG="${ZWEIG:-main}"
PM2_NAME="${PM2_NAME:-kunstmeran-api}"
MIGRATE_URL="${MIGRATE_URL:-postgresql:///kunstmeran?host=/var/run/postgresql}"
WARTEZEIT="${WARTEZEIT:-20}"   # Sekunden, bis die API antworten muss

SCHRITT="Vorbereitung"
PULL_ERLEDIGT=0
NEUSTART_ERLEDIGT=0

log()    { echo "[deploy $(date '+%H:%M:%S')] $*"; }
fehler() { echo "[deploy] FEHLER: $*" >&2; exit 1; }

# Laeuft bei jedem Ende. Sagt nach einem Abbruch, in welchem Zustand der
# Server ist - das ist dann die eigentliche Frage.
beim_ende() {
    local code=$?
    [ "$code" -eq 0 ] && return
    {
        echo ""
        echo "[deploy] ABGEBROCHEN bei: $SCHRITT"
        if [ "$NEUSTART_ERLEDIGT" -eq 1 ]; then
            echo "[deploy] Die API wurde neu gestartet, antwortet aber nicht richtig."
            echo "[deploy] Ansehen: pm2 logs $PM2_NAME --err --lines 50 --nostream"
        elif [ "$PULL_ERLEDIGT" -eq 1 ]; then
            echo "[deploy] Die API wurde NICHT neu gestartet und laeuft mit dem alten Code weiter."
            echo "[deploy] Bitte nicht von Hand neu starten. Ursache beheben, dann dieses"
            echo "[deploy] Script noch einmal aufrufen - es macht dort weiter."
            echo "[deploy] Hinweis: Die Oberflaeche ist schon auf dem neuen Stand."
        else
            echo "[deploy] Am Portal wurde nichts geaendert."
        fi
    } >&2
}

# Anzahl offener Migrationen steht nach dem Aufruf in OFFEN
lies_status() {
    STATUS="$(cd "$APP_DIR/api" && node scripts/migrate.js --status)" \
        || fehler "Migrationsstand nicht lesbar"
    OFFEN="$(sed -n 's/^Offen:[[:space:]]*\([0-9][0-9]*\).*/\1/p' <<<"$STATUS")"
    [ -n "$OFFEN" ] || fehler "Migrationsstand nicht erkannt: $STATUS"
}

zeige_status() {
    grep -E '^  (offen|ABWEICHUNG|verwaist)' <<<"$STATUS" || true
}

# Alles in einer Funktion: bash liest Scripts stueckweise, und git pull
# kann genau diese Datei austauschen, waehrend sie laeuft.
main() {
    local ohne_rueckfrage=0 nur_pruefen=0
    for arg in "$@"; do
        case "$arg" in
            --ja)      ohne_rueckfrage=1 ;;
            --pruefen) nur_pruefen=1 ;;
            *) fehler "Unbekannte Option: $arg (moeglich: --pruefen, --ja)" ;;
        esac
    done

    trap beim_ende EXIT

    # --- Vorbedingungen ----------------------------------------------
    [ "$(id -u)" -ne 0 ] || [ -n "${DEPLOY_ALS_ROOT:-}" ] \
        || fehler "Bitte ohne sudo aufrufen, als Benutzer kunstmeran"
    local befehl
    for befehl in git node npm pm2 curl sudo flock; do
        command -v "$befehl" >/dev/null || fehler "$befehl nicht gefunden"
    done
    cd "$APP_DIR"

    # Nicht zweimal gleichzeitig
    exec 9>"$APP_DIR/.git/deploy.lock"
    flock -n 9 || fehler "Es laeuft schon ein Deployment"

    [ "$(git rev-parse --abbrev-ref HEAD)" = "$ZWEIG" ] \
        || fehler "Server steht nicht auf dem Zweig $ZWEIG"
    local geaendert
    geaendert="$(git status --porcelain --untracked-files=no)"
    [ -z "$geaendert" ] \
        || fehler "Auf dem Server geaenderte Dateien, bitte zuerst klaeren:"$'\n'"$geaendert"

    # --- Was steht an? -----------------------------------------------
    SCHRITT="Stand ermitteln"
    git fetch --quiet origin "$ZWEIG"
    local alt neu marke zuletzt neue_migrationen
    alt="$(git rev-parse HEAD)"
    neu="$(git rev-parse "origin/$ZWEIG")"
    git merge-base --is-ancestor "$alt" "$neu" \
        || fehler "Der Server hat eigene Commits, die nicht auf GitHub liegen"

    # Commit des letzten vollstaendigen Laufs. Damit wird die API auch
    # dann neu gestartet, wenn ein frueherer Lauf nach dem Pull abbrach.
    marke="$APP_DIR/.git/deploy-stand"
    zuletzt="$(cat "$marke" 2>/dev/null || true)"

    lies_status
    neue_migrationen="$(git diff --name-only --diff-filter=A "$alt" "$neu" -- database/migrations \
        | grep '\.sql$' || true)"

    if [ "$alt" = "$neu" ]; then
        log "Keine neuen Commits"
    else
        log "Neue Commits:"
        git --no-pager log --oneline "$alt..$neu"
    fi
    log "Migrationen: $OFFEN offen auf dem Server"
    zeige_status
    if [ -n "$neue_migrationen" ]; then
        log "Migrationen, die mit dem Update kommen:"
        sed 's/^/  neu         /' <<<"$neue_migrationen"
    fi

    if [ "$alt" = "$neu" ] && [ "$OFFEN" -eq 0 ] && [ "$zuletzt" = "$neu" ]; then
        log "Alles aktuell, nichts zu tun"
        return 0
    fi
    if [ "$nur_pruefen" -eq 1 ]; then
        log "Nur geprueft, nichts geaendert"
        return 0
    fi
    if [ "$ohne_rueckfrage" -eq 0 ]; then
        local antwort=""
        read -r -p "Jetzt einspielen? [j/N] " antwort || true
        case "$antwort" in
            j|J|ja|Ja) ;;
            *) log "Abgebrochen, nichts geaendert"; return 0 ;;
        esac
    fi

    # --- 1. Backup ---------------------------------------------------
    SCHRITT="Backup"
    log "1/5 Backup"
    sudo "$APP_DIR/scripts/server/backup.sh"

    # --- 2. Code -----------------------------------------------------
    SCHRITT="git pull"
    log "2/5 Code holen"
    git merge --ff-only --quiet "$neu"
    PULL_ERLEDIGT=1

    # --- 3. Pakete ---------------------------------------------------
    # Verglichen wird mit dem letzten vollstaendigen Lauf, nicht nur mit
    # dem Stand vor dem Pull - sonst fehlten Pakete nach einem Abbruch.
    SCHRITT="npm ci"
    local basis="$alt"
    if [ -n "$zuletzt" ] && git cat-file -e "$zuletzt^{commit}" 2>/dev/null; then
        basis="$zuletzt"
    fi
    if git diff --quiet "$basis" "$neu" -- api/package.json api/package-lock.json; then
        log "3/5 Pakete unveraendert"
    else
        log "3/5 Pakete installieren"
        (cd api && npm ci --omit=dev)
    fi

    # --- 4. Migrationen ----------------------------------------------
    # Als postgres, dem Eigentuemer der Tabellen (siehe
    # scripts/server/README-migrationen.md)
    SCHRITT="Migrationen"
    lies_status
    if [ "$OFFEN" -eq 0 ]; then
        log "4/5 Keine offenen Migrationen"
    else
        log "4/5 $OFFEN Migration(en) einspielen"
        (cd api && sudo -u postgres MIGRATE_DATABASE_URL="$MIGRATE_URL" node scripts/migrate.js)
        lies_status
        [ "$OFFEN" -eq 0 ] || fehler "Danach sind noch $OFFEN Migration(en) offen"
    fi

    # --- 5. Neustart und Pruefung ------------------------------------
    SCHRITT="API neu starten"
    log "5/5 API neu starten"
    pm2 restart "$PM2_NAME" >/dev/null
    NEUSTART_ERLEDIGT=1

    SCHRITT="API pruefen"
    local port bis
    port="$(sed -n 's/^[[:space:]]*PORT[[:space:]]*=[[:space:]]*"\{0,1\}\([0-9][0-9]*\).*/\1/p' api/.env | tail -1)"
    bis=$((SECONDS + WARTEZEIT))
    until curl -fsS -m 3 "http://127.0.0.1:${port:-3000}/api/v1/health" 2>/dev/null \
            | grep -q '"status":"ok"'; do
        [ "$SECONDS" -lt "$bis" ] || fehler "API antwortet nach $WARTEZEIT Sekunden nicht"
        sleep 1
    done

    echo "$neu" > "$marke"
    log "Fertig: $(git --no-pager log -1 --format='%h %s')"
}

main "$@"
exit
