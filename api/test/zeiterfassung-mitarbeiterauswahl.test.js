// =====================================================================
// Zeit erfassen: Mitarbeiter-Auswahl
// =====================================================================
//
// Gemeldet am 11.11.2026: Mitarbeiter konnten im Popup "Zeit erfassen"
// keinen Mitarbeiter auswaehlen - die Liste war leer.
//
// Ursache: die Liste kam aus GET /api/v1/users, und die Route haengt am
// Modul "konfiguration". Normale Mitarbeiter haben dort kein Leserecht,
// der Server antwortete 403, im Feld blieb nur "Bitte waehlen...".
//
// Entscheidung (Sophie):
//   - Admins sehen alle Mitarbeiter und buchen fuer jeden.
//   - Alle anderen sehen nur sich selbst, das Feld ist fix.
//   - Lieferanten darf jeder frei auswaehlen.
//
// Was dieser Test festhaelt:
//   1. GET /zeiterfassung/auswahl braucht nur "projekte lesen" und
//      steht vor "/:id".
//   2. Admin bekommt alle Mitarbeiter, sonst nur der eigene Benutzer;
//      Lieferanten bekommen beide komplett.
//   3. POST/PUT: Nicht-Admins duerfen nur fuer sich selbst oder einen
//      Lieferanten (user_id NULL) buchen - sonst 403.
//   4. Das Popup holt die Listen aus /zeiterfassung/auswahl und nicht
//      mehr aus /users bzw. /suppliers.
//
// Laeuft ohne Datenbank: der Pool ist ein Stub.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const WURZEL = path.join(__dirname, '..', '..');
const ROUTE_JS = fs.readFileSync(path.join(__dirname, '..', 'routes', 'zeiterfassung.js'), 'utf8');
const APP_JS = fs.readFileSync(path.join(WURZEL, 'public', 'js', 'app.js'), 'utf8');
const CLIENT_JS = fs.readFileSync(path.join(WURZEL, 'public', 'js', 'api-client.js'), 'utf8');

const router = require('../routes/zeiterfassung');
const { darfFuerBenutzerBuchen } = router;

// Route-Handler (letzter in der Kette) aus dem Express-Router holen
function handler(methode, pfad) {
    const layer = router.stack.find(l => l.route && l.route.path === pfad && l.route.methods[methode]);
    assert.ok(layer, `${methode.toUpperCase()} ${pfad} fehlt`);
    const kette = layer.route.stack;
    return kette[kette.length - 1].handle;
}

function aufruf(fn, { user, admin, params = {}, body = {}, antworten = [] }) {
    const abfragen = [];
    const pool = {
        query: async (sql, werte) => {
            abfragen.push({ sql, werte });
            return antworten.shift() || { rows: [] };
        }
    };
    const req = {
        app: { locals: { pool } }, user, params, body,
        permissions: admin ? { is_admin: true } : { access_projekte: 'write' }
    };
    const res = {
        statusCode: 200, body: null,
        status(c) { this.statusCode = c; return this; },
        json(b) { this.body = b; return this; }
    };
    return fn(req, res).then(() => ({ res, abfragen }));
}

// ---------------------------------------------------------------------
// 1. Route und Rechte
// ---------------------------------------------------------------------
test('/auswahl braucht nur "projekte lesen" und steht vor /:id', () => {
    assert.match(ROUTE_JS,
        /router\.get\("\/auswahl", requireAuth, requirePermission\("projekte", "read"\)/);
    assert.ok(ROUTE_JS.indexOf('"/auswahl"') < ROUTE_JS.indexOf('router.get("/:id"'),
        '/auswahl muss vor /:id registriert sein');
});

// ---------------------------------------------------------------------
// 2. Inhalt der Auswahl
// ---------------------------------------------------------------------
test('Mitarbeiter sieht nur sich selbst, aber alle Lieferanten', async () => {
    const { res, abfragen } = await aufruf(handler('get', '/auswahl'), {
        user: { id: 'u-1' }, admin: false,
        antworten: [
            { rows: [{ id: 'u-1', name: 'Anna Rossi' }] },
            { rows: [{ partita_iva: '111', fornitore_name: 'A' }, { partita_iva: '222', fornitore_name: 'B' }] }
        ]
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.nurEigene, true);
    assert.deepEqual(res.body.mitarbeiter, [{ id: 'u-1', name: 'Anna Rossi' }]);
    assert.equal(res.body.lieferanten.length, 2);
    assert.match(abfragen[0].sql, /WHERE id = \$1/);
    assert.deepEqual(abfragen[0].werte, ['u-1']);
    assert.doesNotMatch(abfragen[1].sql, /WHERE/, 'Lieferanten duerfen nicht gefiltert sein');
});

test('Admin sieht alle Mitarbeiter', async () => {
    const { res, abfragen } = await aufruf(handler('get', '/auswahl'), {
        user: { id: 'admin-1' }, admin: true,
        antworten: [{ rows: [{ id: 'a' }, { id: 'b' }] }, { rows: [] }]
    });
    assert.equal(res.body.nurEigene, false);
    assert.equal(res.body.mitarbeiter.length, 2);
    assert.doesNotMatch(abfragen[0].sql, /WHERE/);
});

test('die Auswahl liefert keine heiklen Felder', () => {
    const sql = ROUTE_JS.slice(ROUTE_JS.indexOf('"/auswahl"'), ROUTE_JS.indexOf('router.get("/:id"'));
    for (const feld of ['password_hash', 'hourly_rate', 'role', 'microsoft_id']) {
        assert.ok(!sql.includes(feld), `${feld} darf nicht in der Auswahl stehen`);
    }
});

// ---------------------------------------------------------------------
// 3. Speichern
// ---------------------------------------------------------------------
test('darfFuerBenutzerBuchen: eigene Zeit und Lieferant ja, fremde nein', () => {
    const req = { user: { id: 'u-1' }, permissions: {} };
    assert.equal(darfFuerBenutzerBuchen(req, 'u-1'), true);
    assert.equal(darfFuerBenutzerBuchen(req, null), true);
    assert.equal(darfFuerBenutzerBuchen(req, undefined), true);
    assert.equal(darfFuerBenutzerBuchen(req, 'u-2'), false);
    assert.equal(darfFuerBenutzerBuchen({ ...req, permissions: { is_admin: true } }, 'u-2'), true);
});

test('POST: Mitarbeiter kann nicht fuer andere buchen', async () => {
    const { res, abfragen } = await aufruf(handler('post', '/'), {
        user: { id: 'u-1' }, admin: false, body: { user_id: 'u-2', hours: 2 }
    });
    assert.equal(res.statusCode, 403);
    assert.equal(abfragen.length, 0, 'es darf nichts geschrieben werden');
});

test('PUT: fremden Eintrag darf ein Mitarbeiter nicht aendern', async () => {
    const { res, abfragen } = await aufruf(handler('put', '/:id'), {
        user: { id: 'u-1' }, admin: false, params: { id: 't-9' },
        body: { hours: 3 },
        antworten: [{ rows: [{ user_id: 'u-2' }] }]
    });
    assert.equal(res.statusCode, 403);
    assert.equal(abfragen.length, 1, 'nach der Pruefung darf kein UPDATE folgen');
});

test('PUT: Mitarbeiter kann eigenen Eintrag nicht auf andere umhaengen', async () => {
    const { res } = await aufruf(handler('put', '/:id'), {
        user: { id: 'u-1' }, admin: false, params: { id: 't-1' },
        body: { user_id: 'u-2' }
    });
    assert.equal(res.statusCode, 403);
});

// ---------------------------------------------------------------------
// 4. Frontend
// ---------------------------------------------------------------------
test('das Popup holt die Listen aus /zeiterfassung/auswahl', () => {
    assert.match(CLIENT_JS, /getZeitAuswahl\(\)\s*\{\s*return await this\.request\('\/zeiterfassung\/auswahl'\)/);

    const start = APP_JS.indexOf('populateTimeEntryDropdowns: async function');
    assert.ok(start > 0, 'populateTimeEntryDropdowns fehlt');
    const fn = APP_JS.slice(start, APP_JS.indexOf('editTimeEntry: async function', start));
    assert.match(fn, /ApiClient\.getZeitAuswahl\(\)/);
    assert.match(fn, /userSelect\.disabled = nurEigene/, 'das Feld muss fuer Nicht-Admins fix sein');
    assert.doesNotMatch(fn, /getUsers|getDatevLieferanten/);

    for (const name of ['showNewTimeEntryForm', 'editTimeEntry']) {
        const s = APP_JS.indexOf(`${name}: async function`);
        const body = APP_JS.slice(s, APP_JS.indexOf('\n    },', s));
        assert.match(body, /populateTimeEntryDropdowns\(/, `${name} nutzt die neue Auswahl nicht`);
        assert.doesNotMatch(body, /DataManager\.getUsers\(\)/, `${name} holt noch /users`);
    }
});
