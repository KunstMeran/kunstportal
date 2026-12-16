const express = require('express');
const { createCrudRouter } = require('../middleware/crud');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { antworteFehler } = require('../middleware/spalten');

const crudRouter = createCrudRouter('users', {
    module: 'konfiguration',
    searchColumns: ['username', 'email'],
    // SECURITY: password_hash und microsoft_id bleiben bewusst draussen.
    // Spalten der Tabelle: id, username, display_name, password_hash,
    // role, email, hourly_rate, auth_id, microsoft_id, user_type,
    // created_at, updated_at
    //
    // display_name ist der Anzeigename aus dem Entra-Token. Ohne ihn
    // zeigte die Oberflaeche username, und der wird bei der
    // Erstanmeldung aus der E-Mail abgeleitet - bei "rossi@..." also
    // nur der Nachname.
    //
    // display_name_manuell: der Anzeigename wurde in der Oberflaeche
    // gesetzt und wird beim Login nicht mehr aus dem Entra-Token
    // ueberschrieben (Migration 20261028b_mitarbeiter-umbenennen.sql).
    selectColumns: 'id, email, username, display_name, display_name_manuell, role, user_type, hourly_rate, created_at, updated_at, updated_by'
});

// ---------------------------------------------------------------------
// GET /namen - nur ID und Anzeigename, mit Leserecht auf "projekte"
// (16.12.2026, Meeting Controlling Update, Punkt E19)
//
// Die volle Liste (GET /) verlangt Leserecht auf "konfiguration". Wer
// das nicht hat, bekam 403 - die Oberflaeche konnte created_by/updated_by
// nicht aufloesen und zeigte als Bearbeiter ueberall "System".
//
// Hier bewusst nur, was fuer die Anzeige noetig ist: keine E-Mail, keine
// Rolle, kein Stundensatz. Verlangt Leserecht auf "projekte", weil der
// Fehler in der Projektansicht gemeldet wurde (jede Route braucht ein
// Modulrecht, siehe test/routen-absicherung.test.js). Wer "projekte"
// nicht lesen darf, sieht in anderen Modulen weiter "System".
// Muss vor dem CRUD-Router stehen, sonst faengt GET /:id den Pfad ab.
// ---------------------------------------------------------------------
const router = express.Router();

router.get('/namen', requireAuth, requirePermission('projekte', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const result = await pool.query(
            'SELECT id, display_name, username FROM users ORDER BY COALESCE(display_name, username)'
        );
        res.json(result.rows);
    } catch (err) {
        antworteFehler(res, err, 'GET users/namen');
    }
});

router.use(crudRouter);

module.exports = router;
