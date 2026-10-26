<#
.SYNOPSIS
    Holt die Sicherungen des Portals Kunst Meran vom Hetzner-Server in den
    OneDrive-Ordner - die Kopie ausserhalb von Hetzner.

.DESCRIPTION
    Warum ueberhaupt:
      Auf dem Server laeuft taeglich ein pg_dump (/var/backups/kunstmeran),
      zusaetzlich macht Hetzner taegliche Server-Snapshots. Beides liegt bei
      derselben Partei. Dieses Script zieht die Dumps auf den Arbeitsplatz,
      von wo OneDrive sie zu Microsoft synchronisiert. Damit liegen die Daten
      bei zwei unabhaengigen Anbietern.

    Was es macht:
      - laedt per scp neue Dumps aus /var/backups/kunstmeran/db
      - optional (-MitStorage) auch das neueste Storage-Archiv (ca. 38 MB)
      - laedt nur, was lokal noch nicht liegt
      - raeumt lokal nach Aufbewahrungsfrist auf
      - schreibt ein Protokoll neben die Sicherungen

    Voraussetzungen:
      - OpenSSH-Client (in Windows 10/11 enthalten: "where.exe ssh" pruefen)
      - SSH-Schluessel fuer kunstmeran@<server>, passwortlos nutzbar
      - Auf dem Server muessen die Dateien dem Benutzer kunstmeran gehoeren
        (macht backup.sh ueber BACKUP_BESITZER automatisch)

.PARAMETER Ziel
    Lokaler Ordner. Standard liegt BEWUSST ausserhalb des Git-Repos.

.EXAMPLE
    .\Backup-Abholen.ps1
    .\Backup-Abholen.ps1 -MitStorage
    .\Backup-Abholen.ps1 -NurTesten

.NOTES
    Stand: 26.10.2026
#>

[CmdletBinding()]
param(
    [string]$Server      = "kunstmeran@2.28.22.217",
    [string]$SshSchluessel = "$env:USERPROFILE\.ssh\id_hetzner",
    [string]$QuelleDb    = "/var/backups/kunstmeran/db",
    [string]$QuelleStorage = "/var/backups/kunstmeran/storage",
    [string]$Ziel        = "$env:OneDrive\A_Controlling Solutions\Projekte\Kunsthaus Meran\Kostenanalyse\Backups",
    [int]$AufbewahrungTage = 60,
    [int]$StorageAnzahl    = 4,
    [switch]$MitStorage,
    [switch]$NurTesten
)

$ErrorActionPreference = 'Stop'

function Schreibe {
    param([string]$Text, [string]$Stufe = 'INFO')
    $zeile = "[{0}] {1,-5} {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Stufe, $Text
    Write-Host $zeile
    if ($script:Protokoll) { Add-Content -Path $script:Protokoll -Value $zeile -Encoding UTF8 }
}

# --- Vorbedingungen --------------------------------------------------
if (-not (Get-Command ssh -ErrorAction SilentlyContinue)) {
    throw "ssh nicht gefunden. OpenSSH-Client in den Windows-Einstellungen unter 'Optionale Features' nachinstallieren."
}
if (-not (Test-Path $SshSchluessel)) {
    throw "SSH-Schluessel nicht gefunden: $SshSchluessel - Pfad per -SshSchluessel angeben."
}

$ZielDb      = Join-Path $Ziel 'db'
$ZielStorage = Join-Path $Ziel 'storage'
foreach ($ordner in @($Ziel, $ZielDb, $ZielStorage)) {
    if (-not (Test-Path $ordner)) { New-Item -ItemType Directory -Path $ordner -Force | Out-Null }
}
$script:Protokoll = Join-Path $Ziel 'backup-abholen.log'

Schreibe "Start - Server $Server, Ziel $Ziel"

# --- Dateiliste vom Server holen -------------------------------------
# BatchMode=yes: bricht ab statt nach einem Passwort zu fragen - wichtig,
# damit das Script als geplante Aufgabe nicht unbemerkt haengen bleibt.
$sshOpt = @('-i', $SshSchluessel, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20')

function HoleListe {
    param([string]$Pfad, [string]$Muster)
    $befehl = "ls -1 $Pfad/$Muster 2>/dev/null || true"
    $ausgabe = & ssh @sshOpt $Server $befehl 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "Verbindung zum Server fehlgeschlagen: $ausgabe"
    }
    return @($ausgabe | Where-Object { $_ -and $_.Trim() })
}

$dumps = HoleListe -Pfad $QuelleDb -Muster '*.dump'
Schreibe "$($dumps.Count) Dump(s) auf dem Server"

if ($dumps.Count -eq 0) {
    Schreibe "Keine Dumps gefunden. Laeuft das Backup auf dem Server? Pruefen: sudo crontab -l" 'WARN'
}

# --- Neue Dumps uebertragen ------------------------------------------
$geholt = 0
foreach ($pfad in $dumps) {
    $name = Split-Path $pfad -Leaf
    $lokal = Join-Path $ZielDb $name

    if (Test-Path $lokal) { continue }

    if ($NurTesten) {
        Schreibe "wuerde holen: $name"
        $geholt++
        continue
    }

    $temp = "$lokal.teil"
    Schreibe "hole $name"
    & scp @sshOpt "${Server}:${pfad}" $temp 2>&1 | Out-Null

    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $temp)) {
        if (Test-Path $temp) { Remove-Item $temp -Force }
        Schreibe "Uebertragung fehlgeschlagen: $name" 'FEHLER'
        continue
    }

    # Erst nach vollstaendiger Uebertragung umbenennen - so entsteht nie
    # eine halbe Datei, die OneDrive synchronisiert und die spaeter wie
    # ein gueltiges Backup aussieht.
    Move-Item $temp $lokal -Force
    $geholt++
}
Schreibe "$geholt Dump(s) neu geholt"

# --- Storage (optional) ----------------------------------------------
if ($MitStorage) {
    $archive = HoleListe -Pfad $QuelleStorage -Muster 'storage_*'
    $neuestes = $archive | Sort-Object | Select-Object -Last 1

    if ($neuestes) {
        $name = Split-Path $neuestes -Leaf
        $lokal = Join-Path $ZielStorage $name
        if (Test-Path $lokal) {
            Schreibe "Storage-Archiv bereits vorhanden: $name"
        } elseif ($NurTesten) {
            Schreibe "wuerde holen: $name"
        } else {
            $temp = "$lokal.teil"
            Schreibe "hole $name (das dauert, ca. 38 MB)"
            & scp @sshOpt "${Server}:${neuestes}" $temp 2>&1 | Out-Null
            if ($LASTEXITCODE -eq 0 -and (Test-Path $temp)) {
                Move-Item $temp $lokal -Force
                Schreibe "Storage-Archiv geholt"
            } else {
                if (Test-Path $temp) { Remove-Item $temp -Force }
                Schreibe "Storage-Uebertragung fehlgeschlagen" 'FEHLER'
            }
        }
    } else {
        Schreibe "Kein Storage-Archiv auf dem Server gefunden" 'WARN'
    }
}

# --- Lokal aufraeumen -------------------------------------------------
if (-not $NurTesten) {
    $grenze = (Get-Date).AddDays(-$AufbewahrungTage)
    $alt = Get-ChildItem $ZielDb -Filter '*.dump' | Where-Object { $_.LastWriteTime -lt $grenze }
    if ($alt) {
        $alt | Remove-Item -Force
        Schreibe "$($alt.Count) Dump(s) aelter als $AufbewahrungTage Tage entfernt"
    }

    $storageAlle = Get-ChildItem $ZielStorage -Filter 'storage_*' | Sort-Object Name -Descending
    if ($storageAlle.Count -gt $StorageAnzahl) {
        $weg = $storageAlle | Select-Object -Skip $StorageAnzahl
        $weg | Remove-Item -Force
        Schreibe "$($weg.Count) altes/alte Storage-Archiv(e) entfernt"
    }
}

# --- Abschluss --------------------------------------------------------
$vorhanden = @(Get-ChildItem $ZielDb -Filter '*.dump')
$neuester = $vorhanden | Sort-Object LastWriteTime -Descending | Select-Object -First 1

if ($neuester) {
    $alterStunden = [math]::Round(((Get-Date) - $neuester.LastWriteTime).TotalHours, 1)
    Schreibe "Lokal: $($vorhanden.Count) Dump(s), neuester $($neuester.Name) ($alterStunden h alt)"

    # Mehr als zwei Tage alt heisst: auf dem Server laeuft etwas nicht.
    if ($alterStunden -gt 48) {
        Schreibe "Neuester Dump ist aelter als 48 Stunden - Backup auf dem Server pruefen!" 'WARN'
    }
} else {
    Schreibe "Keine Dumps im Zielordner" 'WARN'
}

Schreibe "Fertig"
