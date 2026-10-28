const { createCrudRouter } = require('../middleware/crud');
module.exports = createCrudRouter('users', {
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
