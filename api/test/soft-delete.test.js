// =====================================================================
// Tests fuer Soft Delete auf datev_bookings und invoices
// =====================================================================
//
// Laeuft ohne Datenbank: der Pool wird gestubbt und schreibt alle
// abgesetzten SQL-Statements mit. Geprueft wird nicht, was PostgreSQL
// daraus macht (das ist gegen eine echte Instanz getestet, siehe
// database/migrations/20261026_soft-delete-datev-invoices.sql), sondern
// dass die Routen die richtigen Statements bauen:
//
//   - kein DELETE mehr auf diesen beiden Tabellen
//   - jedes Statement aeussert sich explizit zu deleted_at:
//     IS NULL im Normalfall, IS NOT NULL im Papierkorb
//   - schreibende Statements fassen geloeschte Zeilen nicht an
//
// Der typische Fehler bei diesem Umbau ist ein vergessener Lesefilter -
// dann tauchen geloeschte Zeilen irgendwo wieder auf. Genau dagegen ist
// der letzte Test gedacht: er geht alle Statements durch, statt einzelne
// Routen aufzuzaehlen.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const TABELLEN = ['datev_bookings', 'invoices'];

/** App mit gestubbtem Pool; sammelt alle Statements. */
function baueApp(routenDatei, basis) {
    const statements = [];

    const pool = {
        query: async (sql, values) => {
            statements.push({ sql, values });
            if (sql.includes('SELECT role FROM users')) return { rows: [{ role: 'admin' }] };
            if (sql.includes('user_permissions')) return { rows: [{}] };
            return { rows: [{ id: 1 }], rowCount: 1 };
        },
        connect: async () => ({
            query: async (sql, values) => {
                statements.push({ sql, values });
                return { rows: [{ id: 1 }], rowCount: 1 };
            },
            release: () => {}
        })
    };

    const app = express();
    app.use(express.json());
    app.locals.pool = pool;
    app.use((req, res, next) => {
        req.session = { user: { id: '00000000-0000-0000-0000-000000000001' } };
        next();
    });
    app.use(basis, require(routenDatei));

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

/** Statements, die eine der beiden Tabellen anfassen. */
const relevante = (statements) => statements
    .map((s) => s.sql)
    .filter((sql) => TABELLEN.some((t) => sql.includes(t)));

const ROUTEN = [
    { datei: '../routes/invoices.js', basis: '/invoices', tabelle: 'invoices', bulkFeld: 'invoiceIds' },
    { datei: '../routes/datev.js',    basis: '/datev',    tabelle: 'datev_bookings', bulkFeld: 'bookingIds' }
];

for (const r of ROUTEN) {
    test(`${r.tabelle}: Einzel-Loeschen setzt deleted_at statt zu loeschen`, async () => {
        const { app, statements } = baueApp(r.datei, r.basis);
        const { url, stop } = await starte(app);
        try {
            const res = await fetch(`${url}${r.basis}/1`, { method: 'DELETE' });
            assert.equal(res.status, 200);

            const sql = relevante(statements).join('\n');
            assert.ok(!/DELETE\s+FROM/i.test(sql), 'es darf kein DELETE abgesetzt werden');
            assert.match(sql, /SET deleted_at = now\(\)/);
            assert.match(sql, /deleted_by = \$2/);
            assert.match(sql, /AND deleted_at IS NULL/);
        } finally {
            await stop();
        }
    });

    test(`${r.tabelle}: Massen-Loeschen setzt deleted_at statt zu loeschen`, async () => {
        const { app, statements } = baueApp(r.datei, r.basis);
        const { url, stop } = await starte(app);
        try {
            const res = await fetch(`${url}${r.basis}/bulk-delete`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ [r.bulkFeld]: ['1', '2'] })
            });
            assert.equal(res.status, 200);

            const sql = relevante(statements).join('\n');
            assert.ok(!/DELETE\s+FROM/i.test(sql), 'es darf kein DELETE abgesetzt werden');
            assert.match(sql, /SET deleted_at = now\(\)/);
            assert.match(sql, /AND deleted_at IS NULL/);
        } finally {
            await stop();
        }
    });

    test(`${r.tabelle}: Liste und Einzelabruf filtern geloeschte Zeilen`, async () => {
        const { app, statements } = baueApp(r.datei, r.basis);
        const { url, stop } = await starte(app);
        try {
            await fetch(`${url}${r.basis}`);
            await fetch(`${url}${r.basis}/1`);

            for (const sql of relevante(statements)) {
                assert.match(
                    sql,
                    /deleted_at IS NULL/,
                    `Statement ohne Lesefilter:\n${sql}`
                );
            }
        } finally {
            await stop();
        }
    });
}

// ---------------------------------------------------------------------
// Querschnitt: kein Statement irgendwo im Code ohne Filter
// ---------------------------------------------------------------------
test('kein Statement in api/routes greift ungefiltert auf die Tabellen zu', () => {
    const fs = require('fs');
    const path = require('path');
    const routenOrdner = path.join(__dirname, '../routes');

    // Statements, die bewusst ohne Filter arbeiten duerfen:
    // INSERT legt neue Zeilen an, ON CONFLICT bezieht sich auf den Index.
    const erlaubt = /INSERT\s+INTO/i;

    const fundstellen = [];

    for (const datei of fs.readdirSync(routenOrdner).filter((f) => f.endsWith('.js'))) {
        const inhalt = fs.readFileSync(path.join(routenOrdner, datei), 'utf8');

        // Grobe Zerlegung in Statements: an Backticks und Hochkommata
        // orientiert sich schlecht, daher zeilenweise Suche nach den
        // Tabellennamen und Pruefung des umgebenden Statements.
        const zeilen = inhalt.split('\n');
        zeilen.forEach((zeile, i) => {
            if (!TABELLEN.some((t) => new RegExp(`(FROM|JOIN|UPDATE|DELETE FROM)\\s+${t}\\b`).test(zeile))) return;

            // Umgebung betrachten: das Statement reicht ueber mehrere Zeilen
            const umgebung = zeilen.slice(Math.max(0, i - 6), i + 12).join('\n');
            if (erlaubt.test(zeile)) return;

            // Die Regel lautet: jedes Statement muss sich explizit zu
            // deleted_at aeussern. "IS NULL" fuer den Normalfall,
            // "IS NOT NULL" fuer den Papierkorb, der bewusst auf den
            // geloeschten Zeilen arbeitet. Was gar nichts dazu sagt, hat
            // den Filter vergessen - und darum geht es hier.
            if (/deleted_at IS (NOT )?NULL/.test(umgebung)) return;
            if (/conditions = \['deleted_at IS NULL'\]/.test(umgebung)) return;

            fundstellen.push(`${datei}:${i + 1}: ${zeile.trim()}`);
        });
    }

    assert.deepEqual(
        fundstellen,
        [],
        'Diese Stellen lesen oder aendern ohne deleted_at-Filter:\n' + fundstellen.join('\n')
    );
});
