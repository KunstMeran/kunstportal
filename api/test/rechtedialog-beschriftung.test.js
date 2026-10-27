// =====================================================================
// Rechtedialog: jede Zeile muss eindeutig beschriftet sein
// =====================================================================
//
// Am 27.10.2026 wurde das Modul "Rechnungen" in "Bewegungen" umbenannt
// (nav.invoices). Im Rechtedialog gab es damit zwei untereinander
// stehende Zeilen namens "Bewegungen" - eine fuer access_rechnungen,
// eine fuer access_bewegungen. Das ist die unangenehmste Stelle fuer
// so einen Fehler: man vergibt Rechte und sieht nicht, welche.
//
// Ausserdem steuert access_einnahmen nicht nur die Einnahmenplanung,
// sondern den ganzen Shop. Die Zeile hiess trotzdem nur
// "Einnahmenplanung".
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const lies = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

/** Die data-i18n-Schluessel der Zeilenbeschriftungen im Rechtedialog. */
function beschriftungen(html) {
    const von = html.indexOf('workspace-access-dashboard');
    const bis = html.indexOf('workspace-access-reporting');
    assert.ok(von !== -1 && bis > von, 'der Rechteblock wurde nicht gefunden');

    const block = html.slice(html.lastIndexOf('<div', von), bis);
    return [...block.matchAll(/<div[^>]*data-i18n="([\w.]+)"/g)].map((m) => m[1]);
}

test('keine zwei Zeilen im Rechtedialog tragen denselben Text', () => {
    const html = lies('../public/app.html');
    const de = lies('../public/js/translations/de.js');

    const texte = beschriftungen(html).map((schluessel) => {
        const name = schluessel.split('.').pop();
        const treffer = de.match(new RegExp(`\\n\\s*${name}: "([^"]*)"`));
        return { schluessel, text: treffer ? treffer[1] : null };
    });

    const gesehen = new Map();
    for (const { schluessel, text } of texte) {
        if (!text) continue;
        assert.ok(!gesehen.has(text),
            `"${text}" steht zweimal im Rechtedialog: ${gesehen.get(text)} und ${schluessel}`);
        gesehen.set(text, schluessel);
    }
});

test('die Shop-Zeile sagt, dass sie den Shop meint', () => {
    const html = lies('../public/app.html');

    // access_einnahmen steuert Einnahmenplanung UND Shop.
    assert.match(html, /data-i18n="modals\.areaRevenueShop"/,
        'die Zeile fuer access_einnahmen traegt noch die alte Beschriftung');

    for (const sprache of ['de', 'it', 'en']) {
        const datei = lies(`../public/js/translations/${sprache}.js`);
        const treffer = datei.match(/\n\s*areaRevenueShop: "([^"]*)"/);
        assert.ok(treffer, `${sprache}.js: areaRevenueShop fehlt`);
        assert.match(treffer[1], /shop/i,
            `${sprache}.js: in "${treffer[1]}" kommt der Shop nicht vor`);
    }
});

test('die beiden Bewegungs-Zeilen sind unterscheidbar', () => {
    for (const sprache of ['de', 'it', 'en']) {
        const datei = lies(`../public/js/translations/${sprache}.js`);
        const rechnungen = datei.match(/\n\s*areaInvoices: "([^"]*)"/);
        const datev = datei.match(/\n\s*movements: "([^"]*)"/);

        assert.ok(rechnungen && datev, `${sprache}.js: areaInvoices oder movements fehlt`);
        assert.notEqual(rechnungen[1], datev[1],
            `${sprache}.js: beide Zeilen heissen "${datev[1]}"`);
    }
});
