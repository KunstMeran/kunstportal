// =====================================================================
// Preventivi (Angebote) zu einer geplanten Kostenposition
// =====================================================================
//
// Gewuenscht am 18.11.2026: "Projektdetail: da sollte man einfuegen
// koennen Preventivo 1, Preis 1, Angebots-Anhang 1 und eine
// Beschreibung, und dann soll man so viele Preventivi wie man mag
// hinzufuegen. Dann Zeile 2, da moechte ich Sache 2, Preventivo 2 usw."
//
// Auf Rueckfrage festgelegt:
//   - Die Preventivi haengen an der geplanten Kostenposition. Sie ist
//     "die Sache", ihre Zeile steht in der Bewegungstabelle.
//   - Je Position laesst sich eines als das gewaehlte kennzeichnen.
//     Sein Betrag wird der geplante Betrag der Position; mit der
//     Rechnung verknuepft wird wie bisher die Position.
//
// Die Abfragen selbst sind am 18.11.2026 gegen eine PostgreSQL 16
// gelaufen (33 Pruefungen mit den echten Routen, siehe
// docs/AENDERUNGEN_KOSTEN_20261118.md). Hier laeuft alles ohne
// Datenbank: Pool und Client sind Stubs.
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
const APP_HTML = fs.readFileSync(path.join(WURZEL, 'public', 'app.html'), 'utf8');
const CLIENT_JS = fs.readFileSync(path.join(WURZEL, 'public', 'js', 'api-client.js'), 'utf8');
const ROUTE_JS = fs.readFileSync(path.join(__dirname, '..', 'routes', 'cost-preventivi.js'), 'utf8');
const SERVER_JS = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const MIGRATION = fs.readFileSync(path.join(WURZEL, 'database', 'migrations', '20261118c_preventivi.sql'), 'utf8');
const MIGRATION_SQL = MIGRATION.split('\n').filter((z) => !z.trim().startsWith('--')).join('\n');
const router = require('../routes/cost-preventivi');

const POSITION = '11111111-1111-1111-1111-111111111111';
const P1 = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const P2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

// =====================================================================
// 1. Migration
// =====================================================================

test('Migration: Tabelle haengt an der Kostenposition, wiederholbar, vom Runner eingefasst', () => {
    assert.match(MIGRATION_SQL, /CREATE TABLE IF NOT EXISTS cost_preventivi/);
    assert.match(MIGRATION_SQL, /cost_id\s+uuid NOT NULL REFERENCES costs\(id\) ON DELETE CASCADE/);
    assert.match(MIGRATION_SQL, /CREATE INDEX IF NOT EXISTS idx_cost_preventivi_cost/);
    assert.doesNotMatch(MIGRATION_SQL, /^\s*(BEGIN|COMMIT);\s*$/m);
    assert.match(MIGRATION_SQL, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE cost_preventivi TO kunstmeran_app/);
});

test('Migration: hoechstens ein gewaehltes je Position - von der Datenbank erzwungen', () => {
    assert.match(MIGRATION_SQL,
        /CREATE UNIQUE INDEX IF NOT EXISTS uq_cost_preventivi_gewaehlt\s+ON cost_preventivi \(cost_id\)\s+WHERE gewaehlt AND deleted_at IS NULL/);
});

test('Migration: kein Preventivo ohne Bezeichnung, kein negativer Betrag', () => {
    assert.match(MIGRATION_SQL, /CHECK \(btrim\(bezeichnung\) <> ''\)/);
    assert.match(MIGRATION_SQL, /CHECK \(betrag >= 0\)/);
});

// =====================================================================
// 2. API
// =====================================================================

test('API: eingehaengt und jede Route mit dem passenden Recht', () => {
    assert.match(SERVER_JS, /app\.use\('\/api\/v1\/cost-preventivi', require\('\.\/routes\/cost-preventivi'\)\)/);
    const recht = (methode, pfad) => {
        const treffer = ROUTE_JS.match(new RegExp(
            `router\\.${methode}\\('${pfad.replace(/[/:]/g, '\\$&')}', requireAuth, requirePermission\\('projekte', '(\\w+)'\\)`));
        assert.ok(treffer, `${methode} ${pfad} fehlt oder ist nicht abgesichert`);
        return treffer[1];
    };
    assert.equal(recht('get', '/project/:projectId'), 'read');
    assert.equal(recht('get', '/cost/:costId'), 'read');
    assert.equal(recht('post', '/cost/:costId'), 'write');
    assert.equal(recht('put', '/:id/gewaehlt'), 'write');
    assert.equal(recht('put', '/:id'), 'write');
    // seit 28.12.2026 genuegt Schreibrecht
    assert.equal(recht('delete', '/:id'), 'write');
    // Die Projektliste prueft die Sichtbarkeit des Projekts
    assert.match(ROUTE_JS, /router\.get\('\/project\/:projectId',[^\n]*requireProjektSichtbar\('projectId'\)/);
});

test('API: Bezeichnung und Betrag sind beim Anlegen Pflicht', () => {
    const f = router.felderAusBody;
    assert.deepEqual(f({ bezeichnung: '  Preventivo 1 ', betrag: '1200.5' }), { bezeichnung: 'Preventivo 1', betrag: 1200.5 });
    for (const body of [{ betrag: 1 }, { bezeichnung: '   ', betrag: 1 }, { bezeichnung: 'x' },
        { bezeichnung: 'x', betrag: '' }, { bezeichnung: 'x', betrag: -1 }, { bezeichnung: 'x', betrag: 'viel' },
        { bezeichnung: 'x'.repeat(201), betrag: 1 }]) {
        assert.throws(() => f(body), (e) => e.status === 400, JSON.stringify(body).slice(0, 60));
    }
});

test('API: beim Aendern wird nur uebernommen, was mitgeschickt wurde', () => {
    const f = (body) => router.felderAusBody(body, { teilweise: true });
    assert.deepEqual(f({ betrag: 950 }), { betrag: 950 });
    assert.deepEqual(f({ beschreibung: '' }), { beschreibung: null });
    assert.deepEqual(f({}), {});
    assert.throws(() => f({ bezeichnung: '' }), (e) => e.status === 400);
});

test('API: das UPDATE nimmt seine Spalten aus einer festen Liste', async () => {
    // Auch ein Feld, das felderAusBody nicht kennt, kommt nie ins SQL
    const { res, schreibt } = await ruf('put', '/:id', {
        params: { id: P1 },
        body: { beschreibung: '', gewaehlt: true, cost_id: 'fremd', 'betrag = 0, deleted_at': 1 },
        preventivi: { [P1]: preventivo(P1) }
    });
    assert.equal(res.statusCode, 200);
    const update = schreibt(/^UPDATE cost_preventivi SET/);
    assert.match(update.sql, /^UPDATE cost_preventivi SET beschreibung = \$1, updated_at = NOW\(\), updated_by = \$2 WHERE id = \$3/);
    assert.deepEqual(update.werte, [null, 'u-1', P1]);
    assert.match(ROUTE_JS, /const AENDERBARE_SPALTEN = \['bezeichnung', 'betrag', 'beschreibung', 'file_path'\];/);
    assert.doesNotMatch(ROUTE_JS, /Object\.keys\(/);
});

test('API: ein PUT ohne aenderbares Feld ist ein 400', async () => {
    const { res, sqls } = await ruf('put', '/:id',
        { params: { id: P1 }, body: { gewaehlt: true }, preventivi: { [P1]: preventivo(P1) } });
    assert.equal(res.statusCode, 400);
    assert.equal(sqls.length, 0, 'es wurde trotzdem etwas abgefragt');
});

test('API: der Betrag wird auf Cent gerundet', () => {
    assert.equal(router.felderAusBody({ bezeichnung: 'x', betrag: 99.999 }).betrag, 100);
    assert.equal(router.felderAusBody({ bezeichnung: 'x', betrag: 0 }).betrag, 0);
});

test('API: der Anhang muss eine Datei direkt im Ordner costs sein', () => {
    const f = (pfad) => router.felderAusBody({ file_path: pfad }, { teilweise: true });
    assert.equal(f('costs/preventivo-abc.pdf').file_path, 'costs/preventivo-abc.pdf');
    assert.equal(f('').file_path, null);
    assert.equal(f(null).file_path, null);
    for (const pfad of ['costs/../../api/.env', 'invoices/fremd.pdf', '/etc/passwd', 'costs/unter/ordner.pdf', 'costs/..', 'costs/a%2F..']) {
        assert.throws(() => f(pfad), (e) => e.status === 400, pfad);
    }
});

/**
 * Ruft den letzten Handler einer Route auf. Der Client beantwortet die
 * Abfragen aus einer kleinen "Datenbank".
 */
async function ruf(methode, pfad, { params = {}, body = {}, position = { id: POSITION, cost_type: 'Provisorisch', amount: '1000.00' },
    preventivi = {}, fehlerBei = null, summe = null, vorhanden = false, query: abfrage = {} } = {}) {
    const layer = router.stack.find((l) => l.route && l.route.path === pfad && l.route.methods[methode]);
    assert.ok(layer, `${methode.toUpperCase()} ${pfad} fehlt`);
    const handler = layer.route.stack[layer.route.stack.length - 1].handle;
    const protokoll = [];
    const query = async (sql, werte = []) => {
        const kurz = sql.trim().replace(/\s+/g, ' ');
        protokoll.push({ sql: kurz, werte });
        if (fehlerBei && fehlerBei.test(kurz)) throw new Error('Datenbank weg');
        if (/^SELECT cost_id FROM cost_preventivi WHERE id = \$1/.test(kurz)) {
            return { rows: preventivi[werte[0]] ? [{ cost_id: preventivi[werte[0]].cost_id }] : [] };
        }
        if (/^SELECT id, project_id, cost_type, amount FROM costs WHERE id = \$1/.test(kurz)) {
            return { rows: position && werte[0] === position.id ? [position] : [] };
        }
        if (/FROM cost_preventivi WHERE id = \$1 AND deleted_at IS NULL FOR UPDATE/.test(kurz)) {
            return { rows: preventivi[werte[0]] ? [preventivi[werte[0]]] : [] };
        }
        if (/^SELECT count\(\*\)::int AS anzahl, SUM\(betrag\)/.test(kurz)) {
            return { rows: [{ anzahl: summe === null ? 0 : 1, summe }] };
        }
        if (/^SELECT 1 FROM cost_preventivi/.test(kurz)) return { rows: vorhanden ? [{}] : [] };
        if (/^(INSERT INTO|UPDATE) cost_preventivi/.test(kurz)) {
            return { rows: [{ id: P1, geschrieben: true }] };
        }
        return { rows: [] };
    };
    const client = { query, release() { protokoll.push({ sql: 'release', werte: [] }); } };
    const pool = { query, connect: async () => client };
    const res = {
        statusCode: 200, body: null,
        status(code) { this.statusCode = code; return this; },
        json(inhalt) { this.body = inhalt; return this; }
    };
    await handler({ app: { locals: { pool } }, user: { id: 'u-1' }, permissions: { is_admin: true }, params, body, query: abfrage }, res);
    const sqls = protokoll.map((p) => p.sql);
    return { res, protokoll, sqls, schreibt: (muster) => protokoll.find((p) => muster.test(p.sql)) };
}

const preventivo = (id, mehr = {}) => ({ id, cost_id: POSITION, bezeichnung: 'Preventivo', betrag: '950.00', gewaehlt: false, ...mehr });

test('API: anlegen an einer Position, die es nicht gibt oder die man nicht sehen darf -> 404', async () => {
    const { res, schreibt } = await ruf('post', '/cost/:costId',
        { params: { costId: POSITION }, body: { bezeichnung: 'x', betrag: 1 }, position: null });
    assert.equal(res.statusCode, 404);
    assert.equal(schreibt(/^INSERT/), undefined);
});

test('API: waehlen laesst andere gewaehlt und schreibt die Summe in die Position', async () => {
    const { res, sqls, schreibt } = await ruf('put', '/:id/gewaehlt',
        { params: { id: P1 }, body: { gewaehlt: true }, preventivi: { [P1]: preventivo(P1) }, summe: '1450.50', vorhanden: true });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.geplanter_betrag, 1450.5);
    assert.ok(!sqls.some((s) => /SET gewaehlt = false/.test(s)), 'die Wahl der anderen wird aufgehoben');

    const setzen = sqls.findIndex((s) => /^UPDATE cost_preventivi SET gewaehlt = \$1/.test(s));
    const summieren = sqls.findIndex((s) => /SUM\(betrag\)/.test(s));
    assert.ok(setzen !== -1 && summieren > setzen, 'summiert wird erst nach dem Setzen');
    assert.deepEqual(schreibt(/^UPDATE costs SET amount = \$1/).werte, ['1450.50', 'u-1', POSITION]);
    assert.equal(schreibt(/^INSERT/), undefined);
    assert.ok(sqls.includes('BEGIN') && sqls.includes('COMMIT'));
    // gesperrt wird die Position vor dem Preventivo
    assert.ok(sqls.some((s) => /FROM costs WHERE id = \$1.*FOR UPDATE/.test(s)));
});

test('API: vor der ersten Wahl wird der bisherige Betrag als Preventivo festgehalten', async () => {
    const waehle = (mehr) => ruf('put', '/:id/gewaehlt',
        { params: { id: P1 }, body: { gewaehlt: true, erster_betrag_name: ' Primo importo ' }, preventivi: { [P1]: preventivo(P1) }, summe: '950.00', ...mehr });
    const { sqls, schreibt } = await waehle({});
    assert.deepEqual(schreibt(/^INSERT INTO cost_preventivi/).werte, [POSITION, 'Primo importo', '1000.00', 'u-1']);
    assert.ok(sqls.findIndex((s) => /^INSERT/.test(s)) < sqls.findIndex((s) => /^UPDATE costs/.test(s)));

    // schon eines gewaehlt oder mit diesem Betrag / kein Betrag / Formular speichert selbst
    assert.equal((await waehle({ vorhanden: true })).schreibt(/^INSERT/), undefined);
    assert.equal((await waehle({ position: { id: POSITION, cost_type: 'Provisorisch', amount: '0.00' } })).schreibt(/^INSERT/), undefined);
    assert.equal((await waehle({ body: { gewaehlt: true, betrag_uebernehmen: false } })).schreibt(/^INSERT|^UPDATE costs/), undefined);
});

test('API: ein gewaehltes loeschen rechnet die Summe der uebrigen, ausser das Formular loescht', async () => {
    const angaben = { params: { id: P1 }, preventivi: { [P1]: preventivo(P1, { gewaehlt: true }) }, summe: '500.00' };
    assert.equal((await ruf('delete', '/:id', angaben)).res.body.geplanter_betrag, 500);
    const formular = await ruf('delete', '/:id', { ...angaben, query: { betrag_uebernehmen: 'false' } });
    assert.equal(formular.res.body.geplanter_betrag, null);
    assert.equal(formular.schreibt(/^UPDATE costs/), undefined);
});

test('API: die letzte Wahl aufheben laesst den geplanten Betrag stehen', async () => {
    const { res, schreibt } = await ruf('put', '/:id/gewaehlt',
        { params: { id: P1 }, body: { gewaehlt: false }, preventivi: { [P1]: preventivo(P1, { gewaehlt: true }) }, summe: null });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.geplanter_betrag, null);
    assert.equal(schreibt(/^UPDATE costs/), undefined);
});

test('API: ist die Position schon in IST-Kosten umgewandelt, bleibt ihr Betrag', async () => {
    const { res, schreibt } = await ruf('put', '/:id/gewaehlt', {
        params: { id: P1 }, body: { gewaehlt: true }, preventivi: { [P1]: preventivo(P1) },
        position: { id: POSITION, cost_type: 'IST', amount: '700.00' }
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.geplanter_betrag, null);
    assert.equal(schreibt(/^UPDATE costs/), undefined);
});

test('API: aendert sich der Preis des gewaehlten, aendert sich der geplante Betrag mit', async () => {
    const gewaehlt = await ruf('put', '/:id',
        { params: { id: P1 }, body: { betrag: 1000 }, preventivi: { [P1]: preventivo(P1, { gewaehlt: true }) }, summe: '1000.00' });
    assert.equal(gewaehlt.res.body.geplanter_betrag, 1000);
    assert.ok(gewaehlt.schreibt(/^UPDATE costs SET amount/));

    const nicht = await ruf('put', '/:id',
        { params: { id: P2 }, body: { betrag: 1000 }, preventivi: { [P2]: preventivo(P2) } });
    assert.equal(nicht.res.body.geplanter_betrag, null);
    assert.equal(nicht.schreibt(/^UPDATE costs/), undefined);
});

test('API: unbekannte oder kaputte Id ist ein 404, kein Datenbankfehler', async () => {
    for (const id of ['keine-uuid', '1; DROP TABLE costs', P2]) {
        const { res } = await ruf('put', '/:id/gewaehlt', { params: { id }, body: { gewaehlt: true } });
        assert.equal(res.statusCode, 404, id);
    }
});

test('API: loeschen ist weich und nimmt die Wahl mit', async () => {
    const { res, schreibt } = await ruf('delete', '/:id',
        { params: { id: P1 }, preventivi: { [P1]: preventivo(P1, { gewaehlt: true }) } });
    assert.equal(res.statusCode, 200);
    assert.ok(schreibt(/^UPDATE cost_preventivi SET deleted_at = NOW\(\), deleted_by = \$1, gewaehlt = false/));
    assert.doesNotMatch(ROUTE_JS, /DELETE FROM cost_preventivi/);
});

test('API: ein Fehler mitten im Waehlen rollt alles zurueck', async () => {
    const { res, sqls } = await ruf('put', '/:id/gewaehlt', {
        params: { id: P1 }, body: { gewaehlt: true }, preventivi: { [P1]: preventivo(P1) },
        fehlerBei: /^UPDATE costs/, summe: '950.00'
    });
    assert.equal(res.statusCode, 500);
    assert.ok(sqls.includes('ROLLBACK'));
    assert.ok(!sqls.includes('COMMIT'));
    assert.ok(sqls.includes('release'));
});

// =====================================================================
// 3. Oberflaeche
// =====================================================================

function element(start = {}) {
    const klassen = new Set(start.klassen || []);
    const el = {
        value: '', files: [], style: {}, dataset: {},
        classList: { add: (k) => klassen.add(k), remove: (k) => klassen.delete(k), contains: (k) => klassen.has(k), toggle() {} },
        focus() {},
        ...start
    };
    let html = '';
    let roh;
    Object.defineProperty(el, 'innerHTML', {
        get: () => (roh === undefined ? html
            : String(roh).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')),
        set: (wert) => { html = String(wert); roh = undefined; }
    });
    Object.defineProperty(el, 'textContent', {
        get: () => (roh === undefined ? '' : roh),
        set: (wert) => { roh = String(wert); }
    });
    return el;
}

/** App mit geoeffnetem Projekt und einer geplanten Position "cuffie". */
function ladeApp(serverPreventivi = []) {
    const elemente = { 'preventivi-cost-id': element({ value: 'cuffie' }) };
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            getElementById: (id) => elemente[id] || (elemente[id] = element()),
            createElement: () => element()
        },
        window: { addEventListener() {}, removeEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { language: 'de' },
        confirm: () => true
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;',
        sandbox, { filename: 'app.js' });
    const App = sandbox.__App;

    const db = serverPreventivi.map((p) => ({ ...p }));
    const aufrufe = [];
    sandbox.ApiClient = {
        getPreventivi: async (costId) => db.filter((p) => p.cost_id === costId).map((p) => ({ ...p })),
        getPreventiviForProject: async () => db.map((p) => ({ ...p })),
        createPreventivo: async (costId, daten) => {
            aufrufe.push(['anlegen', costId, daten]);
            const neu = { id: 'neu-1', cost_id: costId, gewaehlt: false, file_path: null, ...daten };
            db.push(neu);
            return { ...neu };
        },
        updatePreventivo: async (id, daten) => {
            aufrufe.push(['aendern', id, daten]);
            const zeile = db.find((p) => p.id === id);
            const vorher = zeile.betrag;
            Object.assign(zeile, daten);
            return { preventivo: { ...zeile }, geplanter_betrag: zeile.gewaehlt && daten.betrag !== undefined && daten.betrag !== vorher ? daten.betrag : null };
        },
        setPreventivoGewaehlt: async (id, gewaehlt) => {
            aufrufe.push(['waehlen', id, gewaehlt]);
            const zeile = db.find((p) => p.id === id);
            zeile.gewaehlt = gewaehlt;
            return { preventivo: { ...zeile }, geplanter_betrag: gewaehlt ? Number(zeile.betrag) : null };
        },
        deletePreventivo: async (id) => {
            aufrufe.push(['loeschen', id]);
            db.splice(db.findIndex((p) => p.id === id), 1);
            return { success: true };
        }
    };
    sandbox.StorageService = {
        uploadFile: async (datei, ordner, name) => { aufrufe.push(['hochladen', ordner, name]); return { path: `${ordner}/${name}` }; },
        deleteFile: async (pfad) => { aufrufe.push(['datei-loeschen', pfad]); }
    };
    sandbox.DataManager = { hasWriteAccess: () => true, hasDeleteAccess: () => true };

    const meldungen = [];
    App.showToast = (art, titel, hinweis) => meldungen.push({ art, titel, hinweis });
    App.showModal = () => {};
    App.currentProjectId = 'projekt';
    App.allProjectCosts = [{ id: 'cuffie', costId: 'cuffie', typ: 'Geplant', beschreibung: 'Tecnica Cuffie', betrag: 1000 }];
    App.loadProjectDetails = async () => { aufrufe.push(['projekt-neu-laden']); };
    App.renderProjectCostsPage = () => { aufrufe.push(['tabelle-neu-zeichnen']); };
    return { App, sandbox, elemente, aufrufe, meldungen, db };
}

const zeile = (id, bezeichnung, betrag, mehr = {}) =>
    ({ id, cost_id: 'cuffie', bezeichnung, betrag: String(betrag), beschreibung: null, file_path: null, gewaehlt: false, ...mehr });
const DREI = () => [
    zeile('a', 'Audio Service', '1200.00', { beschreibung: '10 Kopfhörer, 3 Tage' }),
    zeile('b', 'Tecnica Sud', '950.00', { file_path: 'costs/preventivo-b.pdf' }),
    zeile('c', 'Preventivo 3', '1100.00')
];

function formular(elemente, werte) {
    elemente['preventivo-id'] = element({ value: werte.id || '' });
    elemente['preventivo-bezeichnung'] = element({ value: werte.bezeichnung || '' });
    elemente['preventivo-betrag'] = element({ value: werte.betrag === undefined ? '' : String(werte.betrag) });
    elemente['preventivo-beschreibung'] = element({ value: werte.beschreibung || '' });
    elemente['preventivo-datei'] = element({ files: werte.datei ? [werte.datei] : [] });
}

// ---------------------------------------------------------------------
// Bewegungstabelle
// ---------------------------------------------------------------------

test('Knopf nur bei geplanten Positionen, mit der Anzahl', async () => {
    const { App } = ladeApp(DREI());
    await App.ladeProjektPreventivi('projekt');
    const knopf = App.preventiviKnopf({ typ: 'Geplant', costId: 'cuffie' });
    assert.match(knopf, /onclick="App\.showPreventivi\('cuffie'\)"/);
    assert.match(knopf, /> 3<\/button>|\s3<\/button>/);
    assert.equal(App.preventiviKnopf({ typ: 'IST', costId: 'x' }), '');
    assert.equal(App.preventiviKnopf({ typ: 'IST', isDatev: true, rechnungId: 5 }), '');
    // Position ohne Preventivi: Knopf mit 0, damit man das erste anlegen kann
    assert.match(App.preventiviKnopf({ typ: 'Geplant', costId: 'neu' }), /\s0<\/button>/);
});

test('ist eines gewaehlt, zeigt der Knopf es an', async () => {
    const liste = DREI();
    liste[1].gewaehlt = true;
    const { App } = ladeApp(liste);
    await App.ladeProjektPreventivi('projekt');
    const knopf = App.preventiviKnopf({ typ: 'Geplant', costId: 'cuffie' });
    assert.match(knopf, /Gewählt: Tecnica Sud \(950,00\s€\)/);
    // volles Gruen: in Tabellen sind Schrift und Symbol der Knoepfe weiss
    assert.match(knopf, /background: #2e7d32;[^"]*color: #fff;/);
});

test('sind mehrere gewaehlt, nennt der Knopf alle und die Summe', async () => {
    const liste = DREI();
    liste[0].gewaehlt = liste[1].gewaehlt = true;
    const { App, elemente } = ladeApp(liste);
    await App.ladeProjektPreventivi('projekt');
    assert.match(App.preventiviKnopf({ typ: 'Geplant', costId: 'cuffie' }), /Gewählt: Audio Service \+ Tecnica Sud \(2\.150,00\s€\)/);
    await App.showPreventivi('cuffie');
    assert.match(elemente['preventivi-summary'].innerHTML, /Audio Service \+ Tecnica Sud/);
});

test('Migration 28.12.2026: der Index "hoechstens eines" faellt weg', () => {
    const sql = fs.readFileSync(path.join(__dirname, '..', '..', 'database', 'migrations', '20261228b_preventivi-mehrere.sql'), 'utf8');
    assert.match(sql, /DROP INDEX IF EXISTS uq_cost_preventivi_gewaehlt;/);
});

test('gibt es die Route noch nicht, steht die Tabelle trotzdem - ohne Preventivi', async () => {
    const { App, sandbox } = ladeApp();
    sandbox.ApiClient.getPreventiviForProject = async () => { throw new Error('404'); };
    await App.ladeProjektPreventivi('projekt'); // darf nicht werfen
    assert.match(App.preventiviKnopf({ typ: 'Geplant', costId: 'cuffie' }), /\s0<\/button>/);
});

test('die Preventivi werden geladen, bevor die Bewegungstabelle gezeichnet wird', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const laden = quelle.indexOf('await this.ladeProjektPreventivi(projectId);');
    // (seit dem 18.11.2026 mit dem Ergebnis der eingestellten Filter,
    // siehe projekt-kosten-anzeige.test.js)
    const zeichnen = quelle.indexOf('this.displayProjectCosts(gefiltert.rechnungen, gefiltert.geplante, gefiltert.manuelleIst);');
    assert.ok(laden !== -1 && zeichnen > laden);
    assert.match(quelle, /aktionen \+= this\.preventiviKnopf\(k\);/);
});

// ---------------------------------------------------------------------
// Popup
// ---------------------------------------------------------------------

test('Popup: Position im Titel, alle Preventivi, das guenstigste im Kopf', async () => {
    const { App, elemente } = ladeApp(DREI());
    await App.showPreventivi('cuffie');
    assert.equal(elemente['preventivi-modal-title'].textContent, 'Preventivi: Tecnica Cuffie');
    const tabelle = elemente['preventivi-table-body'].innerHTML;
    for (const name of ['Audio Service', 'Tecnica Sud', 'Preventivo 3']) assert.match(tabelle, new RegExp(name));
    assert.match(tabelle, /1\.200,00\s€/);
    assert.match(tabelle, /10 Kopfhörer, 3 Tage/);
    const kopf = elemente['preventivi-summary'].innerHTML;
    assert.match(kopf, /Geplanter Betrag<\/div><div[^>]*>1\.000,00\s€/);
    assert.match(kopf, /Günstigstes<\/div><div[^>]*>950,00\s€ <span[^>]*>Tecnica Sud/);
    assert.match(kopf, /keines gewählt/);
});

test('Popup: ohne Preventivi steht ein Hinweis statt einer leeren Tabelle', async () => {
    const { App, elemente } = ladeApp([]);
    await App.showPreventivi('cuffie');
    assert.match(elemente['preventivi-table-body'].innerHTML, /Noch kein Preventivo erfasst/);
});

test('Popup: Bezeichnung und Beschreibung werden escaped', async () => {
    const { App, elemente } = ladeApp([zeile('x', '<img src=x onerror=alert(1)>', 1, { beschreibung: '<b>fett</b>' })]);
    await App.showPreventivi('cuffie');
    const tabelle = elemente['preventivi-table-body'].innerHTML;
    // (die Knoepfe der Zeile haben eigene <img>-Symbole, deshalb genau dieses Tag)
    assert.doesNotMatch(tabelle, /<img src=x|<b>fett/);
    assert.match(tabelle, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.match(tabelle, /&lt;b&gt;fett&lt;\/b&gt;/);
});

// ---------------------------------------------------------------------
// Anlegen, aendern, Anhang
// ---------------------------------------------------------------------

test('neues Preventivo: angelegt an der Position, Liste und Knopf aktualisiert', async () => {
    const { App, elemente, aufrufe, meldungen } = ladeApp([]);
    formular(elemente, { bezeichnung: '  Preventivo 1 ', betrag: '1200.50', beschreibung: ' mit Aufbau ' });

    await App.savePreventivo({ preventDefault() {} });

    assert.deepEqual(JSON.parse(JSON.stringify(aufrufe[0])),
        ['anlegen', 'cuffie', { bezeichnung: 'Preventivo 1', betrag: 1200.5, beschreibung: 'mit Aufbau' }]);
    assert.match(elemente['preventivi-table-body'].innerHTML, /Preventivo 1/);
    assert.ok(aufrufe.some((a) => a[0] === 'tabelle-neu-zeichnen'), 'die Anzahl am Knopf stimmt nicht mehr');
    assert.equal(meldungen[0].art, 'success');
    assert.equal(elemente['preventivo-bezeichnung'].value, '', 'das Formular ist nicht geleert');
});

test('mit Anhang: erst speichern, dann hochladen nach costs/preventivo-<id>, dann den Pfad eintragen', async () => {
    const { App, elemente, aufrufe } = ladeApp([]);
    formular(elemente, { bezeichnung: 'Preventivo 1', betrag: 100, datei: { name: 'Angebot Müller.PDF' } });

    await App.savePreventivo({ preventDefault() {} });

    const schritte = aufrufe.map((a) => a[0]).filter((s) => ['anlegen', 'hochladen', 'aendern'].includes(s));
    assert.deepEqual(schritte, ['anlegen', 'hochladen', 'aendern']);
    assert.deepEqual(aufrufe.find((a) => a[0] === 'hochladen'), ['hochladen', 'costs', 'preventivo-neu-1.pdf']);
    assert.deepEqual(JSON.parse(JSON.stringify(aufrufe.find((a) => a[0] === 'aendern'))),
        ['aendern', 'neu-1', { file_path: 'costs/preventivo-neu-1.pdf' }]);
});

test('scheitert der Upload, bleibt das Preventivo gespeichert und die Meldung sagt es', async () => {
    const { App, sandbox, elemente, meldungen, db } = ladeApp([]);
    sandbox.StorageService.uploadFile = async () => { throw new Error('Datei zu gross'); };
    formular(elemente, { bezeichnung: 'Preventivo 1', betrag: 100, datei: { name: 'a.pdf' } });

    await App.savePreventivo({ preventDefault() {} });

    assert.equal(db.length, 1);
    assert.equal(meldungen[0].art, 'warning');
    assert.match(meldungen[0].hinweis, /Datei zu gross/);
});

test('lehnt die API ab, bleibt das Formular stehen', async () => {
    const { App, sandbox, elemente, meldungen } = ladeApp([]);
    sandbox.ApiClient.createPreventivo = async () => { throw new Error('Bezeichnung fehlt'); };
    formular(elemente, { bezeichnung: 'x', betrag: 5 });

    await App.savePreventivo({ preventDefault() {} });

    assert.equal(meldungen[0].art, 'error');
    assert.equal(elemente['preventivo-bezeichnung'].value, 'x', 'die Eingabe ist weg');
});

test('bearbeiten: Formular vorbelegt, Hinweis auf den vorhandenen Anhang', async () => {
    const { App, elemente } = ladeApp(DREI());
    await App.showPreventivi('cuffie');
    App.editPreventivo('b');
    assert.equal(elemente['preventivo-id'].value, 'b');
    assert.equal(elemente['preventivo-bezeichnung'].value, 'Tecnica Sud');
    assert.equal(elemente['preventivo-betrag'].value, 950);
    assert.match(elemente['preventivo-datei-vorhanden'].textContent, /Anhang vorhanden/);
    assert.equal(elemente['preventivo-submit-btn'].textContent, 'Änderung speichern');
});

test('neuer Anhang mit anderer Endung: die alte Datei wird entfernt', async () => {
    const { App, elemente, aufrufe } = ladeApp(DREI());
    await App.showPreventivi('cuffie');
    formular(elemente, { id: 'b', bezeichnung: 'Tecnica Sud', betrag: 950, datei: { name: 'foto.png' } });

    await App.savePreventivo({ preventDefault() {} });

    assert.deepEqual(aufrufe.find((a) => a[0] === 'hochladen'), ['hochladen', 'costs', 'preventivo-b.png']);
    assert.deepEqual(aufrufe.find((a) => a[0] === 'datei-loeschen'), ['datei-loeschen', 'costs/preventivo-b.pdf']);
});

// ---------------------------------------------------------------------
// Waehlen, loeschen
// ---------------------------------------------------------------------

test('waehlen: das Projekt wird neu geladen und die Meldung nennt den neuen geplanten Betrag', async () => {
    const { App, elemente, aufrufe, meldungen } = ladeApp(DREI());
    await App.showPreventivi('cuffie');

    await App.waehlePreventivo('b', true);

    assert.deepEqual(aufrufe.find((a) => a[0] === 'waehlen'), ['waehlen', 'b', true]);
    assert.ok(aufrufe.some((a) => a[0] === 'projekt-neu-laden'), 'Summen und Budget rechnen noch mit dem alten Betrag');
    assert.equal(meldungen[0].art, 'success');
    assert.match(meldungen[0].hinweis, /Geplanter Betrag der Position: 950,00\s€/);
    assert.match(elemente['preventivi-table-body'].innerHTML, /Wahl aufheben/);
    assert.match(elemente['preventivi-summary'].innerHTML, /Gewählt<\/div><div[^>]*>Tecnica Sud/);
});

test('aendert sich der Preis des gewaehlten, wird das Projekt neu geladen', async () => {
    const liste = DREI();
    liste[1].gewaehlt = true;
    const { App, elemente, aufrufe } = ladeApp(liste);
    await App.showPreventivi('cuffie');
    formular(elemente, { id: 'b', bezeichnung: 'Tecnica Sud', betrag: 990 });

    await App.savePreventivo({ preventDefault() {} });

    assert.ok(aufrufe.some((a) => a[0] === 'projekt-neu-laden'));
});

test('loeschen fragt nach und nimmt das Preventivo aus der Liste', async () => {
    const { App, sandbox, elemente, aufrufe } = ladeApp(DREI());
    await App.showPreventivi('cuffie');
    let frage = '';
    sandbox.confirm = (text) => { frage = text; return true; };

    await App.deletePreventivo('c');

    assert.match(frage, /Preventivo 3/);
    assert.deepEqual(aufrufe.find((a) => a[0] === 'loeschen'), ['loeschen', 'c']);
    assert.doesNotMatch(elemente['preventivi-table-body'].innerHTML, /Preventivo 3/);
});

test('loeschen abgebrochen: nichts passiert', async () => {
    const { App, sandbox, aufrufe } = ladeApp(DREI());
    await App.showPreventivi('cuffie');
    sandbox.confirm = () => false;
    await App.deletePreventivo('c');
    assert.equal(aufrufe.find((a) => a[0] === 'loeschen'), undefined);
});

// ---------------------------------------------------------------------
// Seite, Client, Texte
// ---------------------------------------------------------------------

test('das Popup steht in der Seite, mit Pflichtfeldern und Dateiauswahl', () => {
    for (const id of ['preventivi-modal', 'preventivi-cost-id', 'preventivi-summary', 'preventivi-table-body',
        'preventivo-form', 'preventivo-id', 'preventivo-beschreibung', 'preventivo-submit-btn', 'preventivo-cancel-btn',
        'preventivo-datei-vorhanden']) {
        assert.match(APP_HTML, new RegExp(`id="${id}"`), id);
    }
    assert.match(APP_HTML, /<input type="text" id="preventivo-bezeichnung"[^>]* required/);
    assert.match(APP_HTML, /<input type="number" id="preventivo-betrag"[^>]* min="0" required/);
    assert.match(APP_HTML, /<input type="file" id="preventivo-datei"[^>]*accept="\.pdf,application\/pdf,image\/jpeg,image\/png,image\/gif"/);
});

test('der Client kennt die sechs Aufrufe', () => {
    for (const [name, pfad] of [
        ['getPreventiviForProject', '/cost-preventivi/project/${projectId}'],
        ['getPreventivi', '/cost-preventivi/cost/${costId}'],
        ['createPreventivo', '/cost-preventivi/cost/${costId}'],
        ['updatePreventivo', '/cost-preventivi/${id}'],
        ['setPreventivoGewaehlt', '/cost-preventivi/${id}/gewaehlt'],
        ['deletePreventivo', "/cost-preventivi/${id}${betragUebernehmen ? '' : '?betrag_uebernehmen=false'}"]
    ]) {
        const start = CLIENT_JS.indexOf(`async ${name}(`);
        assert.notEqual(start, -1, `${name} fehlt`);
        assert.ok(CLIENT_JS.slice(start, start + 500).includes('`' + pfad + '`'), `${name}: Pfad ${pfad}`);
    }
});

test('alle Texte gibt es auf Deutsch, Italienisch und Englisch', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const start = quelle.indexOf('    // PREVENTIVI (Angebote zu geplanten Kosten)');
    const block = quelle.slice(start, quelle.indexOf('    // ZEITERFASSUNG', start));
    const schluessel = new Set([
        ...[...block.matchAll(/preventiviText\('(\w+)'/g)].map((m) => m[1]),
        ...[...block.matchAll(/\bt\('(\w+)',/g)].map((m) => m[1]),
        ...[...APP_HTML.matchAll(/data-i18n(?:-placeholder)?="preventivi\.(\w+)"/g)].map((m) => m[1])
    ]);
    assert.ok(schluessel.size >= 30, `nur ${schluessel.size} Schluessel gefunden - stimmt das Muster noch?`);

    for (const sprache of ['de', 'it', 'en']) {
        const sandbox = {};
        vm.createContext(sandbox);
        vm.runInContext(fs.readFileSync(path.join(WURZEL, 'public', 'js', 'translations', `${sprache}.js`), 'utf8')
            + `\n;globalThis.__t = translations_${sprache};`, sandbox);
        const fehlen = [...schluessel].filter((s) => typeof (sandbox.__t.preventivi || {})[s] !== 'string');
        assert.deepEqual(fehlen, [], `${sprache}.js`);
    }
});

test('api-client.js hat eine neue Cache-Version', () => {
    const treffer = APP_HTML.match(/src="js\/api-client\.js\?v=(\w+)"/);
    assert.ok(treffer && treffer[1] >= '20261118a', treffer && treffer[1]);
});
