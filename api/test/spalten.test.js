// =====================================================================
// Tests fuer die Spaltenpruefung (api/middleware/spalten.js)
// =====================================================================
//
// Hintergrund: In den Routen wurden Spaltennamen aus req.body roh ins
// SQL interpoliert. Die Werte waren parametrisiert, die Namen nicht -
// ein Benutzer mit Schreibrechten auf irgendeinem Modul konnte darueber
// beliebiges SQL einschleusen.
//
// Behoben am 26.10.2026 an 24 Stellen in 9 Dateien. Der letzte Test
// unten sucht die gesamte api/routes nach Rueckfaellen ab, damit eine
// neue Route den Fehler nicht wieder einfuehrt.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { quoteIdent, pruefeSpalten, antworteFehler } = require('../middleware/spalten');

/** Stub-Datenbank, die ein festes Schema meldet. */
// Eintraege koennen Strings sein (normale Spalten) oder
// { name, generiert } fuer generierte Spalten.
function stubDb(spalten = ['id', 'betrag', 'fornitore_name']) {
    return {
        abfragen: [],
        async query(sql, values) {
            this.abfragen.push({ sql, values });
            if (sql.includes('information_schema.columns')) {
                return {
                    rows: spalten.map((c) => typeof c === 'string'
                        ? { column_name: c, is_generated: 'NEVER' }
                        : { column_name: c.name, is_generated: c.generiert ? 'ALWAYS' : 'NEVER' })
                };
            }
            return { rows: [] };
        }
    };
}

test('bekannte Spalten kommen in Schemaschreibweise zurueck', async () => {
    const db = stubDb();
    const geprueft = await pruefeSpalten(db, 'tabelle_a', ['betrag', 'id']);
    assert.deepEqual(geprueft, ['betrag', 'id']);
});

test('Gross-/Kleinschreibung wird auf das Schema abgebildet', async () => {
    // PostgreSQL faltet unquotierte Bezeichner ohnehin auf Kleinbuchstaben.
    // Ein Aufrufer, der bisher "Betrag" geschickt hat, muss weiter
    // funktionieren - sonst bricht der Umbau bestehende Aufrufe.
    const db = stubDb();
    const geprueft = await pruefeSpalten(db, 'tabelle_b', ['BETRAG', 'Fornitore_Name']);
    assert.deepEqual(geprueft, ['betrag', 'fornitore_name']);
});

test('unbekannte Spalte wird mit status 400 abgewiesen', async () => {
    const db = stubDb();
    await assert.rejects(
        () => pruefeSpalten(db, 'tabelle_c', ['betrag', 'gibtsnicht']),
        (err) => {
            assert.equal(err.status, 400);
            assert.match(err.message, /gibtsnicht/);
            return true;
        }
    );
});

test('Injection im Spaltennamen wird abgewiesen', async () => {
    const db = stubDb();
    await assert.rejects(
        () => pruefeSpalten(db, 'tabelle_d', ['betrag) VALUES (1); DROP TABLE users;--']),
        (err) => err.status === 400
    );
});

test('leere Spaltenliste wird abgewiesen', async () => {
    const db = stubDb();
    await assert.rejects(() => pruefeSpalten(db, 'tabelle_e', []), (err) => err.status === 400);
});

test('Schema wird pro Tabelle nur einmal gelesen', async () => {
    const db = stubDb();
    await pruefeSpalten(db, 'tabelle_cache', ['id']);
    await pruefeSpalten(db, 'tabelle_cache', ['betrag']);
    const schemaAbfragen = db.abfragen.filter((a) => a.sql.includes('information_schema'));
    assert.equal(schemaAbfragen.length, 1);
});

test('quoteIdent maskiert Anfuehrungszeichen', () => {
    assert.equal(quoteIdent('betrag'), '"betrag"');
    assert.equal(quoteIdent('bos"e'), '"bos""e"');
});

test('antworteFehler: 400 geht raus, alles andere wird generisch', () => {
    const antworten = [];
    const res = {
        status(code) { this._code = code; return this; },
        json(koerper) { antworten.push([this._code, koerper]); }
    };

    const fehler400 = new Error('Unbekannte Spalte(n) fuer x: y');
    fehler400.status = 400;
    antworteFehler(res, fehler400, 'test');
    assert.deepEqual(antworten[0], [400, { error: 'Unbekannte Spalte(n) fuer x: y' }]);

    const alt = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    antworteFehler(res, new Error('relation "geheim" does not exist'), 'test');
    process.env.NODE_ENV = alt;
    assert.deepEqual(antworten[1], [500, { error: 'Interner Serverfehler' }]);
});

// ---------------------------------------------------------------------
// Querschnitt
// ---------------------------------------------------------------------
test('keine Route interpoliert Spaltennamen roh ins SQL', () => {
    const ordner = path.join(__dirname, '../routes');
    const fundstellen = [];

    // Muster, die es nicht mehr geben darf
    const verboten = [
        { regex: /\$\{columns\.join\(/,                 grund: 'Spaltenliste ohne quoteIdent' },
        { regex: /`\$\{col\}\s*=/,                      grund: 'Zuweisung ohne quoteIdent' },
        { regex: /\$\{col\}\s*=\s*EXCLUDED\.\$\{col\}/, grund: 'EXCLUDED ohne quoteIdent' }
    ];

    for (const datei of fs.readdirSync(ordner).filter((f) => f.endsWith('.js'))) {
        const zeilen = fs.readFileSync(path.join(ordner, datei), 'utf8').split('\n');

        zeilen.forEach((zeile, i) => {
            for (const v of verboten) {
                if (v.regex.test(zeile)) {
                    fundstellen.push(`${datei}:${i + 1}: ${v.grund} -> ${zeile.trim()}`);
                }
            }
        });
    }

    assert.deepEqual(fundstellen, [],
        'Spaltennamen gehoeren durch pruefeSpalten und quoteIdent:\n' + fundstellen.join('\n'));
});

test('jede Route, die Object.keys auf Request-Daten anwendet, prueft sie auch', () => {
    const ordner = path.join(__dirname, '../routes');
    const fundstellen = [];

    for (const datei of fs.readdirSync(ordner).filter((f) => f.endsWith('.js'))) {
        const zeilen = fs.readFileSync(path.join(ordner, datei), 'utf8').split('\n');

        zeilen.forEach((zeile, i) => {
            if (!/const\s+\w+\s*=\s*Object\.keys\(/.test(zeile)) return;

            // Rueckwaerts bis zum Anfang des Handlers suchen - das ist die
            // richtige Grenze. Ein Fenster fester Groesse wuerde je nach
            // Laenge des Handlers mal zu viel und mal zu wenig erfassen.
            let anfang = i;
            while (anfang > 0 && !/router\.(get|post|put|patch|delete)\(/.test(zeilen[anfang])) {
                anfang--;
            }
            const umgebung = zeilen.slice(anfang, i + 6).join('\n');

            // Zulaessig sind zwei Wege, die Schluessel abzusichern:
            //
            // 1. pruefeSpalten() - Abgleich gegen das Tabellenschema.
            //    So arbeiten die meisten Routen.
            //
            // 2. bereinige() in shop-listen.js - Abgleich gegen eine fest
            //    definierte Feldliste mit Typpruefung. Das ist sogar
            //    strenger, weil dort auch die Werte geprueft werden, und
            //    war schon vor dem Umbau vom 26.10.2026 so.
            //
            // Alles andere uebernimmt Schluessel ungeprueft.
            if (/pruefeSpalten\(/.test(umgebung)) return;
            if (/bereinige\(/.test(umgebung)) return;

            fundstellen.push(`${datei}:${i + 1}: ${zeile.trim()}`);
        });
    }

    assert.deepEqual(fundstellen, [],
        'Diese Stellen uebernehmen Schluessel aus dem Request ungeprueft:\n' + fundstellen.join('\n'));
});

test('generierte Spalten werden beim Schreiben abgelehnt', async () => {
    // datev_bookings.betrag_effektiv ist GENERATED ALWAYS AS ... STORED
    // (siehe 20261026h_betrag-korrigiert.sql). PostgreSQL bricht ein
    // UPDATE darauf mit "can only be updated to DEFAULT" ab - ohne
    // diese Pruefung bekaeme der Aufrufer HTTP 500 und keine Erklaerung.
    const db = stubDb(['id', 'betrag', { name: 'betrag_effektiv', generiert: true }]);
    await assert.rejects(
        () => pruefeSpalten(db, 'datev_bookings', ['betrag', 'betrag_effektiv']),
        (err) => err.status === 400 && /[Bb]erechnete Spalte/.test(err.message)
    );
});

test('ohne is_generated im Ergebnis gilt nichts als generiert', async () => {
    // Testdoubles und aeltere Serverfassungen liefern die Spalte unter
    // Umstaenden nicht mit. Dann darf die Pruefung nicht alles sperren.
    const db = {
        async query(sql) {
            if (sql.includes('information_schema.columns')) {
                return { rows: [{ column_name: 'betrag' }] };
            }
            return { rows: [] };
        }
    };
    assert.deepEqual(await pruefeSpalten(db, 'tabelle_alt', ['betrag']), ['betrag']);
});
