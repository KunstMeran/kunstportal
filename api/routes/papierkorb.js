// =====================================================================
// Papierkorb - geloeschte Buchungen und Rechnungen ansehen und
// wiederherstellen
// =====================================================================
//
// Seit 26.10.2026 wird auf datev_bookings und invoices nichts mehr
// wirklich geloescht, sondern nur deleted_at gesetzt (Trigger
// trg_soft_delete, siehe
// database/migrations/20261026_soft-delete-datev-invoices.sql).
//
// Ohne diese Routen waere zum Wiederherstellen psql noetig. Hier gibt es
// beides ueber die Oberflaeche.
//
// Berechtigungen: bewusst dieselben wie fuer die jeweiligen Module -
// wer Buchungen sehen darf, sieht auch geloeschte Buchungen; wer sie
// loeschen darf, darf sie auch zurueckholen. Es gibt keine eigene
// Papierkorb-Berechtigung, die man zusaetzlich pflegen muesste.
// =====================================================================

const express = require('express');
const router = express.Router();
const { requireAuth, requirePermission } = require('../middleware/auth');

// Obergrenze, damit der Papierkorb bei einem versehentlichen Massen-
// loeschen nicht zehntausende Zeilen in den Browser schiebt.
const MAX_LIMIT = 500;

function parseLimit(roh) {
    const n = Number.parseInt(roh, 10);
    if (!Number.isFinite(n) || n <= 0) return 200;
    return Math.min(n, MAX_LIMIT);
}

/**
 * Einheitliche Fehlerantwort.
 * 23505 = unique_violation: tritt auf, wenn dieselbe Buchung nach dem
 * Loeschen erneut importiert wurde und jetzt aktiv existiert. Ein rohes
 * "duplicate key value violates unique constraint" waere fuer den
 * Benutzer unverstaendlich.
 */
function behandleFehler(res, err, kontext) {
    if (err.code === '23505') {
        return res.status(409).json({
            error: 'Kann nicht wiederhergestellt werden: ein identischer '
                 + 'Eintrag existiert bereits. Wahrscheinlich wurde er nach '
                 + 'dem Loeschen erneut importiert.'
        });
    }
    console.error(`${kontext} error:`, err);
    res.status(500).json({
        error: process.env.NODE_ENV === 'production'
            ? 'Interner Serverfehler'
            : err.message
    });
}

// ---------------------------------------------------------------------
// GET /datev - geloeschte DATEV-Buchungen
// ---------------------------------------------------------------------
router.get('/datev', requireAuth, requirePermission('bewegungen', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const limit = parseLimit(req.query.limit);

    try {
        const result = await pool.query(
            `SELECT b.id, b.fornitore_name, b.dokument_nr, b.datum, b.betrag,
                    b.konto_nr, b.beschreibung, b.projekt_id,
                    b.deleted_at, b.deleted_by,
                    u.username AS deleted_by_name
               FROM datev_bookings b
          LEFT JOIN users u ON u.id = b.deleted_by
              WHERE b.deleted_at IS NOT NULL
           ORDER BY b.deleted_at DESC
              LIMIT $1`,
            [limit]
        );
        res.json(result.rows);
    } catch (err) {
        behandleFehler(res, err, 'GET papierkorb/datev');
    }
});

// ---------------------------------------------------------------------
// GET /rechnungen - geloeschte Rechnungen
// ---------------------------------------------------------------------
router.get('/rechnungen', requireAuth, requirePermission('rechnungen', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const limit = parseLimit(req.query.limit);

    try {
        const result = await pool.query(
            `SELECT i.id, i.file_name, i.invoice_number, i.fornitore_name,
                    i.partita_iva, i.project_id,
                    i.deleted_at, i.deleted_by,
                    u.username AS deleted_by_name
               FROM invoices i
          LEFT JOIN users u ON u.id = i.deleted_by
              WHERE i.deleted_at IS NOT NULL
           ORDER BY i.deleted_at DESC
              LIMIT $1`,
            [limit]
        );
        res.json(result.rows);
    } catch (err) {
        behandleFehler(res, err, 'GET papierkorb/rechnungen');
    }
});

// ---------------------------------------------------------------------
// POST /datev/:id/wiederherstellen
// ---------------------------------------------------------------------
router.post('/datev/:id/wiederherstellen', requireAuth, requirePermission('bewegungen', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;

    try {
        const result = await pool.query(
            `UPDATE datev_bookings
                SET deleted_at = NULL, deleted_by = NULL
              WHERE id = $1 AND deleted_at IS NOT NULL
          RETURNING id, fornitore_name, dokument_nr, datum, betrag`,
            [req.params.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Buchung nicht im Papierkorb gefunden' });
        }

        console.log(`Buchung ${req.params.id} wiederhergestellt von ${req.user?.email || 'unbekannt'}`);
        res.json({ success: true, wiederhergestellt: result.rows[0] });
    } catch (err) {
        behandleFehler(res, err, 'POST papierkorb/datev/wiederherstellen');
    }
});

// ---------------------------------------------------------------------
// POST /rechnungen/:id/wiederherstellen
// ---------------------------------------------------------------------
router.post('/rechnungen/:id/wiederherstellen', requireAuth, requirePermission('rechnungen', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;

    try {
        const result = await pool.query(
            `UPDATE invoices
                SET deleted_at = NULL, deleted_by = NULL
              WHERE id = $1 AND deleted_at IS NOT NULL
          RETURNING id, file_name, invoice_number, fornitore_name`,
            [req.params.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Rechnung nicht im Papierkorb gefunden' });
        }

        console.log(`Rechnung ${req.params.id} wiederhergestellt von ${req.user?.email || 'unbekannt'}`);
        res.json({ success: true, wiederhergestellt: result.rows[0] });
    } catch (err) {
        behandleFehler(res, err, 'POST papierkorb/rechnungen/wiederherstellen');
    }
});

// ---------------------------------------------------------------------
// Shop-Listen (seit 27.10.2026)
// ---------------------------------------------------------------------
//
// Kommission und Besitz sind der Nachbau zweier Excel-Listen mit 346
// bzw. 162 Zeilen, an denen mehrere Leute arbeiten. Bis heute war ein
// Loeschen dort endgueltig - samt Fotos, deren Dateien gleich mit
// verworfen wurden. Jetzt setzt die Route deleted_at; die Fotos bleiben
// unangetastet und sind nach dem Wiederherstellen wieder da.
//
// Berechtigung: 'einnahmen', wie der uebrige Shop.

const LISTEN = {
    kommission: {
        tabelle: 'shop_kommission',
        // Spalten, an denen man die Zeile wiedererkennt - nicht alle 30.
        felder: 'e.objekt, e.kuenstler, e.beschreibung, e.blatt, e.lief_stk, e.verkauf_stk',
        name: 'objekt'
    },
    besitz: {
        tabelle: 'shop_besitz',
        felder: 'e.objekt, e.hersteller, e.beschreibung, e.standort, e.stueckzahl, e.verkauf',
        name: 'objekt'
    },
    // Die Buecher-Listen heissen ihre Zeile "titel" statt "objekt". Damit
    // die Papierkorb-Ansicht eine Spalte weniger kennen muss, kommt der
    // Titel zusaetzlich als "objekt" mit.
    buecher_kommission: {
        tabelle: 'shop_buecher_kommission',
        felder: 'e.titel AS objekt, e.titel, e.autor, e.verlag, e.blatt, e.lief_stk, e.verkauf_stk',
        name: 'titel'
    },
    buecher_besitz: {
        tabelle: 'shop_buecher_besitz',
        felder: 'e.titel AS objekt, e.titel, e.autor, e.verlag, e.gruppe_zu, e.lief_stk, e.verkauf_stk',
        name: 'titel'
    }
};

// GET /shop-listen?liste=kommission|besitz|buecher_kommission|buecher_besitz
//     (ohne Angabe: alle vier)
router.get('/shop-listen', requireAuth, requirePermission('einnahmen', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const limit = parseLimit(req.query.limit);
    const gewuenscht = req.query.liste;

    if (gewuenscht && !LISTEN[gewuenscht]) {
        return res.status(400).json({ error: 'Unbekannte Liste' });
    }

    try {
        const namen = gewuenscht ? [gewuenscht] : Object.keys(LISTEN);
        const zeilen = [];

        for (const name of namen) {
            const { tabelle, felder } = LISTEN[name];
            const result = await pool.query(
                `SELECT '${name}' AS liste, e.id, ${felder},
                        e.deleted_at, e.deleted_by,
                        u.username AS deleted_by_name,
                        (SELECT COUNT(*) FROM shop_fotos f
                          WHERE f.liste = '${name}' AND f.eintrag_id = e.id) AS fotos
                   FROM ${tabelle} e
              LEFT JOIN users u ON u.id = e.deleted_by
                  WHERE e.deleted_at IS NOT NULL
               ORDER BY e.deleted_at DESC
                  LIMIT $1`,
                [limit]
            );
            zeilen.push(...result.rows);
        }

        zeilen.sort((a, b) => new Date(b.deleted_at) - new Date(a.deleted_at));
        res.json(zeilen.slice(0, limit));
    } catch (err) {
        behandleFehler(res, err, 'GET papierkorb/shop-listen');
    }
});

// POST /shop-listen/:liste/:id/wiederherstellen
router.post('/shop-listen/:liste/:id/wiederherstellen', requireAuth, requirePermission('einnahmen', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;
    const eintrag = LISTEN[req.params.liste];

    if (!eintrag) {
        return res.status(400).json({ error: 'Unbekannte Liste' });
    }

    try {
        const result = await pool.query(
            `UPDATE ${eintrag.tabelle}
                SET deleted_at = NULL, deleted_by = NULL
              WHERE id = $1 AND deleted_at IS NOT NULL
          RETURNING id, ${eintrag.name} AS objekt`,
            [req.params.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Eintrag nicht im Papierkorb gefunden' });
        }

        console.log(`Shop-Eintrag ${req.params.liste}/${req.params.id} wiederhergestellt von ${req.user?.email || 'unbekannt'}`);
        res.json({ success: true, wiederhergestellt: result.rows[0] });
    } catch (err) {
        behandleFehler(res, err, 'POST papierkorb/shop-listen/wiederherstellen');
    }
});

module.exports = router;
