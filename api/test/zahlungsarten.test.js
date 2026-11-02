// =====================================================================
// Zahlungsarten fuer Rechnungen
// =====================================================================
//
// Eine Rechnung bekommt eine Zahlungsart. Wer eine Rechnung als bezahlt
// markieren darf und mit welchen Arten, steht pro Workspace
// (workspaces.zahlungsarten) und kommt ueber die Sicht
// user_permissions als Vereinigungsmenge aller Workspaces beim
// Benutzer an.
//
// Vier Schluessel: ueberweisung, kreditkarte, bar, sepa.
//
// Was dieser Test festhaelt:
//
//   1. Die Migration legt beide Spalten an und kennt genau diese vier
//      Schluessel. Die Sicht behaelt ihre bisherigen Spalten.
//   2. Die Durchsetzung steht im Backend, nicht nur im Frontend: ein
//      Nicht-Admin kann keine Art verwenden, die ihm nicht freigegeben
//      ist, und ohne jede Freigabe nicht auf bezahlt setzen. Genau
//      diese Luecke gab es bei "nur zugewiesene Rechnungen", wo die
//      Einstellung jahrelang nur angezeigt wurde.
//   3. Eine Rechnung ohne Zahlungsart auf bezahlt zu setzen, darf nur
//      ein Admin.
//   4. workspaces.js nimmt die Spalte an und verwirft Unbekanntes - der
//      CHECK in der Datenbank wuerde sonst mit HTTP 500 abbrechen.
//   5. Die Session-Antwort liefert die Arten, damit das Frontend weiss,
//      was es anbieten darf.
//
// Laeuft ohne Datenbank: der Pool ist ein Stub.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const express = require('express');

const WURZEL = path.join(__dirname, '..', '..');
const MIGRATION = fs.readFileSync(
    path.join(WURZEL, 'database', 'migrations', '20261102b_zahlungsarten.sql'), 'utf8');

const {
    ZAHLUNGSARTEN,
    normalisiereZahlungsarten,
    erlaubteZahlungsarten
} = require('../middleware/auth');

// ---------------------------------------------------------------------
// 1. Migration
// ---------------------------------------------------------------------
test('die Migration kennt genau die vier Zahlungsarten', () => {
    assert.deepEqual(ZAHLUNGSARTEN, ['ueberweisung', 'kreditkarte', 'bar', 'sepa']);

    // Die Liste steht in der Hilfsfunktion, auf die beide CHECKs zeigen.
    assert.match(MIGRATION,
        /ARRAY\['ueberweisung',\s*'kreditkarte',\s*'bar',\s*'sepa'\]/,
        'die vier Schluessel fehlen in der Migration');

    for (const art of ZAHLUNGSARTEN) {
        assert.ok(MIGRATION.includes(`'${art}'`), `${art} fehlt in der Migration`);
    }
});

test('die Migration legt zahlungsart und zahlungsarten an - wiederholbar', () => {
    assert.match(MIGRATION, /ALTER TABLE invoices\s+ADD COLUMN IF NOT EXISTS zahlungsart text/);
    assert.match(MIGRATION,
        /ALTER TABLE workspaces\s+ADD COLUMN IF NOT EXISTS zahlungsarten text\[\] NOT NULL DEFAULT '\{\}'/);

    // NULL bleibt erlaubt: "noch keine Angabe".
    assert.match(MIGRATION, /CHECK \(zahlungsart IS NULL OR zahlungsart = ANY \(zahlungsart_schluessel\(\)\)\)/);
    // Wertebereich der Workspace-Spalte: Teilmenge der vier.
    assert.match(MIGRATION, /CHECK \(zahlungsarten <@ zahlungsart_schluessel\(\)\)/);

    // Ein zweiter Lauf darf nicht an einem schon vorhandenen CHECK
    // scheitern - ADD CONSTRAINT kennt kein IF NOT EXISTS.
    assert.match(MIGRATION, /DROP CONSTRAINT IF EXISTS invoices_zahlungsart_check/);
    assert.match(MIGRATION, /DROP CONSTRAINT IF EXISTS workspaces_zahlungsarten_check/);
});

test('die Sicht user_permissions behaelt alle bisherigen Spalten und bekommt die Zahlungsarten', () => {
    const sicht = MIGRATION.split('CREATE OR REPLACE VIEW user_permissions AS')[1];
    assert.ok(sicht, 'die Sicht wird nicht neu angelegt');

    const bisher = [
        'user_id', 'user_email', 'access_dashboard', 'access_projekte', 'access_rechnungen',
        'access_bewegungen', 'access_lieferanten', 'access_mitglieder', 'access_einnahmen',
        'access_konfiguration', 'access_inventar', 'access_reporting',
        'rechnungen_nur_zugewiesene', 'is_workspace_admin'
    ];
    for (const spalte of bisher) {
        assert.match(sicht, new RegExp(`as ${spalte}\\b`),
            `die Sicht verliert die Spalte ${spalte}`);
    }
    assert.match(sicht, /as zahlungsarten\b/, 'die Sicht liefert die Zahlungsarten nicht');

    // Vereinigungsmenge ueber alle Workspaces, nicht Schnittmenge.
    assert.match(sicht, /array_agg\(DISTINCT za ORDER BY za\)/);
    // Benutzer ohne Workspace: leeres Array statt NULL.
    assert.match(sicht, /COALESCE\(za\.zahlungsarten, '\{\}'::text\[\]\)/);
});

test('die Migration gibt die Rechte wieder frei', () => {
    // Eine neu angelegte Sicht hat die Rechte der alten nicht mehr.
    assert.match(MIGRATION, /GRANT SELECT ON user_permissions TO kunstmeran_app/);
    assert.match(MIGRATION, /pg_roles WHERE rolname = 'kunstmeran_app'/);
});

// ---------------------------------------------------------------------
// 2. Helfer in der Middleware
// ---------------------------------------------------------------------
test('normalisiereZahlungsarten verwirft Unbekanntes', () => {
    assert.deepEqual(normalisiereZahlungsarten(['bar', 'paypal', 'bar']), ['bar']);
    assert.deepEqual(normalisiereZahlungsarten(null), []);
    assert.deepEqual(normalisiereZahlungsarten('Kreditkarte'), ['kreditkarte']);
    // Reihenfolge immer wie ZAHLUNGSARTEN, unabhaengig von der Eingabe
    assert.deepEqual(normalisiereZahlungsarten(['sepa', 'bar', 'ueberweisung']),
        ['ueberweisung', 'bar', 'sepa']);
});

test('erlaubteZahlungsarten: Admins alle vier, andere nur ihre', () => {
    assert.deepEqual(erlaubteZahlungsarten({ permissions: { is_admin: true } }), ZAHLUNGSARTEN);
    assert.deepEqual(
        erlaubteZahlungsarten({ permissions: { zahlungsarten: ['kreditkarte'] } }),
        ['kreditkarte']);
    assert.deepEqual(erlaubteZahlungsarten({ permissions: {} }), []);
    assert.deepEqual(erlaubteZahlungsarten({}), []);
});

// ---------------------------------------------------------------------
// Hilfsmittel fuer die Routen-Tests
// ---------------------------------------------------------------------
const SPALTEN_INVOICES = ['id', 'notes', 'project_id', 'status', 'workflow_status',
    'zahlungsart', 'paid_at', 'paid_by', 'archived', 'archived_at', 'deleted_at', 'deleted_by'];
const SPALTEN_WORKSPACES = ['id', 'name', 'is_active', 'zahlungsarten', 'access_rechnungen'];

/**
 * @param {object} opts
 *   admin        - Benutzerrolle admin?
 *   zahlungsarten- was in user_permissions steht
 *   spalten      - Schema der angesprochenen Tabelle
 *   zeile        - was ein schreibendes Statement zurueckgibt
 */
function baueApp({ admin = false, zahlungsarten = [], spalten = SPALTEN_INVOICES,
                   zeile = { id: 'r1' }, router = '../routes/invoices', pfad = '/invoices' } = {}) {
    const statements = [];

    const pool = {
        query: async (sql, values) => {
            statements.push({ sql, values });
            if (sql.includes('SELECT role FROM users')) {
                return { rows: [{ role: admin ? 'admin' : 'user' }] };
            }
            if (sql.includes('user_permissions')) {
                return { rows: [{
                    access_rechnungen: 'delete',
                    access_konfiguration: 'delete',
                    rechnungen_nur_zugewiesene: false,
                    zahlungsarten
                }] };
            }
            if (sql.includes('information_schema.columns')) {
                return { rows: spalten.map((c) => ({ column_name: c })) };
            }
            return { rows: [zeile], rowCount: 1 };
        }
    };

    const app = express();
    app.use(express.json());
    app.locals.pool = pool;
    app.use((req, res, next) => {
        req.session = { user: { id: 'u1', email: 'a@b.c' } };
        next();
    });
    app.use(pfad, require(router));

    return { app, statements };
}

function starte(app) {
    return new Promise((r) => {
        const s = app.listen(0, () => r({
            url: `http://127.0.0.1:${s.address().port}`,
            stop: () => new Promise((x) => s.close(x))
        }));
    });
}

/** PUT auf eine Rechnung, liefert Status und Antwort. */
async function schreibeRechnung(daten, optionen) {
    const { app, statements } = baueApp(optionen);
    const { url, stop } = await starte(app);
    try {
        const res = await fetch(`${url}/invoices/r1`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(daten)
        });
        return { status: res.status, koerper: await res.json(), statements };
    } finally { await stop(); }
}

// ---------------------------------------------------------------------
// 3. Durchsetzung in invoices.js
// ---------------------------------------------------------------------
test('Admin darf alles: jede Art und bezahlt auch ohne Art', async () => {
    for (const art of ZAHLUNGSARTEN) {
        const { status } = await schreibeRechnung(
            { status: 'bezahlt', zahlungsart: art }, { admin: true, zahlungsarten: [] });
        assert.equal(status, 200, `Admin darf ${art} nicht setzen`);
    }

    // Ohne Angabe: erlaubt, die Art bleibt dann leer.
    const ohne = await schreibeRechnung({ status: 'bezahlt' }, { admin: true, zahlungsarten: [] });
    assert.equal(ohne.status, 200);
});

test('Nicht-Admin darf nur die freigegebenen Arten', async () => {
    const erlaubt = await schreibeRechnung(
        { status: 'bezahlt', zahlungsart: 'kreditkarte' }, { zahlungsarten: ['kreditkarte'] });
    assert.equal(erlaubt.status, 200);
    // Die Zahlungsart landet wirklich im UPDATE
    const update = erlaubt.statements.map((s) => s.sql).find((sql) => /UPDATE invoices/.test(sql));
    assert.match(update, /"zahlungsart" = \$/);

    const verboten = await schreibeRechnung(
        { status: 'bezahlt', zahlungsart: 'bar' }, { zahlungsarten: ['kreditkarte'] });
    assert.equal(verboten.status, 403, 'nicht freigegebene Art wurde angenommen');
    assert.match(verboten.koerper.error, /bar/);
    assert.ok(!verboten.statements.some((s) => /UPDATE invoices/.test(s.sql)),
        'es wurde trotz 403 geschrieben');
});

test('ohne jede freigegebene Art ist "bezahlt" gesperrt', async () => {
    const { status, koerper } = await schreibeRechnung(
        { status: 'bezahlt', zahlungsart: 'kreditkarte' }, { zahlungsarten: [] });
    assert.equal(status, 403);
    assert.match(koerper.error, /Zahlungsart/);
});

test('Nicht-Admin kann nicht ohne Zahlungsart auf bezahlt setzen', async () => {
    const { status, koerper } = await schreibeRechnung(
        { status: 'bezahlt' }, { zahlungsarten: ['kreditkarte'] });
    assert.equal(status, 403);
    assert.match(koerper.error, /Zahlungsart/);
});

test('auch workflow_status = bezahlt wird geprueft', async () => {
    const { status } = await schreibeRechnung(
        { workflow_status: 'bezahlt' }, { zahlungsarten: ['kreditkarte'] });
    assert.equal(status, 403);
});

test('eine unbekannte Zahlungsart ist eine schlechte Anfrage (400)', async () => {
    const { status, koerper } = await schreibeRechnung(
        { zahlungsart: 'paypal' }, { zahlungsarten: ZAHLUNGSARTEN });
    assert.equal(status, 400);
    assert.match(koerper.error, /paypal/);
});

test('zahlungsart auf null zuruecksetzen bleibt moeglich', async () => {
    const { status } = await schreibeRechnung(
        { zahlungsart: null }, { zahlungsarten: ['kreditkarte'] });
    assert.equal(status, 200);
});

test('Aenderungen ohne Zahlungsart und ohne bezahlt bleiben unberuehrt', async () => {
    const { status } = await schreibeRechnung({ notes: 'nur eine Notiz' }, { zahlungsarten: [] });
    assert.equal(status, 200, 'die Pruefung greift zu weit');
});

test('auch das Anlegen ist geprueft - sonst waere das Aendern umgehbar', async () => {
    const { app } = baueApp({ zahlungsarten: ['kreditkarte'] });
    const { url, stop } = await starte(app);
    try {
        const res = await fetch(`${url}/invoices`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'bezahlt', zahlungsart: 'bar' })
        });
        assert.equal(res.status, 403);
    } finally { await stop(); }
});

// ---------------------------------------------------------------------
// 4. workspaces.js
// ---------------------------------------------------------------------
test('workspaces.js nimmt zahlungsarten an und verwirft Unbekanntes', async () => {
    const { app, statements } = baueApp({
        spalten: SPALTEN_WORKSPACES,
        zeile: { id: 'w1', name: 'Test', zahlungsarten: ['bar'] },
        router: '../routes/workspaces',
        pfad: '/workspaces'
    });
    const { url, stop } = await starte(app);
    try {
        const res = await fetch(`${url}/workspaces/w1`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ zahlungsarten: ['bar', 'paypal', 'BAR'] })
        });
        assert.equal(res.status, 200);

        const update = statements.find((s) => /UPDATE workspaces/.test(s.sql));
        assert.ok(update, 'kein UPDATE abgesetzt');
        assert.match(update.sql, /"zahlungsarten" = \$/);
        assert.deepEqual(update.values[0], ['bar'],
            'unbekannte Arten landen in der Datenbank und brechen am CHECK ab');

        // Antwort liefert die Spalte als Array von Schluesseln
        assert.deepEqual((await res.json()).zahlungsarten, ['bar']);
    } finally { await stop(); }
});

test('workspaces.js liefert zahlungsarten auch dann als Array, wenn in der DB NULL steht', async () => {
    const { app } = baueApp({
        spalten: SPALTEN_WORKSPACES,
        zeile: { id: 'w1', name: 'Alt', zahlungsarten: null },
        router: '../routes/workspaces',
        pfad: '/workspaces'
    });
    const { url, stop } = await starte(app);
    try {
        const res = await fetch(`${url}/workspaces/w1`);
        assert.equal(res.status, 200);
        assert.deepEqual((await res.json()).zahlungsarten, []);
    } finally { await stop(); }
});

// ---------------------------------------------------------------------
// 5. Session-Antwort
// ---------------------------------------------------------------------
/**
 * Baut die Login-Route mit gestubbtem SSO-Token. Das echte Token wird
 * gegen Microsofts JWKS geprueft - im Test wird das Modul ersetzt.
 */
function baueLoginApp({ rolle = 'user', zahlungsarten = [] } = {}) {
    const tokenPfad = require.resolve('../middleware/entra-token');
    require.cache[tokenPfad] = {
        id: tokenPfad,
        filename: tokenPfad,
        loaded: true,
        exports: {
            verifyIdToken: async () => ({ preferred_username: 'a@b.c', oid: 'ms1', name: 'A B' }),
            identityFromClaims: () => ({ email: 'a@b.c', microsoftId: 'ms1', name: 'A B' })
        }
    };
    delete require.cache[require.resolve('../routes/auth')];

    const pool = {
        query: async (sql) => {
            if (sql.includes('FROM users WHERE LOWER(email)')) {
                return { rows: [{ id: 'u1', email: 'a@b.c', username: 'a', display_name: 'A B',
                                  display_name_manuell: true, role: rolle, user_type: 'internal',
                                  microsoft_id: 'ms1' }] };
            }
            if (sql.includes('user_permissions')) {
                return { rows: [{ access_rechnungen: 'delete', zahlungsarten }] };
            }
            return { rows: [] };
        }
    };

    const app = express();
    app.use(express.json());
    app.locals.pool = pool;
    app.use((req, res, next) => {
        req.session = { regenerate: (cb) => cb(), save: (cb) => cb() };
        next();
    });
    app.use('/auth', require('../routes/auth'));
    return app;
}

async function melde(optionen) {
    const { url, stop } = await starte(baueLoginApp(optionen));
    try {
        const res = await fetch(`${url}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id_token: 'egal' })
        });
        return (await res.json()).user;
    } finally { await stop(); }
}

test('die Session liefert die erlaubten Zahlungsarten', async () => {
    const admin = await melde({ rolle: 'admin', zahlungsarten: [] });
    assert.deepEqual(admin.permissions.zahlungsarten, ZAHLUNGSARTEN,
        'Admins muessen alle vier Arten angeboten bekommen');
    assert.deepEqual(admin.zahlungsarten, ZAHLUNGSARTEN);

    const benutzer = await melde({ rolle: 'user', zahlungsarten: ['kreditkarte', 'quatsch'] });
    assert.deepEqual(benutzer.permissions.zahlungsarten, ['kreditkarte']);
    assert.deepEqual(benutzer.zahlungsarten, ['kreditkarte']);

    // Bisherige Felder bleiben erhalten
    assert.equal(benutzer.permissions.access_rechnungen, 'delete');
});
