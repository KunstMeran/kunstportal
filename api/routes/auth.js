// =====================================================================
// Authentifizierung - Microsoft Entra ID (SSO)
// =====================================================================
//
// Aenderung 26.10.2026 (kritisch)
// -------------------------------
// Vorher nahm POST /login die Identitaet unveraendert aus dem Body
// (email, name, microsoft_id) und legte dafuer eine Session an. Das
// MSAL-ID-Token wurde nie geprueft, der SSO-Login also faktisch nur
// Dekoration: ein POST mit einer bekannten Admin-E-Mail reichte fuer eine
// Admin-Session.
//
// Jetzt gilt:
//   - Das Frontend sendet das ID-Token (public/js/auth.js -> ApiClient.login).
//   - Das Token wird serverseitig gegen Microsofts JWKS verifiziert
//     (middleware/entra-token.js).
//   - E-Mail, Name und Microsoft-ID stammen ausschliesslich aus den
//     verifizierten Claims. Felder im Body werden ignoriert.
//   - Zusaetzliches, strengeres Rate-Limit auf /login.
//   - Nach erfolgreichem Login wird die Session-ID erneuert
//     (Schutz gegen Session Fixation).
//
// WICHTIG beim Deployment: Frontend und Backend muessen gemeinsam
// aktualisiert werden. Ein altes Frontend sendet kein Token und bekommt
// hier 401. Siehe docs/SECURITY.md.
// =====================================================================

const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const { verifyIdToken, identityFromClaims } = require('../middleware/entra-token');

// Strengeres Limit als der globale Limiter in server.js:
// 20 Login-Versuche pro IP und 15 Minuten. Erfolgreiche Logins zaehlen
// nicht mit, damit normales Arbeiten (mehrere Tabs, Reload) nicht blockt.
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Zu viele Anmeldeversuche, bitte spaeter erneut versuchen' }
});

/**
 * POST /api/v1/auth/login
 * Body: { id_token: "<JWT aus dem MSAL-Login>" }
 */
router.post('/login', loginLimiter, async (req, res) => {
    const pool = req.app.locals.pool;

    // 1) Token pruefen - ohne gueltiges Token kein Login
    let identity;
    try {
        const claims = await verifyIdToken(req.body?.id_token);
        identity = identityFromClaims(claims);
    } catch (err) {
        // Grund nur ins Log, dem Client gegenueber bewusst unspezifisch
        console.warn('Login abgelehnt (Token ungueltig):', err.message);
        return res.status(401).json({ error: 'Anmeldung fehlgeschlagen' });
    }

    const { email, microsoftId, name } = identity;

    try {
        // 2) Benutzer suchen oder anlegen
        // Gross-/Kleinschreibung egal; bei Duplikaten Admin-Rolle bevorzugt
        const result = await pool.query(
            "SELECT * FROM users WHERE LOWER(email) = $1 ORDER BY (role = 'admin') DESC, created_at ASC LIMIT 1",
            [email]
        );

        let user;
        if (result.rows.length === 0) {
            // Erstanmeldung: Benutzer mit minimalen Rechten anlegen.
            // Zugriff auf Module wird separat ueber user_permissions vergeben.
            const username = email.split('@')[0];
            const insertResult = await pool.query(
                `INSERT INTO users (email, username, role, microsoft_id, user_type)
                 VALUES ($1, $2, $3, $4, $5)
                 RETURNING *`,
                [email, username, 'user', microsoftId, 'internal']
            );
            user = insertResult.rows[0];
            console.log(`Neuer Benutzer bei Erstanmeldung angelegt: ${email}`);
        } else {
            user = result.rows[0];
            // microsoft_id nachtragen, falls noch nicht gesetzt
            if (!user.microsoft_id && microsoftId) {
                await pool.query(
                    'UPDATE users SET microsoft_id = $1 WHERE id = $2',
                    [microsoftId, user.id]
                );
            }
        }

        // 3) Berechtigungen laden
        const permResult = await pool.query(
            'SELECT * FROM user_permissions WHERE user_id = $1',
            [user.id]
        );

        // Admins bekommen in der Oberflaeche Vollzugriff.
        // Der Server prueft das unabhaengig davon erneut
        // (middleware/auth.js liest die Rolle frisch aus der DB).
        const sessionUser = {
            id: user.id,
            email: user.email,
            name: name || user.name,
            role: user.role,
            user_type: user.user_type,
            permissions: user.role === 'admin'
                ? {
                    ...(permResult.rows[0] || {}),
                    access_dashboard: 'delete', access_projekte: 'delete', access_rechnungen: 'delete',
                    access_bewegungen: 'delete', access_lieferanten: 'delete', access_mitglieder: 'delete',
                    access_einnahmen: 'delete', access_konfiguration: 'delete', access_inventar: 'delete',
                    access_reporting: 'delete', rechnungen_nur_zugewiesene: false, is_admin: true
                  }
                : (permResult.rows[0] || null)
        };

        // 4) Session-ID erneuern (Session Fixation), dann Benutzer setzen
        req.session.regenerate((regenErr) => {
            if (regenErr) {
                console.error('Session regenerate error:', regenErr);
                return res.status(500).json({ error: 'Anmeldung fehlgeschlagen' });
            }
            req.session.user = sessionUser;
            req.session.save((saveErr) => {
                if (saveErr) {
                    console.error('Session save error:', saveErr);
                    return res.status(500).json({ error: 'Anmeldung fehlgeschlagen' });
                }
                res.json({ success: true, user: sessionUser });
            });
        });
    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ error: 'Anmeldung fehlgeschlagen' });
    }
});

/**
 * GET /api/v1/auth/session - aktuelle Session
 */
router.get('/session', (req, res) => {
    if (req.session && req.session.user) {
        res.json({ user: req.session.user });
    } else {
        res.json({ user: null });
    }
});

/**
 * POST /api/v1/auth/logout
 */
router.post('/logout', (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            console.error('Logout error:', err);
            return res.status(500).json({ error: 'Logout failed' });
        }
        res.clearCookie('connect.sid');
        res.json({ success: true });
    });
});

module.exports = router;
