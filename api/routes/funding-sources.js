const express = require('express');
const router = express.Router();
const { requireAuth, requirePermission } = require('../middleware/auth');

// GET funding sources (Einnahmeplanung / Abgabestellen)
router.get('/', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { year, is_abgabestelle } = req.query;

    try {
        let query = 'SELECT * FROM funding_sources WHERE 1=1';
        const values = [];

        if (year) {
            values.push(parseInt(year));
            query += ` AND fiscal_year = $${values.length}`;
        }
        if (is_abgabestelle !== undefined) {
            values.push(is_abgabestelle === 'true');
            query += ` AND is_abgabestelle = $${values.length}`;
        }

        query += ' ORDER BY code';
        const result = await pool.query(query, values);
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========== RATEN (erwartete Zahlungseingänge je Einnahme) ==========
// WICHTIG: Diese Routen müssen VOR '/:id' stehen, sonst wird 'raten' als ID interpretiert.

// Datumsspalten als Text ('YYYY-MM-DD') zurückgeben – sonst verschiebt die Zeitzone das Datum
const RATE_COLUMNS = `id, funding_source_id, faellig_am::text AS faellig_am, betrag, erhalten,
    erhalten_am::text AS erhalten_am, notiz, created_at, updated_at, created_by, updated_by`;

const parseRateInput = (body) => {
    const { faellig_am, betrag, erhalten, erhalten_am, notiz } = body || {};
    const errors = [];
    if (!faellig_am || !/^\d{4}-\d{2}-\d{2}$/.test(String(faellig_am))) errors.push('Fälligkeitsdatum fehlt oder ist ungültig');
    const betragNum = parseFloat(betrag);
    if (betrag === undefined || betrag === null || betrag === '' || isNaN(betragNum)) errors.push('Betrag fehlt oder ist ungültig');
    if (erhalten_am && !/^\d{4}-\d{2}-\d{2}$/.test(String(erhalten_am))) errors.push('Eingangsdatum ist ungültig');
    const istErhalten = erhalten === true || erhalten === 'true';
    return {
        errors,
        values: {
            faellig_am,
            betrag: betragNum,
            erhalten: istErhalten,
            // Eingangsdatum nur bei erhaltenen Raten speichern
            erhalten_am: istErhalten ? (erhalten_am || null) : null,
            notiz: notiz || null
        }
    };
};

// GET alle Raten (optional ?year=2026 = Geschäftsjahr der Einnahme, ?from/&to = Fälligkeitsbereich)
router.get('/raten', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { year, from, to } = req.query;

    try {
        let query = `
            SELECT r.id, r.funding_source_id, r.faellig_am::text AS faellig_am, r.betrag, r.erhalten,
                   r.erhalten_am::text AS erhalten_am, r.notiz, r.created_at, r.updated_at,
                   r.created_by, r.updated_by,
                   fs.code, fs.name AS funding_source_name, fs.source,
                   fs.status AS funding_source_status, fs.fiscal_year
            FROM einnahmen_raten r
            JOIN funding_sources fs ON fs.id = r.funding_source_id
            WHERE 1=1`;
        const values = [];

        if (year) {
            values.push(parseInt(year));
            query += ` AND fs.fiscal_year = $${values.length}`;
        }
        if (from) {
            values.push(from);
            query += ` AND r.faellig_am >= $${values.length}`;
        }
        if (to) {
            values.push(to);
            query += ` AND r.faellig_am <= $${values.length}`;
        }

        query += ' ORDER BY r.faellig_am, fs.code';
        const result = await pool.query(query, values);
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT Rate aktualisieren
router.put('/raten/:rateId', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { rateId } = req.params;
    const { errors, values: v } = parseRateInput(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join(', ') });

    try {
        const result = await pool.query(`
            UPDATE einnahmen_raten
            SET faellig_am = $1, betrag = $2, erhalten = $3, erhalten_am = $4, notiz = $5,
                updated_at = NOW(), updated_by = $6
            WHERE id = $7
            RETURNING ${RATE_COLUMNS}
        `, [v.faellig_am, v.betrag, v.erhalten, v.erhalten_am, v.notiz, req.user.id, rateId]);

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Rate nicht gefunden' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE Rate
router.delete('/raten/:rateId', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { rateId } = req.params;

    try {
        const result = await pool.query(`DELETE FROM einnahmen_raten WHERE id = $1 RETURNING ${RATE_COLUMNS}`, [rateId]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Rate nicht gefunden' });
        }
        res.json({ message: 'Rate gelöscht', data: result.rows[0] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET Raten einer Einnahme
router.get('/:id/raten', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;

    try {
        const result = await pool.query(
            `SELECT ${RATE_COLUMNS} FROM einnahmen_raten WHERE funding_source_id = $1 ORDER BY faellig_am, created_at`,
            [id]
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST neue Rate zu einer Einnahme
router.post('/:id/raten', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;
    const { errors, values: v } = parseRateInput(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join(', ') });

    try {
        const result = await pool.query(`
            INSERT INTO einnahmen_raten
            (funding_source_id, faellig_am, betrag, erhalten, erhalten_am, notiz, created_by, updated_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
            RETURNING ${RATE_COLUMNS}
        `, [id, v.faellig_am, v.betrag, v.erhalten, v.erhalten_am, v.notiz, req.user.id]);

        res.status(201).json(result.rows[0]);
    } catch (err) {
        if (err.code === '23503') { // Foreign key: Einnahme existiert nicht
            res.status(404).json({ error: 'Einnahme nicht gefunden' });
        } else {
            res.status(500).json({ error: err.message });
        }
    }
});

// GET funding source by ID
router.get('/:id', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;

    try {
        const result = await pool.query('SELECT * FROM funding_sources WHERE id = $1', [id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Funding source not found' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST create funding source
router.post('/', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { code, name, source, amount, fiscal_year, is_abgabestelle, status, notes, document_path } = req.body;
    const userId = req.user.id;

    try {
        const result = await pool.query(`
            INSERT INTO funding_sources
            (code, name, source, amount, fiscal_year, is_abgabestelle, status, notes, document_path, created_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
            RETURNING *
        `, [code, name, source, amount || 0, fiscal_year, is_abgabestelle || false, status || 'offen', notes, document_path, userId]);

        res.status(201).json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') { // Unique violation
            res.status(409).json({ error: 'Code existiert bereits für dieses Jahr' });
        } else {
            res.status(500).json({ error: err.message });
        }
    }
});

// PUT update funding source
router.put('/:id', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;
    const { code, name, source, amount, fiscal_year, is_abgabestelle, status, notes, document_path } = req.body;

    try {
        const result = await pool.query(`
            UPDATE funding_sources
            SET code = $1, name = $2, source = $3, amount = $4, fiscal_year = $5,
                is_abgabestelle = $6, status = $7, notes = $8, document_path = $9,
                updated_at = NOW()
            WHERE id = $10
            RETURNING *
        `, [code, name, source, amount, fiscal_year, is_abgabestelle, status, notes, document_path, id]);

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Funding source not found' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') {
            res.status(409).json({ error: 'Code existiert bereits für dieses Jahr' });
        } else {
            res.status(500).json({ error: err.message });
        }
    }
});

// GET expenses for a funding source (Rechnungen mit dieser Abgabestelle)
router.get('/:id/expenses', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;

    try {
        // Summe der Rechnungen mit dieser funding_source_id berechnen
        const result = await pool.query(`
            SELECT
                COALESCE(SUM(
                    CASE
                        WHEN betrag_gesamt IS NOT NULL THEN betrag_gesamt
                        WHEN betrag IS NOT NULL AND mwst_rate IS NOT NULL THEN betrag * (1 + mwst_rate / 100)
                        ELSE COALESCE(betrag, 0)
                    END
                ), 0) as total_brutto,
                COUNT(*) as count
            FROM datev_bookings
            WHERE funding_source_id = $1
              AND deleted_at IS NULL
        `, [id]);

        res.json({
            totalBrutto: parseFloat(result.rows[0].total_brutto) || 0,
            count: parseInt(result.rows[0].count) || 0
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE funding source
router.delete('/:id', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;

    try {
        const result = await pool.query('DELETE FROM funding_sources WHERE id = $1 RETURNING *', [id]);

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Funding source not found' });
        }
        res.json({ message: 'Funding source deleted', data: result.rows[0] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
