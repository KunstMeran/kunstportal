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
            if (roleResult.rows[0]?.role === 'admin') {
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

module.exports = {
    requireAuth,
    requirePermission,
    nurZugewieseneRechnungen,
    rechnungZugewiesenSql,
    ZAHLUNGSARTEN,
    normalisiereZahlungsarten,
    erlaubteZahlungsarten
};
