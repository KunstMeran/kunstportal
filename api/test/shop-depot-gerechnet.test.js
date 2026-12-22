// =====================================================================
// Depot = Stückzahl − Verkauf, in allen laufenden Shop-Listen
// =====================================================================
//
// Hinweis Helga (22.12.2026) zu den Loqi Taschen in "im Besitz": "dass
// sich die Stückzahl nicht reduziert bei Verkauf der Waren".
//
// Ursache: In der Excel war das Depot dieser Zeilen von Hand eingetippt
// statt gerechnet. Der Import übernahm es als festen Wert (depot_fest),
// und der gewann im Portal immer - auch nach jedem erfassten Verkauf.
// Derselbe Fehler wie am 14.12.2026 bei der Kommission
// (kommission-totale-bestand.test.js).
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const PUB = path.join(__dirname, '..', '..', 'public');
const S = require(path.join(PUB, 'js', 'shop-listen.js'));
const APP = fs.readFileSync(path.join(PUB, 'js', 'app.js'), 'utf8');

// Zahlen aus Helgas Export; depot_fest und EP aus dem Import
const LOQI = [
    // Beschreibung, Stückzahl, Verkauf, depot_fest, EP, richtiges Depot
    ['Paul Gernes Target Recycling Bag', 6, 0, null, 5, 6],
    ['Poul Gernes Reflective Dots Bag', 6, 1, 6, 12, 5],
    ['Hilma af Klimt Childhood Rec.bag', 6, 0, 6, 5, 6],
    ['Gefaltete orangefarbene Recy.', 6, 4, 5, 12, 2],
    ['Gefaltete Kaokao Rec. Bag', 6, 2, 6, 12, 4],
    ['Gefaltete Moka Bag Red', 6, 6, 5, 12, 0],
    ['Gefaltete schwarzfarbene Bag', 6, 6, 5, 12, 0]
];

test('Loqi Taschen: das Depot folgt dem Verkauf, der Warenwert dem Depot', () => {
    for (const [name, stueckzahl, verkauf, depot_fest, ep, depot] of LOQI) {
        const b = S.berechneBesitz({ stueckzahl, verkauf, depot_fest, ep, vp: 35 });
        assert.equal(b.F, depot, name);
        assert.equal(b.L, depot * ep, `${name}: Warenwert`);
        assert.ok(!b.fest.F, `${name}: "fest eingetippt"`);
    }
    assert.equal(S.regelTextBesitz({ depot_fest: 5 }, 'F'), '= D − E');
});

test('Besitz: die anderen festen Werte bleiben wie in der Excel', () => {
    const b = S.berechneBesitz({ stueckzahl: 2, verkauf: 2, ep: 43.05, vp: 70, i_fest: 1, k_fest: 2, l_fest: 43.08 });
    assert.deepEqual([b.F, b.I, b.K, b.L], [0, 1, 2, 43.08]);
});

test('Bücher auf Kommission: im Blatt "2026" gerechnet, im Archiv bleibt der feste Wert', () => {
    const z = { lief_stk: 3, verkauf_stk: 2, depot_fest: 3 };
    assert.equal(S.berechneBuecherKommission({ ...z, blatt: 'bestand' }).H, 1);
    assert.equal(S.berechneBuecherKommission(z).H, 1, 'neue Zeile ohne Blatt');
    assert.equal(S.berechneBuecherKommission({ ...z, blatt: 'archiv' }).H, 3);
    assert.equal(S.regelTextBuecherKommission({ ...z, blatt: 'archiv' }, 'H'), 'fest eingetippt');
});

test('Bücher im Besitz: immer gerechnet, mit und ohne Ausgeschiedene', () => {
    const z = { lief_stk: 10, verkauf_stk: 3, ausgeschieden: 2, depot_fest: 10 };
    assert.equal(S.berechneBuecherBesitz({ ...z, i_basis: 'GHJ' }).I, 5);
    assert.equal(S.berechneBuecherBesitz({ ...z, i_basis: 'GH' }).I, 7);
});

test('die Maske "im Besitz" hat kein Feld für ein festes Depot mehr und räumt alte Werte auf', () => {
    assert.doesNotMatch(fs.readFileSync(path.join(PUB, 'app.html'), 'utf8'), /id="bes-depot-fest"/);
    assert.doesNotMatch(APP, /bes-depot-fest/);
    assert.match(APP, /daten\.depot_fest = null;/);
});

test('Excel-Export: eine leere Rechenzelle verdeckt keinen gerechneten Wert', () => {
    const start = APP.indexOf('    exportShopBesitz: function()');
    const block = APP.slice(start, APP.indexOf('\n    },', start));
    assert.match(block, /if \(sp\.col in tz && !\(leereRechnung && b\[sp\.col\]\)\) return tz\[sp\.col\];/);
});
