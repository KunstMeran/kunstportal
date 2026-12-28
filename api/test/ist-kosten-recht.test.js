// =====================================================================
// Recht "IST-Kosten erfassen" (28.12.2026)
// =====================================================================
//
// Adriana Ghimp, 22.12.2026: "la possibilità di inserire costi effettivi
// dovrebbe essere eliminata per i PL". Geprueft wird die API ohne
// Datenbank (Stub) und die Oberflaeche.
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const router = require('../routes/costs');
const { pruefeIstRecht } = router;

const WURZEL = path.join(__dirname, '..', '..');
const lies = (datei) => fs.readFileSync(path.join(WURZEL, datei), 'utf8');

const PL = { access_projekte: 'write' };
const db = (costType) => ({ query: async () => ({ rows: costType ? [{ cost_type: costType }] : [] }) });
const anfrage = (body, permissions = PL, id) => ({ body, permissions, params: id ? { id } : {} });
const verboten = (req, pool = db()) => assert.rejects(() => pruefeIstRecht(pool, req), (e) => e.status === 403);

test('anlegen ohne Recht: geplant ja, alles andere nein', async () => {
    await pruefeIstRecht(db(), anfrage({ cost_type: 'Provisorisch', amount: 5 }));
    for (const typ of ['IST', 'ist', 'effektiv', null, undefined, '']) await verboten(anfrage({ cost_type: typ }));
});

test('mit Recht am Workspace oder als Admin: alles erlaubt', async () => {
    for (const recht of [{ ...PL, ist_kosten_erfassen: true }, { is_admin: true }]) {
        await pruefeIstRecht(db('IST'), anfrage({ cost_type: 'IST' }, recht));
        await pruefeIstRecht(db('IST'), anfrage({ amount: 10 }, recht, 'k1'));
    }
});

test('aendern ohne Recht: geplante Kosten ja, aber nicht in IST umwandeln', async () => {
    await pruefeIstRecht(db('Provisorisch'), anfrage({ amount: 10, cost_type: 'Provisorisch' }, PL, 'k1'));
    await verboten(anfrage({ cost_type: 'IST' }, PL, 'k1'), db('Provisorisch'));
});

test('vorhandene IST-Kosten ohne Recht: zuordnen und notieren ja, Betrag und Umwandeln nein', async () => {
    for (const daten of [{ pl_category: 'PL1' }, { pl_person: 'Paula' }, { category: 'Transport' }, { notiz: 'x' }]) {
        await pruefeIstRecht(db('IST'), anfrage(daten, PL, 'k1'));
    }
    for (const daten of [{ amount: 1 }, { notiz: 'x', amount: 1 }, { cost_type: 'Provisorisch' }, { project_id: 'p2' }]) {
        await verboten(anfrage(daten, PL, 'k1'), db('IST'));
    }
});

/** Letzten Handler einer Route aufrufen, mit mitgeschriebenen Abfragen. */
async function ruf(methode, pfad, req, zeilen = []) {
    const layer = router.stack.find((l) => l.route && l.route.path === pfad && l.route.methods[methode]);
    const sqls = [];
    const query = async (sql) => { sqls.push(sql.trim()); return { rows: zeilen, rowCount: 0 }; };
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    const fehler = console.error;
    console.error = () => {};
    try {
        await layer.route.stack.at(-1).handle({
            app: { locals: { pool: { query, connect: async () => ({ query, release() {} }) } } },
            user: { id: 'u1' }, params: {}, permissions: PL, ...req
        }, res);
    } finally {
        console.error = fehler;
    }
    return { res, sqls };
}

test('die Routen antworten mit 403 und schreiben nichts', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const faelle = [
        await ruf('post', '/', { body: { cost_type: 'IST', amount: 5 } }),
        await ruf('put', '/:id', { body: { amount: 5 }, params: { id } }, [{ cost_type: 'IST' }])
    ];
    for (const { res, sqls } of faelle) {
        assert.equal(res.statusCode, 403);
        assert.match(res.body.error, /IST-Kosten erfassen/);
        assert.ok(!sqls.some((s) => /^(INSERT|UPDATE)/.test(s)));
    }
    // Kopieren: die Pruefung steht vor dem INSERT
    const quelle = lies('api/routes/costs.js');
    const kopieren = quelle.slice(quelle.indexOf("router.post('/kopieren'"), quelle.indexOf("// GET cost by ID"));
    assert.ok(kopieren.indexOf('darfIstKostenErfassen(req)') < kopieren.indexOf("client.query('BEGIN')"));
});

test('Migration: Spalte, Sicht mit allen bisherigen Rechten, Berechtigungen', () => {
    const sql = lies('database/migrations/20261228_ist-kosten-recht.sql');
    assert.match(sql, /ADD COLUMN IF NOT EXISTS ist_kosten_erfassen boolean NOT NULL DEFAULT false/);
    assert.match(sql, /BOOL_OR\(w\.ist_kosten_erfassen\)/);
    assert.match(sql, /GRANT SELECT ON user_permissions TO kunstmeran_app/);
    assert.doesNotMatch(sql, /^\s*(BEGIN|COMMIT)\s*;/m);
    // Nichts aus der bisherigen Sicht darf fehlen
    const spalten = (s) => [...s.slice(s.indexOf('SELECT\n    u.id')).matchAll(/ as (\w+)/g)].map((m) => m[1]);
    const alt = spalten(lies('database/migrations/20261216_projekt-budget-recht.sql'));
    assert.ok(alt.length >= 15);
    assert.deepEqual(spalten(sql).slice(0, alt.length + 1).filter((s) => !alt.includes(s)), ['ist_kosten_erfassen']);
    alt.forEach((s) => assert.ok(spalten(sql).includes(s), s));
});

test('Oberflaeche: Reiter, Knopf und Bearbeiten haengen am Recht, Haekchen wird gespeichert', () => {
    const app = lies('public/js/app.js');
    const html = lies('public/app.html');
    const adapter = lies('public/js/data-adapter.js');
    assert.match(app, /const isGeplant = mode === 'geplant' \|\| !darfIst;/);
    assert.match(app, /k\.typ === 'Geplant' \|\| this\.darfIstKosten\(\)/);
    // ohne diese Regel bliebe der Knopf trotz hidden sichtbar
    assert.match(html, /\.btn\[hidden\], \.form-control\[hidden\] \{ display: none; \}/);
    for (const id of ['cost-mode-reiter', 'fp-ist-hinzufuegen', 'workspace-ist-kosten-erfassen']) {
        assert.ok(html.includes(`id="${id}"`), id);
        assert.ok(app.includes(`getElementById('${id}')`), id);
    }
    assert.match(adapter, /ist_kosten_erfassen: workspace\.ist_kosten_erfassen \|\| false/);
    assert.match(adapter, /ist_kosten_erfassen: updates\.ist_kosten_erfassen \|\| false/);
    for (const s of ['de', 'it', 'en']) assert.match(lies(`public/js/translations/${s}.js`), /"workspaceActualRight": "/);
});
