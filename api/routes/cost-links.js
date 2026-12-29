const express = require('express');
const router = express.Router();
const { requireAuth, requirePermission, requireProjektSichtbar, projektZeileSichtbarSql } = require('../middleware/auth');
const { antworteFehler } = require('../middleware/spalten');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
            // betrag_effektiv: die Handkorrektur, sonst der Wert aus
            // DATEV (20261026h_betrag-korrigiert.sql) - derselbe Betrag
            // wie in der Bewegungstabelle des Projekts. Gegen ihn wird
            // der offene Rest einer Verknuepfung gerechnet.
            istResult = await pool.query(`
                SELECT id, projekt_id, COALESCE(betrag_effektiv, betrag) AS betrag,
                       beschreibung, datum, fornitore_name, konto_nr, dokument_nr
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
//
// Nur Verknuepfungen, deren beide Seiten es noch gibt. costs und
// datev_bookings werden weich geloescht, die Zeile in cost_links bleibt
// stehen: bis zum 29.12.2026 galt eine Rechnung deshalb weiter als
// verknuepft, nachdem ihre Budgetposition geloescht war (gemeldet von
// Adriana Ghimp). Dieselbe Regel gilt in pruefeBetraege().
router.get('/links/:projectId', requireAuth, requirePermission('projekte', 'read'), requireProjektSichtbar('projectId'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { projectId } = req.params;

    try {
        const result = await pool.query(`
            SELECT cl.*,
                   c.description as planned_description, c.amount as planned_amount,
                   db.beschreibung as datev_text,
                   COALESCE(db.betrag_effektiv, db.betrag) as datev_amount,
                   db.datum as datev_date, db.fornitore_name as datev_lieferant,
                   ac.description as actual_description, ac.amount as actual_amount
            FROM cost_links cl
            LEFT JOIN costs c ON cl.planned_cost_id = c.id
            LEFT JOIN datev_bookings db ON cl.datev_booking_id = db.id AND db.deleted_at IS NULL
            LEFT JOIN costs ac ON cl.actual_cost_id = ac.id AND ac.deleted_at IS NULL
            WHERE c.project_id = $1
              AND c.deleted_at IS NULL
              AND (db.id IS NOT NULL OR ac.id IS NOT NULL)
            ORDER BY cl.created_at DESC
        `, [projectId]);

        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching cost links:', err);
        res.status(500).json({ error: err.message });
    }
});

// ---------------------------------------------------------------------
// Betraege einer Verknuepfung
// ---------------------------------------------------------------------
// cost_links.amount ist der Teil der IST-Position, der einer geplanten
// Position zugeordnet wird. Bis zum 18.11.2026 schrieb die Oberflaeche
// dort immer den ganzen Betrag der Rechnung hinein. Gewuenscht: "davon
// nur einen Teil hinzufuegen, dann soll der Rest, der offen ist, noch
// als offen erscheinen".
//
// Damit ist die Summe der Verknuepfungen einer IST-Position begrenzt:
// sie darf den Betrag der Position nicht uebersteigen. Geprueft wird
// hier und nicht nur in der Oberflaeche - zwei Leute koennen
// gleichzeitig verknuepfen, und eine Oberflaeche aus dem Browser-Cache
// schickt noch den ganzen Betrag.

// Rundungsgrenze fuer Betragsvergleiche: ein halber Cent
const CENT = 0.005;

/** Fehler, der dem Aufrufer als HTTP 400 gemeldet wird. */
function eingabeFehler(text) {
    const fehler = new Error(text);
    fehler.status = 400;
    return fehler;
}

/**
 * Wie viel einer IST-Position ist noch nicht verknuepft?
 *
 * Gerechnet wird mit dem Vorzeichen der Position: eine Gutschrift
 * (negativ) hat einen negativen Rest. Eine Verknuepfung ohne Betrag
 * (aeltere Zeilen) gilt als Verknuepfung ueber den ganzen Betrag.
 *
 * @param {number} betrag Betrag der IST-Position
 * @param {Array<number|null>} verknuepft Betraege der bestehenden Verknuepfungen
 * @returns {number} offener Rest mit dem Vorzeichen von betrag, nie darueber hinaus
 */
function offenerRest(betrag, verknuepft) {
    const gesamt = Number(betrag) || 0;
    const vorzeichen = gesamt < 0 ? -1 : 1;
    const summe = (verknuepft || []).reduce(
        (s, wert) => s + (wert === null || wert === undefined ? gesamt : Number(wert) || 0), 0);
    const rest = vorzeichen * (gesamt - summe);
    return rest > CENT ? vorzeichen * rest : 0;
}

/**
 * Prueft die neuen Verknuepfungen einer Anfrage gegen den offenen Rest
 * ihrer IST-Positionen. Sperrt die betroffenen Zeilen (FOR UPDATE),
 * damit zwei gleichzeitige Anfragen nicht denselben Rest vergeben.
 *
 * @throws {Error} mit status 400, wenn ein Betrag fehlt, das falsche
 *         Vorzeichen hat oder den offenen Rest uebersteigt
 */
async function pruefeBetraege(client, links) {
    const jeIst = new Map();
    for (const link of links) {
        const { datev_booking_id, actual_cost_id } = link;

        // Genau eine IST-Seite: DATEV-Buchung oder manuelle IST-Kosten
        const hatDatev = datev_booking_id != null;
        const hatManuell = actual_cost_id != null;
        if (hatDatev === hatManuell) {
            throw eingabeFehler('Exactly one of datev_booking_id or actual_cost_id must be set');
        }
        if (link.planned_cost_id == null) {
            throw eingabeFehler('Geplante Position fehlt');
        }
        const betrag = Number(link.amount);
        if (link.amount === null || link.amount === undefined || link.amount === ''
            || !Number.isFinite(betrag) || Math.abs(betrag) < CENT) {
            throw eingabeFehler('Betrag der Verknuepfung fehlt oder ist 0');
        }

        const schluessel = hatDatev ? `datev:${datev_booking_id}` : `kosten:${actual_cost_id}`;
        if (!jeIst.has(schluessel)) {
            jeIst.set(schluessel, { datev: hatDatev, id: hatDatev ? datev_booking_id : actual_cost_id, neu: [] });
        }
        jeIst.get(schluessel).neu.push(betrag);
    }

    for (const ist of jeIst.values()) {
        const position = await client.query(ist.datev
            ? 'SELECT COALESCE(betrag_effektiv, betrag, 0) AS betrag FROM datev_bookings WHERE id = $1 AND deleted_at IS NULL FOR UPDATE'
            : 'SELECT amount AS betrag FROM costs WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
        [ist.id]);
        if (position.rows.length === 0) {
            throw eingabeFehler('IST-Position nicht gefunden');
        }
        const betrag = Number(position.rows[0].betrag) || 0;

        const bisher = await client.query(
            `SELECT cl.amount FROM cost_links cl
               JOIN costs c ON c.id = cl.planned_cost_id AND c.deleted_at IS NULL
              WHERE cl.${ist.datev ? 'datev_booking_id' : 'actual_cost_id'} = $1`,
            [ist.id]);
        const rest = offenerRest(betrag, bisher.rows.map((z) => z.amount));

        const vorzeichen = betrag < 0 ? -1 : 1;
        if (ist.neu.some((wert) => vorzeichen * wert < 0)) {
            throw eingabeFehler(betrag < 0
                ? 'Eine Gutschrift wird mit einem negativen Betrag verknuepft'
                : 'Der Betrag der Verknuepfung muss groesser als 0 sein');
        }
        const neu = ist.neu.reduce((s, wert) => s + wert, 0);
        if (vorzeichen * neu > vorzeichen * rest + CENT) {
            throw eingabeFehler('Der Betrag uebersteigt den offenen Rest der IST-Position');
        }
    }
}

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

        // Erst alles pruefen, dann schreiben - bei einem Fehler wird
        // keine der Verknuepfungen angelegt
        await pruefeBetraege(client, links);

        const createdLinks = [];
        for (const link of links) {
            const { planned_cost_id, datev_booking_id, actual_cost_id, amount, notes } = link;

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
        // Eingabefehler (status 400) sind kein Serverfehler und gehoeren
        // nicht ins Fehlerprotokoll
        if (err.status !== 400) console.error('Error creating cost links:', err);
        res.status(err.status || 500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// DELETE single link. Schreibrecht genuegt wie beim Verknuepfen
// (29.12.2026, vorher Loeschrecht auf Projekte) - dafuer muss das Projekt
// der Position fuer den Benutzer sichtbar sein.
router.delete('/:id', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;

    try {
        if (!UUID.test(String(req.params.id))) {
            return res.status(404).json({ error: 'Link not found' });
        }
        const sicht = await projektZeileSichtbarSql(req, { spalte: 'c.project_id', ab: 2 });
        const result = await pool.query(
            `DELETE FROM cost_links cl USING costs c
              WHERE cl.id = $1 AND c.id = cl.planned_cost_id${sicht.sql ? ` AND ${sicht.sql}` : ''}
              RETURNING cl.*`,
            [req.params.id, ...sicht.werte]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Link not found' });
        }

        res.json({ success: true, deleted: result.rows[0] });
    } catch (err) {
        antworteFehler(res, err, 'DELETE cost-links/:id');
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

// Fuer die Tests
router.offenerRest = offenerRest;
router.pruefeBetraege = pruefeBetraege;

module.exports = router;
