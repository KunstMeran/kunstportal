#!/usr/bin/env node
// =====================================================================
// Migrations-Runner
// =====================================================================
//
// Problem (Stand 26.10.2026): in database/migrations/ liegen 67 SQL-
// Dateien, teils durchnummeriert (003_...), teils als fix-*.sql ohne
// Reihenfolge. Es war nicht feststellbar, welche davon auf dem Server
// schon eingespielt sind.
//
// Dieses Script fuehrt eine Tabelle schema_migrations, in der jede
// eingespielte Datei mit Zeitpunkt und SHA-256-Summe steht.
//
// Nutzung (aus dem Ordner api/):
//   npm run migrate:status      Was ist eingespielt, was offen?
//   npm run migrate:baseline    Alle vorhandenen Dateien als "bereits
//                               eingespielt" markieren, ohne sie
//                               auszufuehren. EINMALIG beim Einfuehren
//                               auf dem bestehenden Server.
//   npm run migrate             Alle offenen Dateien ausfuehren,
//                               alphabetisch, jede in einer Transaktion.
//
// Wichtig:
//   - Vor "npm run migrate" immer ein Backup ziehen
//     (scripts/server/backup.sh).
//   - Aendert sich eine bereits eingespielte Datei nachtraeglich, meldet
//     --status das als Checksummen-Abweichung. Dann keine Korrektur in
//     der alten Datei, sondern eine neue Migration schreiben.
//   - Neue Dateien bitte mit Praefix YYYYMMDD_ benennen, damit die
//     alphabetische Reihenfolge der zeitlichen entspricht.
// =====================================================================

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MIGRATIONS_DIR = path.resolve(__dirname, '../../database/migrations');

const TABELLE_SQL = `
    CREATE TABLE IF NOT EXISTS schema_migrations (
        filename    text PRIMARY KEY,
        checksum    text NOT NULL,
        applied_at  timestamptz NOT NULL DEFAULT now(),
        applied_by  text NOT NULL DEFAULT current_user
    )
`;

/** Alle SQL-Dateien im Migrationsordner, alphabetisch. */
function ermittleDateien(dir = MIGRATIONS_DIR) {
    return fs.readdirSync(dir)
        .filter((name) => name.toLowerCase().endsWith('.sql'))
        .sort((a, b) => a.localeCompare(b, 'en'));
}

/** SHA-256 des Dateiinhalts. */
function berechneChecksumme(inhalt) {
    return crypto.createHash('sha256').update(inhalt, 'utf8').digest('hex');
}

/** Bereits eingespielte Migrationen als Map filename -> checksum. */
async function leseEingespielte(client) {
    await client.query(TABELLE_SQL);
    const res = await client.query('SELECT filename, checksum FROM schema_migrations');
    return new Map(res.rows.map((r) => [r.filename, r.checksum]));
}

/**
 * Vergleicht Dateien im Ordner mit der Tabelle.
 * @returns {{offen: string[], eingespielt: string[], abweichend: string[]}}
 */
async function ermittleStatus(client, dir = MIGRATIONS_DIR) {
    const eingespielte = await leseEingespielte(client);
    const dateien = ermittleDateien(dir);

    const offen = [];
    const eingespielt = [];
    const abweichend = [];

    for (const datei of dateien) {
        const summe = berechneChecksumme(fs.readFileSync(path.join(dir, datei), 'utf8'));
        if (!eingespielte.has(datei)) {
            offen.push(datei);
        } else if (eingespielte.get(datei) !== summe) {
            abweichend.push(datei);
        } else {
            eingespielt.push(datei);
        }
    }

    // In der Tabelle vermerkt, aber Datei nicht mehr vorhanden
    const verwaist = [...eingespielte.keys()].filter((f) => !dateien.includes(f));

    return { offen, eingespielt, abweichend, verwaist };
}

/**
 * Markiert Dateien als eingespielt, ohne sie auszufuehren (Baseline).
 */
async function baseline(client, dir = MIGRATIONS_DIR) {
    const { offen } = await ermittleStatus(client, dir);

    for (const datei of offen) {
        const summe = berechneChecksumme(fs.readFileSync(path.join(dir, datei), 'utf8'));
        await client.query(
            `INSERT INTO schema_migrations (filename, checksum)
             VALUES ($1, $2)
             ON CONFLICT (filename) DO NOTHING`,
            [datei, summe]
        );
    }

    return offen;
}

/**
 * Fuehrt alle offenen Migrationen aus - jede in eigener Transaktion,
 * damit ein Fehler die vorherigen nicht zurueckrollt und der Stand in
 * schema_migrations korrekt bleibt.
 */
async function migriere(client, dir = MIGRATIONS_DIR, log = console.log) {
    const { offen } = await ermittleStatus(client, dir);

    if (offen.length === 0) {
        log('Keine offenen Migrationen.');
        return [];
    }

    const ausgefuehrt = [];

    for (const datei of offen) {
        const inhalt = fs.readFileSync(path.join(dir, datei), 'utf8');
        const summe = berechneChecksumme(inhalt);

        log(`-> ${datei}`);
        try {
            await client.query('BEGIN');
            await client.query(inhalt);
            await client.query(
                'INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)',
                [datei, summe]
            );
            await client.query('COMMIT');
            ausgefuehrt.push(datei);
        } catch (err) {
            await client.query('ROLLBACK');
            throw new Error(`Migration ${datei} fehlgeschlagen: ${err.message}`);
        }
    }

    log(`${ausgefuehrt.length} Migration(en) eingespielt.`);
    return ausgefuehrt;
}

// ---------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------
async function main() {
    require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
    const { Client } = require('pg');

    const client = new Client({
        host: process.env.DB_HOST,
        port: process.env.DB_PORT,
        database: process.env.DB_NAME,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD
    });

    await client.connect();

    try {
        const modus = process.argv[2] || '--migrate';

        if (modus === '--status') {
            const s = await ermittleStatus(client);
            console.log(`Eingespielt:  ${s.eingespielt.length}`);
            console.log(`Offen:        ${s.offen.length}`);
            s.offen.forEach((f) => console.log(`  offen       ${f}`));
            s.abweichend.forEach((f) => console.log(`  ABWEICHUNG  ${f} (Datei nach dem Einspielen geaendert)`));
            s.verwaist.forEach((f) => console.log(`  verwaist    ${f} (in DB vermerkt, Datei fehlt)`));
        } else if (modus === '--baseline') {
            const markiert = await baseline(client);
            console.log(`${markiert.length} Datei(en) als eingespielt markiert (nicht ausgefuehrt).`);
        } else {
            await migriere(client);
        }
    } finally {
        await client.end();
    }
}

if (require.main === module) {
    main().catch((err) => {
        console.error('Fehler:', err.message);
        process.exit(1);
    });
}

module.exports = {
    ermittleDateien,
    berechneChecksumme,
    ermittleStatus,
    baseline,
    migriere,
    MIGRATIONS_DIR
};
