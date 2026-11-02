// =====================================================================
// Generischer CRUD-Router fuer einfache Tabellen
// =====================================================================
//
// Verwendet von: routes/users.js, routes/members.js, routes/projects.js,
//                routes/suppliers.js
//
// ---------------------------------------------------------------------
// Sicherheitsrelevante Korrekturen 26.10.2026
// ---------------------------------------------------------------------
// 1) PATCH-Auth-Bypass (kritisch, behoben)
//    Vorher wurde PATCH so registriert:
//        router.patch('/:id', router.stack.find(...)?.route?.stack[2]?.handle)
//    Damit wurde aus dem PUT-Stack nur der Handler an Index 2 herausgezogen -
//    also ohne requireAuth (Index 0) und ohne requirePermission (Index 1).
//    Folge: PATCH /api/v1/users/<id> war ohne Login moeglich, inkl. Setzen
//    von role = 'admin'. Betroffen waren alle vier oben genannten Routen.
//    Jetzt wird PATCH wie PUT regulaer mit der kompletten Middleware-Kette
//    registriert (gemeinsamer Handler updateHandler).
//
// 2) SQL-Injection ueber Identifier (hoch, behoben)
//    Spalten- und Filternamen kamen roh aus req.query bzw. req.body und
//    wurden direkt in das SQL interpoliert (`${key} = $n`). Werte waren
//    parametrisiert, Namen nicht. Jetzt werden alle von aussen kommenden
//    Spaltennamen gegen das echte Tabellenschema geprueft
//    (information_schema, einmal pro Tabelle gecacht) und als Identifier
//    gequotet. Unbekannte Spalten => HTTP 400, nicht stillschweigend
//    ignoriert (ein stillschweigend verworfener Filter wuerde mehr Daten
//    ausliefern als gewollt).
//
// 3) limit/offset werden als Ganzzahlen geparst und begrenzt (MAX_LIMIT).
//
// 4) Rohe Datenbankfehler gehen nur ausserhalb von NODE_ENV=production an
//    den Client - analog zum Error-Handler in server.js.
//
// 5) POST/PUT/PATCH/DELETE geben jetzt "RETURNING <selectColumns>" zurueck
//    statt "RETURNING *". Damit gilt der Spaltenfilter aus den options
//    (z. B. der Ausschluss von password_hash in routes/users.js) auch fuer
//    schreibende Antworten, nicht nur fuer GET.
//
// ---------------------------------------------------------------------
// Zusaetzliche WHERE-Bedingung: Option zusatzFilter (02.11.2026)
// ---------------------------------------------------------------------
// 6) Bis dahin gab es keinen Haken fuer eine eigene WHERE-Bedingung. Wer
//    eine Tabelle nur teilweise ausliefern wollte (z. B. Projekte, die
//    der angemeldete Benutzer ueberhaupt sehen darf), musste den
//    generischen Router verlassen und die vier Routen von Hand
//    schreiben - mit allem, was dieser Router an Spaltenpruefung,
//    Paging und Soft-Delete schon richtig macht.
//
//    Jetzt gibt es die Option:
//
//        zusatzFilter: async (req, ab) => ({ sql, werte })
//
//    `ab` ist die Nummer des ersten freien Platzhalters; die Funktion
//    numeriert ihre eigenen ab dort ($ab, $ab+1, ...). `sql` ist das
//    Fragment (bereits geklammert) oder null/'' fuer "keine
//    Einschraenkung", `werte` die zugehoerigen Werte in derselben
//    Reihenfolge.
//
//    Die Bedingung gilt fuer GET /, GET /:id, PUT/PATCH /:id und
//    DELETE /:id - also auch fuers Schreiben und Loeschen, sonst waere
//    eine nicht sichtbare Zeile weiterhin aenderbar. Greift sie bei
//    GET /:id, PUT, PATCH oder DELETE, ist die Antwort 404 und nicht
//    403: ein 403 wuerde bestaetigen, dass die Zeile existiert.
//
//    Das Fragment kommt aus dem Code, nicht vom Client - fuer die Werte
//    gilt wie ueberall die Parametrisierung.
//
// Hinweis: selectColumns, orderBy, idColumn und searchColumns stammen aus
// dem Code (options), nicht vom Client, und werden daher unveraendert
// uebernommen. Wer hier Werte aus einem Request einsetzt, muss sie selbst
// validieren.
// =====================================================================

const express = require('express');
const { requireAuth, requirePermission } = require('./auth');
const {
    quoteIdent,
    spaltenDerTabelle,
    pruefeSpalten,
    antworteFehler
} = require('./spalten');

// Obergrenze fuer ?limit= - verhindert versehentliche Vollabzuege
const MAX_LIMIT = 5000;
const DEFAULT_LIMIT = 1000;

/**
 * Parst limit/offset zu sicheren Ganzzahlen.
 */
function parsePaging(limitRaw, offsetRaw) {
    let limit = Number.parseInt(limitRaw, 10);
    if (!Number.isFinite(limit) || limit <= 0) limit = DEFAULT_LIMIT;
    if (limit > MAX_LIMIT) limit = MAX_LIMIT;

    let offset = Number.parseInt(offsetRaw, 10);
    if (!Number.isFinite(offset) || offset < 0) offset = 0;

    return { limit, offset };
}

const createCrudRouter = (tableName, options = {}) => {
    const router = express.Router();

    const {
        module: moduleName = tableName,
        idColumn = 'id',
        selectColumns = '*',
        orderBy = 'id DESC',
        searchColumns = [],
        // Optionaler Haken, der VOR dem UPDATE in derselben Transaktion
        // laeuft - zum Setzen von Transaktionsvariablen, die ein Trigger
        // danach liest. Siehe routes/projects.js (Budget-Grund).
        // Darf req.body veraendern; die Spaltenliste wird erst danach
        // bestimmt. Ohne Haken laeuft das UPDATE wie bisher ohne
        // Transaktion.
        vorUpdate = null,
        // Name der Spalte fuer das Soft-Delete, z.B. 'deleted_at'.
        //
        // Ist sie gesetzt, gilt fuer diese Tabelle:
        //   - GET / und GET /:id liefern geloeschte Zeilen nicht mehr aus
        //   - DELETE /:id loescht nicht, sondern setzt die Spalte (und
        //     <spalte ohne _at>_by, falls es sie gibt)
        //
        // Ohne die Option bleibt alles wie bisher: hartes DELETE und
        // keine Filterung. Das ist Absicht - nicht jede Tabelle mit
        // einer deleted_at-Spalte soll sie auch so benutzen.
        softDeleteSpalte = null,
        // Zusaetzliche WHERE-Bedingung pro Request, siehe Kopfkommentar
        // Punkt 6. Signatur: async (req, ab) => ({ sql, werte }).
        zusatzFilter = null
    } = options;

    /**
     * Holt die zusaetzliche Bedingung fuer diesen Request.
     * @param {object} req
     * @param {number} ab Nummer des ersten freien Platzhalters
     * @returns {Promise<{sql: string|null, werte: any[]}>}
     */
    async function zusatzBedingung(req, ab) {
        if (!zusatzFilter) return { sql: null, werte: [] };
        const ergebnis = await zusatzFilter(req, ab);
        if (!ergebnis || !ergebnis.sql) return { sql: null, werte: [] };
        return { sql: ergebnis.sql, werte: ergebnis.werte || [] };
    }

    // -----------------------------------------------------------------
    // Welche Spalten koennen wir wirklich ausliefern?
    // -----------------------------------------------------------------
    //
    // selectColumns steht im Code, die Tabelle in der Datenbank - und
    // zwischen beiden liegt manchmal eine Migration, die noch nicht
    // eingespielt ist. Dann scheiterte bisher JEDE Abfrage dieser
    // Tabelle mit HTTP 500, und die Oberflaeche zeigte eine leere
    // Liste: am 28.10.2026 die ganze Mitarbeiterverwaltung, weil
    // users.updated_by erst mit der Migration dazukommt.
    //
    // Eine fehlende Spalte ist das kleinere Uebel als eine leere Seite:
    // sie wird ausgelassen und einmal pro Prozess gemeldet. Das Ergebnis
    // wird gemerkt - nach einer Migration also, wie beim Spaltencache,
    // "pm2 restart kunstmeran-api".
    let selectAufgeloest = null;

    async function selectListe(pool) {
        if (selectColumns === '*') return '*';
        if (selectAufgeloest !== null) return selectAufgeloest;

        const gewuenscht = selectColumns.split(',')
            .map((s) => s.trim())
            .filter((s) => s !== '');

        try {
            const { map } = await spaltenDerTabelle(pool, tableName);
            const vorhanden = gewuenscht.filter((s) => map.has(s.toLowerCase()));
            const fehlend = gewuenscht.filter((s) => !map.has(s.toLowerCase()));

            if (fehlend.length > 0) {
                console.warn(`[${tableName}] Diese Spalten gibt es (noch) nicht und sie `
                    + `werden ausgelassen: ${fehlend.join(', ')}. `
                    + 'Fehlt eine Migration? Danach die API neu starten.');
            }

            selectAufgeloest = vorhanden.length > 0
                ? vorhanden.map(quoteIdent).join(', ')
                : '*';
        } catch (err) {
            // Schema nicht lesbar: lieber wie bisher weitermachen als
            // gar nicht antworten.
            console.warn(`[${tableName}] Spalten nicht pruefbar: ${err.message}`);
            selectAufgeloest = selectColumns;
        }

        return selectAufgeloest;
    }

    // Bedingung, die geloeschte Zeilen ausschliesst - oder null.
    const nichtGeloescht = softDeleteSpalte
        ? `${quoteIdent(softDeleteSpalte)} IS NULL`
        : null;

    // -----------------------------------------------------------------
    // GET /  - Liste mit Suche, Filtern und Paging
    // -----------------------------------------------------------------
    router.get('/', requireAuth, requirePermission(moduleName, 'read'), async (req, res) => {
        const pool = req.app.locals.pool;
        const { limit: limitRaw, offset: offsetRaw, search, ...filters } = req.query;
        const { limit, offset } = parsePaging(limitRaw, offsetRaw);

        try {
            const values = [];
            const conditions = [];

            if (nichtGeloescht) conditions.push(nichtGeloescht);

            // Freitextsuche ueber die im Code definierten Suchspalten
            if (search && searchColumns.length > 0) {
                const searchConditions = searchColumns.map((col) => {
                    values.push(`%${search}%`);
                    return `${quoteIdent(col)} ILIKE $${values.length}`;
                });
                conditions.push(`(${searchConditions.join(' OR ')})`);
            }

            // Gleichheitsfilter aus der Query - Spaltennamen gegen Schema pruefen
            const filterKeys = Object.keys(filters).filter(
                (key) => filters[key] !== undefined && filters[key] !== ''
            );
            if (filterKeys.length > 0) {
                const gepruefteFilter = await pruefeSpalten(pool, tableName, filterKeys);
                gepruefteFilter.forEach((spalte, i) => {
                    values.push(filters[filterKeys[i]]);
                    conditions.push(`${quoteIdent(spalte)} = $${values.length}`);
                });
            }

            // Zum Schluss, damit die Platzhalter der Filter oben
            // unveraendert bleiben.
            const zusatz = await zusatzBedingung(req, values.length + 1);
            if (zusatz.sql) {
                conditions.push(zusatz.sql);
                values.push(...zusatz.werte);
            }

            const spalten = await selectListe(pool);
            let query = `SELECT ${spalten} FROM ${quoteIdent(tableName)}`;
            if (conditions.length > 0) {
                query += ' WHERE ' + conditions.join(' AND ');
            }
            query += ` ORDER BY ${orderBy} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`;
            values.push(limit, offset);

            const result = await pool.query(query, values);
            res.json(result.rows);
        } catch (err) {
            antworteFehler(res, err, `GET ${tableName}`);
        }
    });

    // -----------------------------------------------------------------
    // GET /:id
    // -----------------------------------------------------------------
    router.get('/:id', requireAuth, requirePermission(moduleName, 'read'), async (req, res) => {
        const pool = req.app.locals.pool;
        try {
            const zusatz = await zusatzBedingung(req, 2);
            const result = await pool.query(
                `SELECT ${await selectListe(pool)} FROM ${quoteIdent(tableName)} WHERE ${quoteIdent(idColumn)} = $1`
                + (nichtGeloescht ? ` AND ${nichtGeloescht}` : '')
                + (zusatz.sql ? ` AND ${zusatz.sql}` : ''),
                [req.params.id, ...zusatz.werte]
            );
            if (result.rows.length === 0) {
                return res.status(404).json({ error: 'Not found' });
            }
            res.json(result.rows[0]);
        } catch (err) {
            antworteFehler(res, err, `GET ${tableName}/${req.params.id}`);
        }
    });

    // -----------------------------------------------------------------
    // POST /  - Anlegen
    // -----------------------------------------------------------------
    router.post('/', requireAuth, requirePermission(moduleName, 'write'), async (req, res) => {
        const pool = req.app.locals.pool;
        const data = req.body || {};

        try {
            const roheSpalten = Object.keys(data);
            const columns = await pruefeSpalten(pool, tableName, roheSpalten);

            const values = roheSpalten.map((col) => data[col]);
            const placeholders = values.map((_, i) => `$${i + 1}`);

            const result = await pool.query(
                `INSERT INTO ${quoteIdent(tableName)} (${columns.map(quoteIdent).join(', ')})
                 VALUES (${placeholders.join(', ')})
                 RETURNING ${await selectListe(pool)}`,
                values
            );
            res.status(201).json(result.rows[0]);
        } catch (err) {
            antworteFehler(res, err, `POST ${tableName}`);
        }
    });

    // -----------------------------------------------------------------
    // PUT /:id und PATCH /:id - gemeinsamer Handler
    // Beide setzen nur die uebergebenen Felder (Teil-Update).
    // -----------------------------------------------------------------
    const updateHandler = async (req, res) => {
        const pool = req.app.locals.pool;

        // Mit Haken in einer Transaktion auf einem eigenen Client, damit
        // SET LOCAL / set_config(..., true) und das UPDATE garantiert
        // dieselbe Verbindung benutzen. Ohne Haken wie bisher direkt
        // ueber den Pool.
        const client = vorUpdate ? await pool.connect() : null;

        try {
            if (client) {
                await client.query('BEGIN');
                await vorUpdate(client, req);
            }

            // Erst nach dem Haken lesen - er darf Felder entfernen, die
            // keine Spalten sind (z. B. eine Begruendung).
            const data = req.body || {};
            const roheSpalten = Object.keys(data);
            if (roheSpalten.length === 0) {
                if (client) await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Keine aenderbaren Felder uebergeben' });
            }

            const ausfuehren = client || pool;
            const columns = await pruefeSpalten(ausfuehren, tableName, roheSpalten);

            const values = roheSpalten.map((col) => data[col]);
            const setClause = columns
                .map((col, i) => `${quoteIdent(col)} = $${i + 1}`)
                .join(', ');

            values.push(req.params.id);
            const idPlatz = values.length;

            // Eine Zeile, die der Benutzer nicht sehen darf, darf er
            // auch nicht aendern - sonst waere die Einschraenkung nur
            // eine Anzeigesache.
            const zusatz = await zusatzBedingung(req, values.length + 1);
            if (zusatz.sql) values.push(...zusatz.werte);

            const result = await ausfuehren.query(
                `UPDATE ${quoteIdent(tableName)}
                    SET ${setClause}
                  WHERE ${quoteIdent(idColumn)} = $${idPlatz}`
                + (zusatz.sql ? ` AND ${zusatz.sql}` : '')
                + `
                 RETURNING ${await selectListe(pool)}`,
                values
            );

            if (result.rows.length === 0) {
                if (client) await client.query('ROLLBACK');
                return res.status(404).json({ error: 'Not found' });
            }

            if (client) await client.query('COMMIT');
            res.json(result.rows[0]);
        } catch (err) {
            if (client) {
                try {
                    await client.query('ROLLBACK');
                } catch (rollbackFehler) {
                    console.error('ROLLBACK fehlgeschlagen:', rollbackFehler.message);
                }
            }
            antworteFehler(res, err, `${req.method} ${tableName}/${req.params.id}`);
        } finally {
            if (client) client.release();
        }
    };

    router.put('/:id', requireAuth, requirePermission(moduleName, 'write'), updateHandler);
    router.patch('/:id', requireAuth, requirePermission(moduleName, 'write'), updateHandler);

    // -----------------------------------------------------------------
    // DELETE /:id
    // -----------------------------------------------------------------
    router.delete('/:id', requireAuth, requirePermission(moduleName, 'delete'), async (req, res) => {
        const pool = req.app.locals.pool;
        try {
            let result;
            // Wird nach den eigenen Platzhaltern der beiden Varianten
            // eingehaengt - deshalb jeweils erst dort berechnet.
            let zusatz;

            if (softDeleteSpalte) {
                // Soft-Delete: die Zeile bleibt stehen, mit Zeitpunkt und
                // Benutzer. Wer es war, ist bei einem Projekt mit Budget
                // und Kosten die Frage, die hinterher gestellt wird.
                //
                // Die _by-Spalte gibt es nicht ueberall, deshalb wird sie
                // gegen das Schema geprueft statt angenommen.
                const bySpalte = softDeleteSpalte.replace(/_at$/, '_by');
                let setzen = `${quoteIdent(softDeleteSpalte)} = NOW()`;
                const werte = [req.params.id];

                try {
                    await pruefeSpalten(pool, tableName, [bySpalte]);
                    werte.push(req.user.id);
                    setzen += `, ${quoteIdent(bySpalte)} = $2`;
                } catch (e) {
                    // Spalte gibt es nicht - dann eben nur der Zeitpunkt.
                }

                zusatz = await zusatzBedingung(req, werte.length + 1);
                if (zusatz.sql) werte.push(...zusatz.werte);

                result = await pool.query(
                    `UPDATE ${quoteIdent(tableName)} SET ${setzen}
                      WHERE ${quoteIdent(idColumn)} = $1 AND ${nichtGeloescht}`
                    + (zusatz.sql ? ` AND ${zusatz.sql}` : '')
                    + `
                      RETURNING ${await selectListe(pool)}`,
                    werte
                );
            } else {
                zusatz = await zusatzBedingung(req, 2);
                result = await pool.query(
                    `DELETE FROM ${quoteIdent(tableName)} WHERE ${quoteIdent(idColumn)} = $1`
                    + (zusatz.sql ? ` AND ${zusatz.sql}` : '')
                    + ` RETURNING ${await selectListe(pool)}`,
                    [req.params.id, ...zusatz.werte]
                );
            }

            if (result.rows.length === 0) {
                return res.status(404).json({ error: 'Not found' });
            }
            res.json({ success: true, deleted: result.rows[0] });
        } catch (err) {
            antworteFehler(res, err, `DELETE ${tableName}/${req.params.id}`);
        }
    });

    return router;
};

module.exports = { createCrudRouter };
