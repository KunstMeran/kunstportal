// =====================================================================
// Budgetpositionen (16.12.2026, To-dos A2/A3)
// =====================================================================
//
// routes/budget-positionen.js ohne Datenbank: Eingabepruefung, Summen
// je PL und Absicherung der Routen.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const router = require('../routes/budget-positionen');
const { pruefePositionen, summen } = router;

const QUELLE = fs.readFileSync(path.join(__dirname, '..', 'routes', 'budget-positionen.js'), 'utf8');

test('Positionen werden normalisiert: PL gross, Betrag auf Cent, leere Notiz null', () => {
    const p = pruefePositionen([
        { kostentyp_id: ' 5105 ', pl_category: 'pl1', betrag: '1200.555', notiz: '  ' },
        { kostentyp_id: '5106', pl_category: '', betrag: 0 }
    ]);
    assert.deepStrictEqual(p, [
        { kostentyp_id: '5105', pl_category: 'PL1', betrag: 1200.56, notiz: null, sortierung: 0 },
        { kostentyp_id: '5106', pl_category: null, betrag: 0, notiz: null, sortierung: 1 }
    ]);
});

test('eine Kostenstelle darf nur einmal vorkommen (gehoert zu genau einem PL)', () => {
    assert.throws(() => pruefePositionen([
        { kostentyp_id: '5105', pl_category: 'PL1', betrag: 1 },
        { kostentyp_id: '5105', pl_category: 'PL2', betrag: 1 }
    ]), (e) => e.status === 400 && /zweimal/.test(e.message));
});

test('ungueltige Eingaben: 400', () => {
    const faelle = [
        'keine Liste',
        [{ pl_category: 'PL1', betrag: 1 }],
        [{ kostentyp_id: '1', pl_category: 'PL4', betrag: 1 }],
        [{ kostentyp_id: '1', betrag: -5 }],
        [{ kostentyp_id: '1', betrag: '' }],
        [{ kostentyp_id: '1', betrag: 'abc' }],
        [{ kostentyp_id: '1', betrag: 1, notiz: 'x'.repeat(501) }]
    ];
    for (const fall of faelle) {
        assert.throws(() => pruefePositionen(fall), (e) => e.status === 400, JSON.stringify(fall).slice(0, 60));
    }
});

test('Summen je PL und gesamt; Positionen ohne PL zaehlen nur im Gesamtbudget', () => {
    const s = summen(pruefePositionen([
        { kostentyp_id: 'a', pl_category: 'PL1', betrag: 1000.10 },
        { kostentyp_id: 'b', pl_category: 'PL1', betrag: 0.20 },
        { kostentyp_id: 'c', pl_category: 'PL2', betrag: 500 },
        { kostentyp_id: 'd', pl_category: null, betrag: 99.99 }
    ]));
    assert.deepStrictEqual(s, { budget: 1600.29, budget_pl1: 1000.3, budget_pl2: 500, budget_pl3: 0 });
});

test('Lesen mit projekte:read, Schreiben mit projekte:write und Sichtbarkeit', () => {
    assert.match(QUELLE, /router\.get\('\/project\/:projectId', requireAuth, requirePermission\('projekte', 'read'\),\s*requireProjektSichtbar\('projectId'\)/);
    assert.match(QUELLE, /router\.put\('\/project\/:projectId', requireAuth, requirePermission\('projekte', 'write'\),\s*requireProjektSichtbar\('projectId'\)/);
});

test('Schreiben nur mit Recht "Projektbudget aendern"', () => {
    const put = QUELLE.slice(QUELLE.indexOf("router.put('/project/:projectId'"));
    assert.ok(put.indexOf('darfProjektbudgetAendern(req)') !== -1);
    assert.ok(put.indexOf('darfProjektbudgetAendern(req)') < put.indexOf("client.query('BEGIN')"),
        'das Recht wird erst nach Beginn der Transaktion geprueft');
});

test('Budget-Protokoll bekommt Begruendung und Bearbeiter', () => {
    assert.match(QUELLE, /set_config\('app\.budget_grund', \$1, true\)/);
    assert.match(QUELLE, /updated_by = \$6/);
});

test('Route ist im Server eingehaengt', () => {
    const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    assert.match(server, /app\.use\('\/api\/v1\/budget-positionen', require\('\.\/routes\/budget-positionen'\)\)/);
});

test('Migration: Tabelle, eindeutige Kostenstelle je Projekt, Rechte, ohne BEGIN/COMMIT', () => {
    const sql = fs.readFileSync(path.join(__dirname, '..', '..', 'database', 'migrations',
        '20261216b_budget-positionen.sql'), 'utf8');
    assert.match(sql, /CREATE TABLE IF NOT EXISTS projekt_budget_positionen/);
    assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_projekt_budget_positionen_kostentyp\s+ON projekt_budget_positionen \(project_id, kostentyp_id\)\s+WHERE deleted_at IS NULL/);
    assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE projekt_budget_positionen TO kunstmeran_app/);
    assert.doesNotMatch(sql, /^\s*(BEGIN|COMMIT)\s*;/m);
});

// "Allgemein" - Puffer ohne Kostenstelle (Sophie, 16.12.2026)
test('Position "Allgemein" (ohne Kostenstelle) wird angenommen, einmal je Projekt', () => {
    const p = pruefePositionen([
        { kostentyp_id: 'ALLGEMEIN', pl_category: null, betrag: 2000 },
        { kostentyp_id: '5105', pl_category: 'PL1', betrag: 1000 }
    ]);
    assert.strictEqual(p[0].kostentyp_id, 'ALLGEMEIN');
    assert.deepStrictEqual(summen(p), { budget: 3000, budget_pl1: 1000, budget_pl2: 0, budget_pl3: 0 });
    assert.throws(() => pruefePositionen([
        { kostentyp_id: 'ALLGEMEIN', betrag: 1 }, { kostentyp_id: 'ALLGEMEIN', betrag: 2 }
    ]), (e) => e.status === 400);
});

test('Oberflaeche bietet "Allgemein" im Budget-Editor an', () => {
    const app = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'js', 'app.js'), 'utf8');
    assert.match(app, /BUDGET_ALLGEMEIN: 'ALLGEMEIN'/);
    assert.match(app, /<option value="\$\{this\.BUDGET_ALLGEMEIN\}"/);
    assert.match(app, /if \(text === this\.BUDGET_ALLGEMEIN\) return this\.plText\('budgetPositions\.general', 'Allgemein'\);/);
});
