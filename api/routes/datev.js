const express = require('express');
const router = express.Router();
const { requireAuth, requirePermission, projektZeileSichtbarSql } = require('../middleware/auth');
const { quoteIdent, pruefeSpalten, antworteFehler, ergaenzeAudit } = require('../middleware/spalten');
const { ordnePlZuordnung } = require('../middleware/pl-zuordnung');

// GET all DATEV bookings
router.get('/', requireAuth, requirePermission('bewegungen', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { konto, projekt_id, year, month, kostentyp_id, kontrolliert, start_date, end_date, partita_iva, dokument_nr, limit = 1000, offset = 0 } = req.query;

    try {
        let query = 'SELECT * FROM datev_bookings';
        const values = [];
        // Soft Delete: geloeschte Zeilen (deleted_at gesetzt) nie ausliefern.
        // Siehe database/migrations/20261026_soft-delete-datev-invoices.sql
        const conditions = ['deleted_at IS NULL'];

        if (konto) {
            values.push(konto);
            conditions.push(`konto_nr = $${values.length}`);
        }
        if (projekt_id) {
            values.push(projekt_id);
            conditions.push(`projekt_id = $${values.length}`);
        }
        if (year) {
            values.push(parseInt(year));
            conditions.push(`EXTRACT(YEAR FROM datum) = $${values.length}`);
        }
        if (month) {
            values.push(parseInt(month));
            conditions.push(`EXTRACT(MONTH FROM datum) = $${values.length}`);
        }
        if (start_date) {
            values.push(start_date);
            conditions.push(`datum >= $${values.length}`);
        }
        if (end_date) {
            values.push(end_date);
            conditions.push(`datum <= $${values.length}`);
        }
        if (kostentyp_id) {
            values.push(kostentyp_id);
            conditions.push(`kostentyp_id = $${values.length}`);
        }
        if (kontrolliert !== undefined) {
            values.push(kontrolliert === 'true');
            conditions.push(`kontrolliert = $${values.length}`);
        }
        // partita_iva / dokument_nr: Ein LEERER Wert ('') heißt "ohne Partita IVA" bzw. "ohne Rechnungsnr."
        // – NICHT "Filter ignorieren". Sonst trifft z.B. die Suche nach einer Rechnung ohne Partita IVA
        // alle Buchungen mit derselben Rechnungsnummer, auch die von anderen Lieferanten
        // (Projekt zuweisen, Archivieren, Löschen, ... würden dann zu viele Buchungen ändern).
        if (partita_iva !== undefined) {
            if (partita_iva === '') {
                conditions.push(`(partita_iva IS NULL OR partita_iva = '')`);
            } else {
                values.push(partita_iva);
                conditions.push(`partita_iva = $${values.length}`);
            }
        }
        if (dokument_nr !== undefined) {
            if (dokument_nr === '') {
                conditions.push(`(dokument_nr IS NULL OR dokument_nr = '')`);
            } else {
                values.push(dokument_nr);
                conditions.push(`dokument_nr = $${values.length}`);
            }
        }

        // Projekt-Sichtbarkeit: Buchungen, deren Kostenstelle zu einem
        // Projekt gehoert, das dieser Benutzer nicht sehen darf, kommen
        // nicht mit. datev_bookings.projekt_id ist Text und enthaelt die
        // DATEV-Kostenstelle (oder, bei Projekten ohne Kostenstelle, die
        // UUID) - deshalb der Vergleich gegen
        // COALESCE(p.datev_id, p.id::text). Buchungen ohne oder mit
        // unbekannter Kostenstelle bleiben sichtbar.
        const sicht = await projektZeileSichtbarSql(req, {
            spalte: 'projekt_id', ab: values.length + 1, text: true
        });
        if (sicht.sql) {
            conditions.push(sicht.sql);
            values.push(...sicht.werte);
        }

        if (conditions.length > 0) {
            query += ' WHERE ' + conditions.join(' AND ');
        }

        query += ` ORDER BY datum DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`;
        values.push(limit, offset);

        const result = await pool.query(query, values);
        res.json(result.rows);
    } catch (err) {
        antworteFehler(res, err, 'GET datev/');
    }
});

// GET /years - Alle verfügbaren Jahre (MUSS VOR /:id stehen!)
router.get('/years', requireAuth, requirePermission('bewegungen', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query(
            'SELECT DISTINCT import_year FROM datev_bookings WHERE import_year IS NOT NULL AND deleted_at IS NULL ORDER BY import_year DESC'
        );
        res.json(result.rows.map(r => r.import_year));
    } catch (error) {
        console.error('Get DATEV years error:', error);
        res.status(500).json({ error: 'Fehler beim Laden der Jahre' });
    }
});


// GET aggregated by account
router.get('/aggregated', requireAuth, requirePermission('bewegungen', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { year, projekt_id } = req.query;

    try {
        let query = `
            SELECT
                konto,
                SUM(betrag) as total,
                COUNT(*) as count,
                EXTRACT(MONTH FROM datum) as monat
            FROM datev_bookings
            WHERE deleted_at IS NULL
        `;
        const values = [];

        if (year) {
            values.push(parseInt(year));
            query += ` AND EXTRACT(YEAR FROM datum) = $${values.length}`;
        }
        if (projekt_id) {
            values.push(projekt_id);
            query += ` AND projekt_id = $${values.length}`;
        }

        const sicht = await projektZeileSichtbarSql(req, {
            spalte: 'projekt_id', ab: values.length + 1, text: true
        });
        if (sicht.sql) {
            query += ` AND ${sicht.sql}`;
            values.push(...sicht.werte);
        }

        query += ' GROUP BY konto, EXTRACT(MONTH FROM datum) ORDER BY konto, monat';

        const result = await pool.query(query, values);
        res.json(result.rows);
    } catch (err) {
        antworteFehler(res, err, 'GET datev/aggregated');
    }
});

// GET single booking
router.get('/:id', requireAuth, requirePermission('bewegungen', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const sicht = await projektZeileSichtbarSql(req, {
            spalte: 'projekt_id', ab: 2, text: true
        });
        const result = await pool.query(
            'SELECT * FROM datev_bookings WHERE id = $1 AND deleted_at IS NULL'
            + (sicht.sql ? ` AND ${sicht.sql}` : ''),
            [req.params.id, ...sicht.werte]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Booking not found' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        antworteFehler(res, err, 'GET datev/:id');
    }
});

// POST create booking
router.post('/', requireAuth, requirePermission('bewegungen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const data = req.body;

    try {
        const roheSpalten = Object.keys(data);
        // Spaltennamen gegen das Schema pruefen - sie kommen aus dem
        // Request und wurden frueher roh ins SQL interpoliert.
        const columns = await pruefeSpalten(pool, 'datev_bookings', roheSpalten);
        const values = roheSpalten.map((k) => data[k]);
        const placeholders = values.map((_, i) => `$${i + 1}`);

        const result = await pool.query(
            `INSERT INTO datev_bookings (${columns.map(quoteIdent).join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING *`,
            values
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        antworteFehler(res, err, 'POST datev/');
    }
});

// POST bulk import
router.post('/import', requireAuth, requirePermission('bewegungen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { bookings } = req.body;

    if (!Array.isArray(bookings)) {
        return res.status(400).json({ error: 'bookings must be an array' });
    }

    try {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const imported = [];
            const errors = [];

            for (const booking of bookings) {
                try {
                    const roheSpalten = Object.keys(booking);
                    // Spaltennamen gegen das Schema pruefen - sie kommen aus dem
                    // Request und wurden frueher roh ins SQL interpoliert.
                    const columns = await pruefeSpalten(client, 'datev_bookings', roheSpalten);
                    const values = roheSpalten.map((k) => booking[k]);
                    const placeholders = values.map((_, i) => `$${i + 1}`);

                    const result = await client.query(
                        `INSERT INTO datev_bookings (${columns.map(quoteIdent).join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING id`,
                        values
                    );
                    imported.push(result.rows[0].id);
                } catch (err) {
                    errors.push({ booking, error: err.message });
                }
            }

            await client.query('COMMIT');
            res.json({ imported: imported.length, errors });
        } catch (err) {
            await client.query('ROLLBACK');
            throw err;
        } finally {
            client.release();
        }
    } catch (err) {
        antworteFehler(res, err, 'POST datev/import');
    }
});

// PUT update booking
router.put('/:id', requireAuth, requirePermission('bewegungen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const data = req.body;

    try {
        // PL oder andere Person (22.12.2026) - nie beides
        await ordnePlZuordnung(pool, 'datev_bookings', data);
        // Bearbeiter mitschreiben (16.12.2026, siehe ergaenzeAudit)
        await ergaenzeAudit(pool, 'datev_bookings', data, req.user && req.user.id);
        const roheSpalten = Object.keys(data);
        // Spaltennamen gegen das Schema pruefen - sie kommen aus dem
        // Request und wurden frueher roh ins SQL interpoliert.
        const columns = await pruefeSpalten(pool, 'datev_bookings', roheSpalten);
        const values = roheSpalten.map((k) => data[k]);
        const setClause = columns.map((col, i) => `${quoteIdent(col)} = $${i + 1}`).join(', ');
        values.push(req.params.id);

        const result = await pool.query(
            `UPDATE datev_bookings SET ${setClause} WHERE id = $${values.length} AND deleted_at IS NULL RETURNING *`,
            values
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Booking not found' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        antworteFehler(res, err, 'PUT datev/:id');
    }
});

// POST bulk workflow status update by IDs
router.post('/bulk-status', requireAuth, requirePermission('bewegungen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { bookingIds, status, userId } = req.body;
    const heute = new Date().toISOString().split('T')[0];

    if (!bookingIds || !Array.isArray(bookingIds) || bookingIds.length === 0) {
        return res.status(400).json({ error: 'bookingIds array required' });
    }

    try {
        let updateData = { workflow_status: status || 'neu' };

        if (status === 'kontrolliert') {
            updateData.kontrolled_at = heute;
            updateData.kontrolled_by = userId;
        } else if (status === 'bezahlt') {
            updateData.paid_at = heute;
            updateData.paid_by = userId;
        } else if (status === 'neu') {
            updateData.kontrolled_at = null;
            updateData.kontrolled_by = null;
            updateData.paid_at = null;
            updateData.paid_by = null;
        }
        await ergaenzeAudit(pool, 'datev_bookings', updateData, req.user && req.user.id);

        const placeholders = bookingIds.map((_, i) => `$${i + 1}`).join(',');
        const roheSpalten = Object.keys(updateData);
        // Spaltennamen gegen das Schema pruefen - sie kommen aus dem
        // Request und wurden frueher roh ins SQL interpoliert.
        const columns = await pruefeSpalten(pool, 'datev_bookings', roheSpalten);
        const setClause = columns.map(col => `${quoteIdent(col)} = $${bookingIds.length + columns.indexOf(col) + 1}`).join(', ');

        const values = [...bookingIds, ...Object.values(updateData)];

        const result = await pool.query(
            `UPDATE datev_bookings SET ${setClause} WHERE id IN (${placeholders}) AND deleted_at IS NULL RETURNING id`,
            values
        );

        res.json({ success: true, updated: result.rowCount });
    } catch (err) {
        antworteFehler(res, err, 'POST datev/bulk-status');
    }
});

// POST bulk workflow status update by partita_iva and dokument_nr
router.post('/bulk-status-by-dokument', requireAuth, requirePermission('bewegungen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { documents, status, userId } = req.body;
    const heute = new Date().toISOString().split('T')[0];

    // documents = [{ partitaIva: '...', dokumentNr: '...' }, ...]
    if (!documents || !Array.isArray(documents) || documents.length === 0) {
        return res.status(400).json({ error: 'documents array required' });
    }

    try {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            let totalUpdated = 0;

            for (const doc of documents) {
                const { partitaIva, dokumentNr } = doc;

                let updateFields = { workflow_status: status || 'neu' };

                if (status === 'kontrolliert') {
                    updateFields.kontrolled_at = heute;
                    updateFields.kontrolled_by = userId;
                } else if (status === 'bezahlt') {
                    updateFields.paid_at = heute;
                    updateFields.paid_by = userId;
                } else if (status === 'neu') {
                    updateFields.kontrolled_at = null;
                    updateFields.kontrolled_by = null;
                    updateFields.paid_at = null;
                    updateFields.paid_by = null;
                }
                await ergaenzeAudit(client, 'datev_bookings', updateFields, req.user && req.user.id);

                // Build WHERE clause for partita_iva (can be NULL or empty)
                let whereClause;
                let values;

                if (partitaIva && partitaIva.trim() !== '') {
                    whereClause = 'partita_iva = $1 AND dokument_nr = $2';
                    values = [partitaIva, dokumentNr];
                } else {
                    whereClause = '(partita_iva IS NULL OR partita_iva = \'\') AND dokument_nr = $1';
                    values = [dokumentNr];
                }

                const roheSpalten = Object.keys(updateFields);
                // Spaltennamen gegen das Schema pruefen - sie kommen aus dem
                // Request und wurden frueher roh ins SQL interpoliert.
                const columns = await pruefeSpalten(client, 'datev_bookings', roheSpalten);
                const setClause = columns.map((col, i) => `${quoteIdent(col)} = $${values.length + i + 1}`).join(', ');
                values.push(...Object.values(updateFields));

                const result = await client.query(
                    // deleted_at-Filter bewusst hier und nicht in whereClause:
                    // so steht er dort, wo das Statement gebaut wird, und ist
                    // beim Lesen nicht zu uebersehen.
                    `UPDATE datev_bookings SET ${setClause} WHERE ${whereClause} AND deleted_at IS NULL`,
                    values
                );
                totalUpdated += result.rowCount;
            }

            await client.query('COMMIT');
            res.json({ success: true, updated: totalUpdated });
        } catch (err) {
            await client.query('ROLLBACK');
            throw err;
        } finally {
            client.release();
        }
    } catch (err) {
        antworteFehler(res, err, 'POST datev/bulk-status-by-dokument');
    }
});

// POST bulk archive
router.post('/bulk-archive', requireAuth, requirePermission('bewegungen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { bookingIds, archived = true } = req.body;
    const archivedAt = archived ? new Date().toISOString() : null;

    if (!bookingIds || !Array.isArray(bookingIds) || bookingIds.length === 0) {
        return res.status(400).json({ error: 'bookingIds array required' });
    }

    try {
        const placeholders = bookingIds.map((_, i) => `$${i + 1}`).join(',');
        const result = await pool.query(
            `UPDATE datev_bookings SET archived = $${bookingIds.length + 1}, archived_at = $${bookingIds.length + 2} WHERE id IN (${placeholders}) AND deleted_at IS NULL RETURNING id`,
            [...bookingIds, archived, archivedAt]
        );

        res.json({ success: true, updated: result.rowCount });
    } catch (err) {
        antworteFehler(res, err, 'POST datev/bulk-archive');
    }
});

// POST bulk delete
router.post('/bulk-delete', requireAuth, requirePermission('bewegungen', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { bookingIds } = req.body;

    if (!bookingIds || !Array.isArray(bookingIds) || bookingIds.length === 0) {
        return res.status(400).json({ error: 'bookingIds array required' });
    }

    try {
        // Soft Delete statt DELETE - die Buchungen bleiben erhalten und sind
        // ueber deleted_at wiederherstellbar. Der Trigger trg_soft_delete
        // wuerde ein echtes DELETE ohnehin abfangen; hier wird es selbst
        // gesetzt, damit auch deleted_by gefuellt wird.
        const placeholders = bookingIds.map((_, i) => `$${i + 1}`).join(',');
        const result = await pool.query(
            `UPDATE datev_bookings
                SET deleted_at = now(), deleted_by = $${bookingIds.length + 1}
              WHERE id IN (${placeholders}) AND deleted_at IS NULL
          RETURNING id`,
            [...bookingIds, req.user?.id || null]
        );

        res.json({ success: true, deleted: result.rowCount });
    } catch (err) {
        antworteFehler(res, err, 'POST datev/bulk-delete');
    }
});

// DELETE booking
router.delete('/:id', requireAuth, requirePermission('bewegungen', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        // Soft Delete - siehe Kommentar bei bulk-delete
        const result = await pool.query(
            `UPDATE datev_bookings
                SET deleted_at = now(), deleted_by = $2
              WHERE id = $1 AND deleted_at IS NULL
          RETURNING *`,
            [req.params.id, req.user?.id || null]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Booking not found' });
        }
        res.json({ success: true, deleted: result.rows[0] });
    } catch (err) {
        antworteFehler(res, err, 'DELETE datev/:id');
    }
});

module.exports = router;

