// =====================================================================
// Tests fuer die Importlauf-Routen (api/routes/imports.js)
// =====================================================================
// Ohne Datenbank: Pool und Transaktions-Client werden gestubbt.
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

function baueApp({ rechte = { access_bewegungen: 'delete' }, angemeldet = true,
                   zeilen = [{ id: 'lauf-1', datei: 'DATEV.xlsx' }], fehler = null } = {}) {
    const statements = [];

    const query = async (sql, values) => {
        statements.push({ sql, values });
        if (sql.includes('SELECT role FROM users')) return { rows: [{ role: 'user' }] };
        if (sql.includes('user_permissions')) return { rows: [rechte] };
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql.trim())) return { rows: [] };
        if (fehler) throw fehler;
        return { rows: zeilen, rowCount: zeilen.length };
    };

    const pool = { query, connect: async () => ({ query, release: () => {} }) };

    const app = express();
    app.use(express.json());
    app.locals.pool = pool;
    app.use((req, res, next) => {
        req.session = angemeldet ? { user: { id: 'u1', email: 'a@b.c' } } : {};
        next();
    });
    app.use('/imports', require('../routes/imports'));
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

const nutz = (st) => st.map((s) => s.sql)
    .filter((sql) => !sql.includes('SELECT role FROM users') && !sql.includes('user_permissions'));

test('ohne Session: 401', async () => {
    const { app } = baueApp({ angemeldet: false });
    const { url, stop } = await starte(app);
    try {
        for (const [m, p] of [['GET','/imports'], ['POST','/imports'],
                              ['POST','/imports/1/rueckgaengig'], ['POST','/imports/1/abschliessen']]) {
            assert.equal((await fetch(url + p, { method: m })).status, 401, `${m} ${p}`);
        }
    } finally { await stop(); }
});

test('Uebersicht zaehlt mit count(b.id), nicht count(*)', async () => {
    // Mit count(*) wuerde ein Lauf ohne Buchungen wegen des LEFT JOIN
    // als "1 Buchung" erscheinen. Im Test gegen PostgreSQL nachgestellt.
    const { app, statements } = baueApp();
    const { url, stop } = await starte(app);
    try {
        await fetch(`${url}/imports`);
        const sql = nutz(statements).join('\n');
        assert.match(sql, /count\(b\.id\)/);
        assert.ok(!/count\(\*\)/.test(sql), 'count(*) wuerde leere Laeufe falsch zaehlen');
    } finally { await stop(); }
});

test('Lauf eroeffnen uebernimmt Datei und Benutzer', async () => {
    const { app, statements } = baueApp();
    const { url, stop } = await starte(app);
    try {
        const res = await fetch(`${url}/imports`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ datei: 'DATEV_Okt.xlsx', jahr: 2026, monat: 10 })
        });
        assert.equal(res.status, 201);

        const eintrag = statements.find((s) => s.sql.includes('INSERT INTO imports'));
        assert.deepEqual(eintrag.values, ['datev', 'DATEV_Okt.xlsx', 2026, 10, null, 'u1']);
    } finally { await stop(); }
});

test('unsinnige Jahres-/Monatsangaben werden zu NULL statt in die Abfrage', async () => {
    const { app, statements } = baueApp();
    const { url, stop } = await starte(app);
    try {
        await fetch(`${url}/imports`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ datei: 'x.xlsx', jahr: 'keinJahr', monat: null })
        });
        const eintrag = statements.find((s) => s.sql.includes('INSERT INTO imports'));
        assert.equal(eintrag.values[2], null);
        assert.equal(eintrag.values[3], null);
    } finally { await stop(); }
});

test('Zurueckdrehen setzt deleted_at statt zu loeschen und laeuft in einer Transaktion', async () => {
    const { app, statements } = baueApp();
    const { url, stop } = await starte(app);
    try {
        const res = await fetch(`${url}/imports/lauf-1/rueckgaengig`, { method: 'POST' });
        assert.equal(res.status, 200);

        const alle = statements.map((s) => s.sql.trim());
        assert.ok(alle.includes('BEGIN'), 'muss in einer Transaktion laufen');
        assert.ok(alle.includes('COMMIT'));

        const sql = nutz(statements).join('\n');
        assert.ok(!/DELETE\s+FROM/i.test(sql), 'es darf nicht geloescht werden');
        assert.match(sql, /SET deleted_at = now\(\), deleted_by = \$2/);
        assert.match(sql, /WHERE import_id = \$1 AND deleted_at IS NULL/);
        assert.match(sql, /UPDATE imports SET rueckgaengig_at = now\(\)/);
    } finally { await stop(); }
});

test('Zurueckdrehen eines unbekannten Laufs: 404 und kein UPDATE', async () => {
    const { app, statements } = baueApp({ zeilen: [] });
    const { url, stop } = await starte(app);
    try {
        const res = await fetch(`${url}/imports/gibtsnicht/rueckgaengig`, { method: 'POST' });
        assert.equal(res.status, 404);
        assert.ok(!nutz(statements).some((s) => s.includes('UPDATE datev_bookings')));
    } finally { await stop(); }
});

test('Wiederherstellen bei Duplikat: 409 mit Hinweis auf den Papierkorb', async () => {
    const fehler = new Error('duplicate key value violates unique constraint');
    fehler.code = '23505';
    const { app } = baueApp({ fehler });
    const { url, stop } = await starte(app);
    try {
        const res = await fetch(`${url}/imports/lauf-1/wiederherstellen`, { method: 'POST' });
        assert.equal(res.status, 409);
        const koerper = await res.json();
        assert.match(koerper.error, /Papierkorb/);
        assert.ok(!/duplicate key/i.test(koerper.error), 'rohe DB-Meldung darf nicht durchgereicht werden');
    } finally { await stop(); }
});

test('Zurueckdrehen braucht Loeschrecht, Ansehen reicht nicht', async () => {
    const { app } = baueApp({ rechte: { access_bewegungen: 'read' } });
    const { url, stop } = await starte(app);
    try {
        assert.equal((await fetch(`${url}/imports`)).status, 200);
        assert.equal((await fetch(`${url}/imports/lauf-1/rueckgaengig`, { method: 'POST' })).status, 403);
    } finally { await stop(); }
});
