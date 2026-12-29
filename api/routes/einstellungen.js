// Persönliche Einstellungen je Benutzer (16.12.2026)
//
// Wunsch Sophie: Spaltenbreiten, Reihenfolge, ausgeblendete Spalten,
// eingeklappte Karten, gespeicherte Filter und Zeilen pro Seite sollen
// pro Benutzer gelten - auch auf einem anderen Gerät.
//
//   GET    /api/v1/einstellungen               -> { schluessel: wert, ... }
//   PUT    /api/v1/einstellungen/:schluessel   { wert }
//   DELETE /api/v1/einstellungen/:schluessel   (zurück auf Standard)
//
// Jeder liest und schreibt nur seine eigenen Einstellungen (req.user.id).
// Speichern verlangt Schreibrecht auf "Projekte" wie alle schreibenden
// Routen (routen-absicherung.test.js); wer nur lesen darf, behaelt seine
// Einstellungen im Browser (die Oberflaeche speichert dort immer mit).
// Erlaubt sind nur die Schlüssel aus ERLAUBT, damit die Tabelle nicht
// als allgemeiner Speicher missbraucht wird. Ein Wert darf höchstens
// MAX_BYTES groß sein.
//
// Tabelle: database/migrations/20261216e_benutzer-einstellungen.sql

const express = require('express');
const router = express.Router();
const { requireAuth, requirePermission } = require('../middleware/auth');
const { antworteFehler } = require('../middleware/spalten');

const ERLAUBT = [
    'projektKarten',            // eingeklappte Karten der Projektseite
    // Rechnungen (bis 22.12.2026: die gemeinsame Kostentabelle)
    'projektKostenSpalten',     // Breiten, ausgeblendete Spalten, Reihenfolge
    'projektKostenFilter',      // gespeicherte Filter-Kombinationen
    'projektKostenProSeite',    // Zeilen pro Seite
    // Budgetliste (22.12.2026)
    'projektBudgetSpalten',
    'projektBudgetFilter',
    'projektBudgetProSeite',
    // Projektliste (29.12.2026)
    'projektListeSpalten'
];
const MAX_BYTES = 50000;

function pruefeSchluessel(schluessel) {
    return ERLAUBT.includes(schluessel);
}

router.get('/', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query(
            'SELECT schluessel, wert FROM benutzer_einstellungen WHERE user_id = $1',
            [req.user.id]);
        const einstellungen = {};
        result.rows.forEach(z => { einstellungen[z.schluessel] = z.wert; });
        res.json(einstellungen);
    } catch (err) {
        antworteFehler(res, err, 'GET einstellungen');
    }
});

router.put('/:schluessel', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { schluessel } = req.params;
    if (!pruefeSchluessel(schluessel)) {
        return res.status(400).json({ error: 'Unbekannte Einstellung' });
    }
    const wert = (req.body || {}).wert;
    if (wert === undefined) {
        return res.status(400).json({ error: 'wert fehlt' });
    }
    const json = JSON.stringify(wert);
    if (Buffer.byteLength(json, 'utf8') > MAX_BYTES) {
        return res.status(400).json({ error: 'Einstellung ist zu groß' });
    }
    try {
        await pool.query(
            `INSERT INTO benutzer_einstellungen (user_id, schluessel, wert, updated_at)
             VALUES ($1, $2, $3::jsonb, now())
             ON CONFLICT (user_id, schluessel)
             DO UPDATE SET wert = EXCLUDED.wert, updated_at = now()`,
            [req.user.id, schluessel, json]);
        res.json({ schluessel, wert });
    } catch (err) {
        antworteFehler(res, err, 'PUT einstellungen');
    }
});

router.delete('/:schluessel', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { schluessel } = req.params;
    if (!pruefeSchluessel(schluessel)) {
        return res.status(400).json({ error: 'Unbekannte Einstellung' });
    }
    try {
        await pool.query(
            'DELETE FROM benutzer_einstellungen WHERE user_id = $1 AND schluessel = $2',
            [req.user.id, schluessel]);
        res.json({ schluessel, geloescht: true });
    } catch (err) {
        antworteFehler(res, err, 'DELETE einstellungen');
    }
});

module.exports = router;
module.exports.ERLAUBT = ERLAUBT;
