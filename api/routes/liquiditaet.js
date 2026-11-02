const express = require('express');
const router = express.Router();
const { requireAuth, requirePermission, projektZeileSichtbarSql } = require('../middleware/auth');

// ==========================================
// LIQUIDITÄTSPLANUNG
// - Kontostände (Startwert der Planung)
// - Sonstige Planpositionen (Pacht, Shop, Kredit …)
// - Lese-Endpunkte, die der Liquiditätsplan im Frontend zusammenrechnet:
//   Raten, offene Eingangsrechnungen, Projekt-Plankosten, Fixkosten aus dem Budget
// ==========================================

const DATUM_REGEX = /^\d{4}-\d{2}-\d{2}$/;

// Stichtag als Text ('YYYY-MM-DD') zurückgeben – sonst verschiebt die Zeitzone das Datum
const KONTOSTAND_COLUMNS = `id, stichtag::text AS stichtag, konto, saldo, notiz,
    created_at, updated_at, created_by, updated_by`;

const parseKontostandInput = (body) => {
    const { stichtag, konto, saldo, notiz } = body || {};
    const errors = [];
    if (!stichtag || !DATUM_REGEX.test(String(stichtag))) errors.push('Stichtag fehlt oder ist ungültig');
    if (!konto || !String(konto).trim()) errors.push('Konto fehlt');
    const saldoNum = parseFloat(saldo);
    if (saldo === undefined || saldo === null || saldo === '' || isNaN(saldoNum)) errors.push('Saldo fehlt oder ist ungültig');
    return {
        errors,
        values: {
            stichtag,
            konto: konto ? String(konto).trim() : '',
            saldo: saldoNum,
            notiz: notiz || null
        }
    };
};

// GET alle Kontostände (neueste zuerst)
router.get('/kontostaende', requireAuth, requirePermission('reporting', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query(
            `SELECT ${KONTOSTAND_COLUMNS} FROM liquiditaet_kontostaende ORDER BY stichtag DESC, konto`
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST Kontostand erfassen
// Gibt es für Konto + Stichtag schon einen Eintrag, wird er überschrieben (statt Fehler).
router.post('/kontostaende', requireAuth, requirePermission('reporting', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { errors, values: v } = parseKontostandInput(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join(', ') });

    try {
        const result = await pool.query(`
            INSERT INTO liquiditaet_kontostaende (stichtag, konto, saldo, notiz, created_by, updated_by)
            VALUES ($1, $2, $3, $4, $5, $5)
            ON CONFLICT (stichtag, konto)
            DO UPDATE SET saldo = EXCLUDED.saldo, notiz = EXCLUDED.notiz,
                          updated_at = NOW(), updated_by = EXCLUDED.updated_by
            RETURNING ${KONTOSTAND_COLUMNS}
        `, [v.stichtag, v.konto, v.saldo, v.notiz, req.user.id]);
        res.status(201).json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT Kontostand ändern
router.put('/kontostaende/:id', requireAuth, requirePermission('reporting', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;
    const { errors, values: v } = parseKontostandInput(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join(', ') });

    try {
        const result = await pool.query(`
            UPDATE liquiditaet_kontostaende
            SET stichtag = $1, konto = $2, saldo = $3, notiz = $4, updated_at = NOW(), updated_by = $5
            WHERE id = $6
            RETURNING ${KONTOSTAND_COLUMNS}
        `, [v.stichtag, v.konto, v.saldo, v.notiz, req.user.id, id]);

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Kontostand nicht gefunden' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') {
            res.status(409).json({ error: 'Für dieses Konto gibt es an diesem Stichtag schon einen Kontostand' });
        } else {
            res.status(500).json({ error: err.message });
        }
    }
});

// DELETE Kontostand
router.delete('/kontostaende/:id', requireAuth, requirePermission('reporting', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;

    try {
        const result = await pool.query(`DELETE FROM liquiditaet_kontostaende WHERE id = $1 RETURNING ${KONTOSTAND_COLUMNS}`, [id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Kontostand nicht gefunden' });
        }
        res.json({ message: 'Kontostand gelöscht', data: result.rows[0] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==========================================
// SONSTIGE PLANPOSITIONEN
// ==========================================

const WIEDERHOLUNGEN = ['einmalig', 'monatlich', 'quartalsweise', 'halbjaehrlich', 'jaehrlich'];

const POSITION_COLUMNS = `id, bezeichnung, richtung, betrag, start_datum::text AS start_datum, wiederholung,
    end_datum::text AS end_datum, notiz, created_at, updated_at, created_by, updated_by`;

const parsePositionInput = (body) => {
    const { bezeichnung, richtung, betrag, start_datum, wiederholung, end_datum, notiz } = body || {};
    const errors = [];
    if (!bezeichnung || !String(bezeichnung).trim()) errors.push('Bezeichnung fehlt');
    if (!['einzahlung', 'auszahlung'].includes(richtung)) errors.push('Richtung muss Einzahlung oder Auszahlung sein');
    const betragNum = parseFloat(betrag);
    if (betrag === undefined || betrag === null || betrag === '' || isNaN(betragNum) || betragNum < 0) errors.push('Betrag fehlt oder ist ungültig');
    if (!start_datum || !DATUM_REGEX.test(String(start_datum))) errors.push('Datum fehlt oder ist ungültig');
    const wdh = wiederholung || 'einmalig';
    if (!WIEDERHOLUNGEN.includes(wdh)) errors.push('Ungültige Wiederholung');
    if (end_datum && !DATUM_REGEX.test(String(end_datum))) errors.push('Enddatum ist ungültig');
    if (end_datum && start_datum && String(end_datum) < String(start_datum)) errors.push('Enddatum liegt vor dem Startdatum');
    return {
        errors,
        values: {
            bezeichnung: bezeichnung ? String(bezeichnung).trim() : '',
            richtung,
            betrag: betragNum,
            start_datum,
            wiederholung: wdh,
            // Enddatum nur bei wiederkehrenden Positionen
            end_datum: wdh === 'einmalig' ? null : (end_datum || null),
            notiz: notiz || null
        }
    };
};

router.get('/positionen', requireAuth, requirePermission('reporting', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query(
            `SELECT ${POSITION_COLUMNS} FROM liquiditaet_positionen ORDER BY richtung, start_datum, bezeichnung`
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/positionen', requireAuth, requirePermission('reporting', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { errors, values: v } = parsePositionInput(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join(', ') });
    try {
        const result = await pool.query(`
            INSERT INTO liquiditaet_positionen
            (bezeichnung, richtung, betrag, start_datum, wiederholung, end_datum, notiz, created_by, updated_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
            RETURNING ${POSITION_COLUMNS}
        `, [v.bezeichnung, v.richtung, v.betrag, v.start_datum, v.wiederholung, v.end_datum, v.notiz, req.user.id]);
        res.status(201).json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.put('/positionen/:id', requireAuth, requirePermission('reporting', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;
    const { errors, values: v } = parsePositionInput(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join(', ') });
    try {
        const result = await pool.query(`
            UPDATE liquiditaet_positionen
            SET bezeichnung = $1, richtung = $2, betrag = $3, start_datum = $4, wiederholung = $5,
                end_datum = $6, notiz = $7, updated_at = NOW(), updated_by = $8
            WHERE id = $9
            RETURNING ${POSITION_COLUMNS}
        `, [v.bezeichnung, v.richtung, v.betrag, v.start_datum, v.wiederholung, v.end_datum, v.notiz, req.user.id, id]);
        if (result.rows.length === 0) return res.status(404).json({ error: 'Position nicht gefunden' });
        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.delete('/positionen/:id', requireAuth, requirePermission('reporting', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { id } = req.params;
    try {
        const result = await pool.query(`DELETE FROM liquiditaet_positionen WHERE id = $1 RETURNING ${POSITION_COLUMNS}`, [id]);
        if (result.rows.length === 0) return res.status(404).json({ error: 'Position nicht gefunden' });
        res.json({ message: 'Position gelöscht', data: result.rows[0] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==========================================
// LESE-ENDPUNKTE FÜR DEN LIQUIDITÄTSPLAN
// ==========================================

// GET Raten aller Einnahmen (alle Jahre) – mit Reporting-Recht lesbar
router.get('/raten', requireAuth, requirePermission('reporting', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query(`
            SELECT r.id, r.funding_source_id, r.faellig_am::text AS faellig_am, r.betrag, r.erhalten,
                   r.erhalten_am::text AS erhalten_am, r.notiz,
                   fs.code, fs.name AS funding_source_name, fs.source,
                   fs.status AS funding_source_status, fs.fiscal_year
            FROM einnahmen_raten r
            JOIN funding_sources fs ON fs.id = r.funding_source_id
            WHERE fs.deleted_at IS NULL
            ORDER BY r.faellig_am, fs.code
        `);
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET offene Eingangsrechnungen (+ nach dem Stichtag bezahlte)
// - je Rechnung (Partita IVA + Rechnungsnr., sonst Buchungs-ID) zusammengefasst
// - Betrag brutto wie in der Rechnungsliste: Netto × (1 + MwSt-Satz), MwSt-Satz Standard 22 %
// - Gutschriften negativ
// - "bezahlt", wenn die DATEV-Buchung ODER ein zugehöriges PDF auf 'bezahlt' steht
// - Ohne Erträge (600–679, 840–849), Personal (710), Abschreibungen (720), Bestandsveränderungen (730):
//   das sind keine Eingangsrechnungen
// - Ohne archivierte und gelöschte Buchungen
// ?stichtag=YYYY-MM-DD: bezahlte Rechnungen mit Zahldatum NACH dem Stichtag zusätzlich liefern
//   (die sind im Kontostand noch nicht enthalten)
router.get('/offene-rechnungen', requireAuth, requirePermission('reporting', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const stichtag = req.query.stichtag && DATUM_REGEX.test(String(req.query.stichtag)) ? req.query.stichtag : null;
    try {
        const result = await pool.query(`
            WITH b AS (
                SELECT db.id, COALESCE(db.partita_iva, '') AS partita_iva, COALESCE(db.dokument_nr, '') AS dokument_nr,
                       db.fornitore_name, db.konto_nr, db.datum, db.linked_invoice_id,
                       COALESCE(db.workflow_status, 'neu') AS workflow_status,
                       -- bezahlt_am ist am 26.10.2026 entfallen, es gilt paid_at
                       db.paid_at AS bezahlt_am,
                       -- betrag_effektiv: Handkorrektur, sonst der Wert aus
                       -- DATEV (generierte Spalte, siehe
                       -- 20261026h_betrag-korrigiert.sql). Die offenen
                       -- Rechnungen muessen denselben Betrag zeigen wie die
                       -- Rechnungsliste.
                       (CASE WHEN db.dokument_typ = 'NC' OR db.ist_gutschrift = true
                             THEN -ABS(COALESCE(db.betrag_effektiv, db.betrag, 0))
                             ELSE COALESCE(db.betrag_effektiv, db.betrag, 0) END)
                         * (1 + COALESCE(db.mwst_rate, 22) / 100.0) AS brutto
                FROM datev_bookings db
                WHERE db.deleted_at IS NULL
                  AND COALESCE(db.archived, false) = false
                  AND COALESCE(db.konto_nr, '') !~ '^(6[0-7]|84|71|72|73)'
            ),
            inv AS (
                SELECT b.id AS booking_id, i.status, i.workflow_status, i.paid_at
                FROM b JOIN invoices i ON i.linked_booking_id = b.id AND i.deleted_at IS NULL
                UNION ALL
                SELECT b.id, i.status, i.workflow_status, i.paid_at
                FROM b JOIN invoices i ON i.linked_datev_id = b.id AND i.deleted_at IS NULL
                UNION ALL
                SELECT b.id, i.status, i.workflow_status, i.paid_at
                FROM b JOIN invoices i ON i.id = b.linked_invoice_id AND i.deleted_at IS NULL
                UNION ALL
                SELECT b.id, i.status, i.workflow_status, i.paid_at
                FROM b JOIN invoices i ON b.dokument_nr <> '' AND i.partita_iva = b.partita_iva
                                       AND i.invoice_number = b.dokument_nr AND i.deleted_at IS NULL
            ),
            inv_agg AS (
                SELECT booking_id,
                       bool_or(status = 'bezahlt' OR workflow_status = 'bezahlt') AS bezahlt,
                       MAX(paid_at)::date AS paid_at
                FROM inv GROUP BY booking_id
            ),
            x AS (
                SELECT b.*,
                       (b.workflow_status = 'bezahlt' OR COALESCE(ia.bezahlt, false)) AS ist_bezahlt,
                       COALESCE(b.paid_at, ia.paid_at) AS zahldatum,
                       CASE WHEN b.dokument_nr <> '' THEN b.partita_iva || '_' || b.dokument_nr
                            ELSE 'id:' || b.id END AS rechnung_key
                FROM b LEFT JOIN inv_agg ia ON ia.booking_id = b.id
            )
            SELECT rechnung_key,
                   CASE WHEN ist_bezahlt THEN 'bezahlt_nach_stichtag' ELSE 'offen' END AS art,
                   MAX(fornitore_name) AS fornitore_name,
                   MAX(partita_iva) AS partita_iva,
                   MAX(dokument_nr) AS dokument_nr,
                   MIN(datum)::text AS datum,
                   MAX(zahldatum)::text AS zahldatum,
                   ROUND(SUM(brutto)::numeric, 2) AS brutto,
                   COUNT(*)::int AS buchungen
            FROM x
            WHERE NOT ist_bezahlt
               OR ($1::date IS NOT NULL AND zahldatum > $1::date)
            GROUP BY rechnung_key, art
            ORDER BY MIN(datum), rechnung_key
        `, [stichtag]);
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET geplante Projektkosten ("Provisorisch"), soweit noch nicht durch echte Rechnungen ersetzt
// offen = geplanter Betrag − verknüpfte Beträge (Verknüpfung geplant ↔ IST). Ohne abgeschlossene Projekte.
router.get('/plankosten', requireAuth, requirePermission('reporting', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        // Projekt-Sichtbarkeit: Plankosten eines Projekts, das dieser
        // Benutzer nicht sehen darf, kommen nicht mit. Der innere Alias p
        // der Bedingung verdeckt den aeusseren nur innerhalb des
        // Unterausdrucks - c.project_id bleibt der aeussere Bezug.
        const sicht = await projektZeileSichtbarSql(req, {
            spalte: 'c.project_id', ab: 1
        });
        const result = await pool.query(`
            SELECT c.id, c.project_id, p.name AS projekt_name, p.datev_id, c.description, c.category,
                   c.supplier, c.date::text AS datum, c.amount,
                   COALESCE(l.verknuepft, 0) AS verknuepft,
                   GREATEST(c.amount - COALESCE(l.verknuepft, 0), 0) AS offen
            FROM costs c
            JOIN projects p ON p.id = c.project_id
            LEFT JOIN LATERAL (
                SELECT SUM(COALESCE(cl.amount, c.amount)) AS verknuepft
                FROM cost_links cl
                WHERE cl.planned_cost_id = c.id
            ) l ON true
            WHERE c.deleted_at IS NULL
              AND p.deleted_at IS NULL
              AND COALESCE(p.status, '') <> 'abgeschlossen'
              AND c.cost_type = 'Provisorisch'
              AND c.date IS NOT NULL
              AND c.amount - COALESCE(l.verknuepft, 0) > 0.005
              ${sicht.sql ? `AND ${sicht.sql}` : ''}
            ORDER BY c.date, p.name
        `, sicht.werte);
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET Budget-Einträge (Budgetplanung, ohne Projekt) mit Kontenplan-Zuordnung
// ?jahre=2026,2027 – das Frontend entscheidet, welche Konten als Fixkosten zählen
router.get('/fixkosten', requireAuth, requirePermission('reporting', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const jahre = String(req.query.jahre || '')
        .split(',').map(j => parseInt(j)).filter(j => j > 2000 && j < 2100);
    if (jahre.length === 0) return res.status(400).json({ error: 'Parameter jahre fehlt (z.B. jahre=2026,2027)' });
    try {
        const result = await pool.query(`
            SELECT be.id, be.konto_nr, be.konto_name, be.description, be.fiscal_year,
                   be.jan, be.feb, be.mar, be.apr, be.mai, be.jun,
                   be.jul, be.aug, be.sep, be.okt, be.nov, be.dez,
                   ca.konto_pattern, ca.konto_name AS kontenplan_name, ca.kategorie,
                   COALESCE(ca.ist_projektbezogen, false) AS ist_projektbezogen, ca.db_zuordnung
            FROM budget_entries be
            LEFT JOIN LATERAL (
                SELECT ca.*
                FROM chart_of_accounts ca
                WHERE ca.deleted_at IS NULL
                  AND COALESCE(ca.ist_aktiv, true)
                  AND be.konto_nr LIKE replace(ca.konto_pattern, '*', '%')
                ORDER BY length(ca.konto_pattern) DESC
                LIMIT 1
            ) ca ON true
            WHERE COALESCE(be.entry_type, 'budget') = 'budget'
              AND be.projekt_id IS NULL
              AND be.fiscal_year = ANY($1::int[])
            ORDER BY be.konto_nr, be.description
        `, [jahre]);
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
