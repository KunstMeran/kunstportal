const express = require('express');
const router = express.Router();
const { requireAuth, requirePermission, requireProjektSichtbar } = require('../middleware/auth');

// GET costs for linking (planned + IST for a project)
router.get('/project/:projectId', requireAuth, requirePermission('projekte', 'read'), requireProjektSichtbar('projectId'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { projectId } = req.params;

    try {
        // Get planned costs (cost_type = 'Provisorisch' - in DB as uppercase)
        const plannedResult = await pool.query(`
            SELECT id, project_id, description, amount, category, cost_type, date, supplier, pl_category
            FROM costs
            WHERE project_id = $1
              AND deleted_at IS NULL
              AND cost_type = 'Provisorisch'
            ORDER BY date DESC, created_at DESC
        `, [projectId]);

        // Get project to find datev_id
        const projectResult = await pool.query(
            'SELECT datev_id FROM projects WHERE id = $1',
            [projectId]
        );
        const datevId = projectResult.rows[0]?.datev_id;

        // Get IST costs from DATEV bookings
        let istResult = { rows: [] };
        if (datevId) {
            istResult = await pool.query(`
                SELECT id, projekt_id, betrag, beschreibung, datum,
                       fornitore_name, konto_nr, dokument_nr
                FROM datev_bookings
                WHERE projekt_id = $1
                  AND deleted_at IS NULL
                ORDER BY datum DESC
            `, [datevId]);
        }

        // Also get manual IST costs from costs table (cost_type = 'IST' in DB)
        const manualIstResult = await pool.query(`
            SELECT id, project_id, description, amount, category, cost_type, date, supplier
            FROM costs
            WHERE project_id = $1
              AND deleted_at IS NULL
              AND cost_type = 'IST'
            ORDER BY date DESC
        `, [projectId]);

        res.json({
            planned: plannedResult.rows,
            ist: istResult.rows,
            manualIst: manualIstResult.rows
        });
    } catch (err) {
        console.error('Error fetching costs for linking:', err);
        res.status(500).json({ error: err.message });
    }
});

// GET existing links for a project
router.get('/links/:projectId', requireAuth, requirePermission('projekte', 'read'), requireProjektSichtbar('projectId'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { projectId } = req.params;

    try {
        const result = await pool.query(`
            SELECT cl.*,
                   c.description as planned_description, c.amount as planned_amount,
                   db.beschreibung as datev_text, db.betrag as datev_amount, db.datum as datev_date,
                   ac.description as actual_description, ac.amount as actual_amount
            FROM cost_links cl
            LEFT JOIN costs c ON cl.planned_cost_id = c.id
            LEFT JOIN datev_bookings db ON cl.datev_booking_id = db.id AND db.deleted_at IS NULL
            LEFT JOIN costs ac ON cl.actual_cost_id = ac.id
            WHERE c.project_id = $1
            ORDER BY cl.created_at DESC
        `, [projectId]);

        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching cost links:', err);
        res.status(500).json({ error: err.message });
    }
});

// POST bulk create links
router.post('/bulk', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { links } = req.body;
    const userId = req.user.id;

    if (!links || !Array.isArray(links) || links.length === 0) {
        return res.status(400).json({ error: 'Links array is required' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const createdLinks = [];
        for (const link of links) {
            const { planned_cost_id, datev_booking_id, actual_cost_id, amount, notes } = link;

            // Validate: exactly one of datev_booking_id or actual_cost_id must be set
            const hasDatev = datev_booking_id != null;
            const hasActual = actual_cost_id != null;
            if (hasDatev === hasActual) {
                throw new Error('Exactly one of datev_booking_id or actual_cost_id must be set');
            }

            const result = await client.query(`
                INSERT INTO cost_links (planned_cost_id, datev_booking_id, actual_cost_id, amount, notes, created_by)
                VALUES ($1, $2, $3, $4, $5, $6)
                RETURNING *
            `, [planned_cost_id, datev_booking_id || null, actual_cost_id || null, amount, notes || null, userId]);

            createdLinks.push(result.rows[0]);
        }

        await client.query('COMMIT');
        res.status(201).json({ created: createdLinks.length, links: createdLinks });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Error creating cost links:', err);
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// DELETE single link
router.delete('/:id', requireAuth, requirePermission('projekte', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;

    try {
        const result = await pool.query(
            'DELETE FROM cost_links WHERE id = $1 RETURNING *',
            [req.params.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Link not found' });
        }

        res.json({ success: true, deleted: result.rows[0] });
    } catch (err) {
        console.error('Error deleting cost link:', err);
        res.status(500).json({ error: err.message });
    }
});

// DELETE bulk links
router.delete('/bulk', requireAuth, requirePermission('projekte', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { linkIds } = req.body;

    if (!linkIds || !Array.isArray(linkIds) || linkIds.length === 0) {
        return res.status(400).json({ error: 'linkIds array is required' });
    }

    try {
        const result = await pool.query(
            'DELETE FROM cost_links WHERE id = ANY($1) RETURNING *',
            [linkIds]
        );

        res.json({ success: true, deleted: result.rows.length });
    } catch (err) {
        console.error('Error deleting cost links:', err);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
