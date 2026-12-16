// =====================================================================
// Projekt duplizieren / geplante Positionen kopieren (16.12.2026, E21)
// =====================================================================
//
// Ohne Datenbank: kopiereGeplanteKosten wird mit einem Stub-Client
// ausgefuehrt, der das SQL mitschreibt; die Routen werden ueber den
// Quelltext auf Absicherung und Ausschluesse geprueft.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { kopiereGeplanteKosten } = require('../routes/costs');

const PROJEKTE = fs.readFileSync(path.join(__dirname, '..', 'routes', 'projects.js'), 'utf8');
const KOSTEN = fs.readFileSync(path.join(__dirname, '..', 'routes', 'costs.js'), 'utf8');

function stubClient() {
    const sql = [];
    const spalten = ['id', 'project_id', 'budget_item_id', 'category', 'pl_category', 'description', 'amount',
        'cost_type', 'date', 'supplier', 'invoice_number', 'file_path', 'notiz', 'created_by', 'created_at',
        'updated_at', 'updated_by', 'deleted_at', 'deleted_by'];
    return {
        sql,
        async query(text, werte) {
            sql.push({ text, werte });
            if (/information_schema\.columns/.test(text)) {
                return { rows: spalten.map((c) => ({ column_name: c, is_generated: 'NEVER' })) };
            }
            return { rows: [], rowCount: 3 };
        }
    };
}

test('kopiert nur geplante Positionen, ohne Anhang, Rechnungsnummer und Budget-Item', async () => {
    const client = stubClient();
    const n = await kopiereGeplanteKosten(client, { quellProjekt: 'q', zielProjekt: 'z', userId: 'u' });
    assert.strictEqual(n, 3);
    const insert = client.sql.find((q) => /INSERT INTO costs/.test(q.text));
    assert.ok(insert, 'kein INSERT');
    assert.match(insert.text, /cost_type = ANY\(\$3::text\[\]\) AND deleted_at IS NULL/);
    assert.deepStrictEqual(insert.werte.slice(0, 4), ['z', 'u', ['Provisorisch'], 'q']);
    for (const weg of ['file_path', 'invoice_number', 'budget_item_id', '"id"', 'deleted_at"']) {
        const kopf = insert.text.slice(0, insert.text.indexOf('SELECT'));
        assert.ok(!kopf.includes(weg), `${weg} wird mitkopiert`);
    }
    assert.match(insert.text, /"notiz"/);
});

test('ausgewaehlte Positionen ueber ihre IDs', async () => {
    const client = stubClient();
    await kopiereGeplanteKosten(client, { costIds: ['a', 'b'], zielProjekt: 'z', userId: 'u' });
    const insert = client.sql.find((q) => /INSERT INTO costs/.test(q.text));
    assert.match(insert.text, /id = ANY\(\$4::uuid\[\]\)/);
    assert.deepStrictEqual(insert.werte[3], ['a', 'b']);
});

test('Duplizieren: Schreibrecht, Sichtbarkeit, Transaktion', () => {
    assert.match(PROJEKTE, /router\.post\('\/:id\/duplizieren', requireAuth, requirePermission\('projekte', 'write'\), requireProjektSichtbar\(\)/);
    const block = PROJEKTE.slice(PROJEKTE.indexOf("router.post('/:id/duplizieren'"), PROJEKTE.indexOf("router.use(createCrudRouter('projects'"));
    assert.ok(block.includes("client.query('BEGIN')") && block.includes("client.query('COMMIT')") && block.includes("'ROLLBACK'"));
});

test('Duplizieren: DATEV-Projekt, Daten und ID werden nicht kopiert, Budget nur mit Recht', () => {
    const ausschluss = PROJEKTE.slice(PROJEKTE.indexOf('const PROJEKT_NICHT_KOPIEREN'), PROJEKTE.indexOf(']);', PROJEKTE.indexOf('const PROJEKT_NICHT_KOPIEREN')));
    for (const sp of ['datev_id', 'start_date', 'end_date', "'id'"]) assert.ok(ausschluss.includes(sp), sp);
    assert.match(PROJEKTE, /const mitBudget = body\.mit_budget !== false && darfProjektbudgetAendern\(req\);/);
    assert.match(PROJEKTE, /if \(!mitBudget && BUDGET_FELDER\.includes\(klein\)\) return false;/);
});

test('Kopieren ausgewaehlter Zeilen: geplante und manuelle IST-Kosten, keine DATEV-Buchungen', () => {
    const block = KOSTEN.slice(KOSTEN.indexOf("router.post('/kopieren'"));
    assert.match(block, /arten: \[GEPLANT, IST\]/);
    assert.ok(!/datev_bookings/.test(block), 'Kopieren fasst DATEV-Buchungen an');
});

test('Kopieren: Schreibrecht, Ziel und Quellen muessen sichtbar sein', () => {
    assert.match(KOSTEN, /router\.post\('\/kopieren', requireAuth, requirePermission\('projekte', 'write'\)/);
    const block = KOSTEN.slice(KOSTEN.indexOf("router.post('/kopieren'"));
    assert.ok(block.indexOf('projektSichtbar(req, ziel)') !== -1);
    assert.ok(block.indexOf('projektSichtbar(req, zeile.project_id)') !== -1);
    assert.ok(block.indexOf('projektSichtbar(req, ziel)') < block.indexOf("client.query('BEGIN')"));
});
