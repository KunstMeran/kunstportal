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
// Hinweis: selectColumns, orderBy, idColumn und searchColumns stammen aus
// dem Code (options), nicht vom Client, und werden daher unveraendert
// uebernommen. Wer hier Werte aus einem Request einsetzt, muss sie selbst
// validieren.
// =====================================================================

const express = require('express');
const { requireAuth, requirePermission } = require('./auth');

// Obergrenze fuer ?limit= - verhindert versehentliche Vollabzuege
const MAX_LIMIT = 5000;
const DEFAULT_LIMIT = 1000;

// Cache: tableName -> Set<spaltenname>
const columnCache = new Map();

/**
 * Quotet einen Spaltennamen als SQL-Identifier.
 * Nur nach erfolgreicher Schema-Pruefung verwenden.
 */
const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;

/**
 * Liest die Spaltennamen einer Tabelle aus dem Schema und cacht sie.
 * Der Cache gilt pro Prozess; nach einer Migration mit neuen Spalten
 * muss die API neu gestartet werden (pm2 restart kunstmeran-api).
 */
async function getTableColumns(pool, tableName) {
    if (columnCache.has(tableName)) {
        return columnCache.get(tableName);
    }

    const result = await pool.query(
        `SELECT column_name
           FROM information_schema.columns
          WHERE table_schema = ANY (current_schemas(false))
            AND table_name = $1`,
        [tableName]
    );

    if (result.rows.length === 0) {
        throw new Error(`Tabelle "${tableName}" nicht im Schema gefunden`);
    }

    const columns = new Set(result.rows.map((row) => row.column_name));
    columnCache.set(tableName, columns);
    return columns;
}

/**
 * Prueft eine Liste von Spaltennamen gegen das Tabellenschema.
 * Wirft bei Treffern einen Fehler mit status 400.
 */
function assertKnownColumns(names, allowedColumns, tableName) {
    const unknown = names.filter((name) => !allowedColumns.has(name));
    if (unknown.length > 0) {
        const err = new Error(
            `Unbekannte Spalte(n) fuer ${tableName}: ${unknown.join(', ')}`
        );
        err.status = 400;
        throw err;
    }
}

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

/**
 * Einheitliche Fehlerantwort.
 * 400er sind eigene, unbedenkliche Meldungen und gehen immer raus.
 * Alles andere wird geloggt; der Client bekommt in Produktion nur eine
 * generische Meldung (keine SQL-/Schema-Details).
 */
function respondError(res, err, context) {
    if (err.status === 400) {
        return res.status(400).json({ error: err.message });
    }
    console.error(`${context} error:`, err);
    return res.status(500).json({
        error: process.env.NODE_ENV === 'production'
            ? 'Interner Serverfehler'
            : err.message
    });
}

const createCrudRouter = (tableName, options = {}) => {
    const router = express.Router();

    const {
        module: moduleName = tableName,
        idColumn = 'id',
        selectColumns = '*',
        orderBy = 'id DESC',
        searchColumns = []
    } = options;

    // -----------------------------------------------------------------
    // GET /  - Liste mit Suche, Filtern und Paging
    // -----------------------------------------------------------------
    router.get('/', requireAuth, requirePermission(moduleName, 'read'), async (req, res) => {
        const pool = req.app.locals.pool;
        const { limit: limitRaw, offset: offsetRaw, search, ...filters } = req.query;
        const { limit, offset } = parsePaging(limitRaw, offsetRaw);

        try {
            const allowedColumns = await getTableColumns(pool, tableName);

            const values = [];
            const conditions = [];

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
            assertKnownColumns(filterKeys, allowedColumns, tableName);

            filterKeys.forEach((key) => {
                values.push(filters[key]);
                conditions.push(`${quoteIdent(key)} = $${values.length}`);
            });

            let query = `SELECT ${selectColumns} FROM ${quoteIdent(tableName)}`;
            if (conditions.length > 0) {
                query += ' WHERE ' + conditions.join(' AND ');
            }
            query += ` ORDER BY ${orderBy} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`;
            values.push(limit, offset);

            const result = await pool.query(query, values);
            res.json(result.rows);
        } catch (err) {
            respondError(res, err, `GET ${tableName}`);
        }
    });

    // -----------------------------------------------------------------
    // GET /:id
    // -----------------------------------------------------------------
    router.get('/:id', requireAuth, requirePermission(moduleName, 'read'), async (req, res) => {
        const pool = req.app.locals.pool;
        try {
            const result = await pool.query(
                `SELECT ${selectColumns} FROM ${quoteIdent(tableName)} WHERE ${quoteIdent(idColumn)} = $1`,
                [req.params.id]
            );
            if (result.rows.length === 0) {
                return res.status(404).json({ error: 'Not found' });
            }
            res.json(result.rows[0]);
        } catch (err) {
            respondError(res, err, `GET ${tableName}/${req.params.id}`);
        }
    });

    // -----------------------------------------------------------------
    // POST /  - Anlegen
    // -----------------------------------------------------------------
    router.post('/', requireAuth, requirePermission(moduleName, 'write'), async (req, res) => {
        const pool = req.app.locals.pool;
        const data = req.body || {};

        try {
            const columns = Object.keys(data);
            if (columns.length === 0) {
                const err = new Error('Keine Daten uebergeben');
                err.status = 400;
                throw err;
            }

            const allowedColumns = await getTableColumns(pool, tableName);
            assertKnownColumns(columns, allowedColumns, tableName);

            const values = columns.map((col) => data[col]);
            const placeholders = values.map((_, i) => `$${i + 1}`);

            const result = await pool.query(
                `INSERT INTO ${quoteIdent(tableName)} (${columns.map(quoteIdent).join(', ')})
                 VALUES (${placeholders.join(', ')})
                 RETURNING ${selectColumns}`,
                values
            );
            res.status(201).json(result.rows[0]);
        } catch (err) {
            respondError(res, err, `POST ${tableName}`);
        }
    });

    // -----------------------------------------------------------------
    // PUT /:id und PATCH /:id - gemeinsamer Handler
    // Beide setzen nur die uebergebenen Felder (Teil-Update).
    // -----------------------------------------------------------------
    const updateHandler = async (req, res) => {
        const pool = req.app.locals.pool;
        const data = req.body || {};

        try {
            const columns = Object.keys(data);
            if (columns.length === 0) {
                const err = new Error('Keine Daten uebergeben');
                err.status = 400;
                throw err;
            }

            const allowedColumns = await getTableColumns(pool, tableName);
            assertKnownColumns(columns, allowedColumns, tableName);

            const values = columns.map((col) => data[col]);
            const setClause = columns
                .map((col, i) => `${quoteIdent(col)} = $${i + 1}`)
                .join(', ');

            values.push(req.params.id);
            const result = await pool.query(
                `UPDATE ${quoteIdent(tableName)}
                    SET ${setClause}
                  WHERE ${quoteIdent(idColumn)} = $${values.length}
                 RETURNING ${selectColumns}`,
                values
            );

            if (result.rows.length === 0) {
                return res.status(404).json({ error: 'Not found' });
            }
            res.json(result.rows[0]);
        } catch (err) {
            respondError(res, err, `${req.method} ${tableName}/${req.params.id}`);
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
            const result = await pool.query(
                `DELETE FROM ${quoteIdent(tableName)} WHERE ${quoteIdent(idColumn)} = $1 RETURNING ${selectColumns}`,
                [req.params.id]
            );
            if (result.rows.length === 0) {
                return res.status(404).json({ error: 'Not found' });
            }
            res.json({ success: true, deleted: result.rows[0] });
        } catch (err) {
            respondError(res, err, `DELETE ${tableName}/${req.params.id}`);
        }
    });

    return router;
};

module.exports = { createCrudRouter };
