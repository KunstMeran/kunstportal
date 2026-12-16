// =====================================================================
// Recht "Projektbudget ändern" (16.12.2026, To-do A1)
// =====================================================================
//
// Meeting Controlling Update 16.12.2026: Das Projektbudget (Gesamt und
// PL1-PL3) erfasst nur Martina. Wer nur Schreibrecht auf "projekte" hat,
// darf die Beträge nicht ändern - alles andere am Projekt schon.
//
// Geprüft wird routes/projects.js -> pruefeBudgetRecht(db, req) ohne
// Datenbank: db ist ein Stub, der den gespeicherten Stand liefert.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { pruefeBudgetRecht } = require('../routes/projects');

const GESPEICHERT = { budget: '10000.00', budget_pl1: '6000.00', budget_pl2: '4000.00', budget_pl3: '0' };

function db(zeile = GESPEICHERT) {
    return { query: async () => ({ rows: [zeile] }) };
}

function anfrage(body, permissions, id = 'p1') {
    return { body, permissions, params: id ? { id } : {} };
}

test('ohne Recht: geänderter Betrag wird mit 403 abgelehnt', async () => {
    const req = anfrage({ name: 'X', budget: 12000 }, { access_projekte: 'write' });
    await assert.rejects(() => pruefeBudgetRecht(db(), req), (e) => e.status === 403);
});

test('ohne Recht: geändertes PL-Budget wird abgelehnt', async () => {
    const req = anfrage({ budget_pl2: 4500 }, { access_projekte: 'write' });
    await assert.rejects(() => pruefeBudgetRecht(db(), req), (e) => e.status === 403);
});

test('ohne Recht: unveränderte Beträge fallen weg, der Rest bleibt', async () => {
    const req = anfrage({ name: 'Neu', budget: 10000, budget_pl1: '6000', budget_pl2: 4000, budget_pl3: null },
        { access_projekte: 'write' });
    await pruefeBudgetRecht(db(), req);
    assert.deepStrictEqual(req.body, { name: 'Neu' });
});

test('mit Recht am Workspace: Änderung geht durch', async () => {
    const req = anfrage({ budget: 12000 }, { access_projekte: 'write', projekt_budget_aendern: true });
    await pruefeBudgetRecht(db(), req);
    assert.strictEqual(req.body.budget, 12000);
});

test('Admin: Änderung geht durch', async () => {
    const req = anfrage({ budget_pl3: 500 }, { is_admin: true });
    await pruefeBudgetRecht(db(), req);
    assert.strictEqual(req.body.budget_pl3, 500);
});

test('neues Projekt ohne Recht: Budget > 0 abgelehnt, 0 erlaubt', async () => {
    await assert.rejects(
        () => pruefeBudgetRecht(db({}), anfrage({ name: 'N', budget: 100 }, {}, null)),
        (e) => e.status === 403);
    const req = anfrage({ name: 'N', budget: 0, budget_pl1: 0 }, {}, null);
    await pruefeBudgetRecht(db({}), req);
    assert.deepStrictEqual(req.body, { name: 'N' });
});

test('ohne Budgetfelder keine Abfrage', async () => {
    let abgefragt = false;
    const stub = { query: async () => { abgefragt = true; return { rows: [] }; } };
    await pruefeBudgetRecht(stub, anfrage({ name: 'X' }, {}));
    assert.strictEqual(abgefragt, false);
});

test('Prüfung hängt an POST und am Update (vorUpdate)', () => {
    const quelle = fs.readFileSync(path.join(__dirname, '..', 'routes', 'projects.js'), 'utf8');
    const aufrufe = quelle.match(/await pruefeBudgetRecht\(/g) || [];
    assert.strictEqual(aufrufe.length, 2, 'erwartet: POST und vorUpdate');
});

test('Migration legt Spalte und Sicht an', () => {
    const sql = fs.readFileSync(path.join(__dirname, '..', '..', 'database', 'migrations',
        '20261216_projekt-budget-recht.sql'), 'utf8');
    assert.match(sql, /ADD COLUMN IF NOT EXISTS projekt_budget_aendern boolean NOT NULL DEFAULT false/);
    assert.match(sql, /BOOL_OR\(w\.projekt_budget_aendern\)/);
    // Transaktion uebernimmt der Runner (api/scripts/migrate.js)
    assert.doesNotMatch(sql, /^\s*(BEGIN|COMMIT)\s*;/m);
});
