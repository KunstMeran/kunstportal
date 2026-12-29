// =====================================================================
// Kosten einer Person zuordnen, die kein PL ist (22.12.2026)
// =====================================================================
//
// Wunsch Adriana Ghimp (Mail 22.12.2026): "la possibilità di assegnare
// una spesa a una persona specifica, inserendone manualmente il
// nominativo, anche quando questa non corrisponde a un PL". Und: "L'overview
// del budget per PL non risulta visibile, ad esempio nel progetto
// Stadtraum Meran."
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const WURZEL = path.join(__dirname, '..', '..');
const lies = (p) => fs.readFileSync(path.join(WURZEL, p), 'utf8');

// ---------------------------------------------------------------------
// API: PL oder Person, nie beides
// ---------------------------------------------------------------------

/** Pool, der nur das Schema kennt. Das Modul cacht je Tabelle - deshalb ein Name je Fall. */
const pool = (...spalten) => ({
    query: async () => ({ rows: spalten.map((s) => ({ column_name: s, is_generated: 'NEVER' })) })
});
const { ordnePlZuordnung } = require('../middleware/pl-zuordnung');
const ordne = (daten) => ordnePlZuordnung(pool('id', 'pl_category', 'pl_person'), 'mit_person', daten);

test('Person gewaehlt: der PL wird geleert, der Name bereinigt', async () => {
    assert.deepEqual(await ordne({ pl_person: '  Clara   Muster ' }), { pl_person: 'Clara Muster', pl_category: null });
    assert.deepEqual(await ordne({ pl_person: 'Clara Muster', pl_category: 'PL1' }), { pl_person: 'Clara Muster', pl_category: null });
});

test('PL gewaehlt: die Person wird geleert - auch wenn der Browser pl_person nicht kennt', async () => {
    assert.deepEqual(await ordne({ pl_category: 'PL2' }), { pl_category: 'PL2', pl_person: null });
});

test('"-" gewaehlt: keine Zuordnung', async () => {
    assert.deepEqual(await ordne({ pl_category: null }), { pl_category: null, pl_person: null });
    assert.deepEqual(await ordne({ pl_category: '' }), { pl_category: null, pl_person: null });
});

test('andere Aenderungen lassen die Zuordnung in Ruhe', async () => {
    assert.deepEqual(await ordne({ notiz: 'x' }), { notiz: 'x' });
    assert.deepEqual(await ordne({ pl_person: '' }), { pl_person: null }, 'nur die Person geleert - ein PL bliebe');
});

test('zu langer Name: 400', async () => {
    await assert.rejects(() => ordne({ pl_person: 'x'.repeat(121) }), (e) => e.status === 400);
});

test('ohne Spalte (Migration fehlt noch) bleibt es beim bisherigen Verhalten', async () => {
    assert.deepEqual(await ordnePlZuordnung(pool('id', 'pl_category'), 'ohne_person', { pl_category: 'PL1' }), { pl_category: 'PL1' });
});

test('alle Routen, die pl_category schreiben, benutzen die Pruefung', () => {
    const kosten = lies('api/routes/costs.js');
    assert.equal([...kosten.matchAll(/await ordnePlZuordnung\(pool, 'costs'/g)].length, 2, 'POST und PUT');
    assert.match(kosten, /INSERT INTO costs\s*\([^)]*pl_category, pl_person,/);
    assert.match(lies('api/routes/datev.js'), /await ordnePlZuordnung\(pool, 'datev_bookings', data\)/);
});

test('Migration: Spalte an beiden Tabellen, nie PL und Person zugleich, kein eigenes BEGIN', () => {
    const sql = lies('database/migrations/20261222_kosten-person.sql');
    for (const tabelle of ['costs', 'datev_bookings']) {
        assert.match(sql, new RegExp(`ALTER TABLE ${tabelle}\\s+ADD COLUMN IF NOT EXISTS pl_person text;`));
        assert.match(sql, new RegExp(`ADD CONSTRAINT ${tabelle}_pl_person_check CHECK`));
    }
    assert.equal([...sql.matchAll(/AND pl_category IS NULL/g)].length, 2);
    assert.doesNotMatch(sql, /^\s*(BEGIN|COMMIT)\s*;/mi);
});

// ---------------------------------------------------------------------
// Oberflaeche
// ---------------------------------------------------------------------

function ladeApp() {
    const elemente = {};
    const element = () => {
        const el = { value: '', style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, focus() {} };
        let html = '';
        Object.defineProperty(el, 'innerHTML', { get: () => html, set: (w) => { html = String(w); } });
        Object.defineProperty(el, 'textContent', { set: (w) => { html = String(w).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }, get: () => html });
        return el;
    };
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            getElementById: (id) => elemente[id] || null, createElement: element
        },
        window: { addEventListener() {}, removeEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { language: 'de' },
        DataManager: { getKostentypName: () => '', getSupplierById: () => null, getCostTypes: () => [] }
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(lies('public/js/app.js') + '\n;globalThis.__App = App;', sandbox, { filename: 'app.js' });
    const App = sandbox.__App;
    App.allUsers = [{ username: 'rossi', displayName: 'Anna Rossi' }];
    App.showToast = () => {};
    App.renderProjectCostsPage = () => {};
    return { App, sandbox, elemente, element };
}

test('Schluessel: PL, Person oder nichts', () => {
    const { App } = ladeApp();
    assert.equal(App.plSchluessel({ plCategory: 'PL2' }), 'PL2');
    assert.equal(App.plSchluessel({ plCategory: null, plPerson: 'Clara Muster' }), 'person:Clara Muster');
    assert.equal(App.plSchluessel({ plCategory: null, plPerson: '' }), null);
    assert.equal(App.plSchluesselText({ pl1: 'rossi' }, 'PL1'), 'Anna Rossi (PL1)');
    assert.equal(App.plSchluesselText({}, 'person:Clara Muster'), 'Clara Muster');
    assert.equal(App.plSchluesselText({}, 'ohne'), 'Ohne PL');
});

test('Speichern: Person an costs und an DATEV-Buchungen, die Daten im Speicher ziehen mit', async () => {
    const { App, sandbox } = ladeApp();
    const aufrufe = [];
    sandbox.ApiClient = {
        updateCost: async (id, d) => { aufrufe.push(['costs', id, { ...d }]); },
        updateDatevBooking: async (id, d) => { aufrufe.push(['datev', id, { ...d }]); }
    };
    App.currentProjectManuelleKosten = [{ id: 'g1', plCategory: 'PL1', plPerson: '' }];
    App.currentProjectRechnungen = [{ id: 7, plCategory: null, plPerson: 'Clara Muster', kontoNr: '4100' }];
    await App.speicherePl('kosten', 'g1', 'person:Clara Muster');
    await App.speicherePl('datev', '7', 'PL3');
    await App.speicherePl('datev', '7', '');
    assert.deepEqual(aufrufe, [
        ['costs', 'g1', { pl_person: 'Clara Muster' }],
        ['datev', '7', { pl_category: 'PL3' }],
        ['datev', '7', { pl_category: null }]
    ]);
    assert.equal(App.plSchluessel(App.currentProjectManuelleKosten[0]), 'person:Clara Muster');
    assert.equal(App.plSchluessel(App.currentProjectRechnungen[0]), null);
});

test('dieselbe Person in anderer Schreibweise wird nicht doppelt angelegt', () => {
    const { App } = ladeApp();
    App.currentProjectManuelleKosten = [{ id: 'g1', plPerson: 'Clara Muster' }];
    App.currentProjectRechnungen = [];
    assert.equal(App.saubererPersonenname('  clara  MUSTER '), 'Clara Muster');
    assert.equal(App.saubererPersonenname('Paula Beispiel'), 'Paula Beispiel');
});

test('die Auswahl einer Zeile: PL mit Namen, Personen des Projekts, "Andere Person …"; Namen escaped', () => {
    const { App } = ladeApp();
    App.currentProject = { pl1: 'rossi' };
    App.currentProjectManuelleKosten = [{ id: 'g1', plPerson: '<b>"X"</b>' }];
    App.currentProjectRechnungen = [];
    const html = App.plZelle({ costId: 'g1', plPerson: '<b>"X"</b>' });
    assert.match(html, />Anna Rossi \(PL1\)</);
    assert.match(html, /<option value="person:&lt;b&gt;&quot;X&quot;&lt;\/b&gt;" selected/);
    assert.match(html, /<option value="andere"[^>]*>Andere Person …</);
    assert.doesNotMatch(html, /<b>/);
});

async function karte(projekt, kosten, buchungen = []) {
    const { App, elemente, element } = ladeApp();
    const inhalt = elemente['fp-pl-budget-breakdown'] = element();
    App.currentProjectCostLinks = [];
    await App.renderPlBudgetBreakdown(projekt, kosten, buchungen);
    return inhalt.innerHTML.replace(/\s+/g, ' ');
}

test('Karte "Budget pro PL" ohne PL-Budgets: Hinweis und trotzdem Geplant und IST je PL', async () => {
    const html = await karte({ budget: 65000, pl1: 'rossi' },
        [{ id: 'g1', type: 'geplant', plCategory: 'PL1', amount: 2800 }],
        [{ id: 1, betrag: 1332.84, plCategory: 'PL1' }]);
    assert.match(html, /noch kein Budget pro PL erfasst/);
    assert.match(html, /PL1 - Ausstellung · Anna Rossi/);
    assert.match(html, /IST 1\.332,84\s€/);
    assert.match(html, /Geplant 2\.800,00\s€/);
    assert.doesNotMatch(html, /Verfügbar|Summe PL-Budgets|PL2|PL3/);
});

test('Karte: Personen und "Ohne PL" haben eigene Zeilen', async () => {
    const html = await karte({ budget: 1000, budgetPl1: 500 },
        [{ id: 'g1', type: 'geplant', plPerson: 'Clara Muster', amount: 100 },
            { id: 'm1', type: 'effektiv', amount: 40 }],
        [{ id: 1, betrag: 200, plCategory: 'PL1' }]);
    assert.match(html, /Clara Muster<\/span>.*Geplant 100,00\s€.*Ohne PL<\/span>.*IST 40,00\s€/);
    assert.match(html, /Summe PL-Budgets \(brutto\)<\/span> <span[^>]*>500,00\s€/);
    // Verfuegbar (geplant) = Budget - Geplant (seit 28.12.2026); die Rechnung ohne
    // Budgetposition steht als "nicht geplant" daneben
    assert.match(html, /Verfügbar \(geplant\)<\/span> <span[^>]*>500,00\s€/);
    assert.match(html, /Verfügbar \(IST\)<\/span> <span[^>]*>300,00\s€/);
    assert.match(html, /nicht geplant: 200,00\s€/);
    assert.doesNotMatch(html, /noch kein Budget pro PL/);
});

test('Karte: ueberzogenes PL-Budget wird als solches gezeigt', async () => {
    const html = await karte({ budget: 1000, budgetPl1: 100 },
        [{ id: 'g1', type: 'geplant', plCategory: 'PL1', amount: 250 }]);
    assert.match(html, /Verfügbar \(geplant\)<\/span> <span style="color: #e74c3c;[^>]*>-150,00\s€/);
});

test('Kostenformular und Dialog sind da, die Seite laedt die Vorschlagsliste einmal', () => {
    const html = lies('public/app.html');
    assert.match(html, /<option value="andere" data-i18n="pl\.otherPerson">/);
    assert.match(html, /<input type="text" id="cost-person"[^>]*list="person-vorschlaege"[^>]*maxlength="120"/);
    assert.match(html, /<div id="person-modal" class="modal-overlay">/);
    assert.equal([...html.matchAll(/<datalist id="person-vorschlaege">/g)].length, 1);
});
