const express = require('express');
const router = express.Router();
const { requireAuth, requirePermission } = require('../middleware/auth');

// ==========================================
// LIQUIDITÄTSPLANUNG
// Kontostände (Startwert der Planung) – der Report selbst folgt in Schritt 2
// ==========================================

const DATUM_REGEX = /^\d{4}-\d{2}-\d{2}$/;

// Stichtag als Text ('YYYY-MM-DD') zurückgeben – sonst verschiebt die Zeitzone das Datum
const KONTOSTAND_COLUMNS = `id, stichtag::text AS stichtag, konto, saldo, notiz,
    created_at, updated_at, created_by, updated_by`;

const parseKontostandInput = (body) => {
    const { stichtag, konto, saldo, notiz } = body || {};
    const errors = [];
    if (!stichtag || !DATUM_REGEX.test(String(stichtag))) errors.push('Stichtag fehlt oder ist ungültig');
    if (!konto || !String(konto).trim()) errors.push('Konto fehlt');
    const saldoNum = parseFloat(saldo);
    if (saldo === undefined || saldo === null || saldo === '' || isNaN(saldoNum)) errors.push('Saldo fehlt oder ist ungültig');
    return {
        errors,
        values: {
            stichtag,
            konto: konto ? String(konto).trim() : '',
            saldo: saldoNum,
            notiz: notiz || null
        }
    };
};

// GET alle Kontostände (neueste zuerst)
router.get('/kontostaende', requireAuth, requirePermission('reporting', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query(
            `SELECT ${KONTOSTAND_COLUMNS} FROM liquiditaet_kontostaende ORDER BY stichtag DESC, konto`
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST Kontostand erfassen
// Gibt es für Konto + Stichtag schon einen Eintrag, wird er überschrieben (statt Fehler).
router.post('/kontostaende', requireAuth, requirePermission('reporting', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { errors, values: v } = parseKontostandInput(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join(', ') });

    try {
        const result = await pool.query(`
            INSERT INTO liquiditaet_kontostaende (stichtag, konto, saldo, notiz, created_by, updated_by)
            VALUES ($1, $2, $3, $4, $5, $5)
            ON CONFLICT (stichtag, konto)
            DO UPDATE SET saldo = EXCLUDED.saldo, notiz = EXCLUDED.notiz,
                          updated_at = NOW(), updated_by = EXCLUDED.updated_by
            RETURNING ${KONTOSTAND_COLUMNS}
        `, [v.stichtag, v.konto, v.saldo, v.notiz, req.user.id]);
        res.status(201).json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT Kontostand ändern
router.put('/kontostaende/:id', requireAuth, requirePermission('reporting', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;
    const { errors, values: v } = parseKontostandInput(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join(', ') });

    try {
        const result = await pool.query(`
            UPDATE liquiditaet_kontostaende
            SET stichtag = $1, konto = $2, saldo = $3, notiz = $4, updated_at = NOW(), updated_by = $5
            WHERE id = $6
            RETURNING ${KONTOSTAND_COLUMNS}
        `, [v.stichtag, v.konto, v.saldo, v.notiz, req.user.id, id]);

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Kontostand nicht gefunden' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') {
            res.status(409).json({ error: 'Für dieses Konto gibt es an diesem Stichtag schon einen Kontostand' });
        } else {
            res.status(500).json({ error: err.message });
        }
    }
});

// DELETE Kontostand
router.delete('/kontostaende/:id', requireAuth, requirePermission('reporting', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;

    try {
        const result = await pool.query(`DELETE FROM liquiditaet_kontostaende WHERE id = $1 RETURNING ${KONTOSTAND_COLUMNS}`, [id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Kontostand nicht gefunden' });
        }
        res.json({ message: 'Kontostand gelöscht', data: result.rows[0] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
