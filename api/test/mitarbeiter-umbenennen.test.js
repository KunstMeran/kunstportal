// =====================================================================
// Einen Mitarbeiter umbenennen
// =====================================================================
//
// Gemeldet am 28.10.2026 zu "Kreutzwald - Kunstmeranoarte": "kannst du
// bitte mit helfen um den mitarbeiter umzubennen? man soll bei ihr auch
// den vornamen Kristina Kreuzwald sehen... bei bearbeiten ist das feld
// ausgegraut und wenn man speichert kommt ein fehler".
//
// Drei Ursachen:
//
// 1. Das Namensfeld war beim Bearbeiten gesperrt ("da aus Auth").
// 2. Der Fehler "Unbekannte Spalte(n) fuer users: updated_by" - die
//    Oberflaeche haengt an jedes Update einen Audit-Eintrag, users
//    hatte die Spalte als einzige Tabelle nicht, und
//    middleware/spalten.js weist den ganzen Aufruf ab.
// 3. Selbst mit offenem Feld haette es nichts genutzt: der Name wurde
//    nach username geschrieben, angezeigt wird aber display_name. Und
//    display_name zieht der Login bei jedem Anmelden aus dem
//    Entra-Token nach - der neue Name waere am naechsten Morgen weg.
//
// Die E-Mail bleibt bewusst gesperrt: an ihr haengt die Anmeldung.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const WURZEL = path.join(__dirname, '..', '..');
const APP_JS = path.join(WURZEL, 'public', 'js', 'app.js');
const APP_HTML = path.join(WURZEL, 'public', 'app.html');
const ADAPTER_JS = path.join(WURZEL, 'public', 'js', 'data-adapter.js');
const AUTH_JS = path.join(__dirname, '..', 'routes', 'auth.js');
const USERS_JS = path.join(__dirname, '..', 'routes', 'users.js');
const MIGRATION = path.join(WURZEL, 'database', 'migrations',
    '20261028b_mitarbeiter-umbenennen.sql');

function ladeApp(elemente) {
    const meldungen = [];
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            getElementById: (id) => elemente[id] || null,
            createElement: () => ({ style: {}, dataset: {} })
        },
        window: { addEventListener() {}, removeEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { language: 'de' },
        alert: (text) => meldungen.push(text)
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;',
        sandbox, { filename: 'app.js' });
    const App = sandbox.__App;
    App.showToast = () => {};
    App.showModal = () => {};
    App.hideModal = () => {};
    App.loadUsers = async () => {};
    return { App, sandbox, meldungen };
}

function formular(werte = {}) {
    const feld = (value = '') => ({ value, disabled: false, style: {} });
    return {
        'user-form': { reset() {} },
        'user-form-id': feld(werte.id || ''),
        'user-modal-title': { textContent: '' },
        'user-form-name': feld(werte.name || ''),
        'user-form-email': feld(werte.email || ''),
        'user-form-type': feld(werte.typ || 'intern'),
        'user-form-rate': feld(werte.satz || '25'),
        'user-form-role': feld(werte.rolle || 'mitarbeiter'),
        'user-email-hinweis': { style: { display: 'none' } }
    };
}

const KRISTINA = {
    id: 'u1',
    name: 'Kreutzwald - Kunstmeranoarte',
    email: 'kreutzwald@kunstmeranoarte.org',
    userType: 'intern',
    hourlyRate: 25,
    role: 'mitarbeiter'
};

// ---------------------------------------------------------------------
// Formular
// ---------------------------------------------------------------------

test('das Namensfeld ist beim Bearbeiten offen', () => {
    const f = formular();
    const { App, sandbox } = ladeApp(f);
    sandbox.DataManager = { getUserById: () => KRISTINA };

    App.editUser('u1');

    assert.equal(f['user-form-name'].disabled, false, 'das Feld ist weiterhin ausgegraut');
    assert.equal(f['user-form-name'].value, 'Kreutzwald - Kunstmeranoarte');
});

test('die E-Mail bleibt gesperrt und sagt warum', () => {
    const f = formular();
    const { App, sandbox } = ladeApp(f);
    sandbox.DataManager = { getUserById: () => KRISTINA };

    App.editUser('u1');

    assert.equal(f['user-form-email'].disabled, true,
        'an der E-Mail haengt die Anmeldung');
    assert.equal(f['user-email-hinweis'].style.display, '', 'der Hinweis bleibt verborgen');
});

test('beim neuen Mitarbeiter sind beide Felder offen', () => {
    const f = formular();
    const { App } = ladeApp(f);

    App.showNewUserForm();

    assert.equal(f['user-form-name'].disabled, false);
    assert.equal(f['user-form-email'].disabled, false);
    assert.equal(f['user-email-hinweis'].style.display, 'none');
});

test('der Hinweis steht im Formular', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    assert.ok(html.includes('id="user-email-hinweis"'));
});

// ---------------------------------------------------------------------
// Speichern
// ---------------------------------------------------------------------

test('der Name wird beim Bearbeiten mitgeschickt', async () => {
    const f = formular({ id: 'u1', name: 'Kristina Kreuzwald', email: KRISTINA.email });
    const { App, sandbox } = ladeApp(f);
    let gesendet = null;
    sandbox.DataManager = {
        getUserById: () => KRISTINA,
        updateUser: async (id, daten) => { gesendet = { id, daten }; return {}; }
    };

    await App.saveUser({ preventDefault() {} });

    assert.ok(gesendet, 'nichts gespeichert');
    assert.equal(gesendet.id, 'u1');
    assert.equal(gesendet.daten.name, 'Kristina Kreuzwald',
        'der Name fehlt - dann laesst sich niemand umbenennen');
});

test('ein leerer Name wird abgefangen statt gespeichert', async () => {
    const f = formular({ id: 'u1', name: '   ', email: KRISTINA.email });
    const { App, sandbox, meldungen } = ladeApp(f);
    let gerufen = false;
    sandbox.DataManager = {
        getUserById: () => KRISTINA,
        updateUser: async () => { gerufen = true; return {}; }
    };

    await App.saveUser({ preventDefault() {} });

    assert.equal(gerufen, false, 'ein Mitarbeiter ohne Namen waere gespeichert worden');
    assert.ok(meldungen.length > 0);
});

// ---------------------------------------------------------------------
// Adapter
// ---------------------------------------------------------------------

test('der Name landet in display_name, nicht in username', () => {
    const adapter = fs.readFileSync(ADAPTER_JS, 'utf8');
    const anfang = adapter.indexOf('async updateUser(id, updates) {');
    assert.ok(anfang > -1);
    const block = adapter.slice(anfang, anfang + 1800);

    assert.ok(block.includes('supabaseUpdates.display_name = updates.name'),
        'die Liste zeigt display_name - in username geschrieben aendert sich nichts');
    assert.ok(block.includes('display_name_manuell = true'),
        'ohne die Markierung ueberschreibt der naechste Login den Namen wieder');
    assert.ok(!/supabaseUpdates\.username = updates\.name/.test(block),
        'der Name geht noch nach username');
});

// ---------------------------------------------------------------------
// Login darf den Namen nicht ueberschreiben
// ---------------------------------------------------------------------

test('der Login laesst einen von Hand gesetzten Namen stehen', () => {
    const auth = fs.readFileSync(AUTH_JS, 'utf8');
    assert.ok(auth.includes('!user.display_name_manuell'),
        'der Login zieht den Namen weiter bei jedem Anmelden aus dem Token nach');
});

test('die Sitzung zeigt den von Hand gesetzten Namen', () => {
    const auth = fs.readFileSync(AUTH_JS, 'utf8');
    assert.ok(auth.includes('user.display_name_manuell ? user.display_name : null'),
        'der Name aus dem Token gewinnt noch in der Sitzung');
});

// ---------------------------------------------------------------------
// Spalten
// ---------------------------------------------------------------------

test('die Route liefert die neuen Spalten aus', () => {
    const users = fs.readFileSync(USERS_JS, 'utf8');
    assert.ok(users.includes('display_name_manuell'));
    assert.ok(users.includes('updated_by'),
        'die Mitarbeiterliste zeigt "geaendert von" - ohne die Spalte bleibt es leer');
    const spalten = (users.match(/selectColumns:\s*'([^']+)'/) || [, ''])[1];
    assert.ok(spalten.includes('display_name_manuell') && spalten.includes('updated_by'),
        'die Spalten stehen nur im Kommentar, nicht in selectColumns');
    assert.ok(!spalten.includes('password_hash'), 'das Passwort gehoert nicht in die Antwort');
});

test('die Migration legt die fehlende Audit-Spalte an', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS updated_by uuid'),
        'ohne die Spalte bleibt "Unbekannte Spalte(n) fuer users: updated_by"');
    assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS display_name_manuell'));
    assert.ok(!/^\s*(BEGIN|COMMIT);/m.test(sql),
        'die Migration bringt eine eigene Transaktion mit - der Runner umschliesst sie schon');
});

test('der Fremdschluessel darf fehlschlagen, ohne die Spalte mitzureissen', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    const spalte = sql.indexOf('ADD COLUMN IF NOT EXISTS updated_by');
    const fk = sql.indexOf('users_updated_by_fkey');
    assert.ok(spalte < fk, 'der Fremdschluessel steht vor der Spalte');
    assert.ok(sql.includes('EXCEPTION WHEN others THEN'),
        'eine alte Benutzer-Id wuerde die ganze Migration scheitern lassen');
});
