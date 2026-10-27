// =====================================================================
// Bilanzkonten im Projektformular: Auswahl statt Auswendigwissen
// =====================================================================
//
// Das Feld war ein Freitextfeld mit einer <datalist>, die nie etwas
// enthielt: GET /budget/konto-bezeichnungen sortierte nach "konto",
// die Spalte heisst aber "konto_nr". PostgreSQL antwortete mit einem
// Fehler, die Route mit 500, und das Frontend fing das stumm ab
// (console.warn). Wer ein Konto eintragen wollte, musste die Nummer
// auswendig wissen.
//
// Jetzt: Auswahlfeld mit "Nummer – Bezeichnung", daneben ein
// Freitextfeld nur noch fuer Muster wie "22%".
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const lies = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('konto-bezeichnungen sortiert nach einer Spalte, die es gibt', () => {
    const budget = lies('routes/budget.js');

    const abfrage = budget.match(/SELECT \* FROM konto_bezeichnungen ORDER BY (\w+)/);
    assert.ok(abfrage, 'die Abfrage auf konto_bezeichnungen gibt es nicht mehr');

    // Die Spaltenliste steht im Schema-Abzug des laufenden Systems.
    const schema = lies('../database/migrations/001_All_tables_and_Columns.md');
    const spalten = schema.split('\n')
        .filter((z) => z.startsWith('| konto_bezeichnungen '))
        .map((z) => z.split('|')[2].trim());

    assert.ok(spalten.length > 0, 'konto_bezeichnungen steht nicht im Schema-Abzug');
    assert.ok(spalten.includes(abfrage[1]),
        `ORDER BY ${abfrage[1]} - die Spalte gibt es nicht. Vorhanden: ${spalten.join(', ')}`);
});

test('das Projektformular hat ein Auswahlfeld fuer Konten', () => {
    const seite = lies('../public/app.html');

    assert.match(seite, /<select id="project-konto-auswahl"/,
        'das Auswahlfeld fehlt');
    assert.doesNotMatch(seite, /id="project-konten-vorschlaege"/,
        'die alte datalist ist noch da - sie wurde nie befuellt');

    // Das Freitextfeld bleibt, aber nur noch fuer Muster.
    assert.match(seite, /id="project-konto-eingabe"[^>]*placeholder="oder Muster/,
        'das Freitextfeld fuer %-Muster fehlt oder ist falsch beschriftet');
});

test('die Auswahl zeigt Nummer und Bezeichnung und merkt sie sich', () => {
    const app = lies('../public/js/app.js');

    const fn = app.match(/befuelleProjektKontenVorschlaege: async function\(\) \{([\s\S]*?)\n    \},/);
    assert.ok(fn, 'befuelleProjektKontenVorschlaege nicht gefunden');

    assert.match(fn[1], /project-konto-auswahl/,
        'die Funktion befuellt nicht das Auswahlfeld');
    assert.match(fn[1], /\$\{k\.konto_nr\} – \$\{name\}/,
        'die Option zeigt nicht "Nummer – Bezeichnung"');
    assert.match(fn[1], /this\.projektKontenNamen\[k\.konto_nr\]/,
        'die Bezeichnungen werden nicht gemerkt - dann steht in der Liste nur die nackte Nummer');

    // Hinzufuegen muss beide Felder beruecksichtigen.
    const hinzu = app.match(/projektKontoHinzufuegen: function\(\) \{([\s\S]*?)\n    \},/);
    assert.ok(hinzu, 'projektKontoHinzufuegen nicht gefunden');
    assert.match(hinzu[1], /project-konto-auswahl/);
    assert.match(hinzu[1], /project-konto-eingabe/);
});
