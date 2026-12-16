// =====================================================================
// Uebersetzungen vollstaendig in DE, IT und EN (16.12.2026)
// =====================================================================
//
// Gemeldet: Im englischen Portal erscheinen deutsche Texte ("Status",
// "Gesamtbudget" ...). 224 Schluessel, die app.html benutzt, fehlten in
// allen drei Sprachdateien - angezeigt wurde dann der deutsche Text aus
// dem HTML. Nachgetragen im Block "Ergaenzungen 16.12.2026".
//
// Dieser Test laedt die drei Sprachdateien wie der Browser und prueft
// den ganzen Schluessel (nicht nur den letzten Namensteil):
//   - jeder data-i18n / -placeholder / -title in app.html
//   - jeder plText('…') in app.js
// hat in de, it und en einen Text.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const OEFFENTLICH = path.join(__dirname, '..', '..', 'public');

function lade(sprache) {
    const ctx = { window: {}, console };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(OEFFENTLICH, 'js', 'translations', `${sprache}.js`), 'utf8')
        + `\n;this.__t = translations_${sprache};`, ctx);
    return ctx.__t;
}

const hole = (obj, schluessel) => schluessel.split('.').reduce((o, teil) => (o ? o[teil] : undefined), obj);

const HTML = fs.readFileSync(path.join(OEFFENTLICH, 'app.html'), 'utf8');
const APP = fs.readFileSync(path.join(OEFFENTLICH, 'js', 'app.js'), 'utf8');

const AUS_HTML = [...new Set([...HTML.matchAll(/data-i18n(?:-placeholder|-title)?="([^"]+)"/g)].map((m) => m[1]))];
const AUS_APP = [...new Set([...APP.matchAll(/(?:plText|App\.tx)\(\s*'([a-zA-Z0-9_.]+)'/g)].map((m) => m[1]))];

for (const sprache of ['de', 'it', 'en']) {
    const texte = lade(sprache);

    test(`${sprache}: jeder Schluessel aus app.html hat einen Text`, () => {
        assert.ok(AUS_HTML.length > 500, 'kaum Schluessel gefunden - stimmt das Muster noch?');
        const fehlen = AUS_HTML.filter((s) => typeof hole(texte, s) !== 'string' || !hole(texte, s).trim());
        assert.deepStrictEqual(fehlen, []);
    });

    test(`${sprache}: jeder plText-Schluessel aus app.js hat einen Text`, () => {
        assert.ok(AUS_APP.length > 50, 'kaum plText-Aufrufe gefunden - stimmt das Muster noch?');
        const fehlen = AUS_APP.filter((s) => typeof hole(texte, s) !== 'string' || !hole(texte, s).trim());
        assert.deepStrictEqual(fehlen, []);
    });
}

test('Projektstatus wird uebersetzt, nicht fest "Planung/Laufend/Abgeschlossen"', () => {
    const start = APP.indexOf('    getStatusBadge: function(status) {');
    const block = APP.slice(start, APP.indexOf('\n    },\n', start));
    assert.ok(block.includes('this.statusText('));
    assert.doesNotMatch(block, />Planung<|>Laufend<|>Abgeschlossen</);
});
