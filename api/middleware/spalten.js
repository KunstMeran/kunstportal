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
// =====================================================================

// tabelle -> Map(kleingeschrieben -> tatsaechlicher Spaltenname)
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
        `SELECT column_name
           FROM information_schema.columns
          WHERE table_schema = ANY (current_schemas(false))
            AND table_name = $1`,
        [tabelle]
    );

    if (result.rows.length === 0) {
        throw new Error(`Tabelle "${tabelle}" nicht im Schema gefunden`);
    }

    const map = new Map(result.rows.map((r) => [r.column_name.toLowerCase(), r.column_name]));
    spaltenCache.set(tabelle, map);
    return map;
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

    const map = await spaltenDerTabelle(db, tabelle);
    const geprueft = [];
    const unbekannt = [];

    for (const name of namen) {
        const treffer = map.get(String(name).toLowerCase());
        if (treffer) {
            geprueft.push(treffer);
        } else {
            unbekannt.push(name);
        }
    }

    if (unbekannt.length > 0) {
        const err = new Error(
            `Unbekannte Spalte(n) fuer ${tabelle}: ${unbekannt.join(', ')}`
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
function antworteFehler(res, err, kontext) {
    if (err && err.status === 400) {
        return res.status(400).json({ error: err.message });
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
    antworteFehler
};
