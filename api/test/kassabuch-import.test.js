// =====================================================================
// Kassabuch-Import: Migration, Script, Nachrechnen
// =====================================================================
//
// Die Zahlen aus KASSABUCH 2026.xlsm sind die, die der Buchhalter
// bekommt. Beim Uebernehmen darf sich nichts verschieben, deshalb
// rechnet das Import-Script jede Summe, die Kassa-Eingaenge und den
// laufenden Kassastand nach und vergleicht sie mit der Excel.
//
// Diese Tests pruefen den Rahmen - das Nachrechnen gegen die echte
// Datei macht der Pruefbericht, nicht der Testlauf (die Datei liegt
// nicht im Repository).
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const WURZEL = path.join(__dirname, '../..');
const lies = (p) => fs.readFileSync(path.join(WURZEL, p), 'utf8');

test('die Migration legt beide Tabellen an', () => {
    const sql = lies('database/migrations/20261028_kassabuch.sql');

    assert.match(sql, /CREATE TABLE IF NOT EXISTS shop_tagesinkasso/);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS shop_kassa_vortrag/);
    assert.match(sql, /datum\s+date NOT NULL UNIQUE/,
        'ohne UNIQUE koennte derselbe Tag zweimal eingespielt werden');

    // Je eine Spalte pro Kategorie des Kassabuchs.
    for (const spalte of ['eintritte', 'bild_vermietung', 'shop_4', 'shop_art74', 'shop_22',
                          'veranstaltungen', 'bartaetigkeit', 'unterhaltung', 'workshop']) {
        assert.match(sql, new RegExp(`\\n\\s+${spalte}\\s+numeric`), `Spalte ${spalte} fehlt`);
    }
    // Und die Kassenbewegungen.
    for (const spalte of ['pos_inkasso', 'andere_eingaenge', 'bankeinlage', 'barzahlung', 'kassastand']) {
        assert.match(sql, new RegExp(`\\n\\s+${spalte}\\s+numeric`), `Spalte ${spalte} fehlt`);
    }
});

test('die Summe Tagesinkasso wird nicht gespeichert, sondern gerechnet', () => {
    const sql = lies('database/migrations/20261028_kassabuch.sql');
    // Zwei Wahrheiten fuer dieselbe Zahl waeren genau die Art Fehler,
    // die man spaeter nicht mehr findet.
    assert.doesNotMatch(sql, /\n\s+summe_tagesinkasso\s/,
        'die Summe ist abgeleitet und gehoert nicht in die Tabelle');
    assert.doesNotMatch(sql, /\n\s+kassa_eingaenge\s/,
        'die Kassa-Eingaenge sind abgeleitet');
});

test('das Import-Script rechnet alle vier Kontrollen nach', () => {
    const py = lies('database/import/import_kassabuch.py');

    for (const schluessel of ['summe', 'eingaenge', 'kassastand', 'monat', 'zusammenfassung']) {
        assert.match(py, new RegExp(`'${schluessel}':\\s*\\[\\]`),
            `die Kontrolle "${schluessel}" fehlt`);
    }
    // Die Rechenregeln selbst.
    assert.match(py, /eingaenge = rund\(summe - o\(z\['pos_inkasso'\]\) \+ o\(z\['andere_eingaenge'\]\)\)/);
    assert.match(py, /stand = rund\(stand \+ eingaenge - o\(z\['bankeinlage'\]\) - o\(z\['barzahlung'\]\)\)/);

    // Nach einer Abweichung muss die Rechnung der Excel folgen, sonst
    // meldet ein einziger Fehler alle Folgetage als falsch.
    assert.match(py, /stand = z\['kassastand'\]\s*#/,
        'nach einer Abweichung wird nicht auf den Excel-Wert zurueckgesetzt');
});

test('Tage ohne Bewegung werden nicht uebernommen', () => {
    const py = lies('database/import/import_kassabuch.py');
    assert.match(py, /def hat_inhalt\(zeile\)/);
    // Ein Tag mit Anmerkung, aber ohne Betrag, ist trotzdem ein Tag.
    assert.match(py, /zeile\['anmerkung'\] or zeile\['andere_eingaenge_text'\] or zeile\['barzahlung_text'\]/);
});

test('das Einspiel-Script prueft vorab und sichert', () => {
    const sh = lies('scripts/server/kassabuch-import.sh');

    assert.match(sh, /DROP\|ALTER\|TRUNCATE/, 'die SQL wird nicht auf gefaehrliche Befehle geprueft');
    assert.match(sh, /to_regclass\('\$\{TABELLE\}'\)/, 'es wird nicht geprueft, ob die Tabellen da sind');
    assert.match(sh, /bash "\$BACKUP_SCRIPT"/, 'es wird kein Backup gezogen');
    assert.match(sh, /tippe JA/, 'es wird nicht nachgefragt');
    assert.match(sh, /\[ "\$NACHHER" -eq "\$TAGE" \]/, 'am Ende wird nicht nachgezaehlt');
});

test('die Server-Scripts stehen im Git als ausfuehrbar', () => {
    // Siehe scripts-ausfuehrbar.test.js - hier nur die neue Datei, weil
    // sie ueber einen Windows-Pfad angelegt wurde.
    const { execFileSync } = require('child_process');
    let ausgabe;
    try {
        ausgabe = execFileSync('git', ['ls-files', '-s', 'scripts/server/kassabuch-import.sh'],
            { cwd: WURZEL, encoding: 'utf8' });
    } catch (e) {
        return;   // kein Git zur Hand
    }
    if (!ausgabe.trim()) return;   // noch nicht eingecheckt
    assert.match(ausgabe, /^100755/, 'kassabuch-import.sh ist nicht ausfuehrbar');
});
