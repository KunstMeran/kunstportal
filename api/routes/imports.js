// =====================================================================
// Importlaeufe - eroeffnen, abschliessen, zurueckdrehen
// =====================================================================
//
// Ein DATEV-Import besteht aus mehreren Requests: das Frontend schickt
// die Buchungen in Bloecken zu je 100 (public/js/excel-import-service.js),
// und bei einem Fehler im Block zusaetzlich einzeln. Damit das trotzdem
// EIN Lauf bleibt, wird er hier einmal eroeffnet; seine ID wird an jede
// Buchung geschrieben (datev_bookings.import_id).
//
// Zurueckdrehen heisst: alle Buchungen des Laufs bekommen deleted_at.
// Sie liegen danach im Papierkorb und sind von dort einzeln oder als
// Lauf wiederherstellbar. Es wird nichts geloescht.
//
// Siehe database/migrations/20261026b_import-laeufe.sql
// =====================================================================

const express = require('express');
const router = express.Router();
const { requireAuth, requirePermission } = require('../middleware/auth');
const { antworteFehler } = require('../middleware/spalten');

// ---------------------------------------------------------------------
// GET / - Uebersicht der Laeufe
// ---------------------------------------------------------------------
router.get('/', requireAuth, requirePermission('bewegungen', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const limit = Math.min(Number.parseInt(req.query.limit, 10) || 50, 200);

    // Gezaehlt wird mit count(b.id), nicht mit count(*): bei einem Lauf
    // ohne Buchungen wuerde count(*) wegen des LEFT JOIN 1 liefern statt
    // 0. Gegen PostgreSQL nachgestellt - ein leerer Lauf erschien als
    // "1 Buchung".
    try {
        const result = await pool.query(
            `SELECT i.id, i.quelle, i.datei, i.jahr, i.monat,
                    i.gestartet_at, i.abgeschlossen_at, i.anzahl,
                    i.rueckgaengig_at, i.notiz,
                    u.username  AS gestartet_von_name,
                    r.username  AS rueckgaengig_von_name,
                    count(b.id)                                        AS gesamt,
                    count(b.id) FILTER (WHERE b.deleted_at IS NULL)     AS aktiv,
                    count(b.id) FILTER (WHERE b.deleted_at IS NOT NULL) AS geloescht
               FROM imports i
          LEFT JOIN datev_bookings b ON b.import_id = i.id
          LEFT JOIN users u ON u.id = i.gestartet_von
          LEFT JOIN users r ON r.id = i.rueckgaengig_von
           GROUP BY i.id, u.username, r.username
           ORDER BY i.gestartet_at DESC
              LIMIT $1`,
            [limit]
        );
        res.json(result.rows);
    } catch (err) {
        antworteFehler(res, err, 'GET imports');
    }
});

// ---------------------------------------------------------------------
// POST / - Lauf eroeffnen
// ---------------------------------------------------------------------
router.post('/', requireAuth, requirePermission('bewegungen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { quelle = 'datev', datei = null, jahr = null, monat = null, notiz = null } = req.body || {};

    try {
        const result = await pool.query(
            `INSERT INTO imports (quelle, datei, jahr, monat, notiz, gestartet_von)
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING id, quelle, datei, jahr, monat, gestartet_at`,
            [
                String(quelle).slice(0, 50),
                datei ? String(datei).slice(0, 255) : null,
                Number.isFinite(Number.parseInt(jahr, 10)) ? Number.parseInt(jahr, 10) : null,
                Number.isFinite(Number.parseInt(monat, 10)) ? Number.parseInt(monat, 10) : null,
                notiz ? String(notiz).slice(0, 500) : null,
                req.user?.id || null
            ]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        antworteFehler(res, err, 'POST imports');
    }
});

// ---------------------------------------------------------------------
// POST /:id/abschliessen - Lauf als beendet markieren
// ---------------------------------------------------------------------
// Bleibt abgeschlossen_at leer, wurde der Import abgebrochen (Browser zu,
// Netz weg). Das ist in der Uebersicht sichtbar und bewusst kein Fehler -
// die bis dahin importierten Buchungen sind trotzdem dem Lauf zugeordnet
// und koennen zurueckgedreht werden.
router.post('/:id/abschliessen', requireAuth, requirePermission('bewegungen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const anzahl = Number.parseInt(req.body?.anzahl, 10);

    try {
        const result = await pool.query(
            `UPDATE imports
                SET abgeschlossen_at = now(),
                    anzahl = COALESCE($2, anzahl)
              WHERE id = $1
          RETURNING id, datei, anzahl, abgeschlossen_at`,
            [req.params.id, Number.isFinite(anzahl) ? anzahl : null]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Importlauf nicht gefunden' });
        }
        res.json({ success: true, lauf: result.rows[0] });
    } catch (err) {
        antworteFehler(res, err, 'POST imports/abschliessen');
    }
});

// ---------------------------------------------------------------------
// POST /:id/rueckgaengig - alle Buchungen des Laufs in den Papierkorb
// ---------------------------------------------------------------------
router.post('/:id/rueckgaengig', requireAuth, requirePermission('bewegungen', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const lauf = await client.query('SELECT id, datei FROM imports WHERE id = $1', [req.params.id]);
        if (lauf.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Importlauf nicht gefunden' });
        }

        const betroffen = await client.query(
            `UPDATE datev_bookings
                SET deleted_at = now(), deleted_by = $2
              WHERE import_id = $1 AND deleted_at IS NULL
          RETURNING id`,
            [req.params.id, req.user?.id || null]
        );

        await client.query(
            'UPDATE imports SET rueckgaengig_at = now(), rueckgaengig_von = $2 WHERE id = $1',
            [req.params.id, req.user?.id || null]
        );

        await client.query('COMMIT');

        console.log(`Importlauf ${req.params.id} (${lauf.rows[0].datei}) zurueckgedreht von `
                  + `${req.user?.email || 'unbekannt'}: ${betroffen.rowCount} Buchungen`);

        res.json({ success: true, zurueckgedreht: betroffen.rowCount });
    } catch (err) {
        await client.query('ROLLBACK');
        antworteFehler(res, err, 'POST imports/rueckgaengig');
    } finally {
        client.release();
    }
});

// ---------------------------------------------------------------------
// POST /:id/wiederherstellen - Zurueckdrehen rueckgaengig machen
// ---------------------------------------------------------------------
router.post('/:id/wiederherstellen', requireAuth, requirePermission('bewegungen', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const betroffen = await client.query(
            `UPDATE datev_bookings
                SET deleted_at = NULL, deleted_by = NULL
              WHERE import_id = $1 AND deleted_at IS NOT NULL
          RETURNING id`,
            [req.params.id]
        );

        await client.query(
            'UPDATE imports SET rueckgaengig_at = NULL, rueckgaengig_von = NULL WHERE id = $1',
            [req.params.id]
        );

        await client.query('COMMIT');
        res.json({ success: true, wiederhergestellt: betroffen.rowCount });
    } catch (err) {
        await client.query('ROLLBACK');

        // Eine Buchung des Laufs wurde nach dem Zurueckdrehen erneut
        // importiert - dann kollidiert sie mit dem Unique-Index. Der
        // ganze Lauf laesst sich dann nicht auf einmal zurueckholen.
        if (err.code === '23505') {
            return res.status(409).json({
                error: 'Der Lauf kann nicht komplett wiederhergestellt werden: '
                     + 'mindestens eine Buchung wurde inzwischen erneut importiert. '
                     + 'Einzelne Buchungen lassen sich ueber den Papierkorb zurueckholen.'
            });
        }
        antworteFehler(res, err, 'POST imports/wiederherstellen');
    } finally {
        client.release();
    }
});

module.exports = router;
