// Persoenliche Einstellungen je Benutzer (16.12.2026)
// Spalten, Karten, Filter und Zeilen pro Seite gelten pro Benutzer und
// liegen auf dem Server (benutzer_einstellungen).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const lies = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');

test('die Migration legt die Tabelle mit Schluessel je Benutzer an', () => {
    const sql = lies('database/migrations/20261216e_benutzer-einstellungen.sql');
    assert.match(sql, /CREATE TABLE IF NOT EXISTS benutzer_einstellungen/);
    assert.match(sql, /PRIMARY KEY \(user_id, schluessel\)/);
    assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE benutzer_einstellungen TO kunstmeran_app/);
    assert.doesNotMatch(sql, /^\s*(BEGIN|COMMIT)\s*;/mi, 'der Runner fasst die Datei selbst in eine Transaktion');
});

test('die Route ist eingebunden und arbeitet nur mit dem eigenen Benutzer', () => {
    const server = lies('api/server.js');
    assert.match(server, /app\.use\('\/api\/v1\/einstellungen', require\('\.\/routes\/einstellungen'\)\)/);
    const route = lies('api/routes/einstellungen.js');
    const abfragen = [...route.matchAll(/pool\.query\(\s*[`']([\s\S]*?)[`']/g)].map(m => m[1]);
    assert.ok(abfragen.length >= 3);
    abfragen.forEach(q => assert.match(q, /user_id/, `Abfrage ohne user_id: ${q}`));
    assert.ok((route.match(/req\.user\.id/g) || []).length >= 3);
});

test('nur bekannte Schluessel sind erlaubt', () => {
    const { ERLAUBT } = require('../routes/einstellungen');
    assert.deepEqual([...ERLAUBT].sort(),
        ['projektBudgetFilter', 'projektBudgetProSeite', 'projektBudgetSpalten',
            'projektKarten', 'projektKostenFilter', 'projektKostenProSeite', 'projektKostenSpalten', 'projektListeSpalten']);
});

test('die Oberflaeche speichert Spalten, Karten und Filter ueber setzeEinstellung', () => {
    const app = lies('public/js/app.js');
    assert.match(app, /setzeEinstellung\('projektKarten'/);
    // Spalten, Filter und Zeilen pro Seite je Liste (22.12.2026): der
    // Schluessel steht in FP_LISTEN
    for (const feld of ['spalten', 'filter', 'proSeite']) {
        assert.match(app, new RegExp(`setzeEinstellung\\(this\\.FP_LISTEN\\[liste\\]\\.${feld}, `), `${feld} wird nicht gespeichert`);
    }
    // Jeder Schluessel aus FP_LISTEN ist auf dem Server erlaubt und hat
    // einen Platz im Browser-Speicher
    const { ERLAUBT } = require('../routes/einstellungen');
    const listen = app.slice(app.indexOf('    FP_LISTEN: {'), app.indexOf('    fpZustand: {'));
    const schluessel = [...listen.matchAll(/(?:spalten|filter|proSeite): '(\w+)'/g)].map(m => m[1]);
    assert.equal(schluessel.length, 7);   // je 3 der Projektseite, Spalten der Projektliste
    const lokal = app.slice(app.indexOf('    EINSTELLUNG_LOKAL: {'), app.indexOf('    einstellungLokalSchluessel:'));
    schluessel.forEach(s => {
        assert.ok(ERLAUBT.includes(s), `${s} lehnt der Server ab`);
        assert.ok(lokal.includes(`${s}: '`), `${s} fehlt in EINSTELLUNG_LOKAL`);
    });
    // keine direkten localStorage-Zugriffe mehr fuer diese Einstellungen
    assert.doesNotMatch(app, /localStorage\.(get|set|remove)Item\(this\.fpSpaltenSpeicherSchluessel\(\)/);
});

test('Zeilen pro Seite: 5 und 10 waehlbar, Standard 10', () => {
    const html = lies('public/app.html');
    assert.match(html, /<option value="5">5<\/option>/);
    assert.match(html, /<option value="10" selected>10<\/option>/);
    assert.match(lies('public/js/app.js'), /FP_PRO_SEITE_STANDARD: 10/);
});
