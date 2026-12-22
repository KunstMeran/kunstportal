// =====================================================================
// IST-Kosten nach PL aufteilen ueber Verknuepfungen (16.12.2026, C15)
// =====================================================================
//
// Meeting: Eine Rechnung von 800 EUR, 400 fuer Technik (PL1) und 400
// fuer Print (PL2). Verknuepfte Teile zaehlen zum PL und zur
// Kostenstelle der geplanten Position, der Rest zum PL der Rechnung.
//
// App.istAnteile wird aus public/js/app.js gelesen und mit einem
// kleinen this ausgefuehrt - ohne Browser.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const APP = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'js', 'app.js'), 'utf8');

function methode(name) {
    const start = APP.indexOf(`    ${name}: function(`);
    assert.notStrictEqual(start, -1, `${name} nicht gefunden`);
    const ende = APP.indexOf('\n    },\n', start);
    const text = APP.slice(start + 4, ende + 6).replace(new RegExp(`^${name}: `), '');
    // eslint-disable-next-line no-new-func
    return new Function(`return (${text});`)();
}

const istAnteile = methode('istAnteile');
const costLinkLinkBetrag = methode('costLinkLinkBetrag');
const plSchluessel = methode('plSchluessel');

function rechne(manuelle, buchungen, links) {
    const ctx = {
        currentProjectCostLinks: links, costLinkLinkBetrag, plSchluessel,
        PL_SCHLUESSEL: ['PL1', 'PL2', 'PL3'], PERSON_PRAEFIX: 'person:'
    };
    return istAnteile.call(ctx, manuelle, buchungen);
}

function jePl(anteile) {
    const s = {};
    anteile.forEach(a => { s[a.pl || '-'] = Math.round(((s[a.pl || '-'] || 0) + a.betrag) * 100) / 100; });
    return s;
}

const GEPLANT = [
    { id: 'g1', type: 'geplant', plCategory: 'PL1', category: 'Technik', amount: 400 },
    { id: 'g2', type: 'geplant', plCategory: 'PL2', category: 'Print', amount: 400 }
];

test('800 EUR, je 400 auf zwei geplante Positionen -> PL1 400, PL2 400', () => {
    const anteile = rechne(GEPLANT,
        [{ id: 7, betrag: 800, plCategory: 'PL1', kostentyp: '5105' }],
        [{ planned_cost_id: 'g1', datev_booking_id: 7, amount: 400 },
         { planned_cost_id: 'g2', datev_booking_id: 7, amount: 400 }]);
    assert.deepStrictEqual(jePl(anteile), { PL1: 400, PL2: 400 });
    assert.deepStrictEqual(anteile.map(a => a.kostentyp).sort(), ['Print', 'Technik']);
});

test('nur teilweise verknuepft: Rest beim PL der Rechnung', () => {
    const anteile = rechne(GEPLANT,
        [{ id: 7, betrag: 1000, plCategory: 'PL3', kostentyp: '5105' }],
        [{ planned_cost_id: 'g2', datev_booking_id: 7, amount: 300 }]);
    assert.deepStrictEqual(jePl(anteile), { PL2: 300, PL3: 700 });
});

test('ohne Verknuepfung: ganze Rechnung beim eigenen PL (wie bisher)', () => {
    const anteile = rechne(GEPLANT, [{ id: 1, betrag: 250, plCategory: 'PL1', kostentyp: 'x' }], []);
    assert.deepStrictEqual(anteile, [{ pl: 'PL1', kostentyp: 'x', betrag: 250 }]);
});

test('manuelle IST-Kosten werden genauso aufgeteilt', () => {
    const manuelle = [...GEPLANT, { id: 'm1', type: 'effektiv', plCategory: null, category: 'Sonstiges', amount: 500 }];
    const anteile = rechne(manuelle, [], [{ planned_cost_id: 'g1', actual_cost_id: 'm1', amount: 200 }]);
    assert.deepStrictEqual(jePl(anteile), { PL1: 200, '-': 300 });
});

test('Verknuepfung ohne Betrag (aeltere Zeilen) gilt fuer den ganzen Betrag', () => {
    const anteile = rechne(GEPLANT,
        [{ id: 9, betrag: 120, plCategory: 'PL3', kostentyp: 'x' }],
        [{ planned_cost_id: 'g2', datev_booking_id: 9, amount: null, datev_amount: 120 }]);
    assert.deepStrictEqual(jePl(anteile), { PL2: 120 });
});

test('Person statt PL (22.12.2026): Teil bei der Person der Position, Rest bei der der Rechnung', () => {
    const manuelle = [{ id: 'g3', type: 'geplant', plCategory: null, plPerson: 'Paula Beispiel', category: 'Technik', amount: 300 }];
    const anteile = rechne(manuelle,
        [{ id: 7, betrag: 500, plCategory: null, plPerson: 'Clara Muster', kostentyp: '5105' }],
        [{ planned_cost_id: 'g3', datev_booking_id: 7, amount: 300 }]);
    assert.deepStrictEqual(jePl(anteile), { 'person:Paula Beispiel': 300, 'person:Clara Muster': 200 });
});

test('PL-Karte und Budget nach Kostenstellen rechnen IST ueber istAnteile', () => {
    for (const name of ['renderPlBudgetBreakdown', 'renderBudgetPositionen']) {
        const start = APP.indexOf(`    ${name}: `);
        const block = APP.slice(start, APP.indexOf('\n    },\n', start));
        assert.ok(block.includes('this.istAnteile('), `${name} benutzt istAnteile nicht`);
    }
});
