// =====================================================================
// Bearbeiter bei DATEV-Buchungen und Rechnungen (16.12.2026)
// =====================================================================
//
// Gemeldet: In der Projektansicht steht bei fast allen IST-Zeilen kein
// Bearbeiter. PUT /datev/:id und PUT /invoices/:id schrieben updated_by
// nur, wenn das Frontend es mitschickte - das tat es dort nie.
// ergaenzeAudit (middleware/spalten.js) ergaenzt es jetzt serverseitig.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { ergaenzeAudit } = require('../middleware/spalten');

function db(spalten) {
    return { query: async () => ({ rows: spalten.map((c) => ({ column_name: c, is_generated: 'NEVER' })) }) };
}

test('ergaenzt updated_by und updated_at aus der Session', async () => {
    const daten = await ergaenzeAudit(db(['id', 'updated_at', 'updated_by']), 'tab_a', { pl_category: 'PL1' }, 'u1');
    assert.strictEqual(daten.updated_by, 'u1');
    assert.ok(!Number.isNaN(Date.parse(daten.updated_at)));
});

test('was der Request selbst setzt, bleibt', async () => {
    const daten = await ergaenzeAudit(db(['updated_at', 'updated_by']), 'tab_b', { updated_by: 'x', updated_at: '2026-01-01' }, 'u1');
    assert.deepStrictEqual(daten, { updated_by: 'x', updated_at: '2026-01-01' });
});

test('ohne die Spalten nichts ergaenzen (Spaltenpruefung wuerde sonst ablehnen)', async () => {
    const daten = await ergaenzeAudit(db(['id', 'betrag']), 'tab_c', { betrag: 1 }, 'u1');
    assert.deepStrictEqual(daten, { betrag: 1 });
});

test('PUT /datev/:id, Sammelstatus und PUT /invoices/:id benutzen ergaenzeAudit', () => {
    const datev = fs.readFileSync(path.join(__dirname, '..', 'routes', 'datev.js'), 'utf8');
    const rechnungen = fs.readFileSync(path.join(__dirname, '..', 'routes', 'invoices.js'), 'utf8');
    assert.strictEqual((datev.match(/await ergaenzeAudit\(/g) || []).length, 3, 'PUT, bulk-status, bulk-status-by-dokument');
    const put = rechnungen.slice(rechnungen.indexOf("router.put('/:id'"));
    assert.ok(put.indexOf('ergaenzeAudit(') !== -1 && put.indexOf('ergaenzeAudit(') < put.indexOf('UPDATE invoices'));
});
