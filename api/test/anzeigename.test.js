// =====================================================================
// Anzeigename der Benutzer
// =====================================================================
//
// Gemeldet am 26.10.2026: "es gibt eine userin da steht nur ihr nachname
// bei den anderen ueberall vor u nachname".
//
// Ursache war kein Darstellungsfehler, sondern eine fehlende Spalte.
// users hatte kein Feld fuer den Anzeigenamen; die Oberflaeche zeigte
// username, und den leitet auth.js bei der Erstanmeldung aus der
// E-Mail ab:
//
//     anna.rossi@...  ->  "anna.rossi"   sieht nach Vor-/Nachname aus
//     rossi@...       ->  "rossi"        nur der Nachname
//
// Der volle Name steht im ID-Token von Entra (Claim "name"), wurde aber
// nur in die Session geschrieben und nie gespeichert.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const WURZEL = path.join(__dirname, '..', '..');
const AUTH_JS = path.join(__dirname, '..', 'routes', 'auth.js');
const USERS_JS = path.join(__dirname, '..', 'routes', 'users.js');
const APP_JS = path.join(WURZEL, 'public', 'js', 'app.js');
const ADAPTER_JS = path.join(WURZEL, 'public', 'js', 'data-adapter.js');
const MIGRATION = path.join(WURZEL, 'database', 'migrations',
    '20261026d_anzeigename-benutzer.sql');

function ladeApp(users) {
    const code = fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App; globalThis.__resolve = resolveUserName;';
    const sandbox = {
        document: { addEventListener() {}, querySelectorAll: () => [], getElementById: () => null },
        window: {}, console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {} },
        navigator: { language: 'de' },
        DataManager: { getUsers: () => users }
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox, { filename: 'app.js' });
    sandbox.__App.allUsers = users;
    return sandbox.__resolve;
}

test('der Anzeigename aus Entra gewinnt gegen den Namen aus der E-Mail', () => {
    const resolve = ladeApp([
        { id: '1', displayName: 'Anna Rossi', name: 'Anna Rossi', username: 'rossi', email: 'rossi@kunstmeranoarte.org' }
    ]);
    assert.equal(resolve('1'), 'Anna Rossi');
});

test('ohne Anzeigename bleibt username - niemand wird namenlos', () => {
    // Externe Benutzer ohne Login haben kein display_name.
    const resolve = ladeApp([
        { id: '2', displayName: null, name: 'mueller', username: 'mueller', email: 'mueller@extern.local' }
    ]);
    assert.equal(resolve('2'), 'mueller');
});

test('ohne username bleibt die E-Mail', () => {
    const resolve = ladeApp([
        { id: '3', displayName: null, name: null, username: null, email: 'wer@example.org' }
    ]);
    assert.equal(resolve('3'), 'wer@example.org');
});

test('unbekannte ID gibt null, nicht "undefined"', () => {
    const resolve = ladeApp([{ id: '1', username: 'a', email: 'a@b.c' }]);
    assert.equal(resolve('gibtsnicht'), null);
    assert.equal(resolve(null), null);
});

test('die API liefert display_name mit aus', () => {
    const quelle = fs.readFileSync(USERS_JS, 'utf8');
    const treffer = /selectColumns:\s*'([^']+)'/.exec(quelle);
    assert.ok(treffer, 'selectColumns nicht gefunden');
    const spalten = treffer[1].split(',').map((s) => s.trim());

    assert.ok(spalten.includes('display_name'),
        'display_name fehlt in selectColumns - die Oberflaeche sieht den Anzeigenamen nicht');

    // Gegenprobe: die vertraulichen Spalten bleiben draussen.
    for (const verboten of ['password_hash', 'microsoft_id', '*']) {
        assert.ok(!spalten.includes(verboten),
            `${verboten} wird ueber die API ausgeliefert`);
    }
});

test('der Adapter bevorzugt display_name', () => {
    const quelle = fs.readFileSync(ADAPTER_JS, 'utf8');
    assert.ok(quelle.includes('name: u.display_name || u.name || u.username || u.email'),
        'die Reihenfolge im Adapter stimmt nicht - username wuerde gewinnen');
});

test('auth.js speichert den Anzeigenamen bei der Erstanmeldung', () => {
    const quelle = fs.readFileSync(AUTH_JS, 'utf8');
    const insert = quelle.slice(quelle.indexOf('INSERT INTO users'), quelle.indexOf('RETURNING *'));
    assert.ok(insert.includes('display_name'),
        'display_name wird beim Anlegen nicht gesetzt');
});

test('auth.js zieht den Anzeigenamen bei jedem Login nach', () => {
    // Das ist der Weg, auf dem die bestehenden Benutzer ihren Namen
    // bekommen - ohne Handarbeit in der Datenbank.
    const quelle = fs.readFileSync(AUTH_JS, 'utf8');
    assert.ok(/display_name = \$\$\{werte\.length\}|display_name = \$/.test(quelle),
        'display_name wird bei einem bestehenden Benutzer nicht aktualisiert');
    assert.ok(quelle.includes("name !== user.display_name"),
        'der Abgleich gegen den gespeicherten Namen fehlt - es gaebe bei jedem Login ein UPDATE');
});

test('die Migration legt die Spalte an und ist wiederholbar', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    assert.ok(/ADD COLUMN IF NOT EXISTS display_name/i.test(sql),
        'ADD COLUMN IF NOT EXISTS fehlt - ein zweiter Lauf wuerde abbrechen');
    assert.ok(/BEGIN;/.test(sql) && /COMMIT;/.test(sql));
});
