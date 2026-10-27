// =====================================================================
// Kostenkategorien: die Kostenstellen ausserhalb der Ausstellungen
// =====================================================================
//
// Gewuenscht am 27.10.2026: "dann sollte man weitere Kostenkategorien
// hinzufuegen koennen siehe excel blatt kostenstellen spalte D alle
// ausser 5".
//
// In cost_types standen nur die 5xxx, also die Kosten einer
// Ausstellung. Personal, Miete, Betriebsspesen, Reparaturen,
// Beratungen, Spesen, Werbung, Shop und Investitionen - genau die
// Strukturkosten, um die es in der Besprechung ging - liessen sich
// einer Buchung nicht zuordnen.
//
// 49 Kostenstellen kommen dazu
// (20261027_kostenstellen-ergaenzen.sql). Damit sind es ueber 60
// Eintraege, und eine flache alphabetische Liste ist dann nicht mehr
// benutzbar: man sucht "Strom" zwischen "Stempelgebuehren" und
// "Software/EDV" aus drei verschiedenen Bereichen. Darum die Gruppe
// als eigene Spalte und optgroup in den Auswahllisten.
//
// Die Gruppe wird NICHT aus der Nummer errechnet: der Zusammenhang
// (2111 gehoert zu 2100 Mieten, nicht zu 2000 Gebaeude) steht nur in
// der Excel, und bei einer von Hand angelegten Kategorie gibt es ihn
// gar nicht.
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
const DATA_JS = path.join(WURZEL, 'public', 'js', 'data.js');
const APP_HTML = path.join(WURZEL, 'public', 'app.html');
const MIGRATION = path.join(WURZEL, 'database', 'migrations',
    '20261027_kostenstellen-ergaenzen.sql');

// Auszug, wie cost_types nach der Migration aussieht
const COST_TYPES = [
    { id: '1100', name: 'Festes Team inkl. Sozialabgaben', gruppe: '1000 Personal', active: true },
    { id: '1114', name: 'Reisekosten Mitarbeiter/Vorstand', gruppe: '1000 Personal', active: true },
    { id: '2212', name: 'Strom', gruppe: '2200 Betriebsspesen', active: true },
    { id: '2211', name: 'Wasser', gruppe: '2200 Betriebsspesen', active: true },
    { id: '2223', name: 'Software/EDV', gruppe: '2200 Betriebsspesen', active: true },
    { id: '3202', name: 'Register- und Stempelgebühren', gruppe: '3200 Spesen und Gebühren', active: true },
    { id: '5102', name: 'Künstlerhonorare', gruppe: '5000 Ausstellungen/Projekte', active: true },
    { id: '6000', name: 'Investitionen', gruppe: '6000 Investitionen', active: true },
    { id: '9999', name: 'Sonderfall ohne Gruppe', gruppe: '', active: true }
];

function baueSandbox(elemente = {}) {
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            getElementById: (id) => elemente[id] || null,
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
    return sandbox;
}

function ladeDataManager() {
    const sandbox = baueSandbox();
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(DATA_JS, 'utf8') + '\n;globalThis.__DM = DataManager;',
        sandbox, { filename: 'data.js' });
    const DM = sandbox.__DM;
    DM.getCostTypes = () => COST_TYPES;
    DM.getActiveCostTypes = () => COST_TYPES.filter((ct) => ct.active !== false);
    return DM;
}

function ladeApp(elemente = {}) {
    const meldungen = [];
    const sandbox = baueSandbox(elemente);
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;',
        sandbox, { filename: 'app.js' });
    const App = sandbox.__App;
    App.showToast = (art, titel, text) => meldungen.push({ art, titel, text });
    const DM = ladeDataManager();
    sandbox.DataManager = DM;
    sandbox.SupabaseDataAdapter = { costTypesCache: COST_TYPES };
    return { App, sandbox, meldungen, DM };
}

// ---------------------------------------------------------------------
// Reihenfolge
// ---------------------------------------------------------------------

test('sortiert wird nach Gruppe, darin nach Kostenstellennummer', () => {
    const DM = ladeDataManager();
    const ids = DM.getKostentypOptionen().map((o) => o.id);

    // Innerhalb der Betriebsspesen: 2211 vor 2212 vor 2223 - nicht
    // alphabetisch nach Namen (Software, Strom, Wasser)
    // Vergleich ueber JSON: Arrays aus dem vm-Kontext haben einen
    // anderen Prototyp, deepStrictEqual scheitert daran.
    assert.equal(
        JSON.stringify(ids.filter((id) => id.startsWith('22'))),
        '["2211","2212","2223"]'
    );
    // Gruppen in sich geschlossen
    assert.ok(ids.indexOf('1114') < ids.indexOf('2211'));
    assert.ok(ids.indexOf('2223') < ids.indexOf('3202'));
});

test('ein Kostentyp ohne Gruppe steht am Ende, nicht am Anfang', () => {
    const DM = ladeDataManager();
    const ids = DM.getKostentypOptionen().map((o) => o.id);
    assert.equal(ids[ids.length - 1], '9999');
});

test('die Gruppe kommt bei den Optionen mit', () => {
    const DM = ladeDataManager();
    const strom = DM.getKostentypOptionen().find((o) => o.id === '2212');
    assert.equal(strom.gruppe, '2200 Betriebsspesen');
});

test('getKostentypGruppen fasst zusammen, ohne etwas zu verlieren', () => {
    const DM = ladeDataManager();
    const optionen = DM.getKostentypOptionen();
    const gruppen = DM.getKostentypGruppen(optionen);

    const summe = gruppen.reduce((n, g) => n + g.optionen.length, 0);
    assert.equal(summe, optionen.length);
    assert.equal(
        JSON.stringify(gruppen.map((g) => g.gruppe)),
        JSON.stringify(['1000 Personal', '2200 Betriebsspesen', '3200 Spesen und Gebühren',
            '5000 Ausstellungen/Projekte', '6000 Investitionen', ''])
    );
});

test('ein in den Daten vorhandener, unbekannter Wert bleibt auswaehlbar', () => {
    // Sonst sind so gekennzeichnete Buchungen ueber den Filter nicht
    // mehr erreichbar.
    const DM = ladeDataManager();
    const ids = DM.getKostentypOptionen(['7777']).map((o) => o.id);
    assert.ok(ids.includes('7777'));
});

// ---------------------------------------------------------------------
// Auswahllisten
// ---------------------------------------------------------------------

test('die Auswahlliste gruppiert mit optgroup', () => {
    const { App, DM } = ladeApp();
    const html = App.kostentypOptionenHtml(DM.getKostentypOptionen());

    assert.match(html, /<optgroup label="1000 Personal">/);
    assert.match(html, /<optgroup label="2200 Betriebsspesen">/);
    // Die Nummer steht mit im Text - danach sucht Barbara
    assert.match(html, /<option value="2212">2212 Strom<\/option>/);
});

test('eine Gruppe mit nur einem Eintrag bekommt keine Ueberschrift', () => {
    // Das waere mehr Rahmen als Inhalt.
    const { App, DM } = ladeApp();
    const html = App.kostentypOptionenHtml(DM.getKostentypOptionen());
    assert.doesNotMatch(html, /<optgroup label="6000 Investitionen">/);
    assert.match(html, /<option value="6000">6000 Investitionen<\/option>/);
});

test('Kostentypen ohne Gruppe stehen ohne optgroup da', () => {
    const { App, DM } = ladeApp();
    const html = App.kostentypOptionenHtml(DM.getKostentypOptionen());
    assert.doesNotMatch(html, /<optgroup label="">/);
    assert.match(html, /<option value="9999">/);
});

// ---------------------------------------------------------------------
// Neue Kategorie anlegen
// ---------------------------------------------------------------------

test('ein doppelter Code wird vor dem Speichern abgefangen', async () => {
    // Der Code ist der Primaerschluessel und steht so in den Buchungen.
    const felder = {
        'costtype-form-id': { value: '' },
        'costtype-code': { value: '2212' },
        'costtype-name': { value: 'Strom neu' },
        'costtype-gruppe': { value: '2200 Betriebsspesen' }
    };
    const { App, sandbox, meldungen } = ladeApp(felder);
    sandbox.DataManager.addCostType = async () => { throw new Error('darf nicht gespeichert werden'); };

    await App.saveCostType({ preventDefault() {} });

    assert.equal(meldungen[0].art, 'error');
    assert.match(meldungen[0].text, /Strom/, 'die Meldung muss nennen, wer den Code hat');
});

test('eine neue Kategorie wird mit Gruppe gespeichert', async () => {
    const felder = {
        'costtype-form-id': { value: '' },
        'costtype-code': { value: '2224' },
        'costtype-name': { value: ' Reinigungsmittel ' },
        'costtype-gruppe': { value: ' 2200 Betriebsspesen ' },
        'costtype-gruppen-liste': { innerHTML: '' }
    };
    const { App, sandbox, meldungen } = ladeApp(felder);
    let gespeichert = null;
    sandbox.DataManager.addCostType = async (daten) => { gespeichert = daten; return daten; };
    App.hideModal = () => {};
    App.loadCostTypes = async () => {};
    App.befuelleKostentypDropdowns = async () => {};

    await App.saveCostType({ preventDefault() {} });

    assert.equal(gespeichert.code, '2224');
    assert.equal(gespeichert.name, 'Reinigungsmittel');
    assert.equal(gespeichert.gruppe, '2200 Betriebsspesen');
    assert.ok(meldungen.some((m) => m.art === 'success'));
});

test('Code oder Name leer wird gemeldet, nicht gespeichert', async () => {
    const felder = {
        'costtype-form-id': { value: '' },
        'costtype-code': { value: '' },
        'costtype-name': { value: 'Ohne Code' },
        'costtype-gruppe': { value: '' }
    };
    const { App, sandbox, meldungen } = ladeApp(felder);
    sandbox.DataManager.addCostType = async () => { throw new Error('darf nicht gespeichert werden'); };

    await App.saveCostType({ preventDefault() {} });
    assert.equal(meldungen[0].art, 'error');
});

test('die Gruppen-Vorschlaege kommen aus den vorhandenen Gruppen', () => {
    const liste = { innerHTML: '' };
    const { App } = ladeApp({ 'costtype-gruppen-liste': liste });

    App.befuelleKostentypGruppen();

    assert.match(liste.innerHTML, /value="1000 Personal"/);
    assert.match(liste.innerHTML, /value="2200 Betriebsspesen"/);
    // Jede Gruppe nur einmal, obwohl drei Eintraege Betriebsspesen sind
    assert.equal((liste.innerHTML.match(/2200 Betriebsspesen/g) || []).length, 1);
});

test('die Gruppe ist ein Freitextfeld mit Vorschlaegen', () => {
    // Ein Dropdown wuerde verlangen, die Gruppe vorher irgendwo
    // anzulegen - gewuenscht war, Kategorien einfach hinzufuegen zu
    // koennen.
    const html = fs.readFileSync(APP_HTML, 'utf8');
    assert.match(html, /id="costtype-gruppe"[^>]*list="costtype-gruppen-liste"/);
    assert.match(html, /<datalist id="costtype-gruppen-liste">/);
});

// ---------------------------------------------------------------------
// Migration
// ---------------------------------------------------------------------

test('die Migration legt die Kostenstellen an, ohne Bestehendes zu ueberschreiben', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');

    assert.match(sql, /ADD COLUMN IF NOT EXISTS gruppe text/);
    assert.match(sql, /ON CONFLICT \(id\) DO NOTHING/,
        'ein von Hand geaenderter Name muss stehen bleiben');
    assert.doesNotMatch(sql, /ON CONFLICT[\s\S]{0,40}DO UPDATE/);
});

test('die Migration enthaelt die Kostenstellen aus Spalte D und keine 5xxx', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    const zeilen = [...sql.matchAll(/^\s+\('(\d+)', '/gm)].map((m) => m[1]);

    assert.equal(zeilen.length, 49, `49 Kostenstellen erwartet, ${zeilen.length} gefunden`);
    assert.equal(zeilen.filter((n) => n.startsWith('5')).length, 0,
        'die 5xxx standen schon in cost_types - "alle ausser 5"');

    // Stichproben aus jeder Gruppe
    for (const nr of ['1100', '2111', '2212', '2301', '3101', '3201', '3301', '4010', '6000']) {
        assert.ok(zeilen.includes(nr), `Kostenstelle ${nr} fehlt`);
    }
});

test('die 5xxx bekommen ihre Gruppe nachgetragen', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    assert.match(sql, /SET gruppe = '5000 Ausstellungen\/Projekte'/);
    assert.match(sql, /WHERE gruppe IS NULL/);
});
