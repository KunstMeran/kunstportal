// =====================================================================
// Preventivi (Angebote) zu einer geplanten Kostenposition
// =====================================================================
//
// Gewuenscht am 18.11.2026: zu einer geplanten Position beliebig viele
// Preventivi mit Preis, Beschreibung und Anhang. Seit 28.12.2026 lassen
// sich mehrere waehlen; ihre Summe ist der geplante Betrag der Position.
// Tabelle und Regeln: database/migrations/20261118c_preventivi.sql und
// 20261228b_preventivi-mehrere.sql.
//
// Sichtbarkeit: ein Preventivo gehoert zu einer Kostenposition, die zu
// einem Projekt gehoert. Jede Route prueft, ob der Benutzer dieses
// Projekt sehen darf - ueber dieselbe Bedingung wie api/routes/costs.js.
// Ein nicht sichtbares Projekt antwortet mit 404 und nicht mit 403: ein
// 403 wuerde bestaetigen, dass es die Position gibt.
//
// Der Anhang liegt wie die Belege zu Kosten im Ordner "costs" und wird
// ueber /api/v1/storage hochgeladen und ausgeliefert. Hier steht nur
// sein Pfad.
// =====================================================================

const express = require('express');
const router = express.Router();
const { requireAuth, requirePermission, projektZeileSichtbarSql, requireProjektSichtbar } = require('../middleware/auth');

const SPALTEN = `id, cost_id, bezeichnung, betrag, beschreibung, file_path, gewaehlt,
    created_at, updated_at, created_by, updated_by`;

// cost_type einer geplanten Position (so steht es in der Tabelle costs)
const GEPLANT = 'Provisorisch';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Die Spalten, die ein PUT aendern darf. Das UPDATE baut seine
// Spaltenliste aus dieser Konstanten - nie aus den Schluesseln eines
// Objekts, das aus dem Request entstanden ist.
const AENDERBARE_SPALTEN = ['bezeichnung', 'betrag', 'beschreibung', 'file_path'];

/** Fehler, der dem Aufrufer mit diesem Status gemeldet wird. */
function meldung(status, text) {
    const fehler = new Error(text);
    fehler.status = status;
    return fehler;
}

const nichtGefunden = () => meldung(404, 'Preventivo nicht gefunden');

/**
 * Liest und prueft die Felder eines Preventivo aus dem Request-Body.
 *
 * @param {object} body
 * @param {object} [optionen] teilweise: nur pruefen und uebernehmen, was
 *        mitgeschickt wurde (PUT). Sonst sind Bezeichnung und Betrag
 *        Pflicht (POST).
 * @returns {object} Spalte -> Wert
 * @throws {Error} mit status 400
 */
function felderAusBody(body = {}, { teilweise = false } = {}) {
    const daten = {};

    if (body.bezeichnung !== undefined || !teilweise) {
        const text = String(body.bezeichnung === null || body.bezeichnung === undefined ? '' : body.bezeichnung).trim();
        if (!text) throw meldung(400, 'Bezeichnung fehlt');
        if (text.length > 200) throw meldung(400, 'Bezeichnung ist zu lang (hoechstens 200 Zeichen)');
        daten.bezeichnung = text;
    }

    if (body.betrag !== undefined || !teilweise) {
        const zahl = Number(body.betrag);
        if (body.betrag === null || body.betrag === undefined || body.betrag === ''
            || !Number.isFinite(zahl) || zahl < 0) {
            throw meldung(400, 'Betrag fehlt oder ist ungueltig');
        }
        daten.betrag = Math.round(zahl * 100) / 100;
    }

    if (body.beschreibung !== undefined) {
        const text = String(body.beschreibung === null ? '' : body.beschreibung).trim();
        if (text.length > 2000) throw meldung(400, 'Beschreibung ist zu lang (hoechstens 2000 Zeichen)');
        daten.beschreibung = text || null;
    }

    if (body.file_path !== undefined) {
        if (body.file_path === null || body.file_path === '') {
            daten.file_path = null;
        } else {
            // Nur eine Datei direkt im Ordner costs - der Pfad wird
            // spaeter an die Dateiauslieferung weitergereicht.
            const pfad = String(body.file_path);
            if (!/^costs\/[\w .-]+$/.test(pfad) || pfad.includes('..')) {
                throw meldung(400, 'Ungueltiger Pfad des Anhangs');
            }
            daten.file_path = pfad;
        }
    }

    return daten;
}

/**
 * Die Kostenposition - wenn es sie gibt und der Benutzer ihr Projekt
 * sehen darf. Sonst null.
 *
 * @param {object} req
 * @param {object} db Pool oder Client
 * @param {string} costId
 * @param {boolean} [sperren] Zeile fuer die Transaktion sperren
 */
async function ladePosition(req, db, costId, sperren = false) {
    if (!UUID.test(String(costId))) return null;
    const sicht = await projektZeileSichtbarSql(req, { spalte: 'project_id', ab: 2 });
    const result = await db.query(
        'SELECT id, project_id, cost_type, amount FROM costs WHERE id = $1 AND deleted_at IS NULL'
        + (sicht.sql ? ` AND ${sicht.sql}` : '')
        + (sperren ? ' FOR UPDATE' : ''),
        [costId, ...sicht.werte]
    );
    return result.rows[0] || null;
}

/**
 * Ein Preventivo samt seiner Position, innerhalb einer Transaktion.
 * Gesperrt wird zuerst die Position, dann das Preventivo - immer in
 * dieser Reihenfolge, damit sich zwei Anfragen zur selben Position
 * nicht gegenseitig blockieren.
 *
 * @throws {Error} 404, wenn es das Preventivo nicht gibt oder das
 *         Projekt nicht sichtbar ist
 */
async function ladePreventivoGesperrt(req, client, id) {
    if (!UUID.test(String(id))) throw nichtGefunden();
    const zeiger = await client.query(
        'SELECT cost_id FROM cost_preventivi WHERE id = $1 AND deleted_at IS NULL', [id]);
    if (zeiger.rows.length === 0) throw nichtGefunden();

    const position = await ladePosition(req, client, zeiger.rows[0].cost_id, true);
    if (!position) throw nichtGefunden();

    const result = await client.query(
        `SELECT ${SPALTEN} FROM cost_preventivi WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]);
    if (result.rows.length === 0) throw nichtGefunden();
    return { preventivo: result.rows[0], position };
}

/**
 * Soll die Summe der gewaehlten Preventivi in die Position geschrieben
 * werden? Ja - ausser der Aufrufer schickt betrag_uebernehmen: false.
 *
 * Das tut das Popup "Kosten erfassen" (Reiter Geplant): es speichert
 * den Betrag der Position selbst, mit seiner MwSt-Behandlung (bei
 * "Netto" ist der Betrag der Position der des Angebots plus MwSt). Ein
 * Ueberschreiben mit dem Betrag des Preventivo machte daraus wieder den
 * Nettobetrag.
 */
function betragUebernehmen(body) {
    return !(body && (body.betrag_uebernehmen === false || body.betrag_uebernehmen === 'false'));
}

/**
 * Schreibt die Summe der gewaehlten Preventivi als geplanten Betrag in
 * die Position. Ist keines (mehr) gewaehlt, bleibt der Betrag stehen.
 * Geschrieben wird nur, solange sie eine geplante Position ist.
 * Wurde sie inzwischen in IST-Kosten umgewandelt, bleibt ihr Betrag.
 *
 * @returns {number|null} der neue geplante Betrag, oder null, wenn die
 *          Position nicht angefasst wurde
 */
async function uebernimmSumme(client, position, userId) {
    if (position.cost_type !== GEPLANT) return null;
    const { rows } = await client.query(
        `SELECT count(*)::int AS anzahl, SUM(betrag) AS summe FROM cost_preventivi
          WHERE cost_id = $1 AND gewaehlt AND deleted_at IS NULL`, [position.id]);
    if (rows[0].anzahl === 0) return null;
    const betrag = rows[0].summe;
    await client.query(
        'UPDATE costs SET amount = $1, updated_at = NOW(), updated_by = $2 WHERE id = $3',
        [betrag, userId, position.id]);
    return Number(betrag);
}

/**
 * Haelt den zuerst eingegebenen Betrag der Position als Preventivo fest,
 * bevor eine Wahl ihn ueberschreibt ("il primo importo inserito dovrebbe
 * rimanere salvato", 22.12.2026). Nichts zu tun, wenn schon eines gewaehlt
 * ist (dann stammt der Betrag von dort) oder eines diesen Betrag hat.
 *
 * created_at ist das der Position, damit es in der Liste vorne steht.
 */
async function sichereErstenBetrag(client, position, name, userId) {
    if (position.cost_type !== GEPLANT || !(Number(position.amount) > 0)) return;
    const { rows } = await client.query(
        `SELECT 1 FROM cost_preventivi
          WHERE cost_id = $1 AND deleted_at IS NULL AND (gewaehlt OR betrag = $2) LIMIT 1`,
        [position.id, position.amount]);
    if (rows.length > 0) return;
    const bezeichnung = String(name || '').trim().slice(0, 200) || 'Erster Betrag (geplant)';
    await client.query(
        `INSERT INTO cost_preventivi (cost_id, bezeichnung, betrag, created_by, updated_by, created_at)
         SELECT id, $2, $3, $4, $4, COALESCE(created_at, now()) FROM costs WHERE id = $1`,
        [position.id, bezeichnung, position.amount, userId]);
}

/** Fuehrt arbeit(client) in einer Transaktion aus. */
async function inTransaktion(pool, arbeit) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const ergebnis = await arbeit(client);
        await client.query('COMMIT');
        return ergebnis;
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

/** 400/404 mit ihrer Meldung, alles andere als 500. */
function antworteFehler(res, err, kontext) {
    if (err && (err.status === 400 || err.status === 404)) {
        return res.status(err.status).json({ error: err.message });
    }
    console.error(`[cost-preventivi] ${kontext}:`, err && err.message);
    res.status(500).json({
        error: process.env.NODE_ENV === 'production' ? 'Interner Fehler' : err.message
    });
}

// ---------------------------------------------------------------------
// Lesen
// ---------------------------------------------------------------------

// GET alle Preventivi eines Projekts - fuer die Bewegungstabelle, die je
// geplanter Position die Anzahl und das gewaehlte zeigt
router.get('/project/:projectId', requireAuth, requirePermission('projekte', 'read'), requireProjektSichtbar('projectId'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query(`
            SELECT ${SPALTEN.split(',').map((s) => `pv.${s.trim()}`).join(', ')}
              FROM cost_preventivi pv
              JOIN costs c ON c.id = pv.cost_id
             WHERE c.project_id = $1
               AND c.deleted_at IS NULL
               AND pv.deleted_at IS NULL
             ORDER BY pv.cost_id, pv.created_at, pv.id
        `, [req.params.projectId]);
        res.json(result.rows);
    } catch (err) {
        antworteFehler(res, err, 'GET /project/:projectId');
    }
});

// GET die Preventivi einer Position
router.get('/cost/:costId', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const position = await ladePosition(req, pool, req.params.costId);
        if (!position) return res.status(404).json({ error: 'Kostenposition nicht gefunden' });

        const result = await pool.query(
            `SELECT ${SPALTEN} FROM cost_preventivi
              WHERE cost_id = $1 AND deleted_at IS NULL
              ORDER BY created_at, id`,
            [position.id]);
        res.json(result.rows);
    } catch (err) {
        antworteFehler(res, err, 'GET /cost/:costId');
    }
});

// ---------------------------------------------------------------------
// Schreiben
// ---------------------------------------------------------------------

// POST neues Preventivo zu einer Position. Mit erster_betrag: true ist es
// der zuerst eingegebene Betrag der Position und steht in der Liste vorne
// (das Kostenformular legt ihn selbst an, siehe sichereErstenBetrag).
router.post('/cost/:costId', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const daten = felderAusBody(req.body);
        const position = await ladePosition(req, pool, req.params.costId);
        if (!position) return res.status(404).json({ error: 'Kostenposition nicht gefunden' });

        const result = await pool.query(`
            INSERT INTO cost_preventivi (cost_id, bezeichnung, betrag, beschreibung, file_path, created_by, updated_by, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $6,
                COALESCE((SELECT created_at FROM costs WHERE id = $1 AND $7::boolean), now()))
            RETURNING ${SPALTEN}
        `, [position.id, daten.bezeichnung, daten.betrag,
            daten.beschreibung === undefined ? null : daten.beschreibung,
            daten.file_path === undefined ? null : daten.file_path,
            req.user.id, Boolean(req.body && req.body.erster_betrag === true)]);
        res.status(201).json(result.rows[0]);
    } catch (err) {
        antworteFehler(res, err, 'POST /cost/:costId');
    }
});

// PUT waehlen bzw. die Wahl aufheben. Steht VOR '/:id' nur der
// Uebersicht halber - der Pfad hat ein Segment mehr und kollidiert nicht.
router.put('/:id/gewaehlt', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const waehlen = req.body && (req.body.gewaehlt === true || req.body.gewaehlt === 'true');
    const uebernehmen = betragUebernehmen(req.body);
    try {
        const ergebnis = await inTransaktion(pool, async (client) => {
            const { preventivo, position } = await ladePreventivoGesperrt(req, client, req.params.id);

            if (waehlen && uebernehmen) {
                await sichereErstenBetrag(client, position, req.body.erster_betrag_name, req.user.id);
            }

            const result = await client.query(
                `UPDATE cost_preventivi SET gewaehlt = $1, updated_at = NOW(), updated_by = $2
                  WHERE id = $3 RETURNING ${SPALTEN}`,
                [waehlen, req.user.id, preventivo.id]);
            const geplanterBetrag = uebernehmen
                ? await uebernimmSumme(client, position, req.user.id) : null;
            return { preventivo: result.rows[0], geplanter_betrag: geplanterBetrag };
        });
        res.json(ergebnis);
    } catch (err) {
        antworteFehler(res, err, 'PUT /:id/gewaehlt');
    }
});

// PUT Preventivo aendern
router.put('/:id', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const uebernehmen = betragUebernehmen(req.body);
    try {
        const daten = felderAusBody(req.body, { teilweise: true });
        // "in" und nicht "!== undefined": null ist ein gueltiger Wert
        // (Beschreibung oder Anhang leeren)
        const spalten = AENDERBARE_SPALTEN.filter((spalte) => spalte in daten);
        if (spalten.length === 0) {
            return res.status(400).json({ error: 'Keine aenderbaren Felder uebergeben' });
        }

        const ergebnis = await inTransaktion(pool, async (client) => {
            const { preventivo, position } = await ladePreventivoGesperrt(req, client, req.params.id);

            // Die Spaltennamen stammen aus AENDERBARE_SPALTEN, nicht aus dem Request
            const setzen = spalten.map((spalte, i) => `${spalte} = $${i + 1}`);
            const werte = spalten.map((spalte) => daten[spalte]);
            werte.push(req.user.id, preventivo.id);
            const result = await client.query(
                `UPDATE cost_preventivi SET ${setzen.join(', ')}, updated_at = NOW(), updated_by = $${werte.length - 1}
                  WHERE id = $${werte.length} RETURNING ${SPALTEN}`,
                werte);

            // Aendert sich der Preis eines gewaehlten Preventivo, aendert
            // sich der geplante Betrag der Position mit
            let geplanterBetrag = null;
            if (uebernehmen && preventivo.gewaehlt && daten.betrag !== undefined
                && Number(daten.betrag) !== Number(preventivo.betrag)) {
                geplanterBetrag = await uebernimmSumme(client, position, req.user.id);
            }
            return { preventivo: result.rows[0], geplanter_betrag: geplanterBetrag };
        });
        res.json(ergebnis);
    } catch (err) {
        antworteFehler(res, err, 'PUT /:id');
    }
});

// DELETE Preventivo (weich). War es gewaehlt, ist der geplante Betrag der
// Position danach die Summe der uebrigen gewaehlten; ist keines mehr
// gewaehlt, bleibt er. Mit ?betrag_uebernehmen=false bleibt er immer.
//
// Schreibrecht genuegt (28.12.2026, vorher Loeschrecht auf Projekte): wer
// Preventivi erfasst, muss einen falschen Eintrag auch entfernen koennen.
router.delete('/:id', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const ergebnis = await inTransaktion(pool, async (client) => {
            const { preventivo, position } = await ladePreventivoGesperrt(req, client, req.params.id);
            const result = await client.query(
                `UPDATE cost_preventivi
                    SET deleted_at = NOW(), deleted_by = $1, gewaehlt = false
                  WHERE id = $2 RETURNING ${SPALTEN}`,
                [req.user.id, preventivo.id]);
            const geplanterBetrag = preventivo.gewaehlt && betragUebernehmen(req.query)
                ? await uebernimmSumme(client, position, req.user.id) : null;
            return { success: true, deleted: result.rows[0], geplanter_betrag: geplanterBetrag };
        });
        res.json(ergebnis);
    } catch (err) {
        antworteFehler(res, err, 'DELETE /:id');
    }
});

// Fuer die Tests
router.felderAusBody = felderAusBody;

module.exports = router;
