# Hinweis „Neue Version – Aktualisieren“ und „Was ist neu“ (18.11.2026)

Anlass: Ein Fehler war behoben und eingespielt, eine Benutzerin sah ihn
weiter („continua a non funzionare“) – bis sie den Browser wechselte.
Ihr gewohnter Browser zeigte noch die alte Seite aus dem
Zwischenspeicher (`docs/AENDERUNGEN_HTML_CACHE_20261118.md`).

Gewünscht: Niemand soll Strg + F5 kennen müssen. Gibt es ein Update,
zeigt das Portal einen Knopf „Aktualisieren“, und danach sieht man, was
neu ist.

**Keine Migration, kein Neustart der API.** Nur Dateien unter `public/`.

## Was die Benutzer sehen

1. **Hinweis.** Hat der Server eine andere Version als die geladene
   Seite, erscheint oben ein dunkler Hinweis: „Eine neue Version des
   Portals ist verfügbar.“ mit dem Knopf „Aktualisieren“. Darunter
   klein: „Bitte vorher speichern – offene Eingaben gehen beim
   Aktualisieren verloren.“ Der Hinweis liegt über allem, auch über
   offenen Popups: Wer gerade etwas einträgt, kann erst speichern.
2. **Aktualisieren.** Der Knopf lädt die Seite neu.
3. **Was ist neu.** Nach dem Neuladen erscheint einmal das Popup „Was
   ist neu“ mit den Änderungen, nach Bereichen gegliedert, in der
   Sprache des Portals. Gezeigt wird, was seit dem letzten Mal
   dazugekommen ist; beim allerersten Mal der neueste Eintrag.
4. **Seitenleiste.** Ganz unten, unter „Abmelden“, öffnet „Was ist neu“
   die Übersicht jederzeit wieder – dann mit allen Einträgen. Unten im
   Popup steht die Version (hilfreich bei Rückfragen: „Welche Version
   steht bei dir?“).

Geprüft wird beim Start, alle 10 Minuten und wenn das Fenster wieder
nach vorn kommt. Wer das Portal den ganzen Tag offen hat, bekommt den
Hinweis also von selbst.

Kommt die neue Seite trotz „Aktualisieren“ nicht an, nennt der Hinweis
beim nächsten Mal Strg + F5 (Mac: Cmd + Shift + R).

## Bei jedem Update

Drei Stellen, sonst schlägt `api/test/portal-version.test.js` an:

1. `public/app.html`: `<meta name="app-version" content="…">`
   hochzählen (Form `JJJJMMTT` + Buchstabe, z. B. `20261119a`). Die
   Version muss mindestens so neu sein wie die höchste `?v=`-Nummer
   der Skripte.
2. `public/version.json`: `"version"` auf denselben Wert setzen.
3. `public/version.json`: oben in `"neu"` einen Eintrag ergänzen –
   Version, Datum, Gruppen (Bereich) mit Punkten, jeder Text auf
   Deutsch, Italienisch und Englisch:

```json
{
  "version": "20261119a",
  "datum": "2026-11-19",
  "gruppen": [
    {
      "titel": { "de": "Projekte", "it": "Progetti", "en": "Projects" },
      "punkte": [
        { "de": "…", "it": "…", "en": "…" }
      ]
    }
  ]
}
```

Gibt es für die Benutzer nichts zu berichten (rein technisches Update),
entfällt Schritt 3. Der Hinweis „Aktualisieren“ erscheint trotzdem, das
Popup bleibt zu.

Die Texte stehen bewusst in `version.json` und nicht in den
Übersetzungsdateien: Die Datei wird am Zwischenspeicher vorbei geholt
und ist damit immer die des Servers.

## Umsetzung

| Datei | Was |
|---|---|
| `public/version.json` (neu) | Version des Servers und die Einträge „Was ist neu“. Der Eintrag `20261118h` fasst die Änderungen vom 18.11. zusammen. |
| `public/app.html` | `<meta name="app-version">` im Kopf; Hinweis `#update-hinweis`; Popup `#neuigkeiten-modal`; Link `.neuigkeiten-link` in der Seitenleiste; Stile dazu. `?v=`: `app.js` → `20261118h`, Übersetzungen → `20261118g`. |
| `public/js/app.js` | Block „NEUE VERSION / WAS IST NEU“ (vor den Preventivi): `geladeneVersion`, `ladeVersionsDaten`, `pruefeVersion`, `zeigeUpdateHinweis`, `ladeNeueVersion`, `starteVersionspruefung`, `zeigeNeuigkeitenBeimStart`, `neuigkeitenEintraege`, `zeigeNeuigkeiten`. In `App.init`: Prüfung gleich nach der Anmeldung, Übersicht am Ende des Starts. |
| `public/js/translations/{de,it,en}.js` | Abschnitt `update` (10 Texte). |

Einzelheiten:

- **Am Zwischenspeicher vorbei.** `version.json` wird mit `?t=<Zeit>`
  und `cache: 'no-store'` geholt. Sonst käme die Antwort aus demselben
  Zwischenspeicher wie die alte Seite.
- **Die Prüfung startet vor dem Laden der Daten.** Scheitert der Start
  danach – etwa weil alte und neue Teile nicht zusammenpassen –, steht
  der Hinweis trotzdem da. Gerade dann hilft er.
- **Aktualisieren.** Vor `location.reload()` holt das Portal die Seite
  einmal mit `cache: 'reload'`. Damit liegt im Zwischenspeicher die
  neue, auch wenn der Browser beim Neuladen nicht nachfragen sollte.
  Scheitert das Holen, wird trotzdem neu geladen.
- **Merker.** `localStorage` `portalVersionGesehen`: bis zu welcher
  Version „Was ist neu“ gezeigt wurde. `sessionStorage`
  `portalVersionVersuch`: für welche Version schon „Aktualisieren“
  geklickt wurde (daran erkennt das Portal, dass die neue Seite nicht
  ankam). Ist der Speicher des Browsers gesperrt, läuft alles ohne
  Merker weiter.
- **Still bei Fehlern.** Server nicht erreichbar, Fehlerantwort, keine
  gültige `version.json`: kein Hinweis, keine Meldung. Der Server
  beantwortet unbekannte Pfade mit der Startseite und Status 200 – auch
  das wird als „keine Angabe“ gelesen.
- **Texte als Text.** Was aus `version.json` kommt, läuft durch
  `escapeHtml`.

## Einspielen

```bash
cd /var/www/kunstmeran/app
git pull
```

Mehr nicht. **Für dieses eine Update gilt noch die alte Regel:** Wer
die alte Seite im Zwischenspeicher hat, hat auch die Prüfung noch
nicht. Sie kommt an, sobald der Browser die Seite das nächste Mal
frisch holt (F5, oder nach Ablauf der Zeit im Zwischenspeicher – bis zu
rund 17 Stunden). Ab dann meldet sich jedes weitere Update von selbst.

Die Regel in der Caddy-Konfiguration
(`docs/AENDERUNGEN_HTML_CACHE_20261118.md`) bleibt sinnvoll: Mit ihr
kommt die neue Seite schon beim Öffnen des Portals, der Hinweis ist
dann nur noch für offene Fenster nötig.

## Tests

`api/test/portal-version.test.js` (43 Tests):

- `version.json` und Seite: gleiche Version; mindestens so neu wie
  jedes Skript; kein Eintrag neuer als die Version; Einträge neueste
  zuerst; jeder Text auf de/it/en; kein Emoji.
- Seite: Hinweis, Popup und Link vorhanden; Prüfung startet gleich nach
  der Anmeldung, die Übersicht am Ende; alle Texte in drei Sprachen.
- Prüfung: gleiche Version → kein Hinweis; andere → Hinweis; Abfrage am
  Zwischenspeicher vorbei; fünf Fehlerfälle bleiben still; eine
  gescheiterte Abfrage nimmt einen sichtbaren Hinweis nicht weg; ohne
  Versionsangabe keine Abfrage; keine doppelte Abfrage.
- Aktualisieren: Merker, frisch holen, neu laden (auch wenn das Holen
  scheitert); danach noch alt → Strg + F5; noch neuere Version →
  wieder der normale Hinweis; gesperrter Speicher.
- Zeitpunkte: sofort, alle 10 Minuten, beim Wiederkommen des Fensters,
  nicht im Hintergrund; kein doppelter Start.
- „Was ist neu“: einmal je Version; nur was dazugekommen ist; beim
  ersten Mal der neueste Eintrag; nicht solange die Seite veraltet ist;
  nicht ohne Verbindung (kommt beim nächsten Start); Seitenleiste zeigt
  alle; Datum, Bereich, Version; Sprache mit Rückfall auf Deutsch;
  Texte escaped; unvollständige Einträge; Laden von Hand.

Vor der Umsetzung schlugen 39 der 43 Tests fehl. Gesamtlauf danach:
896 Tests, 892 bestanden, 4 übersprungen (brauchen eine laufende API).

## Im Browser geprüft

Chrome, die echte `app.html` und `app.js`, gegen einen kleinen Server,
der Dateien ausliefert wie der Dateiserver des Portals heute (mit
`Last-Modified` und `ETag`, ohne `Cache-Control`; Seite „seit 7 Tagen
unverändert“). Auf Deutsch, Italienisch und Englisch:

| Schritt | Ergebnis |
|---|---|
| Erster Besuch mit der aktuellen Version | „Was ist neu“ erscheint (18 Punkte, 6 Bereiche) |
| Portal wieder geöffnet | nichts |
| Update auf dem Server, Portal neu geöffnet (kein F5) | Browser nimmt die alte Seite aus dem Zwischenspeicher (keine Anfrage an den Server) – **der Hinweis erscheint** |
| Popup offen | Hinweis liegt darüber |
| Klick auf „Aktualisieren“ | neue Seite geladen, Hinweis weg, „Was ist neu“ zeigt nur den neuen Eintrag |
| „Was ist neu“ in der Seitenleiste | alle Einträge |
| Neue Seite kommt trotz Klick nicht an | Hinweis nennt Strg + F5; kommt sie später an, ist alles wie oben |

## Nicht geprüft, nicht geändert

- **Firefox** ließ sich in der Testumgebung nicht installieren. Benutzt
  werden nur Standardfunktionen (`fetch` mit `cache`, `location.reload`,
  `visibilitychange`, das Attribut `hidden`).
- `index.html` (Anmeldung) und `foto.html` haben keine Prüfung.
- `css/style.css` wird weiter ohne `?v=`-Nummer eingebunden. Die Stile
  für Hinweis und Popup stehen deshalb in `app.html`.
- Bei einem Fenster unter rund 980 Pixel Höhe muss man die Seitenleiste
  rollen, um „Was ist neu“ zu erreichen. „Abmelden“ steht, wo es war.
