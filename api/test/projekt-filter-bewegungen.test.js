// =====================================================================
// Der Projekt-Filter in den Bewegungen
// =====================================================================
//
// Gemeldet am 27.10.2026: "bei bewegungen kann man nur nach
// ausstellungen filtern also da muesste man ausstellungen und intern
// projekte filtern koennen".
//
// Ursache: das Dropdown wurde aus DataManager.getAllKunstMeranProjekte()
// befuellt - der alten, fest einprogrammierten Liste der Ausstellungen
// 2601-2607 aus data.js. Interne Projekte (und alles, was seither in
// der Datenbank angelegt wurde) standen nie drin.
//
// Quelle ist jetzt dieselbe wie beim Zuweisen-Dropdown
// (cachedProjekteForRechnungen), der Wert dieselbe Kennung
// (datevId || id), damit Dropdown und gespeicherte projekt_id
// zusammenpassen.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP_JS = path.join(__dirname, '..', '..', 'public', 'js', 'app.js');

function ladeApp() {
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [], getElementById: () => null,
            createElement: () => {
                const el = { style: {}, dataset: {}, _html: '' };
                Object.defineProperty(el, 'innerHTML', {
                    get() {
                        if (this._text === undefined) return this._html;
                        return String(this._text).replace(/&/g, '&amp;')
                            .replace(/</g, '&lt;').replace(/>/g, '&gt;');
                    },
                    set(w) { this._html = String(w); }
                });
                Object.defineProperty(el, 'textContent', { set(w) { this._text = String(w); } });
                return el;
            }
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
    return sandbox.__App;
}

const PROJEKTE = [
    { id: 'uuid-a', datevId: '2601', name: 'Ausstellung Eins', istAusstellung: true },
    { id: 'uuid-b', datevId: '2603', name: 'Ausstellung Zwei', istAusstellung: true },
    { id: 'uuid-i', datevId: '', name: '2026 - Strukturkosten', istAusstellung: false },
    { id: 'uuid-j', datevId: '', name: 'Shop', istAusstellung: false }
];

test('interne Projekte stehen im Filter', () => {
    const App = ladeApp();
    App.cachedProjekteForRechnungen = PROJEKTE;
    const html = App.getProjektFilterOptionsHtml();

    assert.ok(html.includes('2026 - Strukturkosten'), 'internes Projekt fehlt');
    assert.ok(html.includes('Shop'), 'internes Projekt fehlt');
    assert.ok(html.includes('Ausstellung Eins'), 'Ausstellung fehlt');
});

test('Ausstellungen und interne Projekte sind getrennt', () => {
    const App = ladeApp();
    App.cachedProjekteForRechnungen = PROJEKTE;
    const html = App.getProjektFilterOptionsHtml();

    assert.ok(html.includes('<optgroup label="Ausstellungen">'));
    assert.ok(html.includes('<optgroup label="Interne Projekte">'));
    assert.ok(html.indexOf('Ausstellung Eins') < html.indexOf('Strukturkosten'),
        'Ausstellungen stehen vor den internen Projekten');
});

test('der Wert ist die Kennung, die auch in projekt_id landet', () => {
    const App = ladeApp();
    App.cachedProjekteForRechnungen = PROJEKTE;
    const html = App.getProjektFilterOptionsHtml();

    // Ausstellung mit Kostenstelle: die Kostenstelle
    assert.ok(html.includes('value="2601"'), 'Kostenstelle fehlt als Wert');
    // Internes Projekt ohne Kostenstelle: die UUID - genau das schreibt
    // getProjektOptionsHtml beim Zuweisen in die Buchung.
    assert.ok(html.includes('value="uuid-i"'), 'UUID fehlt als Wert');
});

test('"Alle Projekte" bleibt die erste Option', () => {
    const App = ladeApp();
    App.cachedProjekteForRechnungen = PROJEKTE;
    const html = App.getProjektFilterOptionsHtml();
    assert.ok(html.startsWith('<option value="">Alle Projekte</option>'));
});

test('ohne geladene Projekte bleibt nur "Alle Projekte"', () => {
    const App = ladeApp();
    App.cachedProjekteForRechnungen = [];
    const html = App.getProjektFilterOptionsHtml();
    assert.equal(html, '<option value="">Alle Projekte</option>');
});

test('ein Projekt ohne jede Kennung taucht nicht auf', () => {
    const App = ladeApp();
    App.cachedProjekteForRechnungen = [{ id: '', datevId: '', name: 'Kaputt', istAusstellung: false }];
    const html = App.getProjektFilterOptionsHtml();
    assert.ok(!html.includes('Kaputt'), 'Projekt ohne Kennung wuerde jede Buchung filtern');
});

test('die alte feste Ausstellungsliste wird nicht mehr befragt', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const stelle = quelle.indexOf("getElementById('rechnung-filter-projekt')");
    assert.ok(stelle > -1, 'Filter-Befuellung nicht gefunden');
    const umgebung = quelle.slice(stelle, stelle + 400);
    assert.ok(!umgebung.includes('getAllKunstMeranProjekte'),
        'Filter haengt wieder an der fest einprogrammierten Ausstellungsliste');
});

test('Projektnamen werden escaped', () => {
    const App = ladeApp();
    App.cachedProjekteForRechnungen = [
        { id: 'uuid-x', datevId: '', name: '<img src=x onerror=alert(1)>', istAusstellung: false }
    ];
    const html = App.getProjektFilterOptionsHtml();
    assert.ok(!html.includes('<img'), 'Projektname landet ungefiltert im HTML');
});
