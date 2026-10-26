// =====================================================================
// Tests fuer den Migrations-Runner (api/scripts/migrate.js)
// =====================================================================
// Laeuft ohne Datenbank: der pg-Client wird durch einen Stub ersetzt,
// der schema_migrations im Speicher haelt. Migrationsdateien werden in
// einem temporaeren Ordner angelegt.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
    ermittleDateien,
    berechneChecksumme,
    ermittleStatus,
    baseline,
    migriere,
    markiere
} = require('../scripts/migrate');

/** Temporaerer Migrationsordner mit vorgegebenen Dateien. */
function temporaererOrdner(dateien) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'migtest-'));
    for (const [name, inhalt] of Object.entries(dateien)) {
        fs.writeFileSync(path.join(dir, name), inhalt, 'utf8');
    }
    return dir;
}

/**
 * Stub-Client: haelt schema_migrations als Array, protokolliert
 * ausgefuehrte Statements und kann gezielt Fehler werfen.
 */
function stubClient({ fehlerBei = null } = {}) {
    const eintraege = [];
    const statements = [];

    return {
        eintraege,
        statements,
        async query(sql, values) {
            statements.push(sql.trim().split('\n')[0]);

            if (sql.includes('CREATE TABLE IF NOT EXISTS schema_migrations')) {
                return { rows: [] };
            }
            if (sql.includes('SELECT filename, checksum FROM schema_migrations')) {
                return { rows: eintraege.map((e) => ({ ...e })) };
            }
            if (sql.includes('INSERT INTO schema_migrations')) {
                eintraege.push({ filename: values[0], checksum: values[1] });
                return { rows: [] };
            }
            if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql.trim())) {
                return { rows: [] };
            }
            // Inhalt einer Migrationsdatei
            if (fehlerBei && sql.includes(fehlerBei)) {
                throw new Error('absichtlicher Testfehler');
            }
            return { rows: [] };
        }
    };
}

test('Dateien werden alphabetisch ermittelt, Nicht-SQL ignoriert', () => {
    const dir = temporaererOrdner({
        '002_b.sql': 'SELECT 2;',
        '001_a.sql': 'SELECT 1;',
        'liesmich.md': 'kein SQL'
    });

    assert.deepEqual(ermittleDateien(dir), ['001_a.sql', '002_b.sql']);
});

test('Status trennt offen, eingespielt und abweichend', async () => {
    const dir = temporaererOrdner({
        '001_a.sql': 'SELECT 1;',
        '002_b.sql': 'SELECT 2;',
        '003_c.sql': 'SELECT 3;'
    });
    const client = stubClient();

    // 001 korrekt eingespielt, 002 mit falscher Summe (Datei geaendert)
    client.eintraege.push({ filename: '001_a.sql', checksum: berechneChecksumme('SELECT 1;') });
    client.eintraege.push({ filename: '002_b.sql', checksum: 'veraltete-summe' });
    client.eintraege.push({ filename: '999_weg.sql', checksum: 'x' });

    const s = await ermittleStatus(client, dir);

    assert.deepEqual(s.eingespielt, ['001_a.sql']);
    assert.deepEqual(s.abweichend, ['002_b.sql']);
    assert.deepEqual(s.offen, ['003_c.sql']);
    assert.deepEqual(s.verwaist, ['999_weg.sql']);
});

test('Baseline markiert ohne auszufuehren', async () => {
    const dir = temporaererOrdner({
        '001_a.sql': 'DROP TABLE wichtig;',
        '002_b.sql': 'DROP TABLE auch_wichtig;'
    });
    const client = stubClient();

    const markiert = await baseline(client, dir);

    assert.deepEqual(markiert, ['001_a.sql', '002_b.sql']);
    assert.equal(client.eintraege.length, 2);
    // Entscheidend: der Dateiinhalt darf nicht ausgefuehrt worden sein
    assert.ok(
        !client.statements.some((s) => s.includes('DROP TABLE')),
        'Baseline darf keine Migration ausfuehren'
    );
});

test('Migration spielt offene Dateien ein und vermerkt sie', async () => {
    const dir = temporaererOrdner({
        '001_a.sql': 'CREATE TABLE a (id int);',
        '002_b.sql': 'CREATE TABLE b (id int);'
    });
    const client = stubClient();

    const ausgefuehrt = await migriere(client, dir, () => {});

    assert.deepEqual(ausgefuehrt, ['001_a.sql', '002_b.sql']);
    assert.deepEqual(client.eintraege.map((e) => e.filename), ['001_a.sql', '002_b.sql']);
    assert.ok(client.statements.includes('CREATE TABLE a (id int);'));
    assert.equal(client.statements.filter((s) => s === 'COMMIT').length, 2);
});

test('bereits eingespielte Dateien werden nicht erneut ausgefuehrt', async () => {
    const dir = temporaererOrdner({ '001_a.sql': 'CREATE TABLE a (id int);' });
    const client = stubClient();
    client.eintraege.push({ filename: '001_a.sql', checksum: berechneChecksumme('CREATE TABLE a (id int);') });

    const ausgefuehrt = await migriere(client, dir, () => {});

    assert.deepEqual(ausgefuehrt, []);
    // Nur die Migrationsinhalte pruefen - der Runner legt selbst
    // schema_migrations per CREATE TABLE IF NOT EXISTS an.
    const migrationsStatements = client.statements.filter(
        (s) => !s.includes('schema_migrations')
    );
    assert.ok(
        !migrationsStatements.some((s) => s.includes('CREATE TABLE')),
        'eingespielte Migration darf nicht erneut ausgefuehrt werden'
    );
});

test('Fehler rollt die betroffene Migration zurueck und bricht ab', async () => {
    const dir = temporaererOrdner({
        '001_ok.sql': 'CREATE TABLE a (id int);',
        '002_kaputt.sql': 'SYNTAXFEHLER hier;',
        '003_danach.sql': 'CREATE TABLE c (id int);'
    });
    const client = stubClient({ fehlerBei: 'SYNTAXFEHLER' });

    await assert.rejects(
        () => migriere(client, dir, () => {}),
        /002_kaputt\.sql fehlgeschlagen/
    );

    // 001 bleibt vermerkt, 002 und 003 nicht
    assert.deepEqual(client.eintraege.map((e) => e.filename), ['001_ok.sql']);
    assert.ok(client.statements.includes('ROLLBACK'));
    assert.ok(!client.statements.some((s) => s.includes('CREATE TABLE c')));
});

// ---------------------------------------------------------------------
// --mark: von Hand eingespielte Migrationen vermerken
// ---------------------------------------------------------------------
//
// Am 26.10.2026 waren zwei Migrationen per psql als postgres eingespielt,
// bevor es diesen Runner gab. --status zeigte sie als "offen", und
// "npm run migrate" hat versucht, sie erneut auszufuehren - was mit
// "must be owner of table datev_bookings" abbrach, weil der
// Anwendungsbenutzer die Tabelle nicht besitzt.
//
// --mark vermerkt genau diese Dateien, ohne sie auszufuehren.

test('mark vermerkt nur die genannten Dateien und fuehrt nichts aus', async () => {
    const dir = temporaererOrdner({
        'a.sql': 'CREATE TABLE a (id int);',
        'b.sql': 'CREATE TABLE b (id int);',
        'c.sql': 'CREATE TABLE c (id int);'
    });
    const client = stubClient();

    const markiert = await markiere(client, ['a.sql', 'c.sql'], dir, () => {});

    assert.deepEqual(markiert, ['a.sql', 'c.sql']);
    assert.deepEqual(client.eintraege.map((e) => e.filename), ['a.sql', 'c.sql']);

    // Der Inhalt darf nicht abgesetzt worden sein.
    const abgesetzt = client.statements.join('\n');
    assert.ok(!abgesetzt.includes('CREATE TABLE a'), 'der Inhalt wurde ausgefuehrt');
    assert.ok(!abgesetzt.includes('CREATE TABLE c'), 'der Inhalt wurde ausgefuehrt');

    // Und b.sql bleibt offen - im Unterschied zu --baseline.
    const status = await ermittleStatus(client, dir);
    assert.deepEqual(status.offen, ['b.sql'],
        'mark hat mehr markiert als verlangt');
});

test('mark vermerkt die Checksumme, damit --status nicht abweicht', async () => {
    const dir = temporaererOrdner({ 'a.sql': 'CREATE TABLE a (id int);' });
    const client = stubClient();

    await markiere(client, ['a.sql'], dir, () => {});

    const status = await ermittleStatus(client, dir);
    assert.deepEqual(status.abweichend, [],
        'die Checksumme fehlt oder passt nicht - --status meldet eine Abweichung');
    assert.deepEqual(status.eingespielt, ['a.sql']);
});

test('mark auf eine schon vermerkte Datei ist harmlos', async () => {
    const dir = temporaererOrdner({ 'a.sql': 'CREATE TABLE a (id int);' });
    const client = stubClient();

    await markiere(client, ['a.sql'], dir, () => {});
    const zweites = await markiere(client, ['a.sql'], dir, () => {});

    assert.deepEqual(zweites, [], 'die Datei wurde doppelt vermerkt');
    assert.equal(client.eintraege.length, 1, 'doppelter Eintrag in schema_migrations');
});

test('mark auf eine unbekannte Datei bricht ab statt sie zu erfinden', async () => {
    // Sonst steht ein Dateiname in schema_migrations, zu dem es keine
    // Datei gibt - --status meldet ihn danach als "verwaist".
    const dir = temporaererOrdner({ 'a.sql': 'CREATE TABLE a (id int);' });
    const client = stubClient();

    await assert.rejects(
        () => markiere(client, ['gibtsnicht.sql'], dir, () => {}),
        /nicht gefunden/
    );
    assert.equal(client.eintraege.length, 0);
});

test('MIGRATE_DATABASE_URL ist dokumentiert und wird ausgewertet', () => {
    // Die Variable ist der Weg, den Runner mit DDL-Rechten zu starten.
    // Ohne sie bleibt nur Handarbeit per psql - und genau daraus ist der
    // auseinandergelaufene Stand vom 26.10.2026 entstanden.
    const quelle = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'migrate.js'), 'utf8');
    assert.ok(quelle.includes('process.env.MIGRATE_DATABASE_URL'),
        'MIGRATE_DATABASE_URL wird nicht ausgewertet');
    assert.ok(quelle.includes('connectionString: process.env.MIGRATE_DATABASE_URL'),
        'die Variable wird nicht als Verbindungszeichenfolge benutzt');
    assert.ok(quelle.includes('must be owner of table'),
        'der Fehlerfall, der dazu gefuehrt hat, ist nicht dokumentiert');
});
