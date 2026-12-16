const express = require("express");
const router = express.Router();
const { requireAuth, requirePermission, projektZeileSichtbarSql } = require("../middleware/auth");
const { quoteIdent, pruefeSpalten, antworteFehler } = require("../middleware/spalten");

// ---------------------------------------------------------------------
// Wer darf fuer wen Zeit erfassen? (11.11.2026)
// ---------------------------------------------------------------------
// Gemeldet: Mitarbeiter konnten im Popup "Zeit erfassen" keinen
// Mitarbeiter auswaehlen. Die Liste kam aus /api/v1/users, und die
// haengt am Modul "konfiguration" - das haben normale Mitarbeiter nicht.
//
// Entscheidung (Sophie):
//   - Admins sehen alle Mitarbeiter und duerfen fuer jeden buchen.
//   - Alle anderen sehen nur sich selbst und duerfen nur eigene Zeiten
//     erfassen bzw. bearbeiten.
//   - Lieferanten-Eintraege (user_id NULL) darf jeder fuer jeden
//     Lieferanten erfassen.
//
// Die Auswahllisten kommen deshalb aus GET /zeiterfassung/auswahl, das
// nur das Recht "projekte lesen" braucht und nur Id + Name liefert.
const istAdmin = (req) => Boolean(req.permissions && req.permissions.is_admin);

// true, wenn der Benutzer fuer diese user_id buchen darf.
// null/leer = Lieferanten-Eintrag -> immer erlaubt.
function darfFuerBenutzerBuchen(req, userId) {
    if (istAdmin(req)) return true;
    if (userId === null || userId === undefined || userId === '') return true;
    return Boolean(req.user) && String(userId) === String(req.user.id);
}

const NUR_EIGENE_ZEITEN = 'Du kannst nur eigene Zeiten erfassen.';

// GET Auswahllisten fuer das Popup "Zeit erfassen"
// Muss vor "/:id" stehen, sonst wird "auswahl" als Id gelesen.
// =====================================================================
// Wiederkehrende Stunden - Vorlagen (16.12.2026, To-do E23)
//
// Eigene Vorlagen einer Person: Projekt, Stunden, Beschreibung,
// Wochentage. "Eintragen" legt fuer ein Datum die passenden Eintraege
// an und ueberspringt, was schon eingetragen ist. Immer nur die eigenen
// Vorlagen (req.user.id) - auch fuer Admins.
// Tabelle: database/migrations/20261216d_zeiterfassung-vorlagen.sql
// Diese Routen stehen vor GET /:id, sonst finge der "/vorlagen" ab.
// =====================================================================
const VORLAGE_SPALTEN = 'id, user_id, project_id, hours, description, wochentage, aktiv, created_at, updated_at';
const DATUM = /^\d{4}-\d{2}-\d{2}$/;

function vorlageAusBody(body = {}) {
    const fehler = (text) => { const e = new Error(text); e.status = 400; return e; };
    const stunden = Number(body.hours);
    if (!Number.isFinite(stunden) || stunden <= 0 || stunden > 24) throw fehler('Stunden muessen zwischen 0 und 24 liegen');
    const beschreibung = String(body.description || '').trim();
    if (!beschreibung) throw fehler('Beschreibung fehlt');
    if (beschreibung.length > 1000) throw fehler('Beschreibung ist zu lang');
    const tage = Array.isArray(body.wochentage) ? [...new Set(body.wochentage.map(Number))] : [];
    if (tage.length === 0 || tage.some((t) => !Number.isInteger(t) || t < 1 || t > 7)) {
        throw fehler('Wochentage: mindestens einer, 1 = Montag ... 7 = Sonntag');
    }
    return {
        project_id: body.project_id || null,
        hours: Math.round(stunden * 100) / 100,
        description: beschreibung,
        wochentage: tage.sort((a, b) => a - b)
    };
}

router.get("/vorlagen", requireAuth, requirePermission("projekte", "read"), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query(
            `SELECT ${VORLAGE_SPALTEN} FROM zeiterfassung_vorlagen
              WHERE user_id = $1 AND deleted_at IS NULL ORDER BY created_at`,
            [req.user.id]);
        res.json(result.rows);
    } catch (err) {
        antworteFehler(res, err, 'GET zeiterfassung/vorlagen');
    }
});

router.post("/vorlagen", requireAuth, requirePermission("projekte", "write"), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const v = vorlageAusBody(req.body);
        const result = await pool.query(
            `INSERT INTO zeiterfassung_vorlagen (user_id, project_id, hours, description, wochentage)
             VALUES ($1, $2, $3, $4, $5::smallint[]) RETURNING ${VORLAGE_SPALTEN}`,
            [req.user.id, v.project_id, v.hours, v.description, v.wochentage]);
        res.status(201).json(result.rows[0]);
    } catch (err) {
        antworteFehler(res, err, 'POST zeiterfassung/vorlagen');
    }
});

router.delete("/vorlagen/:id", requireAuth, requirePermission("projekte", "write"), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query(
            `UPDATE zeiterfassung_vorlagen SET deleted_at = now()
              WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL RETURNING id`,
            [req.params.id, req.user.id]);
        if (result.rows.length === 0) return res.status(404).json({ error: 'Vorlage nicht gefunden' });
        res.json({ success: true });
    } catch (err) {
        antworteFehler(res, err, 'DELETE zeiterfassung/vorlagen');
    }
});

// Fuer ein Datum eintragen: { datum: 'YYYY-MM-DD' }
router.post("/vorlagen/eintragen", requireAuth, requirePermission("projekte", "write"), async (req, res) => {
    const pool = req.app.locals.pool;
    const datum = String((req.body || {}).datum || '');
    if (!DATUM.test(datum)) return res.status(400).json({ error: 'Datum fehlt (JJJJ-MM-TT)' });
    try {
        const result = await pool.query(
            `INSERT INTO time_entries (project_id, user_id, date, hours, description, created_by)
             SELECT v.project_id, v.user_id, $2::date, v.hours, v.description, v.user_id
               FROM zeiterfassung_vorlagen v
              WHERE v.user_id = $1 AND v.deleted_at IS NULL AND v.aktiv
                AND EXTRACT(ISODOW FROM $2::date)::smallint = ANY (v.wochentage)
                AND NOT EXISTS (
                    SELECT 1 FROM time_entries t
                     WHERE t.user_id = v.user_id AND t.date = $2::date AND t.deleted_at IS NULL
                       AND t.project_id IS NOT DISTINCT FROM v.project_id
                       AND t.description IS NOT DISTINCT FROM v.description)
             RETURNING id`,
            [req.user.id, datum]);
        res.status(201).json({ eingetragen: result.rowCount });
    } catch (err) {
        antworteFehler(res, err, 'POST zeiterfassung/vorlagen/eintragen');
    }
});

router.get("/auswahl", requireAuth, requirePermission("projekte", "read"), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const admin = istAdmin(req);
        const mitarbeiter = await pool.query(
            `SELECT id, COALESCE(NULLIF(display_name, ''), NULLIF(username, ''), email) AS name
               FROM users` + (admin ? '' : ' WHERE id = $1') + `
              ORDER BY name ASC`,
            admin ? [] : [req.user.id]
        );
        const lieferanten = await pool.query(
            "SELECT partita_iva, fornitore_name FROM suppliers ORDER BY fornitore_name ASC"
        );
        res.json({
            nurEigene: !admin,
            mitarbeiter: mitarbeiter.rows,
            lieferanten: lieferanten.rows
        });
    } catch (err) {
        antworteFehler(res, err, 'GET zeiterfassung/auswahl');
    }
});

// GET all time entries
// Permission auf 'projekte' geändert, da Zeiterfassung Teil der Projektverwaltung ist
router.get("/", requireAuth, requirePermission("projekte", "read"), async (req, res) => {
    const pool = req.app.locals.pool;
    const { user_id, project_id, start_date, end_date, limit = 500, offset = 0 } = req.query;

    try {
        let query = "SELECT * FROM time_entries WHERE 1=1";
        const values = [];

        if (user_id) {
            values.push(user_id);
            query += ` AND user_id = $${values.length}`;
        }
        if (project_id) {
            values.push(project_id);
            query += ` AND project_id = $${values.length}`;
        }
        if (start_date) {
            values.push(start_date);
            query += ` AND date >= $${values.length}`;
        }
        if (end_date) {
            values.push(end_date);
            query += ` AND date <= $${values.length}`;
        }


        // Projekt-Sichtbarkeit: Zeiteintraege eines Projekts, das dieser
        // Benutzer nicht sehen darf, kommen nicht mit. Eintraege ohne
        // Projekt bleiben sichtbar.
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
        antworteFehler(res, err, 'GET zeiterfassung/');
    }
});

// GET time entry by ID
router.get("/:id", requireAuth, requirePermission("projekte", "read"), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const sicht = await projektZeileSichtbarSql(req, { spalte: 'project_id', ab: 2 });
        const result = await pool.query(
            "SELECT * FROM time_entries WHERE id = $1" + (sicht.sql ? ` AND ${sicht.sql}` : ''),
            [req.params.id, ...sicht.werte]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Time entry not found" });
        }
        res.json(result.rows[0]);
    } catch (err) {
        antworteFehler(res, err, 'GET zeiterfassung/:id');
    }
});

// GET aggregated hours by user/project
router.get("/stats/summary", requireAuth, requirePermission("projekte", "read"), async (req, res) => {
    const pool = req.app.locals.pool;
    const { year, month, project_id } = req.query;

    try {
        let query = `
            SELECT
                user_id,
                project_id,
                SUM(EXTRACT(EPOCH FROM (end_time - start_time)) / 3600) as total_hours,
                COUNT(*) as entry_count
            FROM time_entries
            WHERE 1=1
        `;
        const values = [];

        if (year) {
            values.push(parseInt(year));
            query += ` AND EXTRACT(YEAR FROM date) = $${values.length}`;
        }
        if (month) {
            values.push(parseInt(month));
            query += ` AND EXTRACT(MONTH FROM date) = $${values.length}`;
        }
        if (project_id) {
            values.push(project_id);
            query += ` AND project_id = $${values.length}`;
        }


        // Projekt-Sichtbarkeit: Zeiteintraege eines Projekts, das dieser
        // Benutzer nicht sehen darf, kommen nicht mit. Eintraege ohne
        // Projekt bleiben sichtbar.
        const sicht = await projektZeileSichtbarSql(req, {
            spalte: 'project_id', ab: values.length + 1
        });
        if (sicht.sql) {
            query += ` AND ${sicht.sql}`;
            values.push(...sicht.werte);
        }
        query += " GROUP BY user_id, project_id ORDER BY total_hours DESC";

        const result = await pool.query(query, values);
        res.json(result.rows);
    } catch (err) {
        antworteFehler(res, err, 'GET zeiterfassung/stats/summary');
    }
});

// POST create time entry
router.post("/", requireAuth, requirePermission("projekte", "write"), async (req, res) => {
    const pool = req.app.locals.pool;
    const data = req.body;

    if (!darfFuerBenutzerBuchen(req, data.user_id)) {
        return res.status(403).json({ error: NUR_EIGENE_ZEITEN });
    }

    try {
        const roheSpalten = Object.keys(data);
        // Spaltennamen gegen das Schema pruefen - sie kommen aus dem
        // Request und wurden frueher roh ins SQL interpoliert.
        const columns = await pruefeSpalten(pool, 'time_entries', roheSpalten);
        const values = roheSpalten.map((k) => data[k]);
        const placeholders = values.map((_, i) => `$${i + 1}`);

        const result = await pool.query(
            `INSERT INTO time_entries (${columns.map(quoteIdent).join(", ")}) VALUES (${placeholders.join(", ")}) RETURNING *`,
            values
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        antworteFehler(res, err, 'POST zeiterfassung/');
    }
});

// PUT update time entry
router.put("/:id", requireAuth, requirePermission("projekte", "write"), async (req, res) => {
    const pool = req.app.locals.pool;
    const data = req.body;

    // Neuer Wert: nur fuer sich selbst (oder Lieferant)
    if ('user_id' in data && !darfFuerBenutzerBuchen(req, data.user_id)) {
        return res.status(403).json({ error: NUR_EIGENE_ZEITEN });
    }

    try {
        // Bestehender Eintrag: Zeiten anderer Mitarbeiter darf nur ein
        // Admin aendern. Unbekannte Id faellt unten auf 404.
        if (!istAdmin(req)) {
            const bisher = await pool.query(
                "SELECT user_id FROM time_entries WHERE id = $1", [req.params.id]);
            if (bisher.rows.length > 0 && !darfFuerBenutzerBuchen(req, bisher.rows[0].user_id)) {
                return res.status(403).json({ error: NUR_EIGENE_ZEITEN });
            }
        }

        const roheSpalten = Object.keys(data);
        // Spaltennamen gegen das Schema pruefen - sie kommen aus dem
        // Request und wurden frueher roh ins SQL interpoliert.
        const columns = await pruefeSpalten(pool, 'time_entries', roheSpalten);
        const values = roheSpalten.map((k) => data[k]);
        const setClause = columns.map((col, i) => `${quoteIdent(col)} = $${i + 1}`).join(", ");
        values.push(req.params.id);

        const result = await pool.query(
            `UPDATE time_entries SET ${setClause} WHERE id = $${values.length} RETURNING *`,
            values
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Time entry not found" });
        }
        res.json(result.rows[0]);
    } catch (err) {
        antworteFehler(res, err, 'PUT zeiterfassung/:id');
    }
});

// DELETE time entry
router.delete("/:id", requireAuth, requirePermission("projekte", "delete"), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query("DELETE FROM time_entries WHERE id = $1 RETURNING *", [req.params.id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Time entry not found" });
        }
        res.json({ success: true, deleted: result.rows[0] });
    } catch (err) {
        antworteFehler(res, err, 'DELETE zeiterfassung/:id');
    }
});

module.exports = router;
module.exports.darfFuerBenutzerBuchen = darfFuerBenutzerBuchen;
module.exports.vorlageAusBody = vorlageAusBody;
