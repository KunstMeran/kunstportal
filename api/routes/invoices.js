const express = require('express');
const router = express.Router();
const { requireAuth, requirePermission, nurZugewieseneRechnungen, rechnungZugewiesenSql } = require('../middleware/auth');
const { quoteIdent, pruefeSpalten, antworteFehler } = require('../middleware/spalten');

// GET all invoices
router.get('/', requireAuth, requirePermission('rechnungen', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { project_id, supplier_partita_iva, partita_iva, status, bezahlt, linked_booking_id, limit = 500, offset = 0 } = req.query;

    try {
        let query = 'SELECT * FROM invoices';
        const values = [];
        // Soft Delete: geloeschte Zeilen (deleted_at gesetzt) nie ausliefern.
        // Siehe database/migrations/20261026_soft-delete-datev-invoices.sql
        const conditions = ['deleted_at IS NULL'];

        // Workspace-Einstellung "nur zugewiesene Rechnungen": der Benutzer
        // sieht nur Rechnungen mit Projekt. Bewusst hier und nicht im
        // Frontend - eine Einschraenkung, die nur die Oberflaeche kennt,
        // ist keine.
        if (nurZugewieseneRechnungen(req)) {
            conditions.push(rechnungZugewiesenSql());
        }

        if (project_id) {
            values.push(project_id);
            conditions.push(`project_id = $${values.length}`);
        }
        // Unterstütze beide Parameter-Namen für partita_iva
        const piva = supplier_partita_iva || partita_iva;
        if (piva) {
            values.push(piva);
            conditions.push(`partita_iva = $${values.length}`);
        }
        if (status) {
            values.push(status);
            conditions.push(`status = $${values.length}`);
        }
        if (bezahlt !== undefined) {
            values.push(bezahlt === 'true');
            conditions.push(`bezahlt = $${values.length}`);
        }
        if (linked_booking_id) {
            values.push(linked_booking_id);
            conditions.push(`linked_booking_id = $${values.length}`);
        }

        if (conditions.length > 0) {
            query += ' WHERE ' + conditions.join(' AND ');
        }

        query += ` ORDER BY uploaded_at DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`;
        values.push(limit, offset);

        const result = await pool.query(query, values);
        res.json(result.rows);
    } catch (err) {
        antworteFehler(res, err, 'GET invoices/');
    }
});

// GET invoice by ID
router.get('/:id', requireAuth, requirePermission('rechnungen', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const nurMitProjekt = nurZugewieseneRechnungen(req) ? ` AND ${rechnungZugewiesenSql()}` : '';
        const result = await pool.query(
            `SELECT * FROM invoices WHERE id = $1 AND deleted_at IS NULL${nurMitProjekt}`,
            [req.params.id]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Invoice not found' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        antworteFehler(res, err, 'GET invoices/:id');
    }
});

// POST create invoice
router.post('/', requireAuth, requirePermission('rechnungen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const data = req.body;

    try {
        const roheSpalten = Object.keys(data);
        // Spaltennamen gegen das Schema pruefen - sie kommen aus dem
        // Request und wurden frueher roh ins SQL interpoliert.
        const columns = await pruefeSpalten(pool, 'invoices', roheSpalten);
        const values = roheSpalten.map((k) => data[k]);
        const placeholders = values.map((_, i) => `$${i + 1}`);

        const result = await pool.query(
            `INSERT INTO invoices (${columns.map(quoteIdent).join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING *`,
            values
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        antworteFehler(res, err, 'POST invoices/');
    }
});

// PUT update invoice
router.put('/:id', requireAuth, requirePermission('rechnungen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const data = req.body;

    try {
        const roheSpalten = Object.keys(data);
        // Spaltennamen gegen das Schema pruefen - sie kommen aus dem
        // Request und wurden frueher roh ins SQL interpoliert.
        const columns = await pruefeSpalten(pool, 'invoices', roheSpalten);
        const values = roheSpalten.map((k) => data[k]);
        const setClause = columns.map((col, i) => `${quoteIdent(col)} = $${i + 1}`).join(', ');
        values.push(req.params.id);

        const result = await pool.query(
            `UPDATE invoices SET ${setClause} WHERE id = $${values.length} AND deleted_at IS NULL`
            + (nurZugewieseneRechnungen(req) ? ` AND ${rechnungZugewiesenSql()}` : '')
            + ' RETURNING *',
            values
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Invoice not found' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        antworteFehler(res, err, 'PUT invoices/:id');
    }
});

// POST bulk archive invoices
router.post('/bulk-archive', requireAuth, requirePermission('rechnungen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { invoiceIds, archived = true } = req.body;
    const archivedAt = archived ? new Date().toISOString() : null;

    if (!invoiceIds || !Array.isArray(invoiceIds) || invoiceIds.length === 0) {
        return res.status(400).json({ error: 'invoiceIds array required' });
    }

    try {
        const placeholders = invoiceIds.map((_, i) => `$${i + 1}`).join(',');
        const result = await pool.query(
            `UPDATE invoices SET archived = $${invoiceIds.length + 1}, archived_at = $${invoiceIds.length + 2} WHERE id IN (${placeholders}) AND deleted_at IS NULL`
            + (nurZugewieseneRechnungen(req) ? ` AND ${rechnungZugewiesenSql()}` : '')
            + ' RETURNING id',
            [...invoiceIds, archived, archivedAt]
        );

        res.json({ success: true, updated: result.rowCount });
    } catch (err) {
        antworteFehler(res, err, 'POST invoices/bulk-archive');
    }
});

// POST bulk delete invoices
router.post('/bulk-delete', requireAuth, requirePermission('rechnungen', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { invoiceIds } = req.body;

    if (!invoiceIds || !Array.isArray(invoiceIds) || invoiceIds.length === 0) {
        return res.status(400).json({ error: 'invoiceIds array required' });
    }

    try {
        // Soft Delete statt DELETE - die Zeilen bleiben erhalten und sind
        // ueber deleted_at wiederherstellbar. Der Trigger trg_soft_delete
        // wuerde ein echtes DELETE ohnehin abfangen; hier wird es selbst
        // gesetzt, damit auch deleted_by gefuellt wird.
        const placeholders = invoiceIds.map((_, i) => `$${i + 1}`).join(',');
        const result = await pool.query(
            `UPDATE invoices
                SET deleted_at = now(), deleted_by = $${invoiceIds.length + 1}
              WHERE id IN (${placeholders}) AND deleted_at IS NULL`
            + (nurZugewieseneRechnungen(req) ? ` AND ${rechnungZugewiesenSql()}` : '')
            + ' RETURNING id',
            [...invoiceIds, req.user?.id || null]
        );

        res.json({ success: true, deleted: result.rowCount });
    } catch (err) {
        antworteFehler(res, err, 'POST invoices/bulk-delete');
    }
});

// DELETE invoice
router.delete('/:id', requireAuth, requirePermission('rechnungen', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        // Soft Delete - siehe Kommentar bei bulk-delete
        const result = await pool.query(
            `UPDATE invoices
                SET deleted_at = now(), deleted_by = $2
              WHERE id = $1 AND deleted_at IS NULL`
            + (nurZugewieseneRechnungen(req) ? ` AND ${rechnungZugewiesenSql()}` : '')
            + ' RETURNING *',
            [req.params.id, req.user?.id || null]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Invoice not found' });
        }
        res.json({ success: true, deleted: result.rows[0] });
    } catch (err) {
        antworteFehler(res, err, 'DELETE invoices/:id');
    }
});

module.exports = router;
