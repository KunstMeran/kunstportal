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
    selectColumns: 'id, email, username, display_name, role, user_type, hourly_rate, created_at, updated_at'
});
