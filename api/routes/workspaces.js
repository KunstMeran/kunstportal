const express = require("express");
const router = express.Router();
const { requireAuth, requirePermission, normalisiereZahlungsarten } = require("../middleware/auth");
const { quoteIdent, pruefeSpalten, antworteFehler } = require("../middleware/spalten");

// =====================================================================
// Zahlungsarten eines Workspace
// =====================================================================
//
// workspaces.zahlungsarten haelt die erlaubten Zahlungsarten
// (Teilmenge von ueberweisung, kreditkarte, bar, sepa; leer = niemand
// aus diesem Workspace darf Rechnungen als bezahlt markieren).
//
// Beim Lesen wird die Spalte immer als Array ausgeliefert - auch wenn
// in der Datenbank NULL steht (Workspaces von vor der Migration, die
// noch nicht eingespielt ist). Beim Schreiben werden nur die vier
// bekannten Schluessel durchgelassen, Unbekanntes wird verworfen: der
// CHECK in der Datenbank wuerde sonst mit HTTP 500 abbrechen.
// =====================================================================

/** Antwortzeile: zahlungsarten immer als Array von Schluesseln. */
const mitZahlungsarten = (zeile) => (zeile
    ? { ...zeile, zahlungsarten: normalisiereZahlungsarten(zeile.zahlungsarten) }
    : zeile);

/** Request-Daten: zahlungsarten auf die gueltigen Schluessel begrenzen. */
const saubereDaten = (data) => (
    Object.prototype.hasOwnProperty.call(data || {}, "zahlungsarten")
        ? { ...data, zahlungsarten: normalisiereZahlungsarten(data.zahlungsarten) }
        : data
);

// GET all workspaces
router.get("/", requireAuth, requirePermission("konfiguration", "read"), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query("SELECT * FROM workspaces ORDER BY name");
        res.json(result.rows.map(mitZahlungsarten));
    } catch (err) {
        antworteFehler(res, err, 'GET workspaces/');
    }
});

// GET workspace by ID
router.get("/:id", requireAuth, requirePermission("konfiguration", "read"), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query("SELECT * FROM workspaces WHERE id = $1", [req.params.id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Workspace not found" });
        }
        res.json(mitZahlungsarten(result.rows[0]));
    } catch (err) {
        antworteFehler(res, err, 'GET workspaces/:id');
    }
});

// POST create workspace
router.post("/", requireAuth, requirePermission("konfiguration", "write"), async (req, res) => {
    const pool = req.app.locals.pool;
    const data = saubereDaten(req.body);
    try {
        const roheSpalten = Object.keys(data);
        // Spaltennamen gegen das Schema pruefen - sie kommen aus dem
        // Request und wurden frueher roh ins SQL interpoliert.
        const columns = await pruefeSpalten(pool, 'workspaces', roheSpalten);
        const values = roheSpalten.map((k) => data[k]);
        const placeholders = values.map((_, i) => `$${i + 1}`);

        const result = await pool.query(
            `INSERT INTO workspaces (${columns.map(quoteIdent).join(", ")}) VALUES (${placeholders.join(", ")}) RETURNING *`,
            values
        );
        res.status(201).json(mitZahlungsarten(result.rows[0]));
    } catch (err) {
        antworteFehler(res, err, 'POST workspaces/');
    }
});

// PUT update workspace
router.put("/:id", requireAuth, requirePermission("konfiguration", "write"), async (req, res) => {
    const pool = req.app.locals.pool;
    const data = saubereDaten(req.body);
    try {
        const roheSpalten = Object.keys(data);
        // Spaltennamen gegen das Schema pruefen - sie kommen aus dem
        // Request und wurden frueher roh ins SQL interpoliert.
        const columns = await pruefeSpalten(pool, 'workspaces', roheSpalten);
        const values = roheSpalten.map((k) => data[k]);
        const setClause = columns.map((col, i) => `${quoteIdent(col)} = $${i + 1}`).join(", ");
        values.push(req.params.id);

        const result = await pool.query(
            `UPDATE workspaces SET ${setClause} WHERE id = $${values.length} RETURNING *`,
            values
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Workspace not found" });
        }
        res.json(mitZahlungsarten(result.rows[0]));
    } catch (err) {
        antworteFehler(res, err, 'PUT workspaces/:id');
    }
});

// GET user_workspaces
router.get("/:id/users", requireAuth, requirePermission("konfiguration", "read"), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query(`
            SELECT uw.*, u.name, u.email
            FROM user_workspaces uw
            JOIN users u ON uw.user_id = u.id
            WHERE uw.workspace_id = $1
        `, [req.params.id]);
        res.json(result.rows);
    } catch (err) {
        antworteFehler(res, err, 'GET workspaces/:id/users');
    }
});

// POST assign user to workspace
router.post("/:id/users", requireAuth, requirePermission("konfiguration", "write"), async (req, res) => {
    const pool = req.app.locals.pool;
    const { user_id } = req.body;
    try {
        const result = await pool.query(
            "INSERT INTO user_workspaces (user_id, workspace_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING *",
            [user_id, req.params.id]
        );
        res.status(201).json(result.rows[0] || { message: "User already assigned" });
    } catch (err) {
        antworteFehler(res, err, 'POST workspaces/:id/users');
    }
});

// DELETE remove user from workspace
router.delete("/:id/users/:userId", requireAuth, requirePermission("konfiguration", "delete"), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query(
            "DELETE FROM user_workspaces WHERE workspace_id = $1 AND user_id = $2 RETURNING *",
            [req.params.id, req.params.userId]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Assignment not found" });
        }
        res.json({ success: true });
    } catch (err) {
        antworteFehler(res, err, 'DELETE workspaces/:id/users/:userId');
    }
});

// GET user permissions (view)
router.get("/permissions/:userId", requireAuth, requirePermission("konfiguration", "read"), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query("SELECT * FROM user_permissions WHERE user_id = $1", [req.params.userId]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: "User permissions not found" });
        }
        res.json(mitZahlungsarten(result.rows[0]));
    } catch (err) {
        antworteFehler(res, err, 'GET workspaces/permissions/:userId');
    }
});

module.exports = router;
