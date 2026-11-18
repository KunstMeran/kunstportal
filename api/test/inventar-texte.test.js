// =====================================================================
// Inventar - Kunstgueter: Kategorie, Zustand, Standort als Text
// =====================================================================
//
// Gemeldet am 18.11.2026: "Bei Inventar Kunstgueter Kategorie, Zustand,
// Standort auf Deutsch bzw. nicht so komisch englisch".
//
// Im Popup "Neuer Gegenstand" standen in den drei Auswahlfeldern keine
// Texte, sondern die Namen der Uebersetzungsschluessel:
// "inventory.categoryTech", "inventory.conditionGood",
// "inventory.locationStorage". app.html verweist seit der Uebersetzung
// der Dialoge auf diese Schluessel, in de.js / it.js / en.js gab es sie
// aber nie. I18n.t() gibt bei einem fehlenden Schluessel den Schluessel
// selbst zurueck - und der ueberschreibt den deutschen Text, der im
// HTML steht.
//
// Dieser Test haelt fest: jeder data-i18n-Schluessel in der Ansicht
// "Inventar" und im Popup dazu ist in allen drei Sprachen vorhanden.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const WURZEL = path.join(__dirname, '..', '..');
const APP_HTML = fs.readFileSync(path.join(WURZEL, 'public', 'app.html'), 'utf8');
const SPRACHEN = ['de', 'it', 'en'];

/** Laedt eine Uebersetzungsdatei so, wie der Browser sie sieht. */
function ladeSprache(sprache) {
    const sandbox = {};
    vm.createContext(sandbox);
    vm.runInContext(
        fs.readFileSync(path.join(WURZEL, 'public', 'js', 'translations', `${sprache}.js`), 'utf8')
            + `\n;globalThis.__t = translations_${sprache};`,
        sandbox);
    return sandbox.__t;
}
const TEXTE = Object.fromEntries(SPRACHEN.map((s) => [s, ladeSprache(s)]));

const text = (sprache, schluessel) => schluessel.split('.')
    .reduce((wert, teil) => (wert && typeof wert === 'object' ? wert[teil] : undefined), TEXTE[sprache]);

/**
 * HTML von einer Marke bis zur naechsten Stelle, an der etwas Neues
 * beginnt. Gesucht wird erst hinter dem oeffnenden Tag - die Klasse,
 * an der das naechste Element erkannt wird, traegt das eigene auch.
 */
function abschnitt(anfang, naechstes) {
    const start = APP_HTML.indexOf(anfang);
    assert.notEqual(start, -1, `${anfang} nicht gefunden`);
    const nachTag = APP_HTML.indexOf('>', start) + 1;
    const ende = APP_HTML.indexOf(naechstes, nachTag);
    assert.notEqual(ende, -1, `Ende von ${anfang} nicht gefunden`);
    return APP_HTML.slice(start, ende);
}

const ANSICHT = abschnitt('<div id="view-inventar"', 'class="view-content');
const POPUP = abschnitt('<div id="inventar-form-modal"', 'class="modal-overlay"');

function schluesselIn(html) {
    return [...html.matchAll(/data-i18n(?:-placeholder|-title)?="([^"]+)"/g)].map((m) => m[1]);
}

test('Ansicht und Popup "Inventar": kein Schluessel fehlt, in keiner Sprache', () => {
    const fehlend = [];
    for (const schluessel of new Set([...schluesselIn(ANSICHT), ...schluesselIn(POPUP)])) {
        for (const sprache of SPRACHEN) {
            if (typeof text(sprache, schluessel) !== 'string') fehlend.push(`${sprache}: ${schluessel}`);
        }
    }
    assert.deepEqual(fehlend, [],
        'fehlende Schluessel stehen in der Oberflaeche als "inventory.xyz" statt als Text');
});

test('der Test sieht Ansicht und Popup ueberhaupt', () => {
    for (const id of ['inventar-kategorie', 'inventar-standort', 'inventar-zustand']) {
        assert.match(POPUP, new RegExp(`<select id="${id}"`), id);
    }
    assert.match(ANSICHT, /id="inventar-table-body"/);
    assert.ok(schluesselIn(POPUP).length >= 20, 'Popup nicht vollstaendig erfasst');
    assert.ok(schluesselIn(ANSICHT).length >= 15, 'Ansicht nicht vollstaendig erfasst');
});

/** Optionen einer Auswahl als [wert, schluessel]. */
function optionen(id) {
    const start = POPUP.indexOf(`<select id="${id}"`);
    const block = POPUP.slice(start, POPUP.indexOf('</select>', start));
    return [...block.matchAll(/<option value="([^"]*)" data-i18n="([^"]+)"/g)].map((m) => [m[1], m[2]]);
}

test('Kategorie, Standort und Zustand stehen auf Deutsch da', () => {
    const deutsch = (id) => Object.fromEntries(optionen(id).map(([wert, s]) => [wert, text('de', s)]));

    assert.deepEqual(deutsch('inventar-kategorie'), {
        '': '-- Auswählen --',
        technik: 'Technik (Beamer, Audio, etc.)',
        moebel: 'Möbel & Aufbau',
        kunst: 'Kunstwerke',
        transport: 'Transportmittel',
        sonstiges: 'Sonstiges'
    });
    assert.deepEqual(deutsch('inventar-standort'), {
        kunsthaus: 'Kunsthaus Meran',
        lager: 'Lager',
        extern: 'Extern/Verliehen'
    });
    assert.deepEqual(deutsch('inventar-zustand'), {
        gut: 'Gut',
        gebraucht: 'Gebraucht',
        reparatur: 'Reparaturbedürftig',
        defekt: 'Defekt'
    });
});

test('Popup und Filter nennen Kategorie und Standort gleich', () => {
    // Der Filter ueber der Liste verwendet eigene Schluessel
    // (inventoryCategories.*, inventory.warehouse). Wer dort "Lager"
    // waehlt, soll im Popup dasselbe Wort finden.
    for (const sprache of SPRACHEN) {
        const paare = [
            ['inventory.categoryTech', 'inventoryCategories.technik'],
            ['inventory.categoryFurniture', 'inventoryCategories.moebel'],
            ['inventory.categoryArt', 'inventoryCategories.kunst'],
            ['inventory.categoryTransport', 'inventoryCategories.transport'],
            ['inventory.categoryOther', 'inventoryCategories.sonstiges'],
            ['inventory.locationStorage', 'inventory.warehouse'],
            ['inventory.locationExternal', 'inventory.external']
        ];
        for (const [popup, filter] of paare) {
            assert.equal(text(sprache, popup), text(sprache, filter), `${sprache}: ${popup} / ${filter}`);
        }
    }
});
