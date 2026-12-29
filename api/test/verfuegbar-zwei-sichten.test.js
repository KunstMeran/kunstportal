// =====================================================================
// Rueckmeldung Adriana Ghimp, 28.12.2026
// =====================================================================
//
//   - "Le fatture rimangono collegate anche quando la voce di costo a cui
//     erano associate viene eliminata"
//   - "distinguere planned availability e actual availability"
//   - Spalten der Projektliste waehlbar
//   - Kostenstellen in der Sprache der Oberflaeche
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const WURZEL = path.join(__dirname, '..', '..');
const lies = (datei) => fs.readFileSync(path.join(WURZEL, datei), 'utf8');
const links = require('../routes/cost-links');
const costs = require('../routes/costs');

const ID = '11111111-1111-4111-8111-111111111111';

async function ruf(router, methode, pfad, { params = {}, zeilen = [] } = {}) {
    const layer = router.stack.find((l) => l.route && l.route.path === pfad && l.route.methods[methode]);
    assert.ok(layer, `${methode} ${pfad} fehlt`);
    const abfragen = [];
    const query = async (sql, werte) => { abfragen.push({ sql: sql.replace(/\s+/g, ' ').trim(), werte }); return { rows: zeilen }; };
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await layer.route.stack.at(-1).handle({
        app: { locals: { pool: { query } } }, user: { id: 'u1' }, permissions: { is_admin: true }, params, query: {}
    }, res);
    return { res, abfragen };
}

test('Verknuepfungen: nur solche, deren beide Seiten es noch gibt', async () => {
    const { abfragen } = await ruf(links, 'get', '/links/:projectId', { params: { projectId: 'p' } });
    const { sql } = abfragen.at(-1);
    assert.match(sql, /WHERE c\.project_id = \$1 AND c\.deleted_at IS NULL/);
    assert.match(sql, /ac\.id AND ac\.deleted_at IS NULL/);
    assert.match(sql, /AND \(db\.id IS NOT NULL OR ac\.id IS NOT NULL\)/);
    // dieselbe Regel beim offenen Rest - sonst liesse sich die Rechnung nicht neu verknuepfen
    assert.match(lies('api/routes/cost-links.js'), /JOIN costs c ON c\.id = cl\.planned_cost_id AND c\.deleted_at IS NULL/);
});

test('Verknuepfung loeschen: Schreibrecht genuegt, kaputte oder fremde Id ist 404', async () => {
    assert.match(lies('api/routes/cost-links.js'), /router\.delete\('\/:id', requireAuth, requirePermission\('projekte', 'write'\)/);
    const kaputt = await ruf(links, 'delete', '/:id', { params: { id: 'x' } });
    assert.equal(kaputt.res.statusCode, 404);
    assert.equal(kaputt.abfragen.length, 0);
    const fremd = await ruf(links, 'delete', '/:id', { params: { id: ID } });
    assert.equal(fremd.res.statusCode, 404);
    assert.match(fremd.abfragen.at(-1).sql, /USING costs c WHERE cl\.id = \$1 AND c\.id = cl\.planned_cost_id/);
    assert.equal((await ruf(links, 'delete', '/:id', { params: { id: ID }, zeilen: [{ id: ID }] })).res.statusCode, 200);
});

test('Summen je Projekt: eigene Route vor /:id', async () => {
    const pfade = costs.stack.filter((l) => l.route && l.route.methods.get).map((l) => l.route.path);
    assert.ok(pfade.indexOf('/summen') < pfade.indexOf('/:id'));
    const { res, abfragen } = await ruf(costs, 'get', '/summen', { zeilen: [{ project_id: 'p', geplant: '5', ist: '2' }] });
    assert.equal(res.body.length, 1);
    assert.deepEqual(abfragen.at(-1).werte, ['Provisorisch', 'IST']);
    assert.match(abfragen.at(-1).sql, /deleted_at IS NULL/);
});

function ladeApp(sprache = 'de') {
    const element = () => ({
        style: {}, value: '', innerHTML: '',
        set textContent(t) { this.innerHTML = String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
    });
    const elemente = {};
    const sandbox = {
        document: { addEventListener() {}, querySelectorAll: () => [], getElementById: (id) => (elemente[id] = elemente[id] || element()), createElement: element },
        window: { addEventListener() {} }, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} }, navigator: { language: sprache }
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    const code = ['translations/de', 'translations/it', 'translations/en', 'i18n', 'data', 'app'].map((d) => lies(`public/js/${d}.js`)).join('\n;\n');
    vm.runInContext(`${code}\n;Object.assign(globalThis, { App, I18n, DataManager });`, sandbox);
    const { App, I18n, DataManager } = sandbox;
    I18n.translations = vm.runInContext('({ de: translations_de, it: translations_it, en: translations_en })', sandbox);
    I18n.currentLocale = sprache;
    const typen = [{ id: '5101', name: 'Kuratorenhonorare und Reisekosten', gruppe: '5000 Ausstellungen/Projekte', active: true },
        { id: '5105', name: 'Produktionskosten', gruppe: '5000 Ausstellungen/Projekte', active: true },
        { id: '2301', name: 'Strom', gruppe: '2300 Haus', active: true }];
    DataManager.getCostTypes = DataManager.getActiveCostTypes = () => typen;
    return { App, sandbox, elemente, I18n };
}

test('Projektliste: IST mit manuellen Kosten, beide Verfuegbar; ohne Antwort nur DATEV', async () => {
    const { App, sandbox } = ladeApp();
    Object.assign(sandbox.DataManager, {
        getProjects: async () => [{ id: 'p', budget: 1000 }, { id: 'q', budget: 500 }],
        getRechnungenMitStatus: async () => [{ betrag: 300 }]
    });
    Object.assign(App, { kostenZuProjekt: (r, p) => (p.id === 'p' ? r : []), populateProjectsYearFilter() {}, displayProjects() {},
        ladeBenutzerEinstellungen: async () => {}, richteFpSpaltenEin() {} });
    const werte = () => App.allProjects.map((p) => [p.istKosten, p.verfuegbar, p.geplanteKosten, p.verfuegbarGeplant]);

    sandbox.ApiClient = { getKostenSummen: async () => [{ project_id: 'p', geplant: '600.00', ist: '50.00' }] };
    await App.loadProjects();
    assert.deepEqual(JSON.parse(JSON.stringify(werte())), [[350, 650, 600, 400], [0, 500, 0, 500]]);

    sandbox.ApiClient = { getKostenSummen: async () => { throw new Error('404'); } };
    await App.loadProjects();
    assert.deepEqual(JSON.parse(JSON.stringify(werte()[0])), [300, 700, null, null]);
});

test('Projektliste: jede Spalte hat einen Schluessel, Kopf und Zeile passen zusammen', () => {
    const html = lies('public/app.html');
    const kopf = html.slice(html.indexOf('id="proj-costs-tabelle"'), html.indexOf('id="projects-table-body"'));
    const spalten = [...kopf.matchAll(/<th [^>]*data-spalte="(\w+)"/g)].map((m) => m[1]);
    assert.equal(spalten.length, [...kopf.matchAll(/<th[\s>]/g)].length);
    const { App } = ladeApp();
    App.FP_LISTEN.projekte.versteckt.forEach((s) => assert.ok(spalten.includes(s), s));
    assert.ok(html.includes('id="proj-spalten-auswahl"'));

    const app = lies('public/js/app.js');
    const zeile = app.slice(app.indexOf('    displayProjects: function() {'), app.indexOf('            container.appendChild(row);'));
    const vorlage = zeile.slice(zeile.indexOf('row.innerHTML'));
    const zellen = [...vorlage.matchAll(/<td[\s>]/g)].length + [...vorlage.matchAll(/\$\{verfuegbarZelle\(/g)].length;
    assert.equal(zellen, spalten.length);
});

test('Kostenstellen: englisch uebersetzt, ohne Uebersetzung und auf Deutsch der Name aus cost_types', () => {
    const en = ladeApp('en').App;
    assert.equal(en.kostentypAnzeige('5105'), '5105 Production costs');
    assert.equal(en.kostentypAnzeige('produktionskosten'), '5105 Production costs');
    assert.equal(en.kostentypAnzeige('5105', true), '5105 Produktionskosten');
    assert.equal(en.kostentypAnzeige('2301'), '2301 Strom');
    assert.equal(en.kostenstellenGruppeText('5000 Ausstellungen/Projekte'), '5000 Exhibitions / Projects');
    assert.equal(en.kostenstellenGruppeText('2300 Haus'), '2300 Haus');
    // gespeicherte Filter: deutscher Wert, Anzeige in der Sprache
    assert.equal(en.fpFilterWertText('kostentyp', '5105 Produktionskosten'), '5105 Production costs');
    assert.equal(ladeApp('de').App.kostentypAnzeige('5105'), '5105 Produktionskosten');
    assert.equal(ladeApp('it').App.kostentypAnzeige('5105'), '5105 Costi di produzione');
});

test('Kostenstellen: Italienisch und Englisch haben dieselben Nummern, keine leer', () => {
    const { I18n } = ladeApp();
    const { it, en } = I18n.translations;
    assert.deepEqual(Object.keys(it.costCenters), Object.keys(en.costCenters));
    assert.equal(Object.keys(it.costCenters).length, 20);
    assert.ok([...Object.values(it.costCenters), ...Object.values(en.costCenters)].every((t) => t.trim()));
    assert.equal(ladeApp('it').App.kostentypAnzeige('5101'), '5101 Compensi curatoriali e spese di viaggio');
});

test('Kostenformular auf Englisch: Text uebersetzt, gespeichert wird der deutsche Name', () => {
    const { App, elemente } = ladeApp('en');
    App.fuelleKostenKategorien({ istAusstellung: true }, 'Produktionskosten');
    assert.match(elemente['cost-category'].innerHTML, /<option value="Produktionskosten" selected>5105 Production costs</);
    assert.match(elemente['cost-category'].innerHTML, /<optgroup label="5000 Exhibitions \/ Projects">/);
});
