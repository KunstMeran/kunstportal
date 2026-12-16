// =====================================================================
// Wiederkehrende Stunden - Vorlagen (16.12.2026, To-do E23)
// =====================================================================
//
// Ohne Datenbank: Eingabepruefung (vorlageAusBody) und die Routen ueber
// den Quelltext - Reihenfolge vor GET /:id, nur eigene Vorlagen,
// keine Doppelten beim Eintragen.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { vorlageAusBody } = require('../routes/zeiterfassung');
const QUELLE = fs.readFileSync(path.join(__dirname, '..', 'routes', 'zeiterfassung.js'), 'utf8');

test('Vorlage wird normalisiert: Wochentage eindeutig und sortiert, Stunden auf Cent', () => {
    assert.deepStrictEqual(
        vorlageAusBody({ project_id: 'p', hours: '2.505', description: '  Aufsicht ', wochentage: [5, 1, 1, '3'] }),
        { project_id: 'p', hours: 2.51, description: 'Aufsicht', wochentage: [1, 3, 5] });
});

test('ungueltige Vorlagen: 400', () => {
    const faelle = [
        { hours: 0, description: 'x', wochentage: [1] },
        { hours: 25, description: 'x', wochentage: [1] },
        { hours: 2, description: ' ', wochentage: [1] },
        { hours: 2, description: 'x', wochentage: [] },
        { hours: 2, description: 'x', wochentage: [0] },
        { hours: 2, description: 'x', wochentage: [8] }
    ];
    for (const fall of faelle) {
        assert.throws(() => vorlageAusBody(fall), (e) => e.status === 400, JSON.stringify(fall));
    }
});

test('Vorlagen-Routen stehen vor GET /:id', () => {
    const vorlagen = QUELLE.indexOf('router.get("/vorlagen"');
    const einzel = QUELLE.indexOf('router.get("/:id"');
    assert.ok(vorlagen !== -1 && einzel !== -1 && vorlagen < einzel);
});

test('immer nur die eigenen Vorlagen (req.user.id), auch beim Loeschen und Eintragen', () => {
    const block = QUELLE.slice(QUELLE.indexOf('router.get("/vorlagen"'), QUELLE.indexOf('router.get("/auswahl"'));
    assert.strictEqual((block.match(/req\.user\.id/g) || []).length, 4);
    assert.match(block, /WHERE id = \$1 AND user_id = \$2 AND deleted_at IS NULL/);
});

test('Eintragen: nur passender Wochentag, keine doppelten Eintraege', () => {
    const block = QUELLE.slice(QUELLE.indexOf('router.post("/vorlagen/eintragen"'));
    assert.match(block, /EXTRACT\(ISODOW FROM \$2::date\)::smallint = ANY \(v\.wochentage\)/);
    assert.match(block, /AND NOT EXISTS \(/);
});

test('Migration: Tabelle mit Pruefungen und Rechten, ohne BEGIN/COMMIT', () => {
    const sql = fs.readFileSync(path.join(__dirname, '..', '..', 'database', 'migrations',
        '20261216d_zeiterfassung-vorlagen.sql'), 'utf8');
    assert.match(sql, /CREATE TABLE IF NOT EXISTS zeiterfassung_vorlagen/);
    assert.match(sql, /wochentage <@ ARRAY\[1,2,3,4,5,6,7\]::smallint\[\]/);
    assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE zeiterfassung_vorlagen TO kunstmeran_app/);
    assert.doesNotMatch(sql, /^\s*(BEGIN|COMMIT)\s*;/m);
});
