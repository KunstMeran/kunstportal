// =====================================================================
// Tests fuer die Papierkorb-Routen (api/routes/papierkorb.js)
// =====================================================================
// Ohne Datenbank: der Pool wird gestubbt.
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

/**
 * @param {object} opts
 *   rechte      - Berechtigungszeile aus user_permissions
 *   angemeldet  - false fuer "keine Session"
 *   fehler      - Fehler, den die Nutzdaten-Abfrage werfen soll
 *   zeilen      - Ergebniszeilen der Nutzdaten-Abfrage
 */
function baueApp({ rechte = { access_bewegungen: 'delete', access_rechnungen: 'delete' },
                   angemeldet = true, fehler = null, zeilen = [{ id: 1 }] } = {}) {
    const statements = [];

    const pool = {
        query: async (sql, values) => {
            statements.push({ sql, values });
            if (sql.includes('SELECT role FROM users')) return { rows: [{ role: 'user' }] };
            if (sql.includes('user_permissions')) return { rows: [rechte] };
            if (fehler) throw fehler;
            return { rows: zeilen, rowCount: zeilen.length };
        }
    };

    const app = express();
    app.use(express.json());
    app.locals.pool = pool;
    app.use((req, res, next) => {
        req.session = angemeldet ? { user: { id: 'u1', email: 'test@example.org' } } : {};
        next();
    });
    app.use('/papierkorb', require('../routes/papierkorb'));

    return { app, statements };
}

function starte(app) {
    return new Promise((resolve) => {
        const server = app.listen(0, () => resolve({
            url: `http://127.0.0.1:${server.address().port}`,
            stop: () => new Promise((r) => server.close(r))
        }));
    });
}

const nutzdaten = (statements) => statements
    .map((s) => s.sql)
    .filter((sql) => !sql.includes('SELECT role FROM users') && !sql.includes('user_permissions'));

test('ohne Session: alle Endpunkte 401', async () => {
    const { app } = baueApp({ angemeldet: false });
    const { url, stop } = await starte(app);
    try {
        for (const [methode, pfad] of [
            ['GET', '/papierkorb/datev'],
            ['GET', '/papierkorb/rechnungen'],
            ['POST', '/papierkorb/datev/1/wiederherstellen'],
            ['POST', '/papierkorb/rechnungen/1/wiederherstellen']
        ]) {
            const res = await fetch(url + pfad, { method: methode });
            assert.equal(res.status, 401, `${methode} ${pfad}`);
        }
    } finally {
        await stop();
    }
});

test('Liste zeigt nur geloeschte Eintraege', async () => {
    const { app, statements } = baueApp();
    const { url, stop } = await starte(app);
    try {
        await fetch(`${url}/papierkorb/datev`);
        await fetch(`${url}/papierkorb/rechnungen`);

        for (const sql of nutzdaten(statements)) {
            assert.match(sql, /deleted_at IS NOT NULL/, `Statement ohne Filter:\n${sql}`);
        }
    } finally {
        await stop();
    }
});

test('limit wird begrenzt und als Parameter uebergeben', async () => {
    const { app, statements } = baueApp();
    const { url, stop } = await starte(app);
    try {
        await fetch(`${url}/papierkorb/datev?limit=99999`);
        const abfrage = statements.find((s) => s.sql.includes('datev_bookings'));
        assert.deepEqual(abfrage.values, [500], 'limit muss auf 500 gedeckelt werden');

        statements.length = 0;
        await fetch(`${url}/papierkorb/datev?limit=keinezahl`);
        const zweite = statements.find((s) => s.sql.includes('datev_bookings'));
        assert.deepEqual(zweite.values, [200], 'ungueltiges limit faellt auf 200 zurueck');
    } finally {
        await stop();
    }
});

test('Wiederherstellen setzt deleted_at zurueck', async () => {
    const { app, statements } = baueApp();
    const { url, stop } = await starte(app);
    try {
        const res = await fetch(`${url}/papierkorb/datev/42/wiederherstellen`, { method: 'POST' });
        assert.equal(res.status, 200);

        const sql = nutzdaten(statements).join('\n');
        assert.match(sql, /SET deleted_at = NULL, deleted_by = NULL/);
        assert.match(sql, /AND deleted_at IS NOT NULL/);
    } finally {
        await stop();
    }
});

test('Wiederherstellen eines nicht vorhandenen Eintrags: 404', async () => {
    const { app } = baueApp({ zeilen: [] });
    const { url, stop } = await starte(app);
    try {
        const res = await fetch(`${url}/papierkorb/rechnungen/42/wiederherstellen`, { method: 'POST' });
        assert.equal(res.status, 404);
    } finally {
        await stop();
    }
});

test('Duplikat beim Wiederherstellen: 409 mit verstaendlicher Meldung', async () => {
    // 23505 = unique_violation. Tritt auf, wenn dieselbe Buchung nach dem
    // Loeschen erneut importiert wurde.
    const fehler = new Error('duplicate key value violates unique constraint "idx_unique_datev_booking_v2"');
    fehler.code = '23505';

    const { app } = baueApp({ fehler });
    const { url, stop } = await starte(app);
    try {
        const res = await fetch(`${url}/papierkorb/datev/42/wiederherstellen`, { method: 'POST' });
        assert.equal(res.status, 409);

        const koerper = await res.json();
        assert.match(koerper.error, /identischer Eintrag existiert bereits/);
        assert.ok(
            !/duplicate key|constraint/i.test(koerper.error),
            'die rohe Datenbankmeldung darf nicht durchgereicht werden'
        );
    } finally {
        await stop();
    }
});

test('fehlende Berechtigung: 403', async () => {
    const { app } = baueApp({ rechte: { access_bewegungen: 'read', access_rechnungen: 'none' } });
    const { url, stop } = await starte(app);
    try {
        // read reicht zum Ansehen
        assert.equal((await fetch(`${url}/papierkorb/datev`)).status, 200);
        // aber nicht zum Wiederherstellen
        assert.equal((await fetch(`${url}/papierkorb/datev/1/wiederherstellen`, { method: 'POST' })).status, 403);
        // und ohne Rechnungsrecht gar nichts
        assert.equal((await fetch(`${url}/papierkorb/rechnungen`)).status, 403);
    } finally {
        await stop();
    }
});
