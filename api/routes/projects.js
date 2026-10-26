// =====================================================================
// Projekte
// =====================================================================
//
// Im Kern der generische CRUD-Router. Zusaetzlich:
//
//  - GET /:id/budget-historie   Protokoll der Budget-Aenderungen
//  - ein Haken vor dem UPDATE, der die Begruendung einer
//    Budget-Aenderung als Transaktionsvariable setzt
//
// Protokolliert wird von einem Trigger auf projects (Migration
// 20261026f_budget-historie.sql), nicht von dieser Datei. Das Budget
// wird an mehreren Stellen geschrieben; ein Trigger erfasst alle davon,
// eine Protokollierung in der API haette genau die Luecken, die man
// spaeter sucht. Diese Datei liefert dem Trigger nur den Grund.
// =====================================================================

const express = require('express');
const { createCrudRouter } = require('../middleware/crud');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { antworteFehler } = require('../middleware/spalten');

const router = express.Router();

// Laenge der Begruendung begrenzen - das Feld landet unveraendert im
// Protokoll und wird dort angezeigt.
const GRUND_MAX = 1000;

// ---------------------------------------------------------------------
// GET /:id/budget-historie
// ---------------------------------------------------------------------
// Muss vor dem CRUD-Router stehen: der hat ein GET /:id, das sonst
// zuerst greifen wuerde.
router.get('/:id/budget-historie', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const grenze = Math.min(Number.parseInt(req.query.limit, 10) || 100, 500);

    try {
        const result = await pool.query(
            `SELECT c.id, c.feld, c.alt_betrag, c.neu_betrag, c.grund,
                    c.changed_by, c.changed_at,
                    u.display_name, u.username
               FROM project_budget_changes c
               LEFT JOIN users u ON u.id = c.changed_by
              WHERE c.project_id = $1
              ORDER BY c.changed_at DESC
              LIMIT $2`,
            [req.params.id, grenze]
        );

        res.json(result.rows.map((zeile) => ({
            id: zeile.id,
            feld: zeile.feld,
            altBetrag: zeile.alt_betrag === null ? null : parseFloat(zeile.alt_betrag),
            neuBetrag: zeile.neu_betrag === null ? null : parseFloat(zeile.neu_betrag),
            grund: zeile.grund,
            // display_name kommt aus dem Entra-Token, username ist der
            // Notbehelf aus der E-Mail-Adresse.
            benutzer: zeile.display_name || zeile.username || null,
            geaendertAm: zeile.changed_at
        })));
    } catch (err) {
        antworteFehler(res, err, 'GET projects/:id/budget-historie');
    }
});

// ---------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------
router.use(createCrudRouter('projects', {
    module: 'projekte',
    searchColumns: ['name', 'beschreibung'],
    orderBy: 'created_at DESC',

    /**
     * Laeuft in derselben Transaktion wie das UPDATE.
     *
     * budget_grund ist keine Spalte von projects, sondern die
     * Begruendung fuer eine Budget-Aenderung. Sie wird als
     * transaktionslokale Variable gesetzt; der Trigger
     * fn_log_budget_aenderung liest sie und schreibt sie ins Protokoll.
     *
     * Das Feld muss aus dem Body entfernt werden, sonst wuerde die
     * Spaltenpruefung es mit 400 ablehnen.
     */
    async vorUpdate(client, req) {
        const body = req.body || {};
        if (!Object.prototype.hasOwnProperty.call(body, 'budget_grund')) return;

        const grund = String(body.budget_grund || '').trim().slice(0, GRUND_MAX);
        delete body.budget_grund;

        if (grund) {
            // set_config mit is_local = true: gilt nur bis zum COMMIT
            // und kann nicht in die naechste Anfrage auf derselben
            // Verbindung durchschlagen.
            await client.query("SELECT set_config('app.budget_grund', $1, true)", [grund]);
        }
    }
}));

module.exports = router;
