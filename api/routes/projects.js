// =====================================================================
// Projekte
// =====================================================================
//
// Im Kern der generische CRUD-Router. Zusaetzlich:
//
//  - GET /:id/budget-historie   Protokoll der Budget-Aenderungen
//  - GET/PUT /:id/konten        Bilanzkonten eines Projekts
//  - POST /:id/konten-zuordnen  Buchungen auf diesen Konten zuordnen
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
// Bilanzkonten eines Projekts
// ---------------------------------------------------------------------
//
// Ein internes Projekt ("Strukturkosten", "Verwaltung") hat keine
// DATEV-Kostenstelle. Was es ausmacht, sind seine Konten: Miete,
// Strom, Telefon. Die haengen am Projekt, und die Zuordnung der
// Buchungen ergibt sich daraus - siehe
// database/migrations/20261027b_projekt-konten.sql.
//
// Muster mit % als Platzhalter, wie in chart_of_accounts. Verglichen
// wird mit LIKE; ohne % ist es eine exakte Uebereinstimmung.

const KONTO_MAX = 50;

/**
 * Prueft und normalisiert die Kontenliste aus dem Body.
 *
 * Ein Eintrag ist entweder ein Muster ("2211", "22%") oder ein
 * Bereich ({ von: "600000", bis: "679999" }). Gewuenscht am
 * 27.10.2026: "hier sollte man eigentlich beim projekt intern eine
 * range auswaehlen koennen konto von bis oder das konto das das und
 * das".
 *
 * Eine Zeichenkette bleibt weiterhin erlaubt - aeltere Aufrufe und
 * die Einzelauswahl schicken genau das.
 *
 * @returns {Array<{muster: string|null, von: string|null, bis: string|null}>}
 */
function kontenAusBody(body) {
    const roh = Array.isArray(body && body.konten) ? body.konten : null;
    if (!roh) {
        const fehler = new Error('konten muss eine Liste sein');
        fehler.status = 400;
        throw fehler;
    }

    const fehlerMit = (text) => {
        const fehler = new Error(text);
        fehler.status = 400;
        return fehler;
    };

    const text = (wert) => String(wert === null || wert === undefined ? '' : wert).trim();

    const eintraege = [];
    for (const k of roh) {
        if (k && typeof k === 'object' && !Array.isArray(k)) {
            const von = text(k.von);
            const bis = text(k.bis);
            if (von === '' && bis === '') continue;
            if (von === '' || bis === '') {
                throw fehlerMit('Ein Bereich braucht beide Grenzen - von und bis');
            }
            if (von.length > 40 || bis.length > 40) {
                throw fehlerMit('Kontonummer zu lang');
            }
            // Praefixvergleich, wie in projekt_konto_trifft(): die
            // Grenze bestimmt, wie weit verglichen wird.
            if (von.slice(0, bis.length) > bis) {
                throw fehlerMit(`Bereich verkehrt herum: ${von} liegt hinter ${bis}`);
            }
            eintraege.push({ muster: null, von, bis });
            continue;
        }

        const muster = text(k);
        if (muster === '') continue;
        // Ein Muster aus nur '%' wuerde JEDE Buchung treffen - das ist
        // keine Zuordnung mehr, sondern ein Unfall.
        if (/^%+$/.test(muster)) {
            throw fehlerMit('Das Muster "%" allein wuerde alle Buchungen treffen');
        }
        if (muster.length > 40) {
            throw fehlerMit(`Konto zu lang: ${muster.slice(0, 20)}...`);
        }
        eintraege.push({ muster, von: null, bis: null });
    }

    // Doppelte raus - sonst laeuft das INSERT ins ON CONFLICT und die
    // Antwort zeigt mehr Zeilen, als gespeichert sind.
    const gesehen = new Set();
    const konten = eintraege.filter((e) => {
        const schluessel = e.muster !== null ? `m:${e.muster}` : `b:${e.von}:${e.bis}`;
        if (gesehen.has(schluessel)) return false;
        gesehen.add(schluessel);
        return true;
    });

    if (konten.length > KONTO_MAX) {
        throw fehlerMit(`Hoechstens ${KONTO_MAX} Eintraege pro Projekt`);
    }

    return konten;
}

router.get('/:id/konten', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query(
            `SELECT konto_pattern, konto_von, konto_bis FROM project_konten
              WHERE project_id = $1
              ORDER BY konto_pattern NULLS LAST, konto_von`,
            [req.params.id]
        );
        res.json({
            konten: result.rows.map((z) => (
                z.konto_pattern !== null
                    ? { muster: z.konto_pattern, von: null, bis: null }
                    : { muster: null, von: z.konto_von, bis: z.konto_bis }
            ))
        });
    } catch (err) {
        antworteFehler(res, err, 'GET projects/:id/konten');
    }
});

// Ersetzt die ganze Liste. Ein Teil-Update waere hier nur eine
// Fehlerquelle: die Oberflaeche kennt immer die vollstaendige Auswahl.
router.put('/:id/konten', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const client = await pool.connect();

    try {
        const konten = kontenAusBody(req.body);

        await client.query('BEGIN');
        await client.query('DELETE FROM project_konten WHERE project_id = $1', [req.params.id]);

        for (const konto of konten) {
            if (konto.muster !== null) {
                await client.query(
                    `INSERT INTO project_konten (project_id, konto_pattern, created_by)
                     VALUES ($1, $2, $3)
                     ON CONFLICT (project_id, konto_pattern) DO NOTHING`,
                    [req.params.id, konto.muster, req.user.id]
                );
            } else {
                await client.query(
                    `INSERT INTO project_konten (project_id, konto_von, konto_bis, created_by)
                     VALUES ($1, $2, $3, $4)
                     ON CONFLICT DO NOTHING`,
                    [req.params.id, konto.von, konto.bis, req.user.id]
                );
            }
        }

        await client.query('COMMIT');
        res.json({ konten });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        antworteFehler(res, err, 'PUT projects/:id/konten');
    } finally {
        client.release();
    }
});

// ---------------------------------------------------------------------
// POST /:id/konten-zuordnen
// ---------------------------------------------------------------------
// Ordnet die Buchungen auf den Konten des Projekts dem Projekt zu -
// im Zeitraum des Projekts (start_date / end_date).
//
// In SQL und nicht im Browser: es geht um tausende Zeilen, und eine
// Schleife ueber die API waere nicht nur langsam, sondern koennte
// mitten drin abbrechen und die Haelfte zugeordnet hinterlassen.
//
// Eine bereits zugeordnete Buchung wird NICHT ueberschrieben. Wer eine
// Buchung von Hand einem Projekt gegeben hat, hat sich dabei etwas
// gedacht; eine Regel, die das ueberschreibt, waere nicht
// nachvollziehbar. Diese Faelle werden gezaehlt und gemeldet.
router.post('/:id/konten-zuordnen', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;

    try {
        const projekt = await pool.query(
            `SELECT id, name, datev_id, start_date, end_date
               FROM projects WHERE id = $1 AND deleted_at IS NULL`,
            [req.params.id]
        );
        if (projekt.rows.length === 0) {
            return res.status(404).json({ error: 'Projekt nicht gefunden' });
        }

        const konten = await pool.query(
            'SELECT count(*)::int AS anzahl FROM project_konten WHERE project_id = $1',
            [req.params.id]
        );
        if (konten.rows[0].anzahl === 0) {
            return res.json({
                zugeordnet: 0,
                schonZugeordnet: 0,
                hinweis: 'Für dieses Projekt sind keine Konten hinterlegt.'
            });
        }

        // Zuerst zaehlen, was wegen einer bestehenden Zuordnung
        // liegenbleibt - danach ist es nicht mehr unterscheidbar.
        const liegenbleibt = await pool.query(
            `SELECT count(*)::int AS anzahl
               FROM datev_bookings b, projects p
              WHERE p.id = $1
                AND b.deleted_at IS NULL
                AND COALESCE(b.projekt_id, '') <> ''
                AND COALESCE(b.projekt_id, '') <> COALESCE(p.datev_id, p.id::text)
                AND (p.start_date IS NULL OR b.datum >= p.start_date)
                AND (p.end_date IS NULL OR b.datum <= p.end_date)
                AND EXISTS (SELECT 1 FROM project_konten k
                             WHERE k.project_id = p.id
                               AND projekt_konto_trifft(b.konto_nr, k.konto_pattern,
                                                        k.konto_von, k.konto_bis))`,
            [req.params.id]
        );

        const ergebnis = await pool.query(
            `UPDATE datev_bookings b
                SET projekt_id = COALESCE(p.datev_id, p.id::text),
                    projekt_quelle = 'regel',
                    updated_at = now(),
                    updated_by = $2
               FROM projects p
              WHERE p.id = $1
                AND b.deleted_at IS NULL
                AND COALESCE(b.projekt_id, '') = ''
                AND (p.start_date IS NULL OR b.datum >= p.start_date)
                AND (p.end_date IS NULL OR b.datum <= p.end_date)
                AND EXISTS (SELECT 1 FROM project_konten k
                             WHERE k.project_id = p.id
                               AND projekt_konto_trifft(b.konto_nr, k.konto_pattern,
                                                        k.konto_von, k.konto_bis))
              RETURNING b.id`,
            [req.params.id, req.user.id]
        );

        const verwaist = await pool.query(VERWAIST_ZAEHLEN, [req.params.id]);

        res.json({
            zugeordnet: ergebnis.rowCount,
            schonZugeordnet: liegenbleibt.rows[0].anzahl,
            verwaist: verwaist.rows[0].anzahl,
            projekt: projekt.rows[0].name
        });
    } catch (err) {
        antworteFehler(res, err, 'POST projects/:id/konten-zuordnen');
    }
});

// ---------------------------------------------------------------------
// Buchungen, die nicht mehr zu den Konten des Projekts passen
// ---------------------------------------------------------------------
//
// Gemeldet am 27.10.2026: "man sollte wenn man eine verknuepfung
// aendert auswaehlen bereits verknuepfte entfernen ja oder nein weil
// ich hab testweise mal hinzugefuegt und jetzt hab ichs entfernt aber
// die kosten sind noch drin".
//
// Eine Regel zu loeschen hat die Buchungen bisher nicht losgelassen -
// die Zuordnung stand ja schon in der Zeile. Das Aufraeumen ist
// deshalb ein eigener Schritt, und einer, der gefragt wird: ein
// stilles Entfernen waere genauso ueberraschend wie das Liegenbleiben.
//
// Angefasst wird NUR, was diese Regeln selbst zugeordnet haben
// (projekt_quelle = 'regel'). Von Hand zugeordnete Buchungen, solche
// aus der DATEV-Kostenstelle und alte Zeilen ohne vermerkte Herkunft
// (projekt_quelle IS NULL) bleiben, wo sie sind - bei denen weiss
// niemand, warum sie dort stehen, und das Raten faengt man besser gar
// nicht erst an.
const VERWAIST_ZAEHLEN = `
    SELECT count(*)::int AS anzahl
      FROM datev_bookings b, projects p
     WHERE p.id = $1
       AND b.deleted_at IS NULL
       AND b.projekt_quelle = 'regel'
       AND COALESCE(b.projekt_id, '') = COALESCE(p.datev_id, p.id::text)
       AND NOT (
            (p.start_date IS NULL OR b.datum >= p.start_date)
        AND (p.end_date IS NULL OR b.datum <= p.end_date)
        AND EXISTS (SELECT 1 FROM project_konten k
                     WHERE k.project_id = p.id
                       AND projekt_konto_trifft(b.konto_nr, k.konto_pattern,
                                                k.konto_von, k.konto_bis))
       )`;

router.get('/:id/konten-verwaist', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const ergebnis = await pool.query(VERWAIST_ZAEHLEN, [req.params.id]);
        res.json({ verwaist: ergebnis.rows[0].anzahl });
    } catch (err) {
        antworteFehler(res, err, 'GET projects/:id/konten-verwaist');
    }
});

router.post('/:id/konten-loesen', requireAuth, requirePermission('projekte', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const ergebnis = await pool.query(
            `UPDATE datev_bookings b
                SET projekt_id = NULL,
                    projekt_quelle = NULL,
                    updated_at = now(),
                    updated_by = $2
               FROM projects p
              WHERE p.id = $1
                AND b.id IN (
                    SELECT b2.id
                      FROM datev_bookings b2, projects p2
                     WHERE p2.id = $1
                       AND b2.deleted_at IS NULL
                       AND b2.projekt_quelle = 'regel'
                       AND COALESCE(b2.projekt_id, '') = COALESCE(p2.datev_id, p2.id::text)
                       AND NOT (
                            (p2.start_date IS NULL OR b2.datum >= p2.start_date)
                        AND (p2.end_date IS NULL OR b2.datum <= p2.end_date)
                        AND EXISTS (SELECT 1 FROM project_konten k
                                     WHERE k.project_id = p2.id
                                       AND projekt_konto_trifft(b2.konto_nr, k.konto_pattern,
                                                                k.konto_von, k.konto_bis))
                       )
                )
              RETURNING b.id`,
            [req.params.id, req.user.id]
        );

        res.json({ geloest: ergebnis.rowCount });
    } catch (err) {
        antworteFehler(res, err, 'POST projects/:id/konten-loesen');
    }
});

// ---------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------
router.use(createCrudRouter('projects', {
    module: 'projekte',
    searchColumns: ['name', 'beschreibung'],
    orderBy: 'created_at DESC',

    // Ein Projekt wird nie wirklich geloescht: daran haengen Budgets,
    // Kosten und zugeordnete DATEV-Buchungen. DELETE setzt deshalb
    // deleted_at, und die Listen blenden es aus. Bis zum 27.10.2026
    // wurde zwar schon deleted_at gesetzt (aus dem Browser, per PUT),
    // aber von keiner Abfrage beachtet - das Projekt stand nach dem
    // Loeschen unveraendert in der Liste.
    softDeleteSpalte: 'deleted_at',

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
