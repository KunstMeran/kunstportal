// =====================================================================
// Pruefung von Spaltennamen aus Requests
// =====================================================================
//
// Problem, das dieses Modul loest:
// In vielen Routen werden Spaltennamen direkt aus req.body uebernommen
// und ins SQL interpoliert:
//
//     const columns = Object.keys(data);
//     `INSERT INTO tabelle (${columns.join(', ')}) VALUES (...)`
//     `UPDATE tabelle SET ${columns.map((c,i) => `${c} = $${i+1}`)}`
//
// Die WERTE sind dabei parametrisiert, die NAMEN nicht. Ein Benutzer mit
// Schreibrechten auf irgendeinem Modul kann darueber beliebiges SQL
// einschleusen und damit die Rollentrennung aushebeln.
//
// Behoben am 26.10.2026: zuerst in middleware/crud.js, danach - mit
// diesem gemeinsamen Helfer - in allen handgeschriebenen Routen.
//
// Vorgehen: jeder von aussen kommende Spaltenname wird gegen das echte
// Tabellenschema geprueft (information_schema, pro Tabelle gecacht) und
// auf die dort hinterlegte Schreibweise abgebildet. Unbekannte Spalten
// fuehren zu HTTP 400 statt in das SQL.
//
// Hinweis zum Cache: er gilt pro Prozess. Nach einer Migration mit neuen
// Spalten die API neu starten (pm2 restart kunstmeran-api).
//
// Generierte Spalten (GENERATED ALWAYS AS ... STORED) sind im Schema
// vorhanden, aber nicht beschreibbar - PostgreSQL bricht ein UPDATE
// darauf mit "can only be updated to DEFAULT" ab, also mit HTTP 500.
// Sie werden deshalb beim Schreiben wie eine unbekannte Spalte
// behandelt, nur mit eigener Meldung. Erste davon ist
// datev_bookings.betrag_effektiv (siehe
// database/migrations/20261026h_betrag-korrigiert.sql).
// =====================================================================

// tabelle -> { map: Map(kleingeschrieben -> Spaltenname), generiert: Set }
const spaltenCache = new Map();

/**
 * Quotet einen Bezeichner. Nur mit geprueften Namen verwenden.
 */
const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;

/**
 * Liest die Spalten einer Tabelle aus dem Schema und cacht sie.
 * @param {object} db Pool oder Client (beides hat .query)
 */
async function spaltenDerTabelle(db, tabelle) {
    if (spaltenCache.has(tabelle)) {
        return spaltenCache.get(tabelle);
    }

    const result = await db.query(
        `SELECT column_name, is_generated
           FROM information_schema.columns
          WHERE table_schema = ANY (current_schemas(false))
            AND table_name = $1`,
        [tabelle]
    );

    if (result.rows.length === 0) {
        throw new Error(`Tabelle "${tabelle}" nicht im Schema gefunden`);
    }

    const eintrag = {
        map: new Map(result.rows.map((r) => [r.column_name.toLowerCase(), r.column_name])),
        // is_generated ist 'ALWAYS' oder 'NEVER'. Aeltere PostgreSQL-
        // Versionen und Testdoubles liefern die Spalte unter Umstaenden
        // nicht mit - dann gilt nichts als generiert.
        generiert: new Set(
            result.rows
                .filter((r) => r.is_generated === 'ALWAYS')
                .map((r) => r.column_name.toLowerCase())
        )
    };
    spaltenCache.set(tabelle, eintrag);
    return eintrag;
}

/**
 * Prueft Spaltennamen und gibt sie in der Schreibweise des Schemas
 * zurueck - in derselben Reihenfolge wie uebergeben, damit die
 * zugehoerigen Werte weiter passen.
 *
 * Die Abbildung ueber Kleinschreibung ist Absicht: PostgreSQL faltet
 * unquotierte Bezeichner ohnehin auf Kleinbuchstaben, ein Aufrufer, der
 * bisher "Betrag" geschickt hat, funktioniert damit unveraendert.
 *
 * @throws {Error} mit status 400, wenn eine Spalte unbekannt ist
 * @returns {Promise<string[]>} gepruefte Spaltennamen
 */
async function pruefeSpalten(db, tabelle, namen) {
    if (!Array.isArray(namen) || namen.length === 0) {
        const err = new Error('Keine Daten uebergeben');
        err.status = 400;
        throw err;
    }

    const { map, generiert } = await spaltenDerTabelle(db, tabelle);
    const geprueft = [];
    const unbekannt = [];
    const berechnet = [];

    for (const name of namen) {
        const klein = String(name).toLowerCase();
        const treffer = map.get(klein);
        if (!treffer) {
            unbekannt.push(name);
        } else if (generiert.has(klein)) {
            berechnet.push(treffer);
        } else {
            geprueft.push(treffer);
        }
    }

    if (unbekannt.length > 0) {
        const err = new Error(
            `Unbekannte Spalte(n) fuer ${tabelle}: ${unbekannt.join(', ')}`
        );
        err.status = 400;
        throw err;
    }

    if (berechnet.length > 0) {
        const err = new Error(
            `Berechnete Spalte(n) fuer ${tabelle} koennen nicht geschrieben werden: `
            + berechnet.join(', ')
        );
        err.status = 400;
        throw err;
    }

    return geprueft;
}

/**
 * Wie pruefeSpalten, liefert aber direkt die gequoteten Bezeichner.
 */
async function pruefeUndQuote(db, tabelle, namen) {
    const geprueft = await pruefeSpalten(db, tabelle, namen);
    return geprueft.map(quoteIdent);
}

/**
 * Einheitliche Fehlerantwort fuer Routen.
 *
 * 400 sind eigene, unbedenkliche Meldungen und gehen immer raus.
 * Alles andere wird geloggt; der Client bekommt in Produktion nur eine
 * generische Meldung, damit keine SQL- oder Schemadetails nach aussen
 * gelangen.
 */
/**
 * Wer hat zuletzt geaendert? (16.12.2026)
 *
 * Gemeldet: In der Projektansicht steht bei fast allen DATEV-Zeilen kein
 * Bearbeiter. Ursache: PUT /datev/:id und PUT /invoices/:id (PL,
 * Kostentyp, Stand, Notiz, bezahlt) schrieben updated_by nur, wenn das
 * Frontend es mitschickte - und das tat es dort nie.
 *
 * Ergaenzt updated_at und updated_by, wenn die Tabelle die Spalten hat
 * und der Request sie nicht selbst setzt. Der Benutzer kommt aus der
 * Session, nicht aus dem Request.
 *
 * @param {object} db - Pool oder Client
 * @param {string} tabelle
 * @param {object} daten - wird ergaenzt und zurueckgegeben
 * @param {string|null} userId
 */
async function ergaenzeAudit(db, tabelle, daten, userId) {
    const schema = await spaltenDerTabelle(db, tabelle);
    if (schema.map.has('updated_at') && daten.updated_at === undefined) {
        daten.updated_at = new Date().toISOString();
    }
    if (userId && schema.map.has('updated_by') && daten.updated_by === undefined) {
        daten.updated_by = userId;
    }
    return daten;
}

// Status, die mit ihrer eigenen Meldung an den Client gehen. 403 seit
// 16.12.2026 (Recht "Projektbudget ändern", routes/projects.js).
const DURCHGEREICHTE_STATUS = [400, 403, 404, 409];

function antworteFehler(res, err, kontext) {
    if (err && DURCHGEREICHTE_STATUS.includes(err.status)) {
        return res.status(err.status).json({ error: err.message });
    }
    console.error(`${kontext} error:`, err);
    return res.status(500).json({
        error: process.env.NODE_ENV === 'production'
            ? 'Interner Serverfehler'
            : err.message
    });
}

module.exports = {
    quoteIdent,
    spaltenDerTabelle,
    pruefeSpalten,
    pruefeUndQuote,
    antworteFehler,
    ergaenzeAudit
};
