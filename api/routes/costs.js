const express = require('express');
const router = express.Router();
const { requireAuth, requirePermission, projektZeileSichtbarSql, projektSichtbar, darfIstKostenErfassen } = require('../middleware/auth');
const { quoteIdent, pruefeSpalten, antworteFehler, spaltenDerTabelle } = require('../middleware/spalten');
const { ordnePlZuordnung } = require('../middleware/pl-zuordnung');

// ---------------------------------------------------------------------
// Geplante Positionen kopieren (16.12.2026, To-do E21)
//
// Gemeinsam fuer "Projekt duplizieren" (routes/projects.js) und
// "ausgewaehlte geplante Positionen in ein anderes Projekt kopieren"
// (POST /costs/kopieren). Kopiert werden nur geplante Positionen
// (cost_type 'Provisorisch'), ohne Anhang, Angebotsnummer und
// Budget-Item - eine Kopie ist ein neuer Plan, keine Rechnung.
// Preventivi werden nicht mitkopiert.
// ---------------------------------------------------------------------
const GEPLANT = 'Provisorisch';
const NICHT_KOPIEREN = new Set([
    'id', 'project_id', 'created_at', 'created_by', 'updated_at', 'updated_by',
    'deleted_at', 'deleted_by', 'file_path', 'invoice_number', 'budget_item_id'
]);

// Seit 16.12.2026 nachmittags: ausgewaehlte Zeilen lassen sich auch als
// manuelle IST-Kosten kopieren ("dass man auch Zeilen in ein anderes
// Projekt kopieren kann"). DATEV-Buchungen kommen aus der Buchhaltung und
// gehoeren zu genau einem Projekt - dafuer gibt es "Verschieben".
const IST = 'IST';

// ---------------------------------------------------------------------
// Recht "IST-Kosten erfassen" (28.12.2026, Wunsch Adriana Ghimp)
//
// IST-Kosten von Hand erfasst nur, wer Admin ist oder in einem Workspace
// mit ist_kosten_erfassen steht (Barbara). Alle anderen mit Schreibrecht
// auf "projekte" erfassen geplante Positionen; an vorhandenen IST-Kosten
// duerfen sie nur noch zuordnen und notieren.
// ---------------------------------------------------------------------
const IST_ZUORDNUNG = new Set(['pl_category', 'pl_person', 'category', 'notiz']);

function keinIstRecht() {
    const err = new Error('IST-Kosten von Hand erfassen darf nur, wer das Recht „IST-Kosten erfassen“ hat.');
    err.status = 403;
    return err;
}

/**
 * @param {object} db - Pool
 * @param {object} req - nach requirePermission
 * @throws {Error} mit status 403
 */
async function pruefeIstRecht(db, req) {
    if (darfIstKostenErfassen(req)) return;
    const daten = req.body || {};

    if (!req.params.id) {
        // Alles, was nicht ausdruecklich geplant ist, zaehlt als IST
        if (daten.cost_type !== GEPLANT) throw keinIstRecht();
        return;
    }
    if (daten.cost_type !== undefined && daten.cost_type !== GEPLANT) throw keinIstRecht();
    if (Object.keys(daten).every((feld) => IST_ZUORDNUNG.has(feld))) return;
    const { rows } = await db.query(
        'SELECT cost_type FROM costs WHERE id = $1 AND deleted_at IS NULL', [req.params.id]);
    if (rows.length > 0 && rows[0].cost_type !== GEPLANT) throw keinIstRecht();
}

/**
 * @param {object} client - in einer laufenden Transaktion
 * @param {object} optionen
 * @param {string} [optionen.quellProjekt] - alle Positionen dieses Projekts
 * @param {string[]} [optionen.costIds] - oder genau diese
 * @param {string} optionen.zielProjekt
 * @param {string} optionen.userId
 * @param {string[]} [optionen.arten] - cost_type, Standard nur geplante
 * @returns {Promise<number>} Anzahl kopierter Positionen
 */
async function kopiereGeplanteKosten(client, { quellProjekt, costIds, zielProjekt, userId, arten = [GEPLANT] }) {
    const schema = await spaltenDerTabelle(client, 'costs');
    // Spalten kommen aus dem Schema, nicht aus dem Request
    const spalten = [...schema.map.values()]
        .filter((sp) => !NICHT_KOPIEREN.has(sp.toLowerCase()) && !schema.generiert.has(sp.toLowerCase()));
    const liste = spalten.map(quoteIdent).join(', ');

    const werte = [zielProjekt, userId, arten];
    let bedingung;
    if (quellProjekt) {
        werte.push(quellProjekt);
        bedingung = 'project_id = $4';
    } else {
        werte.push(costIds);
        bedingung = 'id = ANY($4::uuid[])';
    }

    const ergebnis = await client.query(
        `INSERT INTO costs (project_id, created_by, ${liste})
         SELECT $1, $2, ${liste} FROM costs
          WHERE ${bedingung} AND cost_type = ANY($3::text[]) AND deleted_at IS NULL
          ORDER BY created_at`,
        werte);
    return ergebnis.rowCount;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

// GET Summen je Projekt: geplant und von Hand erfasstes IST. Fuer
// Projektliste und Dashboard - dieselben Betraege wie auf der Projektseite
// (29.12.2026). DATEV-Rechnungen rechnet die Oberflaeche dazu.
router.get('/summen', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const sicht = await projektZeileSichtbarSql(req, { spalte: 'project_id', ab: 3 });
        const result = await pool.query(
            `SELECT project_id,
                    COALESCE(SUM(amount) FILTER (WHERE cost_type = $1), 0) AS geplant,
                    COALESCE(SUM(amount) FILTER (WHERE cost_type = $2), 0) AS ist
               FROM costs
              WHERE deleted_at IS NULL AND project_id IS NOT NULL${sicht.sql ? ` AND ${sicht.sql}` : ''}
              GROUP BY project_id`,
            [GEPLANT, IST, ...sicht.werte]);
        res.json(result.rows);
    } catch (err) {
        antworteFehler(res, err, 'GET costs/summen');
    }
});

// POST /kopieren - ausgewaehlte Zeilen (geplante und manuelle IST-Kosten)
// in ein anderes Projekt kopieren (E21). Body: { cost_ids: [uuid], ziel_project_id }
// Quelle und Ziel muessen fuer den Benutzer sichtbar sein.
router.post('/kopieren', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { cost_ids: costIds, ziel_project_id: ziel } = req.body || {};

    if (!Array.isArray(costIds) || costIds.length === 0 || costIds.length > 500
        || !costIds.every((id) => UUID.test(String(id)))) {
        return res.status(400).json({ error: 'cost_ids: Liste von Positionen fehlt oder ist ungueltig' });
    }
    if (!ziel || !UUID.test(String(ziel))) {
        return res.status(400).json({ error: 'Zielprojekt fehlt' });
    }

    const client = await pool.connect();
    try {
        if (!(await projektSichtbar(req, ziel))) {
            return res.status(404).json({ error: 'Projekt nicht gefunden' });
        }
        const quellen = await client.query(
            'SELECT DISTINCT project_id, cost_type FROM costs WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL', [costIds]);
        if (!darfIstKostenErfassen(req) && quellen.rows.some((zeile) => zeile.cost_type !== GEPLANT)) {
            throw keinIstRecht();
        }
        for (const zeile of quellen.rows) {
            if (zeile.project_id && !(await projektSichtbar(req, zeile.project_id))) {
                return res.status(404).json({ error: 'Position nicht gefunden' });
            }
        }

        await client.query('BEGIN');
        const anzahl = await kopiereGeplanteKosten(client, { costIds, zielProjekt: ziel, userId: req.user.id, arten: [GEPLANT, IST] });
        await client.query('COMMIT');
        res.status(201).json({ kopiert: anzahl });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        antworteFehler(res, err, 'POST costs/kopieren');
    } finally {
        client.release();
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
    const { project_id, budget_item_id, category, description, amount, cost_type, date, supplier, invoice_number, file_path } = req.body;
    const userId = req.user.id;

    try {
        await pruefeIstRecht(pool, req);
        // PL oder andere Person (22.12.2026) - nie beides
        const { pl_category = null, pl_person = null } = await ordnePlZuordnung(pool, 'costs',
            { pl_category: req.body.pl_category, pl_person: req.body.pl_person });
        const result = await pool.query(`
            INSERT INTO costs
            (project_id, budget_item_id, category, pl_category, pl_person, description, amount, cost_type, date, supplier, invoice_number, file_path, created_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
            RETURNING *
        `, [project_id, budget_item_id, category, pl_category, pl_person, description, amount, cost_type, date, supplier, invoice_number, file_path, userId]);

        console.log(`[costs] angelegt ${result.rows[0].id} · ${cost_type} · ${amount} € · Projekt ${project_id} · User ${userId}`);
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error(`[costs] POST fehlgeschlagen (User ${userId}):`, err.message, JSON.stringify({ project_id, cost_type, amount, date, category }));
        antworteFehler(res, err, 'POST costs/');
    }
});

// PUT update cost
router.put('/:id', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const data = req.body;
    const userId = req.user.id;

    try {
        await pruefeIstRecht(pool, req);
        // PL oder andere Person (22.12.2026) - nie beides
        await ordnePlZuordnung(pool, 'costs', data);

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
module.exports.kopiereGeplanteKosten = kopiereGeplanteKosten;
module.exports.pruefeIstRecht = pruefeIstRecht;
