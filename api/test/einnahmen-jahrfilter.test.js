// =====================================================================
// Einnahmenplanung: der Jahr-Filter baut sich selbst auf
// =====================================================================
//
// Gewuenscht am 18.11.2026: "Jahr bei Einnahmenplanung: automatisch
// aktualisieren".
//
// Im Filter ueber der Liste standen 2026, 2025 und 2024 fest im HTML.
// Das Formular bietet seit dem 26.10.2026 auch das kommende Jahr an -
// eine Einnahme fuer 2027 liess sich also anlegen, aber nicht ansehen:
// der Filter kannte 2027 nicht. Und die Liste waere jedes Jahr von Hand
// nachzuziehen gewesen.
//
// Jetzt:
//   - der Filter reicht vom kommenden Jahr zurueck bis 2024 (mindestens
//     drei Jahre zurueck), vorgewaehlt ist das laufende Jahr
//   - jedes Jahr, das das Formular anbietet, gibt es auch im Filter
//   - nach dem Speichern zeigt die Liste das Jahr der Einnahme
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const WURZEL = path.join(__dirname, '..', '..');
const APP_JS = path.join(WURZEL, 'public', 'js', 'app.js');
const APP_HTML = path.join(WURZEL, 'public', 'app.html');

const JETZT = new Date().getFullYear();

/** Stellvertreter fuer ein <select>. */
function auswahl(wert = '') {
    return { value: wert, innerHTML: '' };
}
const jahreIn = (select) =>
    [...select.innerHTML.matchAll(/<option value="(\d{4})">\1<\/option>/g)].map((m) => Number(m[1]));

function ladeApp(elemente = {}) {
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            getElementById: (id) => elemente[id] || null,
            createElement: () => ({ set textContent(w) { this._t = w; }, get innerHTML() { return String(this._t || ''); } })
        },
        window: { addEventListener() {}, removeEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { language: 'de' }
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;',
        sandbox, { filename: 'app.js' });
    return { App: sandbox.__App, sandbox };
}

// ---------------------------------------------------------------------
// Die Jahresliste
// ---------------------------------------------------------------------

test('im HTML stehen keine festen Jahre mehr', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const start = html.indexOf('<select id="einnahmen-filter-jahr"');
    assert.notEqual(start, -1, 'Jahr-Filter nicht gefunden');
    const block = html.slice(start, html.indexOf('</select>', start));
    assert.doesNotMatch(block, /<option/, 'feste Jahre im HTML veralten');
});

test('beim ersten Aufbau: kommendes Jahr bis 2024, laufendes Jahr gewaehlt', () => {
    const select = auswahl();
    const { App } = ladeApp({ 'einnahmen-filter-jahr': select });

    const gewaehlt = App.befuelleEinnahmenJahrFilter();

    const jahre = jahreIn(select);
    assert.equal(jahre[0], JETZT + 1, 'das kommende Jahr fehlt');
    assert.ok(jahre.includes(2024), '2024 war bisher waehlbar und muss es bleiben');
    assert.ok(jahre.includes(JETZT - 3), 'mindestens drei Jahre zurueck');
    assert.deepEqual(jahre, [...jahre].sort((a, b) => b - a), 'nicht absteigend sortiert');
    assert.equal(new Set(jahre).size, jahre.length, 'ein Jahr steht doppelt');
    assert.equal(gewaehlt, JETZT);
    assert.equal(select.value, String(JETZT));
});

test('die Auswahl bleibt beim erneuten Aufbau erhalten', () => {
    const select = auswahl();
    const { App } = ladeApp({ 'einnahmen-filter-jahr': select });
    App.befuelleEinnahmenJahrFilter();
    select.value = String(JETZT - 1); // Benutzer waehlt das Vorjahr

    assert.equal(App.befuelleEinnahmenJahrFilter(), JETZT - 1);
    assert.equal(select.value, String(JETZT - 1));
});

test('ein Jahr ausserhalb der Spanne wird aufgenommen statt verworfen', () => {
    const select = auswahl();
    const { App } = ladeApp({ 'einnahmen-filter-jahr': select });

    assert.equal(App.befuelleEinnahmenJahrFilter(2019), 2019);
    const jahre = jahreIn(select);
    assert.ok(jahre.includes(2019));
    assert.deepEqual(jahre, [...jahre].sort((a, b) => b - a));
    assert.equal(select.value, '2019');
});

test('ohne Filter in der Seite gibt es trotzdem ein Jahr', () => {
    // einnahmeFuerProjektAnlegen und die Tests rufen ohne die Ansicht
    const { App } = ladeApp({});
    assert.equal(App.befuelleEinnahmenJahrFilter(), JETZT);
    assert.equal(App.befuelleEinnahmenJahrFilter(2027), 2027);
});

test('jedes Jahr, das das Formular anbietet, gibt es auch im Filter', () => {
    const filter = auswahl();
    const formular = auswahl();
    const { App } = ladeApp({ 'einnahmen-filter-jahr': filter, 'einnahme-jahr': formular });
    App.befuelleEinnahmenJahrFilter();
    App.befuelleEinnahmeJahrDropdown(JETZT);

    const imFilter = new Set(jahreIn(filter));
    const fehlen = jahreIn(formular).filter((jahr) => !imFilter.has(jahr));
    assert.deepEqual(fehlen, [], 'eine Einnahme fuer dieses Jahr liesse sich anlegen, aber nicht ansehen');
});

// ---------------------------------------------------------------------
// Einbindung
// ---------------------------------------------------------------------

test('loadEinnahmen nimmt das Jahr aus dem aufgebauten Filter', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const start = quelle.indexOf('\n    loadEinnahmen: async function');
    const rumpf = quelle.slice(start, quelle.indexOf('\n    },\n', start));
    assert.match(rumpf, /const jahr = this\.befuelleEinnahmenJahrFilter\(\);/);
});

test('nach dem Speichern zeigt die Liste das Jahr der Einnahme', async () => {
    const filter = auswahl(String(JETZT));
    const feld = (wert = '') => ({ value: wert, options: [], innerHTML: '', focus() {} });
    const elemente = {
        'einnahmen-filter-jahr': filter,
        'einnahme-id': feld(''),
        'einnahme-code': feld(`${JETZT + 1}-01`),
        'einnahme-name': feld('Beitrag naechstes Jahr'),
        'einnahme-quelle': feld(''),
        'einnahme-jahr': feld(String(JETZT + 1)),
        'einnahme-betrag': feld('1000'),
        'einnahme-status': feld('offen'),
        'einnahme-abgabestelle': { checked: false },
        'einnahme-notizen': feld(''),
        'einnahme-projekt': feld(''),
        'einnahme-dokument': { files: [], value: '' }
    };
    const { App, sandbox } = ladeApp(elemente);
    App.allEinnahmen = [];
    App.showToast = () => {};
    App.hideModal = () => {};
    let jahrBeimLaden = null;
    App.loadEinnahmen = async () => { jahrBeimLaden = filter.value; };
    sandbox.DataManager = { addFundingSource: async () => ({ id: 'neu' }) };

    await App.saveEinnahme({ preventDefault() {} });

    assert.equal(jahrBeimLaden, String(JETZT + 1),
        'die Liste zeigt weiter das alte Jahr - die neue Einnahme ist nicht zu sehen');
});
