// =====================================================================
// Budgetpositionen eines Projekts (16.12.2026, To-dos A2/A3)
// =====================================================================
//
// Meeting "Controlling Update" 16.12.2026: Das Budget soll nicht mehr
// als Text in der Beschreibung stehen, sondern als Positionen - je
// Kostenstelle ein Betrag und ein PL. Die Summen pro PL entstehen
// daraus automatisch.
//
//   GET /api/v1/budget-positionen/project/:projectId
//       Positionen des Projekts (ohne geloeschte), nach Reihenfolge.
//
//   PUT /api/v1/budget-positionen/project/:projectId
//       { positionen: [{ kostentyp_id, pl_category, betrag, notiz }], grund }
//       Ersetzt alle Positionen des Projekts (die bisherigen werden weich
//       geloescht) und setzt projects.budget_pl1..3 auf die Summen je PL
//       und projects.budget auf die Gesamtsumme. Nur mit Recht
//       "Projektbudget aendern" (A1). Eine leere Liste entfernt alle
//       Positionen; das Budget bleibt dann so, wie es zuletzt war.
//
// Tabelle: database/migrations/20261216b_budget-positionen.sql
// =====================================================================

const express = require('express');
const router = express.Router();
const {
    requireAuth,
    requirePermission,
    requireProjektSichtbar,
    darfProjektbudgetAendern
} = require('../middleware/auth');
const { antworteFehler } = require('../middleware/spalten');

const PL_WERTE = ['PL1', 'PL2', 'PL3'];
const MAX_POSITIONEN = 200;
const NOTIZ_MAX = 500;
const GRUND_MAX = 1000;
const STANDARD_GRUND = 'Budgetpositionen geändert';

const SPALTEN = `id, project_id, kostentyp_id, pl_category, betrag, notiz, sortierung,
    created_at, updated_at, created_by, updated_by`;

/** Fehler, der dem Aufrufer mit diesem Status gemeldet wird. */
function meldung(status, text) {
    const fehler = new Error(text);
    fehler.status = status;
    return fehler;
}

/**
 * Prueft und normalisiert die Positionen aus dem Request.
 * @returns {Array<{kostentyp_id, pl_category, betrag, notiz, sortierung}>}
 * @throws 400 bei ungueltigen Eingaben
 */
function pruefePositionen(roh) {
    if (!Array.isArray(roh)) throw meldung(400, 'positionen muss eine Liste sein');
    if (roh.length > MAX_POSITIONEN) throw meldung(400, `Hoechstens ${MAX_POSITIONEN} Positionen`);

    const gesehen = new Set();
    return roh.map((p, i) => {
        const nr = i + 1;
        const kostentyp = String((p && p.kostentyp_id) ?? '').trim();
        if (!kostentyp) throw meldung(400, `Position ${nr}: Kostenstelle fehlt`);
        if (kostentyp.length > 50) throw meldung(400, `Position ${nr}: Kostenstelle ist zu lang`);
        if (gesehen.has(kostentyp)) {
            throw meldung(400, `Kostenstelle ${kostentyp} steht zweimal in der Liste - eine Kostenstelle gehoert zu genau einem PL`);
        }
        gesehen.add(kostentyp);

        const pl = p.pl_category === undefined || p.pl_category === null || p.pl_category === ''
            ? null : String(p.pl_category).trim().toUpperCase();
        if (pl !== null && !PL_WERTE.includes(pl)) throw meldung(400, `Position ${nr}: unbekannter PL ${p.pl_category}`);

        const zahl = Number(p.betrag);
        if (p.betrag === null || p.betrag === undefined || p.betrag === '' || !Number.isFinite(zahl) || zahl < 0) {
            throw meldung(400, `Position ${nr}: Betrag fehlt oder ist ungueltig`);
        }

        const notiz = p.notiz === undefined || p.notiz === null ? '' : String(p.notiz).trim();
        if (notiz.length > NOTIZ_MAX) throw meldung(400, `Position ${nr}: Notiz ist zu lang (hoechstens ${NOTIZ_MAX} Zeichen)`);

        return {
            kostentyp_id: kostentyp,
            pl_category: pl,
            betrag: Math.round(zahl * 100) / 100,
            notiz: notiz || null,
            sortierung: i
        };
    });
}

/** Summen je PL und gesamt, auf den Cent gerundet. */
function summen(positionen) {
    const je = { PL1: 0, PL2: 0, PL3: 0 };
    let gesamt = 0;
    for (const p of positionen) {
        gesamt += p.betrag;
        if (p.pl_category) je[p.pl_category] += p.betrag;
    }
    const runde = (x) => Math.round(x * 100) / 100;
    return { budget: runde(gesamt), budget_pl1: runde(je.PL1), budget_pl2: runde(je.PL2), budget_pl3: runde(je.PL3) };
}

// ---------------------------------------------------------------------
// GET /project/:projectId
// ---------------------------------------------------------------------
router.get('/project/:projectId', requireAuth, requirePermission('projekte', 'read'),
    requireProjektSichtbar('projectId'), async (req, res) => {
        const pool = req.app.locals.pool;
        try {
            const result = await pool.query(
                `SELECT ${SPALTEN} FROM projekt_budget_positionen
                  WHERE project_id = $1 AND deleted_at IS NULL
                  ORDER BY sortierung, created_at`,
                [req.params.projectId]);
            res.json(result.rows);
        } catch (err) {
            antworteFehler(res, err, 'GET budget-positionen/project');
        }
    });

// ---------------------------------------------------------------------
// PUT /project/:projectId - alle Positionen ersetzen
// ---------------------------------------------------------------------
router.put('/project/:projectId', requireAuth, requirePermission('projekte', 'write'),
    requireProjektSichtbar('projectId'), async (req, res) => {
        if (!darfProjektbudgetAendern(req)) {
            return res.status(403).json({ error: 'Das Projektbudget darf nur ändern, wer das Recht „Projektbudget ändern“ hat.' });
        }

        let positionen;
        try {
            positionen = pruefePositionen((req.body || {}).positionen);
        } catch (err) {
            return antworteFehler(res, err, 'PUT budget-positionen (Eingabe)');
        }
        const grund = String((req.body || {}).grund || '').trim().slice(0, GRUND_MAX) || STANDARD_GRUND;
        const { projectId } = req.params;
        const userId = req.user.id;

        const pool = req.app.locals.pool;
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            const projekt = await client.query(
                'SELECT id FROM projects WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [projectId]);
            if (projekt.rows.length === 0) throw meldung(404, 'Projekt nicht gefunden');

            await client.query(
                `UPDATE projekt_budget_positionen
                    SET deleted_at = now(), deleted_by = $2
                  WHERE project_id = $1 AND deleted_at IS NULL`,
                [projectId, userId]);

            const neu = [];
            for (const p of positionen) {
                const zeile = await client.query(
                    `INSERT INTO projekt_budget_positionen
                        (project_id, kostentyp_id, pl_category, betrag, notiz, sortierung, created_by, updated_by)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
                     RETURNING ${SPALTEN}`,
                    [projectId, p.kostentyp_id, p.pl_category, p.betrag, p.notiz, p.sortierung, userId]);
                neu.push(zeile.rows[0]);
            }

            // Budget des Projekts aus den Positionen - nur wenn es welche gibt
            let budget = null;
            if (positionen.length > 0) {
                budget = summen(positionen);
                // Begruendung fuer das Budget-Protokoll (Trigger
                // fn_log_budget_aenderung), gilt nur bis zum COMMIT
                await client.query("SELECT set_config('app.budget_grund', $1, true)", [grund]);
                await client.query(
                    `UPDATE projects
                        SET budget = $2, budget_pl1 = $3, budget_pl2 = $4, budget_pl3 = $5,
                            updated_at = now(), updated_by = $6
                      WHERE id = $1`,
                    [projectId, budget.budget, budget.budget_pl1, budget.budget_pl2, budget.budget_pl3, userId]);
            }

            await client.query('COMMIT');
            res.json({ positionen: neu, budget });
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            antworteFehler(res, err, 'PUT budget-positionen/project');
        } finally {
            client.release();
        }
    });

// Fuer die Tests
router.pruefePositionen = pruefePositionen;
router.summen = summen;

module.exports = router;
