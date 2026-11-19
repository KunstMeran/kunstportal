# HTML-Seiten nach einem Deployment: Cache-Control „no-cache“ (18.11.2026)

Gemeldet am Nachmittag zur Projekt-Auswahl im Popup „Kosten erfassen“,
die am Vormittag behoben und eingespielt worden war
(`docs/AENDERUNGEN_KOSTEN_PROJEKTAUSWAHL_20261118.md`):
„Purtroppo continua a non funzionare.“

**Änderung an der Serverkonfiguration, von Hand einzuspielen.** Kein
Code der Anwendung, keine Migration, kein Neustart der API.

## Was geprüft wurde

Mit dem eingespielten Stand ließ sich der Fehler nicht mehr nachstellen.
Im Browser (Chrome, die echte `app.html` und `app.js`, Server durch
Stellvertreter ersetzt), italienische Oberfläche, Benutzer ohne
Admin-Rechte, Popup aus dem Projektdetail geöffnet:

| Fall | Projekt-Auswahl |
|---|---|
| Projektliste vorhanden (über „Projekte“ gekommen) | gefüllt, Projekt vorbelegt, anderes wählbar |
| Projektliste fehlt (über das Dashboard gekommen) | wird nachgeladen, Projekt vorbelegt, anderes wählbar |
| Projektliste fehlt und `/projects` liefert nichts | das geöffnete Projekt steht zur Wahl |
| wie Fall 2, kleines Fenster (1024 × 600) | wie Fall 2 |

In allen Fällen lag nichts über dem Feld, es war nicht gesperrt, und die
Wahl blieb stehen.

## Wahrscheinlichste Erklärung

Der Browser zeigt noch die alte Seite.

Der Dateiserver (Caddy, `file_server`) schickt für statische Dateien
`Last-Modified` und `ETag`, aber kein `Cache-Control`. Ohne diese Angabe
darf der Browser eine Seite eine Zeit lang wiederverwenden, ohne beim
Server nachzufragen – üblich sind 10 % der Zeit seit der letzten
Änderung der Datei. War `app.html` eine Woche unverändert, kommt sie
nach einem Deployment noch bis zu rund 17 Stunden aus dem
Zwischenspeicher. Die alte `app.html` nennt die alten `?v=`-Nummern der
Skripte, also läuft auch das alte `app.js`.

Wer F5 drückt, bekommt den neuen Stand. Wer das Portal nur öffnet (neuer
Tab, Lesezeichen), nicht.

Nachgestellt mit Chrome gegen einen kleinen Server, der sich wie ein
Dateiserver verhält (Seite 7 Tage unverändert, dann geändert):

| | neu geöffnet nach der Änderung | nach F5 |
|---|---|---|
| ohne `Cache-Control` (wie bisher) | **alter Stand**, keine Anfrage an den Server | neuer Stand |
| mit `Cache-Control: no-cache` | neuer Stand (eine bedingte Anfrage) | neuer Stand |

Das erklärt die Meldung, bewiesen ist es für den einen Browser nicht:
Was dort im Zwischenspeicher liegt, lässt sich von hier aus nicht sehen.

## Umsetzung

`server/Caddyfile` (die Kopie des laufenden Stands), im Block
`portal.kunstmeranoarte.org`, nach dem `handle`-Block mit `file_server`:

```
    @html path / *.html
    header @html Cache-Control "no-cache"
```

„no-cache“ heißt nicht „nicht speichern“, sondern „vor jeder Verwendung
nachfragen“. Ist die Seite unverändert, antwortet der Server mit 304
ohne Inhalt. Skripte, Stile und Bilder bleiben wie bisher im
Zwischenspeicher; die Skripte haben ihre `?v=`-Nummer und werden neu
geholt, sobald `app.html` eine neue nennt.

### Auf dem Server einspielen

`server/Caddyfile` wird nicht automatisch eingespielt.

```bash
cd /var/www/kunstmeran/app && git pull

# Unterscheidet sich die laufende Konfiguration nur um die neue Regel?
diff /etc/caddy/Caddyfile server/Caddyfile

# Wenn ja: uebernehmen. Wenn es weitere Unterschiede gibt, nur die zwei
# Zeilen oben von Hand in /etc/caddy/Caddyfile eintragen.
sudo cp server/Caddyfile /etc/caddy/Caddyfile

sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy

# Pruefen: die Zeile "cache-control: no-cache" muss erscheinen
curl -sI https://portal.kunstmeranoarte.org/app.html | grep -i cache-control
```

Wer die alte Seite schon im Zwischenspeicher hat, braucht noch einmal
Strg + F5 (Mac: Cmd + Shift + R). Danach kommen neue Stände von selbst.

## Tests

`api/test/html-cache.test.js` (4 Tests): Die Regel steht im Block des
Portals; nichts verbietet das Speichern ganz (`no-store`); jedes eigene
Skript in `app.html`, `index.html` und `foto.html` trägt eine
`?v=`-Nummer – sonst käme es trotz frischer Seite aus dem
Zwischenspeicher.

Nicht geprüft: Die beiden Zeilen sind nicht mit Caddy selbst gelaufen
(in der Testumgebung ließ sich Caddy nicht installieren). `caddy
validate` auf dem Server ist die Prüfung der Schreibweise, der
`curl`-Aufruf die der Wirkung.

## Nicht geändert

- `css/style.css` wird ohne `?v=`-Nummer eingebunden. Eine Änderung an
  dieser Datei kann deshalb weiterhin verspätet ankommen.
- Bleibt der Fehler nach Strg + F5 bestehen, ist es etwas anderes. Ein
  zweiter Ort mit „Projekt“ über bzw. neben „Lieferant“ ist das Popup
  „Zeit erfassen“: Dort stehen nur Projekte zur Wahl, die der Benutzer
  sehen darf (Sichtbarkeit des Projekts) und die nicht abgeschlossen
  sind.
