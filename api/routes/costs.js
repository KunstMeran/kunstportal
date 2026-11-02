const express = require('express');
const router = express.Router();
const { requireAuth, requirePermission, projektZeileSichtbarSql } = require('../middleware/auth');
const { quoteIdent, pruefeSpalten, antworteFehler } = require('../middleware/spalten');

// GET all costs
router.get('/', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { project_id, limit = 500, offset = 0 } = req.query;

    try {
        let query = 'SELECT * FROM costs WHERE deleted_at IS NULL';
        const values = [];

        if (project_id) {
            values.push(project_id);
            query += ` AND project_id = $${values.length}`;
        }

        // Projekt-Sichtbarkeit: Kosten eines Projekts, das dieser
        // Benutzer nicht sehen darf, kommen nicht mit. Kosten ohne
        // Projekt bleiben sichtbar (siehe projektZeileSichtbarSql).
        const sicht = await projektZeileSichtbarSql(req, {
            spalte: 'project_id', ab: values.length + 1
        });
        if (sicht.sql) {
            query += ` AND ${sicht.sql}`;
            values.push(...sicht.werte);
        }

        query += ` ORDER BY date DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`;
        values.push(limit, offset);

        const result = await pool.query(query, values);
        res.json(result.rows);
    } catch (err) {
        antworteFehler(res, err, 'GET costs/');
    }
});

// GET cost by ID
router.get('/:id', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        // Nicht sichtbares Projekt: 404, wie bei einer geloeschten Zeile.
        const sicht = await projektZeileSichtbarSql(req, { spalte: 'project_id', ab: 2 });
        const result = await pool.query(
            'SELECT * FROM costs WHERE id = $1 AND deleted_at IS NULL'
            + (sicht.sql ? ` AND ${sicht.sql}` : ''),
            [req.params.id, ...sicht.werte]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Cost not found' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        antworteFehler(res, err, 'GET costs/:id');
    }
});

// POST create cost
router.post('/', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { project_id, budget_item_id, category, pl_category, description, amount, cost_type, date, supplier, invoice_number, file_path } = req.body;
    const userId = req.user.id;

    try {
        const result = await pool.query(`
            INSERT INTO costs
            (project_id, budget_item_id, category, pl_category, description, amount, cost_type, date, supplier, invoice_number, file_path, created_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
            RETURNING *
        `, [project_id, budget_item_id, category, pl_category, description, amount, cost_type, date, supplier, invoice_number, file_path, userId]);

        console.log(`[costs] angelegt ${result.rows[0].id} · ${cost_type} · ${amount} € · Projekt ${project_id} · User ${userId}`);
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error(`[costs] POST fehlgeschlagen (User ${userId}):`, err.message, JSON.stringify({ project_id, cost_type, amount, date, category, pl_category }));
        antworteFehler(res, err, 'POST costs/');
    }
});

// PUT update cost
router.put('/:id', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const data = req.body;
    const userId = req.user.id;

    try {
        // Add audit fields
        data.updated_at = new Date().toISOString();
        data.updated_by = userId;

        const roheSpalten = Object.keys(data);
        // Spaltennamen gegen das Schema pruefen - sie kommen aus dem
        // Request und wurden frueher roh ins SQL interpoliert.
        const columns = await pruefeSpalten(pool, 'costs', roheSpalten);
        const values = roheSpalten.map((k) => data[k]);
        const setClause = columns.map((col, i) => `${quoteIdent(col)} = $${i + 1}`).join(', ');
        values.push(req.params.id);

        const result = await pool.query(
            `UPDATE costs SET ${setClause} WHERE id = $${values.length} AND deleted_at IS NULL RETURNING *`,
            values
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Cost not found' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        console.error(`[costs] PUT ${req.params.id} fehlgeschlagen (User ${userId}):`, err.message, JSON.stringify(Object.keys(data)));
        antworteFehler(res, err, 'PUT costs/:id');
    }
});

// DELETE cost (soft delete)
router.delete('/:id', requireAuth, requirePermission('projekte', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;
    const userId = req.user.id;

    try {
        const result = await pool.query(
            `UPDATE costs SET deleted_at = NOW(), deleted_by = $1 WHERE id = $2 AND deleted_at IS NULL RETURNING *`,
            [userId, req.params.id]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Cost not found' });
        }
        res.json({ success: true, deleted: result.rows[0] });
    } catch (err) {
        antworteFehler(res, err, 'DELETE costs/:id');
    }
});

module.exports = router;
