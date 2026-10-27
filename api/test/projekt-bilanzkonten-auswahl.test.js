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

test('das Projektformular laesst Konten ankreuzen', () => {
    const seite = lies('../public/app.html');

    // Seit 27.10.2026 eine Ankreuzliste mit Suche statt eines
    // Auswahlfelds mit Hinzufuegen-Knopf ("dass man bestimmte konten
    // einfach nur auswaehlen kann mit flag"). Der Haken ist die
    // Auswahl, kein zweiter Schritt.
    assert.match(seite, /id="project-konten-auswahl"/, 'die Ankreuzliste fehlt');
    assert.match(seite, /id="project-konto-suche"/, 'die Suche ueber den Kontenplan fehlt');
    assert.doesNotMatch(seite, /id="project-konten-vorschlaege"/,
        'die alte datalist ist noch da - sie wurde nie befuellt');

    // Muster und Bereiche stehen in keinem Kontenplan und lassen sich
    // nicht ankreuzen - dafuer bleiben die Freitextfelder.
    assert.match(seite, /id="project-konto-eingabe"/, 'das Feld fuer %-Muster fehlt');
    assert.match(seite, /id="project-konto-von"/, 'das Feld fuer den Bereichsanfang fehlt');
    assert.match(seite, /id="project-konto-bis"/, 'das Feld fuer das Bereichsende fehlt');
});

test('die Auswahl kennt Nummer und Bezeichnung und merkt sie sich', () => {
    const app = lies('../public/js/app.js');

    const fn = app.match(/befuelleProjektKontenVorschlaege: async function\(\) \{([\s\S]*?)\n    \},/);
    assert.ok(fn, 'befuelleProjektKontenVorschlaege nicht gefunden');

    assert.match(fn[1], /project-konten-auswahl/,
        'die Funktion befuellt nicht die Ankreuzliste');
    assert.match(fn[1], /this\.projektKontenNamen\[k\.konto_nr\]/,
        'die Bezeichnungen werden nicht gemerkt - dann steht in der Liste nur die nackte Nummer');
    assert.match(fn[1], /beschreibung_de \|\| k\.beschreibung_it/,
        'die Bezeichnung wird nicht aus dem Kontenplan genommen');

    // Scheitert der Kontenplan, muss man wenigstens tippen koennen -
    // und das muss dastehen, statt dass die Liste leer bleibt.
    assert.match(fn[1], /catch[\s\S]*?Kontenplan nicht ladbar/,
        'ein Fehler beim Laden des Kontenplans bleibt unsichtbar');
});
