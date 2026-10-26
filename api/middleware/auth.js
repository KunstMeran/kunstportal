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
                req.permissions = { ...(permResult.rows[0] || {}), rechnungen_nur_zugewiesene: false, is_admin: true };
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

            req.permissions = permissions;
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

module.exports = { requireAuth, requirePermission, nurZugewieseneRechnungen };
