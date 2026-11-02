// =====================================================================
// Tests fuer "nur zugewiesene Rechnungen"
// =====================================================================
//
// Die Workspace-Einstellung rechnungen_nur_zugewiesene wurde seit jeher
// gespeichert und angezeigt, aber nirgends ausgewertet - weder im
// Backend noch im Frontend. Zwei Workspaces hatten sie aktiv und
// verliessen sich auf eine Begrenzung, die es nicht gab.
//
// Festgelegte Bedeutung (26.10.2026): der Benutzer sieht nur Rechnungen,
// die einem Projekt zugeordnet sind.
//
// Die Zuordnung haengt an der DATEV-Buchung, nicht an der Rechnung: von
// 340 Rechnungen hat keine ein project_id, aber 335 verweisen ueber
// linked_booking_id auf eine Buchung mit projekt_id. Die Tests pruefen
// deshalb auf projekt_id (Buchung), nicht project_id (Rechnung).
//
// Geprueft wird an BEIDEN Stellen: in der Rechnungsliste und bei der
// Auslieferung der PDFs. Nur die Liste zu filtern waere wirkungslos -
// der Ordner listet die Dateinamen, und das PDF enthaelt mehr als die
// Listenzeile.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

/**
 * @param {object} opts
 *   eingeschraenkt - Workspace-Einstellung aktiv?
 *   admin          - Benutzerrolle admin?
 */
function baueApp({ eingeschraenkt = true, admin = false } = {}) {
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
                    rechnungen_nur_zugewiesene: eingeschraenkt
                }] };
            }
            // Schemaabfrage von pruefeSpalten - ohne sie wuerde jedes
            // UPDATE/INSERT schon an der Spaltenpruefung mit 400 enden
            // und die eigentliche Pruefung nie erreicht werden.
            if (sql.includes('information_schema.columns')) {
                return { rows: ['id', 'notes', 'project_id', 'archived', 'archived_at',
                                'deleted_at', 'deleted_by', 'status', 'workflow_status']
                    .map((c) => ({ column_name: c })) };
            }
            return { rows: [{ id: 'r1' }], rowCount: 1 };
        }
    };

    const app = express();
    app.use(express.json());
    app.locals.pool = pool;
    app.use((req, res, next) => {
        req.session = { user: { id: 'u1', email: 'a@b.c' } };
        next();
    });
    app.use('/invoices', require('../routes/invoices'));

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

// Nur die Nutzdaten-Statements: Rechte-, Schema- und
// Workspace-Abfragen bleiben aussen vor. Die beiden letzten kommen von
// der Projekt-Sichtbarkeit (middleware/auth.js) und haben mit der
// Einschraenkung "nur zugewiesene Rechnungen" nichts zu tun.
const nutz = (st) => st.map((s) => s.sql)
    .filter((sql) => !sql.includes('SELECT role FROM users')
        && !sql.includes('user_permissions')
        && !sql.includes('information_schema')
        && !sql.includes('FROM user_workspaces'));

// ---------------------------------------------------------------------
// Rechnungsliste
// ---------------------------------------------------------------------
test('eingeschraenkter Benutzer sieht nur Rechnungen mit Projekt', async () => {
    const { app, statements } = baueApp({ eingeschraenkt: true });
    const { url, stop } = await starte(app);
    try {
        await fetch(`${url}/invoices`);
        await fetch(`${url}/invoices/r1`);

        for (const sql of nutz(statements)) {
            assert.match(sql, /projekt_id IS NOT NULL/, `Statement ohne Projektfilter:\n${sql}`);
        }
    } finally { await stop(); }
});

test('ohne Einschraenkung bleibt alles sichtbar', async () => {
    const { app, statements } = baueApp({ eingeschraenkt: false });
    const { url, stop } = await starte(app);
    try {
        await fetch(`${url}/invoices`);
        for (const sql of nutz(statements)) {
            assert.ok(!/projekt_id IS NOT NULL/.test(sql), 'ohne Einstellung darf nicht gefiltert werden');
        }
    } finally { await stop(); }
});

test('Admins sind ausgenommen, auch wenn der Workspace es setzt', async () => {
    // Die Middleware setzt fuer role=admin rechnungen_nur_zugewiesene auf
    // false - sonst koennte ein Admin seine eigenen Rechnungen nicht mehr
    // sehen, nur weil er zufaellig in einem eingeschraenkten Workspace ist.
    const { app, statements } = baueApp({ eingeschraenkt: true, admin: true });
    const { url, stop } = await starte(app);
    try {
        await fetch(`${url}/invoices`);
        for (const sql of nutz(statements)) {
            assert.ok(!/projekt_id IS NOT NULL/.test(sql), 'Admins duerfen nicht eingeschraenkt werden');
        }
    } finally { await stop(); }
});

// ---------------------------------------------------------------------
// Schreibende Zugriffe
// ---------------------------------------------------------------------
test('eingeschraenkter Benutzer kann Rechnungen ohne Projekt nicht aendern oder loeschen', async () => {
    const { app, statements } = baueApp({ eingeschraenkt: true });
    const { url, stop } = await starte(app);
    try {
        await fetch(`${url}/invoices/r1`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ notes: 'geaendert' })
        });
        await fetch(`${url}/invoices/r1`, { method: 'DELETE' });
        await fetch(`${url}/invoices/bulk-delete`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ invoiceIds: ['r1', 'r2'] })
        });
        await fetch(`${url}/invoices/bulk-archive`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ invoiceIds: ['r1'] })
        });

        const schreibend = nutz(statements).filter((sql) => /UPDATE invoices/.test(sql));
        assert.ok(schreibend.length >= 4, `nur ${schreibend.length} schreibende Statements gefunden`);

        for (const sql of schreibend) {
            assert.match(sql, /projekt_id IS NOT NULL/,
                `schreibendes Statement ohne Projektfilter:\n${sql}`);
        }
    } finally { await stop(); }
});

// ---------------------------------------------------------------------
// Querschnitt
// ---------------------------------------------------------------------
test('jedes Statement in invoices.js beruecksichtigt die Einschraenkung', () => {
    const fs = require('fs');
    const path = require('path');
    const inhalt = fs.readFileSync(path.join(__dirname, '../routes/invoices.js'), 'utf8');
    const zeilen = inhalt.split('\n');
    const fundstellen = [];

    zeilen.forEach((zeile, i) => {
        if (!/(FROM|UPDATE)\s+invoices\b/.test(zeile)) return;
        if (/INSERT\s+INTO/i.test(zeile)) return;   // Anlegen ist nicht betroffen

        // Den gesamten Handler betrachten, nicht ein Fenster fester
        // Groesse: der Filter kann weit oben gesetzt werden (etwa beim
        // Aufbau der conditions) und das Statement weit unten stehen.
        let anfang = i;
        while (anfang > 0 && !/router\.(get|post|put|patch|delete)\(/.test(zeilen[anfang])) {
            anfang--;
        }
        let ende = i + 1;
        while (ende < zeilen.length && !/router\.(get|post|put|patch|delete)\(/.test(zeilen[ende])) {
            ende++;
        }
        const umgebung = zeilen.slice(anfang, ende).join('\n');

        if (/nurZugewieseneRechnungen\(req\)/.test(umgebung)) return;
        if (/rechnungZugewiesenSql\(\)/.test(umgebung)) return;

        fundstellen.push(`invoices.js:${i + 1}: ${zeile.trim()}`);
    });

    assert.deepEqual(fundstellen, [],
        'Diese Stellen ignorieren "nur zugewiesene Rechnungen":\n' + fundstellen.join('\n'));
});
