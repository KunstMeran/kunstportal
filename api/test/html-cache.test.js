// =====================================================================
// HTML-Seiten kommen nach einem Deployment nicht aus dem Zwischenspeicher
// =====================================================================
//
// Gemeldet am 18.11.2026: Ein Fehler in der Projekt-Auswahl war am
// Vormittag behoben und eingespielt, am Nachmittag hiess es "continua
// a non funzionare". Nachstellen liess sich der Fehler mit dem
// eingespielten Stand nicht mehr.
//
// Der Dateiserver (Caddy) schickt fuer app.html Last-Modified und ETag,
// aber kein Cache-Control. Der Browser darf die Seite dann eine Zeit
// lang wiederverwenden, ohne nachzufragen - ueblich sind 10 % der Zeit
// seit der letzten Aenderung der Datei. Wer das Portal nach einem
// Deployment nur oeffnet (statt F5 zu druecken), bekommt die alte
// app.html mit den alten ?v=-Nummern der Skripte.
//
// Mit Chrome nachgestellt (Seite 7 Tage unveraendert, dann geaendert):
//   ohne Cache-Control   neu geoeffnet -> alter Stand, keine Anfrage
//   mit "no-cache"       neu geoeffnet -> neuer Stand
// Siehe docs/AENDERUNGEN_HTML_CACHE_20261118.md.
//
// Hier wird geprueft, dass die Regel in der Serverkonfiguration steht
// und dass sie genuegt: Jedes eigene Skript muss eine ?v=-Nummer
// tragen, sonst kaeme es trotz frischer Seite aus dem Zwischenspeicher.
//
// server/Caddyfile ist die Kopie des laufenden Stands und wird nicht
// automatisch eingespielt. Der Test sagt also nichts darueber, ob die
// Regel auf dem Server aktiv ist.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const WURZEL = path.join(__dirname, '..', '..');
const CADDY = fs.readFileSync(path.join(WURZEL, 'server', 'Caddyfile'), 'utf8')
    .split('\n').filter((zeile) => !zeile.trim().startsWith('#')).join('\n');

test('HTML-Seiten werden mit Cache-Control "no-cache" ausgeliefert', () => {
    assert.match(CADDY, /^\s*@html path \/ \*\.html\s*$/m);
    assert.match(CADDY, /^\s*header @html Cache-Control "no-cache"\s*$/m);
});

test('die Regel steht im Block des Portals', () => {
    const start = CADDY.indexOf('portal.kunstmeranoarte.org {');
    const regel = CADDY.indexOf('header @html Cache-Control');
    assert.ok(start !== -1 && regel > start);
    // nach dem Dateiserver, vor den allgemeinen Kopfzeilen - nicht in einem handle-Block
    assert.ok(regel > CADDY.indexOf('file_server', CADDY.indexOf('try_files')));
    assert.ok(regel < CADDY.indexOf('Strict-Transport-Security'));
});

test('nichts verbietet dem Browser das Speichern ganz', () => {
    // "no-store" wuerde jede Seite jedes Mal komplett neu uebertragen
    assert.doesNotMatch(CADDY, /no-store/);
});

test('jedes eigene Skript traegt eine ?v=-Nummer', () => {
    for (const seite of ['app.html', 'index.html', 'foto.html']) {
        const html = fs.readFileSync(path.join(WURZEL, 'public', seite), 'utf8');
        const skripte = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
        const ohne = skripte.filter((src) => !/^https?:/.test(src) && !/\?v=\w+$/.test(src));
        assert.deepEqual(ohne, [], `${seite}: ohne ?v= bleibt das alte Skript im Zwischenspeicher`);
    }
});
