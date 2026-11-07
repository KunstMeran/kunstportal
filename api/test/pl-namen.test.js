// =====================================================================
// Projektleiter mit Namen statt nur PL1/PL2/PL3
// =====================================================================
//
// Gewuenscht am 07.11.2026: "da wo sie den PL auswaehlen direkt im
// projekt das mit namen machen ... weil das wird ja immer festgelegt".
//
// Gespeichert bleibt der Code PL1/PL2/PL3 (costs.pl_category,
// datev_bookings.pl_category). Der Name kommt beim Anzeigen aus dem
// Projekt (projects.pl1..3 = username) - wechselt der PL im Projekt,
// ziehen alle Buchungen mit.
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
const UEBERSETZUNGEN = ['de', 'it', 'en'].map((l) =>
    path.join(WURZEL, 'public', 'js', 'translations', `${l}.js`));

const BENUTZER = [
    { username: 'rossi', displayName: 'Anna Rossi', name: 'Anna Rossi' },
    { username: 'max.huber', displayName: null, name: 'max.huber' }
];
const PROJEKT = { id: 'p1', pl1: 'rossi', pl2: 'max.huber', pl3: '' };

function ladeApp() {
    const elemente = {};
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            getElementById: (id) => elemente[id] || null,
            // escapeHtml arbeitet ueber textContent/innerHTML eines Elements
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
    const App = sandbox.__App;
    App.allUsers = BENUTZER;
    sandbox.DataManager = { getProjectById: async (id) => (id === 'p1' ? PROJEKT : null) };
    return { App, sandbox, elemente };
}

test('Auswahltext: voller Name und Code', () => {
    const { App } = ladeApp();
    assert.equal(App.plOptionText(PROJEKT, 'PL1'), 'Anna Rossi (PL1)');
});

test('ohne displayName steht der username', () => {
    const { App } = ladeApp();
    assert.equal(App.plOptionText(PROJEKT, 'PL2'), 'max.huber (PL2)');
});

test('PL ohne Zuweisung im Projekt ist als solcher erkennbar', () => {
    const { App } = ladeApp();
    assert.equal(App.plOptionText(PROJEKT, 'PL3'), 'PL3 – nicht zugewiesen');
});

test('ohne Projekt bleibt es bei PL1/PL2/PL3', () => {
    const { App } = ladeApp();
    assert.equal(App.plOptionText(null, 'PL1'), 'PL1');
});

test('Kosten-Popup: Namen des Projekts, Werte bleiben PL1..3, Auswahl bleibt', async () => {
    const { App, elemente } = ladeApp();
    const select = { value: 'PL2', innerHTML: '' };
    elemente['cost-pl'] = select;
    await App.fuellePlAuswahl('p1');
    assert.match(select.innerHTML, /<option value="PL1">Anna Rossi \(PL1\)<\/option>/);
    assert.match(select.innerHTML, /<option value="PL2">max.huber \(PL2\)<\/option>/);
    assert.match(select.innerHTML, /<option value="PL3">PL3 – nicht zugewiesen<\/option>/);
    assert.equal(select.value, 'PL2');
});

test('Namen werden escaped', () => {
    const { App } = ladeApp();
    App.allUsers = [{ username: 'x', displayName: '<b>X</b>' }];
    // plOptionText liefert Rohtext, escaped wird beim Einbau ins HTML
    assert.equal(App.plOptionText({ pl1: 'x' }, 'PL1'), '<b>X</b> (PL1)');
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    assert.match(quelle, /escapeHtml\(this\.plOptionText\(this\.currentProject, s\)\)/);
    assert.match(quelle, /escapeHtml\(this\.plOptionText\(project, s\)\)/);
});

test('Bewegungstabelle baut die PL-Auswahl aus dem Projekt', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    assert.doesNotMatch(quelle, /<option value="PL1" \$\{plValue === 'PL1'/,
        'die alte feste Auswahl PL1/PL2/PL3 ist noch da');
    assert.match(quelle, /this\.currentProject = project;/,
        'currentProject wird nie gesetzt - Tabelle kennt die Namen nicht');
});

test('Budgetfelder im Projekt-Popup haben Platz fuer den Namen', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    for (const n of [1, 2, 3]) {
        assert.match(html, new RegExp(`id="project-budget-pl${n}-name"`));
        assert.match(html, new RegExp(`id="project-pl${n}" class="form-control" onchange="App.aktualisierePlBudgetBeschriftung\\(\\)"`));
    }
});

test('Text "nicht zugewiesen" in allen drei Sprachen', () => {
    for (const datei of UEBERSETZUNGEN) {
        const s = fs.readFileSync(datei, 'utf8');
        assert.match(s, /pl: \{\s*unassigned: "[^"]+"/, path.basename(datei));
    }
});
