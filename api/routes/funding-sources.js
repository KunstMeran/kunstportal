const express = require('express');
const router = express.Router();
const { requireAuth, requirePermission, projektZeileSichtbarSql } = require('../middleware/auth');
const { quoteIdent, pruefeSpalten } = require('../middleware/spalten');

// GET funding sources (Einnahmeplanung / Abgabestellen)
router.get('/', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { year, is_abgabestelle, project_id } = req.query;

    try {
        let query = 'SELECT * FROM funding_sources WHERE 1=1';
        const values = [];

        if (year) {
            values.push(parseInt(year));
            query += ` AND fiscal_year = $${values.length}`;
        }
        if (is_abgabestelle !== undefined) {
            values.push(is_abgabestelle === 'true');
            query += ` AND is_abgabestelle = $${values.length}`;
        }
        // Einnahmen eines Projekts - fuer die Projekt-Detailseite
        if (project_id) {
            values.push(project_id);
            query += ` AND project_id = $${values.length}`;
        }

        // Projekt-Sichtbarkeit: Einnahmen eines Projekts, das dieser
        // Benutzer nicht sehen darf, kommen nicht mit. Einnahmen ohne
        // Projekt bleiben sichtbar.
        const sicht = await projektZeileSichtbarSql(req, {
            spalte: 'project_id', ab: values.length + 1
        });
        if (sicht.sql) {
            query += ` AND ${sicht.sql}`;
            values.push(...sicht.werte);
        }

        query += ' ORDER BY code';
        const result = await pool.query(query, values);
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========== RATEN (erwartete Zahlungseingänge je Einnahme) ==========
// WICHTIG: Diese Routen müssen VOR '/:id' stehen, sonst wird 'raten' als ID interpretiert.

// Datumsspalten als Text ('YYYY-MM-DD') zurückgeben – sonst verschiebt die Zeitzone das Datum
const RATE_COLUMNS = `id, funding_source_id, faellig_am::text AS faellig_am, betrag, erhalten,
    erhalten_am::text AS erhalten_am, notiz, created_at, updated_at, created_by, updated_by`;

const parseRateInput = (body) => {
    const { faellig_am, betrag, erhalten, erhalten_am, notiz } = body || {};
    const errors = [];
    if (!faellig_am || !/^\d{4}-\d{2}-\d{2}$/.test(String(faellig_am))) errors.push('Fälligkeitsdatum fehlt oder ist ungültig');
    const betragNum = parseFloat(betrag);
    if (betrag === undefined || betrag === null || betrag === '' || isNaN(betragNum)) errors.push('Betrag fehlt oder ist ungültig');
    if (erhalten_am && !/^\d{4}-\d{2}-\d{2}$/.test(String(erhalten_am))) errors.push('Eingangsdatum ist ungültig');
    const istErhalten = erhalten === true || erhalten === 'true';
    return {
        errors,
        values: {
            faellig_am,
            betrag: betragNum,
            erhalten: istErhalten,
            // Eingangsdatum nur bei erhaltenen Raten speichern
            erhalten_am: istErhalten ? (erhalten_am || null) : null,
            notiz: notiz || null
        }
    };
};

// GET alle Raten (optional ?year=2026 = Geschäftsjahr der Einnahme, ?from/&to = Fälligkeitsbereich)
router.get('/raten', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { year, from, to } = req.query;

    try {
        let query = `
            SELECT r.id, r.funding_source_id, r.faellig_am::text AS faellig_am, r.betrag, r.erhalten,
                   r.erhalten_am::text AS erhalten_am, r.notiz, r.created_at, r.updated_at,
                   r.created_by, r.updated_by,
                   fs.code, fs.name AS funding_source_name, fs.source,
                   fs.status AS funding_source_status, fs.fiscal_year
            FROM einnahmen_raten r
            JOIN funding_sources fs ON fs.id = r.funding_source_id
            WHERE 1=1`;
        const values = [];

        if (year) {
            values.push(parseInt(year));
            query += ` AND fs.fiscal_year = $${values.length}`;
        }
        if (from) {
            values.push(from);
            query += ` AND r.faellig_am >= $${values.length}`;
        }
        if (to) {
            values.push(to);
            query += ` AND r.faellig_am <= $${values.length}`;
        }

        query += ' ORDER BY r.faellig_am, fs.code';
        const result = await pool.query(query, values);
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT Rate aktualisieren
router.put('/raten/:rateId', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { rateId } = req.params;
    const { errors, values: v } = parseRateInput(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join(', ') });

    try {
        const result = await pool.query(`
            UPDATE einnahmen_raten
            SET faellig_am = $1, betrag = $2, erhalten = $3, erhalten_am = $4, notiz = $5,
                updated_at = NOW(), updated_by = $6
            WHERE id = $7
            RETURNING ${RATE_COLUMNS}
        `, [v.faellig_am, v.betrag, v.erhalten, v.erhalten_am, v.notiz, req.user.id, rateId]);

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Rate nicht gefunden' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE Rate
router.delete('/raten/:rateId', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { rateId } = req.params;

    try {
        const result = await pool.query(`DELETE FROM einnahmen_raten WHERE id = $1 RETURNING ${RATE_COLUMNS}`, [rateId]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Rate nicht gefunden' });
        }
        res.json({ message: 'Rate gelöscht', data: result.rows[0] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET Raten einer Einnahme
router.get('/:id/raten', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;

    try {
        const result = await pool.query(
            `SELECT ${RATE_COLUMNS} FROM einnahmen_raten WHERE funding_source_id = $1 ORDER BY faellig_am, created_at`,
            [id]
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST neue Rate zu einer Einnahme
router.post('/:id/raten', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;
    const { errors, values: v } = parseRateInput(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join(', ') });

    try {
        const result = await pool.query(`
            INSERT INTO einnahmen_raten
            (funding_source_id, faellig_am, betrag, erhalten, erhalten_am, notiz, created_by, updated_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
            RETURNING ${RATE_COLUMNS}
        `, [id, v.faellig_am, v.betrag, v.erhalten, v.erhalten_am, v.notiz, req.user.id]);

        res.status(201).json(result.rows[0]);
    } catch (err) {
        if (err.code === '23503') { // Foreign key: Einnahme existiert nicht
            res.status(404).json({ error: 'Einnahme nicht gefunden' });
        } else {
            res.status(500).json({ error: err.message });
        }
    }
});

// GET funding source by ID
router.get('/:id', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;

    try {
        const result = await pool.query('SELECT * FROM funding_sources WHERE id = $1', [id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Funding source not found' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ---------------------------------------------------------------------
// Felder, die POST und PUT entgegennehmen.
//
// Die Tabelle hat zwei Jahresspalten: `year` und `fiscal_year`. Das
// Frontend sendet seit immer `year`, die Routen lasen aber nur
// `fiscal_year` - der Wert aus dem Formular landete also nirgends.
// Beide werden jetzt gesetzt und aus demselben Wert gefuellt; welche
// von beiden irgendwann wegfallen soll, ist eine eigene Entscheidung.
// ---------------------------------------------------------------------
const FS_FELDER = ['code', 'name', 'source', 'amount', 'is_abgabestelle',
    'status', 'notes', 'document_path', 'project_id', 'typ', 'beitragsart'];

// Typ einer Einnahme und Art des Beitrags (gewuenscht am 18.11.2026).
// Dieselben Werte stehen im CHECK der Migration
// 20261118_einnahme-typ-beitragsart.sql und in public/js/app.js
// (EINNAHME_TYPEN, EINNAHME_BEITRAGSARTEN) - der Test
// einnahme-typ-beitragsart.test.js haelt die drei Stellen zusammen.
const EINNAHME_TYPEN = ['sponsoring', 'spende', 'oeffentlicher_beitrag',
    'crowdfunding', 'anderes'];
const EINNAHME_BEITRAGSARTEN = ['publikation', 'investition', 'ordentlich'];

/**
 * Liest die Felder aus dem Request-Body.
 *
 * Gibt nur zurueck, was tatsaechlich mitgeschickt wurde. Damit kann PUT
 * ein Teil-Update machen: vorher setzte die Route alle neun Spalten auf
 * den Wert aus dem Body, und ein Aufrufer, der nur den Status aendern
 * wollte, loeschte damit Code, Name, Betrag und Notizen.
 */
function fsFelderAusBody(body = {}) {
    const daten = {};
    for (const feld of FS_FELDER) {
        if (body[feld] !== undefined) daten[feld] = body[feld];
    }
    // Jahr aus `year` oder `fiscal_year`, je nachdem was kommt.
    const jahr = body.fiscal_year !== undefined ? body.fiscal_year : body.year;
    if (jahr !== undefined) {
        const zahl = parseInt(jahr, 10);
        if (!Number.isNaN(zahl)) {
            daten.fiscal_year = zahl;
            daten.year = zahl;
        }
    }
    // Leerer String aus einem Dropdown bedeutet "kein Projekt".
    if (daten.project_id === '') daten.project_id = null;
    // Typ ohne Wert heisst "nicht mitgeschickt": beim Anlegen gilt dann
    // der Default der Spalte (anderes), beim Aendern bleibt der
    // bisherige Typ stehen. NULL darf die Spalte nicht werden.
    if (daten.typ === '' || daten.typ === null) delete daten.typ;
    // Die Beitragsart ist freiwillig: '' aus dem Dropdown = keine Angabe.
    if (daten.beitragsart === '') daten.beitragsart = null;
    return daten;
}

/**
 * Prueft Typ und Beitragsart gegen die erlaubten Werte.
 *
 * Ohne diese Pruefung liefe ein unbekannter Wert in den CHECK der
 * Tabelle und kaeme als HTTP 500 zurueck - ein Eingabefehler ist aber
 * ein 400. Der Wert selbst steht absichtlich nicht in der Meldung: sie
 * wird in der Oberflaeche angezeigt.
 *
 * @param {object} daten Ergebnis von fsFelderAusBody
 * @returns {string|null} Fehlermeldung oder null
 */
function fsWertFehler(daten) {
    if (daten.typ !== undefined && !EINNAHME_TYPEN.includes(daten.typ)) {
        return 'Unbekannter Typ der Einnahme';
    }
    if (daten.beitragsart !== undefined && daten.beitragsart !== null
        && !EINNAHME_BEITRAGSARTEN.includes(daten.beitragsart)) {
        return 'Unbekannte Beitragsart';
    }
    return null;
}

// POST create funding source
router.post('/', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const userId = req.user.id;

    const daten = fsFelderAusBody(req.body);
    const wertFehler = fsWertFehler(daten);
    if (wertFehler) return res.status(400).json({ error: wertFehler });
    daten.amount = daten.amount || 0;
    daten.is_abgabestelle = daten.is_abgabestelle || false;
    daten.status = daten.status || 'offen';
    daten.created_by = userId;
    if (daten.fiscal_year === undefined) {
        const jetzt = new Date().getFullYear();
        daten.fiscal_year = jetzt;
        daten.year = jetzt;
    }

    // Die Namen stammen schon aus FS_FELDER, also nicht aus dem Request.
    // pruefeSpalten laeuft trotzdem - damit faellt es auf, wenn jemand
    // FS_FELDER um ein Feld erweitert, das in der Tabelle nicht
    // existiert. Und es gilt dieselbe Regel wie im Rest der API: nie
    // ein Identifier ungeprueft ins SQL.
    const roheSpalten = Object.keys(daten);
    const werte = roheSpalten.map((k) => daten[k]);
    const platzhalter = roheSpalten.map((_, i) => `$${i + 1}`);

    try {
        const spalten = await pruefeSpalten(pool, 'funding_sources', roheSpalten);
        const result = await pool.query(
            `INSERT INTO funding_sources (${spalten.map(quoteIdent).join(', ')})
             VALUES (${platzhalter.join(', ')})
             RETURNING *`,
            werte
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        antworteFundingFehler(res, err, 'POST funding-sources/');
    }
});

// PUT update funding source
router.put('/:id', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;
    const userId = req.user.id;

    const daten = fsFelderAusBody(req.body);
    if (Object.keys(daten).length === 0) {
        return res.status(400).json({ error: 'Keine aenderbaren Felder uebergeben' });
    }
    const wertFehler = fsWertFehler(daten);
    if (wertFehler) return res.status(400).json({ error: wertFehler });
    daten.updated_by = userId;

    // Spaltennamen gegen das Schema pruefen - Begruendung in POST / oben.
    const roheSpalten = Object.keys(daten);
    const werte = roheSpalten.map((k) => daten[k]);
    werte.push(id);

    try {
        const spalten = await pruefeSpalten(pool, 'funding_sources', roheSpalten);
        const setzen = spalten.map((spalte, i) => `${quoteIdent(spalte)} = $${i + 1}`);
        const result = await pool.query(
            `UPDATE funding_sources
                SET ${setzen.join(', ')}, updated_at = NOW()
              WHERE id = $${werte.length}
              RETURNING *`,
            werte
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Funding source not found' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        antworteFundingFehler(res, err, 'PUT funding-sources/:id');
    }
});

/**
 * Fehlerantwort fuer die beiden Schreibrouten.
 *
 * 23505 = Unique-Verletzung (Code pro Jahr), 23503 = Fremdschluessel
 * (project_id zeigt auf ein Projekt, das es nicht gibt), 23502 = eine
 * Pflichtspalte fehlt, 23514 = ein CHECK greift (Typ, Beitragsart -
 * faengt fsWertFehler schon vorher ab, das hier ist das Netz darunter).
 */
function antworteFundingFehler(res, err, kontext) {
    if (err.code === '23505') {
        return res.status(409).json({ error: 'Code existiert bereits fuer dieses Jahr' });
    }
    if (err.code === '23503') {
        return res.status(400).json({ error: 'Das angegebene Projekt existiert nicht' });
    }
    if (err.code === '23502') {
        return res.status(400).json({ error: `Pflichtfeld fehlt: ${err.column || 'unbekannt'}` });
    }
    if (err.code === '23514') {
        return res.status(400).json({ error: 'Ein Wert ist nicht zulaessig (Typ oder Beitragsart)' });
    }
    console.error(`[funding-sources] ${kontext}:`, err.message);
    res.status(500).json({
        error: process.env.NODE_ENV === 'production' ? 'Interner Fehler' : err.message
    });
}

// GET expenses for a funding source (Rechnungen mit dieser Abgabestelle)
router.get('/:id/expenses', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;

    try {
        // Summe der Rechnungen mit dieser funding_source_id berechnen
        const result = await pool.query(`
            SELECT
                COALESCE(SUM(
                    CASE
                        WHEN betrag_gesamt IS NOT NULL THEN betrag_gesamt
                        WHEN betrag IS NOT NULL AND mwst_rate IS NOT NULL THEN betrag * (1 + mwst_rate / 100)
                        ELSE COALESCE(betrag, 0)
                    END
                ), 0) as total_brutto,
                COUNT(*) as count
            FROM datev_bookings
            WHERE funding_source_id = $1
              AND deleted_at IS NULL
        `, [id]);

        res.json({
            totalBrutto: parseFloat(result.rows[0].total_brutto) || 0,
            count: parseInt(result.rows[0].count) || 0
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE funding source
router.delete('/:id', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;

    try {
        const result = await pool.query('DELETE FROM funding_sources WHERE id = $1 RETURNING *', [id]);

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Funding source not found' });
        }
        res.json({ message: 'Funding source deleted', data: result.rows[0] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Fuer die Tests: die erlaubten Werte an einer Stelle abgreifbar
router.EINNAHME_TYPEN = EINNAHME_TYPEN;
router.EINNAHME_BEITRAGSARTEN = EINNAHME_BEITRAGSARTEN;

module.exports = router;
