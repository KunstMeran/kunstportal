// =====================================================================
// Zahlungsarten
// =====================================================================
//
// Die vier Schluessel stehen so in der Datenbank
// (database/migrations/20261102b_zahlungsarten.sql), in der API und im
// Frontend. Reihenfolge = Anzeigereihenfolge in der Oberflaeche.
//
//   ueberweisung   Ueberweisung
//   kreditkarte    Kreditkarte
//   bar            Bar / Kassa
//   sepa           SEPA-Lastschrift
//
// Wer eine Rechnung als bezahlt markieren darf und mit welchen Arten,
// steht pro Workspace (workspaces.zahlungsarten) und wird in der Sicht
// user_permissions als VEREINIGUNGSMENGE aller Workspaces des Benutzers
// zusammengefasst. Admins (users.role = 'admin') duerfen immer alle
// vier - das steht nicht in der Datenbank, sondern hier.
// =====================================================================
const ZAHLUNGSARTEN = ['ueberweisung', 'kreditkarte', 'bar', 'sepa'];

const { spaltenDerTabelle } = require('./spalten');

/**
 * Macht aus einem beliebigen Wert eine saubere Liste von
 * Zahlungsart-Schluesseln: nur die vier bekannten, ohne Doppelte, in
 * der Reihenfolge von ZAHLUNGSARTEN. Unbekanntes wird verworfen.
 *
 * Gebraucht an zwei Stellen: beim Lesen aus der Datenbank (dort kann
 * NULL stehen) und beim Annehmen aus einem Request (dort kann alles
 * stehen).
 *
 * @param {*} wert Array, einzelner Schluessel oder etwas anderes
 * @returns {string[]}
 */
const normalisiereZahlungsarten = (wert) => {
    const liste = Array.isArray(wert) ? wert : (wert ? [wert] : []);
    const gewollt = new Set(liste.map((z) => String(z).trim().toLowerCase()));
    return ZAHLUNGSARTEN.filter((z) => gewollt.has(z));
};

/**
 * Welche Zahlungsarten darf dieser Benutzer verwenden?
 *
 * Admins alle vier, alle anderen die Vereinigungsmenge ihrer
 * Workspaces. Leeres Array heisst: darf Rechnungen nicht als bezahlt
 * markieren.
 *
 * @param {object} req Request, nach requirePermission
 * @returns {string[]}
 */
const erlaubteZahlungsarten = (req) => {
    if (req.permissions && req.permissions.is_admin) {
        return [...ZAHLUNGSARTEN];
    }
    return normalisiereZahlungsarten(req.permissions && req.permissions.zahlungsarten);
};

// =====================================================================
// Sichtbarkeit von Projekten
// =====================================================================
//
// Pro Projekt einstellbar, welche Workspaces es sehen
// (database/migrations/20261102c_projekt-sichtbarkeit.sql):
//
//   projects.sichtbarkeit        'alle' | 'workspaces' | 'admin'
//   projects.sichtbar_workspaces uuid[] - nur bei 'workspaces' ausgewertet
//
// Regeln (festgelegt am 02.11.2026):
//   - Vorgabe ist 'alle': jeder mit Lesezugriff auf das Modul "projekte"
//     sieht das Projekt.
//   - 'workspaces': sichtbar, wenn sich sichtbar_workspaces mit den
//     Workspaces des Benutzers schneidet. EINE Uebereinstimmung genuegt.
//   - 'admin': nur users.role = 'admin'.
//   - Admins sehen immer alles - unabhaengig von der Einstellung. Das
//     steht hier und nicht in der Datenbank, weil die Rolle in
//     requirePermission frisch gelesen wird.
//
// Wer ein Projekt nicht sehen darf, bekommt 404 und nicht 403: ein 403
// wuerde bestaetigen, dass das Projekt existiert.
// =====================================================================
const PROJEKT_SICHTBARKEIT = ['alle', 'workspaces', 'admin'];

/**
 * Macht aus einem beliebigen Wert eine gueltige Sichtbarkeitsstufe
 * oder null (= keine Angabe / unbekannter Wert).
 *
 * @param {*} wert
 * @returns {string|null}
 */
const normalisiereSichtbarkeit = (wert) => {
    const stufe = String(wert === null || wert === undefined ? '' : wert).trim().toLowerCase();
    return PROJEKT_SICHTBARKEIT.includes(stufe) ? stufe : null;
};

/**
 * Die Workspaces eines Benutzers - nur die aktiven.
 *
 * Die Sicht user_permissions aggregiert die Workspaces weg (MAX /
 * BOOL_OR), fuer die Sichtbarkeit brauchen wir die einzelnen IDs.
 *
 * @param {object} db Pool oder Client
 * @param {string} userId
 * @returns {Promise<string[]>}
 */
async function workspaceIds(db, userId) {
    try {
        const result = await db.query(
            `SELECT uw.workspace_id
               FROM user_workspaces uw
               JOIN workspaces w ON w.id = uw.workspace_id AND w.is_active = true
              WHERE uw.user_id = $1`,
            [userId]
        );
        return result.rows.map((z) => z.workspace_id).filter((id) => id !== null && id !== undefined);
    } catch (err) {
        // Lieber ohne Workspaces weitermachen als die ganze Anfrage
        // verlieren: ohne IDs sieht der Benutzer nur Projekte mit
        // sichtbarkeit = 'alle' - die sichere Richtung.
        console.warn('Workspaces des Benutzers nicht lesbar:', err.message);
        return [];
    }
}

// Gibt es die beiden Spalten schon? Ohne eingespielte Migration wuerde
// eine WHERE-Bedingung darauf JEDE Projektabfrage mit HTTP 500
// beenden - dieselbe Ueberlegung wie bei den Select-Spalten in
// middleware/crud.js: eine fehlende Spalte ist das kleinere Uebel als
// eine leere Seite. Ergebnis wird gemerkt, nach der Migration also
// "pm2 restart kunstmeran-api".
let sichtbarkeitSpaltenDa = null;

async function sichtbarkeitNutzbar(db) {
    if (sichtbarkeitSpaltenDa !== null) return sichtbarkeitSpaltenDa;
    try {
        const { map } = await spaltenDerTabelle(db, 'projects');
        sichtbarkeitSpaltenDa = map.has('sichtbarkeit') && map.has('sichtbar_workspaces');
        if (!sichtbarkeitSpaltenDa) {
            console.warn('[projects] sichtbarkeit/sichtbar_workspaces fehlen - '
                + 'die Projekt-Sichtbarkeit wird nicht angewendet. '
                + 'Fehlt die Migration 20261102c_projekt-sichtbarkeit.sql? Danach die API neu starten.');
        }
    } catch (err) {
        console.warn('[projects] Spalten nicht pruefbar:', err.message);
        sichtbarkeitSpaltenDa = false;
    }
    return sichtbarkeitSpaltenDa;
}

/**
 * SQL-Bedingung: darf dieser Benutzer dieses Projekt sehen?
 *
 * Liefert { sql, werte }. sql ist null, wenn nicht eingeschraenkt wird -
 * bei Admins und (als Notnagel) solange die Migration nicht eingespielt
 * ist. Der Aufrufer laesst die Bedingung dann einfach weg.
 *
 * Die Platzhalter werden ab `ab` numeriert, damit sich das Fragment in
 * eine bestehende Parameterliste einfuegen laesst. `prefix` ist der
 * Tabellenpraefix inkl. Punkt, z. B. "p." - leer, wenn die Spalten
 * unqualifiziert stehen.
 *
 * @param {object} req Request, nach requireAuth/requirePermission
 * @param {object} [optionen] { ab = 1, prefix = '' }
 * @returns {Promise<{sql: string|null, werte: any[]}>}
 */
const projektSichtbarkeit = async (req, optionen = {}) => {
    const { ab = 1, prefix = '' } = optionen;

    // Admins sehen immer alles.
    if (req.permissions && req.permissions.is_admin) return { sql: null, werte: [] };

    const pool = req.app && req.app.locals && req.app.locals.pool;
    if (!pool) return { sql: null, werte: [] };
    if (!(await sichtbarkeitNutzbar(pool))) return { sql: null, werte: [] };

    // Die IDs werden erst hier geladen, nicht schon in
    // requirePermission: die weit ueberwiegende Mehrheit der Anfragen
    // braucht sie nicht, und eine zusaetzliche Abfrage auf JEDER Anfrage
    // ist zu teuer fuer etwas, das nur Projekte betrifft. Liegen sie
    // schon an req.permissions.workspace_ids, werden sie von dort
    // genommen (mehrere Aufrufe in einer Anfrage).
    const ids = Array.isArray(req.permissions && req.permissions.workspace_ids)
        ? req.permissions.workspace_ids
        : await workspaceIds(pool, req.user && req.user.id);
    if (req.permissions) req.permissions.workspace_ids = ids;

    return {
        sql: `(${prefix}sichtbarkeit = 'alle'`
            + ` OR (${prefix}sichtbarkeit = 'workspaces'`
            + ` AND ${prefix}sichtbar_workspaces && $${ab}::uuid[]))`,
        werte: [ids]
    };
};

/**
 * SQL-Bedingung fuer eine Tabelle, die auf ein Projekt verweist
 * (costs.project_id, invoices.project_id, budget_entries.projekt_id,
 * datev_bookings.projekt_id, ...).
 *
 * Formuliert ist sie als AUSSCHLUSS und nicht als Einschluss:
 *
 *     NOT EXISTS (... das Projekt dazu ... AND NOT <sichtbar>)
 *
 * Damit bleiben Zeilen OHNE Projekt und Zeilen, deren Projektverweis ins
 * Leere zeigt, unveraendert sichtbar. Nur was nachweislich zu einem
 * Projekt gehoert, das dieser Benutzer nicht sehen darf, verschwindet.
 * Die Gegenrichtung (nur Zeilen mit sichtbarem Projekt) wuerde bei
 * datev_bookings jede Buchung ohne erkannte Kostenstelle verstecken -
 * das sind die meisten.
 *
 * @param {object} req
 * @param {object} optionen
 *   spalte  Spalte mit dem Projektverweis, z. B. "project_id" oder "b.projekt_id"
 *   ab      Nummer des ersten freien Platzhalters (Standard 1)
 *   text    true, wenn die Spalte die DATEV-Kostenstelle als Text haelt
 *           (datev_bookings.projekt_id) statt projects.id als uuid
 * @returns {Promise<{sql: string|null, werte: any[]}>}
 */
const projektZeileSichtbarSql = async (req, optionen = {}) => {
    const { spalte, ab = 1, text = false } = optionen;
    const { sql, werte } = await projektSichtbarkeit(req, { ab, prefix: 'p.' });
    if (!sql) return { sql: null, werte: [] };

    const verweis = text
        ? `COALESCE(p.datev_id, p.id::text) = ${spalte}`
        : `p.id = ${spalte}`;

    return {
        sql: `NOT EXISTS (SELECT 1 FROM projects p WHERE ${verweis} AND NOT ${sql})`,
        werte
    };
};

/**
 * Darf dieser Benutzer dieses Projekt sehen?
 *
 * Fuer die Unterrouten unter /projects/:id und fuer alles, was Daten zu
 * EINEM Projekt liefert: ein nicht sichtbares Projekt bekommt 404.
 *
 * Ein geloeschtes oder nicht existierendes Projekt zaehlt ebenfalls als
 * nicht sichtbar - die Antwort ist in beiden Faellen dieselbe.
 *
 * @param {object} req
 * @param {string} projektId
 * @returns {Promise<boolean>}
 */
const projektSichtbar = async (req, projektId) => {
    const pool = req.app && req.app.locals && req.app.locals.pool;
    if (!pool || !projektId) return false;

    const { sql, werte } = await projektSichtbarkeit(req, { ab: 2 });

    try {
        const result = await pool.query(
            'SELECT 1 FROM projects WHERE id = $1 AND deleted_at IS NULL'
            + (sql ? ` AND ${sql}` : ''),
            [projektId, ...werte]
        );
        return result.rows.length > 0;
    } catch (err) {
        // 22P02 = ungueltige Eingabesyntax fuer uuid. Eine kaputte ID ist
        // kein Serverfehler, sondern einfach kein sichtbares Projekt.
        if (err && err.code === '22P02') return false;
        throw err;
    }
};

/**
 * Express-Middleware fuer Routen mit /:id (oder /:projectId): bricht
 * mit 404 ab, wenn der Benutzer das Projekt nicht sehen darf.
 *
 * @param {string} [param] Name des Routenparameters
 */
const requireProjektSichtbar = (param = 'id') => async (req, res, next) => {
    try {
        if (await projektSichtbar(req, req.params[param])) return next();
        res.status(404).json({ error: 'Projekt nicht gefunden' });
    } catch (err) {
        console.error('Projekt-Sichtbarkeit konnte nicht geprueft werden:', err);
        res.status(500).json({ error: 'Pruefung der Sichtbarkeit fehlgeschlagen' });
    }
};

// ---------------------------------------------------------------------
// Admin-Rolle: Gross-/Kleinschreibung zaehlt nicht
// ---------------------------------------------------------------------
// In users.role steht "Admin", nicht "admin" - daneben "Mitarbeiter"
// und "user". Der Vergleich war bis 02.11.2026 zeichengenau
// (role === 'admin') und traf damit keinen einzigen der drei Admins.
// Aufgefallen ist es nie, weil Admins ueber ihre Workspaces ohnehin
// alles durften; erst die Projekt-Sichtbarkeit haengt allein an der
// Rolle - und da sahen Admins ihre internen Projekte nicht mehr.
//
// Das Frontend hat es immer schon klein verglichen
// (DataManager.isAdmin), deshalb dachten Oberflaeche und Server
// Unterschiedliches.
const istAdminRolle = (rolle) => String(rolle || '').trim().toLowerCase() === 'admin';

// Authentication middleware
const requireAuth = (req, res, next) => {
    if (!req.session || !req.session.user) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    // Make user available on req.user for convenience
    req.user = req.session.user;
    next();
};

// Permission check middleware
const requirePermission = (module, level = 'read') => {
    return async (req, res, next) => {
        if (!req.session || !req.session.user) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        const pool = req.app.locals.pool;
        const userId = req.session.user.id;

        try {
            // Admins (users.role = 'admin') dürfen immer alles – unabhängig von Workspaces.
            // Rolle frisch aus der DB lesen, damit Änderungen ohne neues Login greifen.
            const roleResult = await pool.query(
                'SELECT role FROM users WHERE id = $1',
                [userId]
            );
            if (istAdminRolle(roleResult.rows[0]?.role)) {
                const permResult = await pool.query(
                    'SELECT * FROM user_permissions WHERE user_id = $1',
                    [userId]
                );
                req.permissions = {
                    ...(permResult.rows[0] || {}),
                    rechnungen_nur_zugewiesene: false,
                    is_admin: true,
                    // Admins duerfen alle vier Zahlungsarten, unabhaengig
                    // davon, was in ihren Workspaces angekreuzt ist.
                    zahlungsarten: [...ZAHLUNGSARTEN]
                };
                return next();
            }

            const result = await pool.query(
                'SELECT * FROM user_permissions WHERE user_id = $1',
                [userId]
            );

            if (result.rows.length === 0) {
                return res.status(403).json({ error: 'No permissions found' });
            }

            const permissions = result.rows[0];
            const permissionKey = 'access_' + module;
            const userLevel = permissions[permissionKey];

            const levels = ['none', 'read', 'write', 'delete'];
            const requiredIndex = levels.indexOf(level);
            const userIndex = levels.indexOf(userLevel);

            if (userIndex < requiredIndex) {
                return res.status(403).json({ error: 'Insufficient permissions' });
            }

            req.permissions = {
                ...permissions,
                // Nur bekannte Schluessel durchlassen; NULL aus der Sicht
                // wird zum leeren Array.
                zahlungsarten: normalisiereZahlungsarten(permissions.zahlungsarten)
            };
            next();
        } catch (err) {
            console.error('Permission check error:', err);
            res.status(500).json({ error: 'Permission check failed' });
        }
    };
};

/**
 * Gilt fuer diesen Benutzer die Einschraenkung "nur zugewiesene
 * Rechnungen"?
 *
 * Die Einstellung steht pro Workspace (workspaces.rechnungen_nur_zugewiesene)
 * und wird in der Sicht user_permissions mit BOOL_OR zusammengefasst -
 * hat ein Benutzer mehrere Workspaces und einer davon vollen Zugriff,
 * greift die Einschraenkung NICHT.
 *
 * Bedeutung (festgelegt am 26.10.2026): der Benutzer sieht nur
 * Rechnungen, die einem Projekt zugeordnet sind. Rechnungen ohne Projekt
 * - typischerweise Verwaltung, Honorare, Personal - bleiben verborgen.
 *
 * Bis dahin wurde die Einstellung zwar gespeichert und angezeigt, aber
 * nirgends ausgewertet: weder im Backend noch im Frontend. Zwei
 * Workspaces hatten sie aktiv und verliessen sich auf eine Begrenzung,
 * die es nicht gab.
 *
 * Admins sind ausgenommen (middleware setzt dort is_admin und den Wert
 * auf false).
 *
 * @param {object} req Request, nach requirePermission
 * @returns {boolean}
 */
const nurZugewieseneRechnungen = (req) =>
    Boolean(req.permissions && req.permissions.rechnungen_nur_zugewiesene);

/**
 * SQL-Bedingung: ist diese Rechnung einem Projekt zugeordnet?
 *
 * Die Zuordnung haengt in der Praxis NICHT an der Rechnung, sondern an
 * der DATEV-Buchung. Stand 26.10.2026: von 340 Rechnungen hat keine
 * einzige ein project_id, aber 335 verweisen ueber linked_booking_id auf
 * eine Buchung, und dort steht projekt_id.
 *
 * Beruecksichtigt werden linked_booking_id und linked_datev_id - beide
 * haben einen Fremdschluessel auf datev_bookings(id). Die dritte Spalte
 * datev_buchung_id (integer, ohne Fremdschluessel) bleibt bewusst
 * aussen vor: ohne Fremdschluessel ist nicht gesichert, dass sie
 * dieselbe Nummerierung meint, und eine falsche Verknuepfung wuerde hier
 * Rechnungen freigeben, die verborgen bleiben sollen.
 *
 * projekt_id ist ein Textfeld und enthaelt DATEV-Projektnummern wie
 * "2601" - deshalb der Vergleich auch gegen den Leerstring.
 *
 * @param {string} prefix Tabellenpraefix inkl. Punkt, z. B. "i." -
 *                        leer, wenn die Spalten unqualifiziert stehen.
 */
const rechnungZugewiesenSql = (prefix = '') => `(
        ${prefix}project_id IS NOT NULL
        OR EXISTS (
            SELECT 1 FROM datev_bookings b
             WHERE b.id IN (${prefix}linked_booking_id, ${prefix}linked_datev_id)
               AND b.deleted_at IS NULL
               AND b.projekt_id IS NOT NULL
               AND b.projekt_id <> ''
        )
    )`;

/**
 * Darf diese Anfrage das Projektbudget aendern? (16.12.2026, To-do A1)
 * Admin oder Workspace mit projekt_budget_aendern
 * (database/migrations/20261216_projekt-budget-recht.sql). Setzt
 * req.permissions voraus, also requirePermission davor.
 */
function darfProjektbudgetAendern(req) {
    const p = (req && req.permissions) || {};
    return Boolean(p.is_admin || p.projekt_budget_aendern);
}

/**
 * Darf diese Anfrage IST-Kosten von Hand erfassen? (28.12.2026)
 * Admin oder Workspace mit ist_kosten_erfassen
 * (database/migrations/20261228_ist-kosten-recht.sql). Setzt
 * req.permissions voraus, also requirePermission davor.
 */
function darfIstKostenErfassen(req) {
    const p = (req && req.permissions) || {};
    return Boolean(p.is_admin || p.ist_kosten_erfassen);
}

module.exports = {
    requireAuth,
    requirePermission,
    darfProjektbudgetAendern,
    darfIstKostenErfassen,
    PROJEKT_SICHTBARKEIT,
    normalisiereSichtbarkeit,
    workspaceIds,
    projektSichtbarkeit,
    projektZeileSichtbarSql,
    projektSichtbar,
    requireProjektSichtbar,
    nurZugewieseneRechnungen,
    rechnungZugewiesenSql,
    ZAHLUNGSARTEN,
    normalisiereZahlungsarten,
    erlaubteZahlungsarten,
    istAdminRolle
};
