// =====================================================================
// Tests fuer den generischen CRUD-Router (api/middleware/crud.js)
// =====================================================================
//
// Laeuft ohne Datenbank und ohne laufenden Server: der Pool wird durch
// einen Stub ersetzt, der Schema-Abfragen und Rechte-Abfragen beantwortet
// und alle ausgefuehrten SQL-Statements mitschreibt.
//
// Ausfuehren:   cd api && npm test
//
// Hintergrund: Am 26.10.2026 wurden hier zwei Fehler behoben -
//   1) PATCH /:id lief ohne requireAuth/requirePermission (Auth-Bypass)
//   2) Spalten-/Filternamen aus Query und Body gingen roh ins SQL
// Die Tests unten sichern beides ab.
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createCrudRouter } = require('../middleware/crud');

const SPALTEN = ['id', 'name', 'is_active'];

/**
 * Baut eine Test-App mit Stub-Pool.
 * @param {object|null} session Sitzungsbenutzer oder null fuer "nicht angemeldet"
 */
function baueApp({
    session = null,
    rolle = 'user',
    rechte = { access_test: 'delete' },
    routerOptionen = {},
    spalten = SPALTEN,
    // Der Spalten-Cache in middleware/spalten.js gilt pro Prozess und
    // pro Tabellenname. Ein Test mit anderen Spalten braucht deshalb
    // einen eigenen Namen, sonst sieht er den Cache des vorigen.
    tabelle = 'testtabelle'
} = {}) {
    const statements = [];

    const pool = {
        query: async (sql, values) => {
            statements.push({ sql, values });

            if (sql.includes('information_schema.columns')) {
                return { rows: spalten.map((c) => ({ column_name: c })) };
            }
            if (sql.includes('SELECT role FROM users')) {
                return { rows: [{ role: rolle }] };
            }
            if (sql.includes('user_permissions')) {
                return { rows: [rechte] };
            }
            // Nutzdaten-Statement
            return { rows: [{ id: 1, name: 'Test', is_active: true }] };
        }
    };

    const app = express();
    app.use(express.json());
    app.locals.pool = pool;

    // Session-Stub anstelle von express-session
    app.use((req, res, next) => {
        req.session = session ? { user: session } : {};
        next();
    });

    app.use('/t', createCrudRouter(tabelle, {
        module: 'test',
        searchColumns: ['name'],
        ...routerOptionen
    }));

    return { app, statements };
}

/** Startet die App auf einem freien Port und liefert Basis-URL + stop(). */
function starte(app) {
    return new Promise((resolve) => {
        const server = app.listen(0, () => {
            resolve({
                url: `http://127.0.0.1:${server.address().port}`,
                stop: () => new Promise((r) => server.close(r))
            });
        });
    });
}

/** Alle Nutzdaten-Statements (ohne Schema- und Rechte-Abfragen). */
const nutzdatenSql = (statements) => statements
    .map((s) => s.sql)
    .filter((sql) => !sql.includes('information_schema')
        && !sql.includes('SELECT role FROM users')
        && !sql.includes('user_permissions'));

// ---------------------------------------------------------------------
// 1) Regressionstest Auth-Bypass
// ---------------------------------------------------------------------
test('ohne Session antworten alle Methoden mit 401', async () => {
    const { app } = baueApp({ session: null });
    const { url, stop } = await starte(app);

    try {
        const faelle = [
            ['GET', '/t'],
            ['GET', '/t/1'],
            ['POST', '/t'],
            ['PUT', '/t/1'],
            ['PATCH', '/t/1'], // war vor dem Fix 200 ohne Anmeldung
            ['DELETE', '/t/1']
        ];

        for (const [methode, pfad] of faelle) {
            const res = await fetch(url + pfad, {
                method: methode,
                headers: { 'Content-Type': 'application/json' },
                body: ['POST', 'PUT', 'PATCH'].includes(methode)
                    ? JSON.stringify({ name: 'X' })
                    : undefined
            });
            assert.equal(res.status, 401, `${methode} ${pfad} muss 401 liefern`);
        }
    } finally {
        await stop();
    }
});

// ---------------------------------------------------------------------
// 2) PATCH funktioniert mit Session weiterhin
// ---------------------------------------------------------------------
test('PATCH mit Session und bekannter Spalte aktualisiert', async () => {
    const { app, statements } = baueApp({ session: { id: 1 } });
    const { url, stop } = await starte(app);

    try {
        const res = await fetch(`${url}/t/1`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Neu' })
        });
        assert.equal(res.status, 200);

        const sql = nutzdatenSql(statements).join('\n');
        assert.match(sql, /UPDATE "testtabelle"/);
        assert.match(sql, /"name" = \$1/);
    } finally {
        await stop();
    }
});

// ---------------------------------------------------------------------
// 3) Regressionstests Identifier-Injection
// ---------------------------------------------------------------------
test('unbekannter Filter in der Query wird mit 400 abgewiesen', async () => {
    const { app, statements } = baueApp({ session: { id: 1 } });
    const { url, stop } = await starte(app);

    try {
        const res = await fetch(`${url}/t?gibtsnicht=1`);
        assert.equal(res.status, 400);
        assert.equal(nutzdatenSql(statements).length, 0, 'es darf kein SELECT ausgefuehrt werden');
    } finally {
        await stop();
    }
});

test('Injection im Filternamen landet nicht im SQL', async () => {
    const { app, statements } = baueApp({ session: { id: 1 } });
    const { url, stop } = await starte(app);

    try {
        const query = new URLSearchParams([['name = 1 OR true--', 'x']]);
        const res = await fetch(`${url}/t?${query}`);

        assert.equal(res.status, 400);
        const sql = nutzdatenSql(statements).join('\n');
        assert.ok(!sql.includes('OR true'), 'Injection darf nicht im SQL auftauchen');
    } finally {
        await stop();
    }
});

test('unbekannte Spalte im POST-Body wird mit 400 abgewiesen', async () => {
    const { app, statements } = baueApp({ session: { id: 1 } });
    const { url, stop } = await starte(app);

    try {
        const res = await fetch(`${url}/t`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 'name) VALUES (1); DROP TABLE users;--': 'x' })
        });
        assert.equal(res.status, 400);
        assert.equal(nutzdatenSql(statements).length, 0, 'es darf kein INSERT ausgefuehrt werden');
    } finally {
        await stop();
    }
});

// ---------------------------------------------------------------------
// 4) Paging
// ---------------------------------------------------------------------
test('limit wird auf MAX_LIMIT begrenzt und offset sanitisiert', async () => {
    const { app, statements } = baueApp({ session: { id: 1 } });
    const { url, stop } = await starte(app);

    try {
        const res = await fetch(`${url}/t?limit=999999&offset=abc`);
        assert.equal(res.status, 200);

        const select = statements.find((s) => s.sql.includes('SELECT * FROM "testtabelle"'));
        assert.ok(select, 'SELECT wurde nicht ausgefuehrt');
        assert.deepEqual(select.values.slice(-2), [5000, 0]);
    } finally {
        await stop();
    }
});

// ---------------------------------------------------------------------
// 5) Rechtestufen
// ---------------------------------------------------------------------
test('zu niedrige Berechtigung liefert 403', async () => {
    const { app } = baueApp({ session: { id: 1 }, rechte: { access_test: 'read' } });
    const { url, stop } = await starte(app);

    try {
        const res = await fetch(`${url}/t/1`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Neu' })
        });
        assert.equal(res.status, 403);
    } finally {
        await stop();
    }
});

// ---------------------------------------------------------------------
// 6) Soft-Delete (seit 27.10.2026)
// ---------------------------------------------------------------------
//
// Ein Projekt liess sich bis dahin nicht loeschen: der Browser setzte
// zwar deleted_at per PUT, aber keine Abfrage beachtete die Spalte - das
// Projekt stand danach unveraendert in der Liste. Jetzt macht das der
// Router, und zwar an einer Stelle.

const SPALTEN_MIT_LOESCHUNG = ['id', 'name', 'is_active', 'deleted_at', 'deleted_by'];

test('mit softDeleteSpalte blenden die Leseabfragen geloeschte Zeilen aus', async () => {
    const { app, statements } = baueApp({
        session: { id: 7 },
        tabelle: 'weich_lesen',
        spalten: SPALTEN_MIT_LOESCHUNG,
        routerOptionen: { softDeleteSpalte: 'deleted_at' }
    });
    const { url, stop } = await starte(app);

    try {
        await fetch(`${url}/t`);
        await fetch(`${url}/t/1`);

        const sql = nutzdatenSql(statements);
        assert.equal(sql.length, 2);
        for (const s of sql) {
            assert.match(s, /"deleted_at" IS NULL/,
                `Leseabfrage ohne Filter auf deleted_at: ${s}`);
        }
    } finally {
        await stop();
    }
});

test('DELETE setzt deleted_at und deleted_by, statt die Zeile zu entfernen', async () => {
    const { app, statements } = baueApp({
        session: { id: 7 },
        tabelle: 'weich_loeschen',
        spalten: SPALTEN_MIT_LOESCHUNG,
        routerOptionen: { softDeleteSpalte: 'deleted_at' }
    });
    const { url, stop } = await starte(app);

    try {
        const res = await fetch(`${url}/t/1`, { method: 'DELETE' });
        assert.equal(res.status, 200);

        const sql = nutzdatenSql(statements);
        const update = statements.find((s) => s.sql.includes('UPDATE "weich_loeschen"'));

        assert.ok(update, 'es wurde kein UPDATE abgesetzt');
        assert.ok(!sql.some((s) => s.includes('DELETE FROM')),
            'die Zeile wurde hart geloescht');
        assert.match(update.sql, /"deleted_at" = NOW\(\)/);
        assert.match(update.sql, /"deleted_by" = \$2/);
        assert.deepEqual(update.values, ['1', 7]);

        // Zweimal loeschen darf nicht noch einmal "erfolgreich" sein.
        assert.match(update.sql, /"deleted_at" IS NULL/);
    } finally {
        await stop();
    }
});

test('ohne deleted_by-Spalte wird nur der Zeitpunkt gesetzt', async () => {
    const { app, statements } = baueApp({
        session: { id: 7 },
        tabelle: 'weich_ohne_by',
        spalten: ['id', 'name', 'is_active', 'deleted_at'],
        routerOptionen: { softDeleteSpalte: 'deleted_at' }
    });
    const { url, stop } = await starte(app);

    try {
        await fetch(`${url}/t/1`, { method: 'DELETE' });

        const update = statements.find((s) => s.sql.includes('UPDATE "weich_ohne_by"'));
        assert.ok(update, 'es wurde kein UPDATE abgesetzt');
        assert.doesNotMatch(update.sql, /deleted_by/);
        assert.deepEqual(update.values, ['1']);
    } finally {
        await stop();
    }
});

test('ohne die Option bleibt es beim harten DELETE', async () => {
    const { app, statements } = baueApp({ session: { id: 7 } });
    const { url, stop } = await starte(app);

    try {
        await fetch(`${url}/t/1`, { method: 'DELETE' });

        const sql = nutzdatenSql(statements);
        assert.ok(sql.some((s) => s.includes('DELETE FROM "testtabelle"')),
            'ohne softDeleteSpalte muss weiterhin hart geloescht werden');
    } finally {
        await stop();
    }
});

// ---------------------------------------------------------------------
// 4) Eine Spalte aus selectColumns, die es in der Tabelle nicht gibt
// ---------------------------------------------------------------------
//
// Gemeldet am 28.10.2026: "jetzt steht keine mitarbeiter?" - die
// Mitarbeiterliste war leer, die API antwortete mit 500. Ursache:
// selectColumns nannte users.updated_by, und diese Spalte kommt erst
// mit einer Migration, die noch nicht eingespielt war. Jede Abfrage
// der Tabelle scheiterte daran.
//
// Eine fehlende Spalte ist das kleinere Uebel als eine leere Seite:
// sie wird ausgelassen und einmal gemeldet.

test('eine noch fehlende Spalte laesst die Liste nicht scheitern', async () => {
    const { app, statements } = baueApp({
        session: { id: 'u1', role: 'user' },
        tabelle: 'tabelle_ohne_auditspalte',
        spalten: ['id', 'name'],
        routerOptionen: { selectColumns: 'id, name, updated_by' }
    });
    const { url, stop } = await starte(app);

    try {
        const antwort = await fetch(`${url}/t`);
        assert.equal(antwort.status, 200, 'die Liste antwortet wieder mit 500');

        const sql = nutzdatenSql(statements).join('\n');
        assert.ok(sql.includes('"id", "name"'), 'die vorhandenen Spalten fehlen');
        assert.ok(!sql.includes('updated_by'),
            'die fehlende Spalte steht noch im SELECT');
    } finally {
        await stop();
    }
});

test('vorhandene Spalten werden weiterhin genau so ausgeliefert', async () => {
    const { app, statements } = baueApp({
        session: { id: 'u1', role: 'user' },
        tabelle: 'tabelle_mit_allen_spalten',
        spalten: ['id', 'name', 'updated_by'],
        routerOptionen: { selectColumns: 'id, name, updated_by' }
    });
    const { url, stop } = await starte(app);

    try {
        const antwort = await fetch(`${url}/t`);
        assert.equal(antwort.status, 200);

        const sql = nutzdatenSql(statements).join('\n');
        assert.ok(sql.includes('"updated_by"'), 'die Spalte wird nicht mehr ausgeliefert');
    } finally {
        await stop();
    }
});

test('ohne selectColumns bleibt es bei *', async () => {
    const { app, statements } = baueApp({
        session: { id: 'u1', role: 'user' },
        tabelle: 'tabelle_mit_stern',
        spalten: ['id', 'name']
    });
    const { url, stop } = await starte(app);

    try {
        await fetch(`${url}/t`);
        const sql = nutzdatenSql(statements).join('\n');
        assert.ok(sql.includes('SELECT * FROM'), 'der Stern ist verlorengegangen');
    } finally {
        await stop();
    }
});
