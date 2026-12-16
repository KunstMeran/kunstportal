const express = require('express');
const router = express.Router();
const { requireAuth, requirePermission, nurZugewieseneRechnungen, rechnungZugewiesenSql,
        ZAHLUNGSARTEN, erlaubteZahlungsarten,
        projektZeileSichtbarSql } = require('../middleware/auth');
const { quoteIdent, pruefeSpalten, antworteFehler, ergaenzeAudit } = require('../middleware/spalten');

// =====================================================================
// Zahlungsart: wer darf eine Rechnung als bezahlt markieren?
// =====================================================================
//
// Die Erlaubnis steht pro Workspace (workspaces.zahlungsarten) und
// kommt ueber user_permissions in req.permissions. Admins duerfen alles
// und alle vier Arten.
//
// Geprueft wird hier im Backend, nicht nur im Frontend: eine
// Einschraenkung, die nur die Oberflaeche kennt, ist keine (siehe
// "nur zugewiesene Rechnungen", 26.10.2026).
//
// Regeln:
//   - zahlungsart ist einer der vier Schluessel oder null.
//   - Wer eine zahlungsart schreibt, braucht gerade diese Art erlaubt.
//   - Wer status/workflow_status auf 'bezahlt' setzt, braucht
//     mindestens eine erlaubte Art - und muss die Art mitschicken.
//   - Admins duerfen auch auf bezahlt setzen, ohne eine Art anzugeben;
//     dann bleibt sie leer.
//
// Bestehendes Verhalten (paid_at, paid_by) bleibt unberuehrt - das
// setzt weiterhin routes/datev.js.
// =====================================================================

/** Schreibt der Request eine Zahlungsart mit? */
const zahlungsartImRequest = (data) =>
    Object.prototype.hasOwnProperty.call(data || {}, 'zahlungsart');

/** Der geschriebene Wert, normalisiert: '' und null werden zu null. */
const gewuenschteZahlungsart = (data) => {
    const wert = data.zahlungsart;
    if (wert === null || wert === undefined || String(wert).trim() === '') return null;
    return String(wert).trim().toLowerCase();
};

/**
 * Prueft einen schreibenden Zugriff auf eine Rechnung.
 *
 * @param {object} req  Request, nach requirePermission
 * @param {object} data req.body
 * @returns {{status: number, error: string}|null} null = in Ordnung
 */
function pruefeZahlungsart(req, rohdaten) {
    // Ein leerer oder kaputter Body faellt spaeter bei pruefeSpalten mit
    // HTTP 400 auf; hier darf er nicht vorher einen Fehler werfen.
    const data = rohdaten && typeof rohdaten === 'object' ? rohdaten : {};
    const istAdmin = Boolean(req.permissions && req.permissions.is_admin);
    const erlaubt = erlaubteZahlungsarten(req);
    const art = zahlungsartImRequest(data) ? gewuenschteZahlungsart(data) : undefined;

    // Ungueltiger Schluessel: schlechte Anfrage, keine Rechtefrage.
    if (art !== undefined && art !== null && !ZAHLUNGSARTEN.includes(art)) {
        return {
            status: 400,
            error: `Unbekannte Zahlungsart "${data.zahlungsart}". Erlaubt sind: ${ZAHLUNGSARTEN.join(', ')}.`
        };
    }

    // Wird auf bezahlt gesetzt? status und workflow_status fuehren
    // beide diesen Wert.
    const aufBezahlt = data.status === 'bezahlt' || data.workflow_status === 'bezahlt';

    if (istAdmin) return null;

    if (art) {
        if (!erlaubt.includes(art)) {
            return {
                status: 403,
                error: `Die Zahlungsart "${art}" ist fuer dich nicht freigegeben.`
            };
        }
    }

    if (aufBezahlt) {
        if (erlaubt.length === 0) {
            return {
                status: 403,
                error: 'Du darfst Rechnungen nicht als bezahlt markieren. '
                    + 'Dafuer muss in deinem Workspace mindestens eine Zahlungsart freigegeben sein.'
            };
        }
        if (!art) {
            return {
                status: 403,
                error: 'Zum Markieren als bezahlt ist eine Zahlungsart notwendig. '
                    + `Erlaubt sind fuer dich: ${erlaubt.join(', ')}.`
            };
        }
    }

    return null;
}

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

        // Projekt-Sichtbarkeit: Rechnungen eines Projekts, das dieser
        // Benutzer nicht sehen darf, kommen nicht mit. Rechnungen ohne
        // Projekt bleiben sichtbar - dafuer ist die gesonderte
        // Einstellung "nur zugewiesene Rechnungen" da.
        //
        // Beruecksichtigt wird nur invoices.project_id. Die Zuordnung
        // ueber linked_booking_id/linked_datev_id (siehe
        // rechnungZugewiesenSql) bleibt aussen vor: sie laeuft ueber die
        // DATEV-Buchung und damit ueber die Kostenstelle als Text - das
        // waere eine zweite, teurere Bedingung auf jeder Zeile.
        const sicht = await projektZeileSichtbarSql(req, {
            spalte: 'project_id', ab: values.length + 1
        });
        if (sicht.sql) {
            conditions.push(sicht.sql);
            values.push(...sicht.werte);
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
        const sicht = await projektZeileSichtbarSql(req, { spalte: 'project_id', ab: 2 });
        const result = await pool.query(
            `SELECT * FROM invoices WHERE id = $1 AND deleted_at IS NULL${nurMitProjekt}`
            + (sicht.sql ? ` AND ${sicht.sql}` : ''),
            [req.params.id, ...sicht.werte]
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

    // Zahlungsart und "bezahlt" auch beim Anlegen pruefen - sonst waere
    // die Pruefung beim Aendern umgehbar.
    const verstoss = pruefeZahlungsart(req, data);
    if (verstoss) {
        return res.status(verstoss.status).json({ error: verstoss.error });
    }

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

    const verstoss = pruefeZahlungsart(req, data);
    if (verstoss) {
        return res.status(verstoss.status).json({ error: verstoss.error });
    }

    try {
        // Bearbeiter mitschreiben (16.12.2026, siehe ergaenzeAudit)
        await ergaenzeAudit(pool, 'invoices', data, req.user && req.user.id);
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
