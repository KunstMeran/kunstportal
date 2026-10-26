// =====================================================================
// Datumsfelder: kein Zeitzonen-Versatz, kein leeres Datumsfeld
// =====================================================================
//
// Fehlerbild (gemeldet am 26.10.2026): Start- und Enddatum eines
// Projekts werden gespeichert, aber im Bearbeiten-Dialog ist das Feld
// jedes Mal wieder leer.
//
// Ursache: node-postgres liefert eine `date`-Spalte als JavaScript-Date
// mit lokaler Mitternacht. JSON.stringify schreibt daraus einen
// UTC-Zeitstempel:
//
//     DB  2026-01-01   ->   API  "2025-12-31T23:00:00.000Z"
//
// <input type="date"> akzeptiert ausschliesslich "YYYY-MM-DD" und
// verwirft jeden anderen Wert still - das Feld bleibt leer. Derselbe
// Wert verschiebt ausserdem die Anzeige um einen Tag, je nachdem in
// welcher Zeitzone der Browser laeuft.
//
// Behoben an zwei Stellen:
//   1. api/pg-datumstypen.js - date-Spalten kommen als "YYYY-MM-DD"
//   2. App.formatDate / App.datumFuerFeld - rechnen reine Datumswerte
//      nicht mehr durch new Date()
//
// Der Test laeuft in mehreren Zeitzonen (Kindprozesse mit TZ), weil
// genau das die Variable war, die den Fehler sichtbar oder unsichtbar
// gemacht hat. Die Gegenprobe am Ende zeigt, dass der Test den alten
// Stand tatsaechlich durchfallen liesse.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const APP_JS = path.join(__dirname, '..', '..', 'public', 'js', 'app.js');
const SERVER_JS = path.join(__dirname, '..', 'server.js');

// Zeitzonen mit Versatz in beide Richtungen - UTC+1, UTC-5 und UTC
// selbst. Faellt ein reiner Datumswert durch new Date(), weicht
// mindestens eine davon ab.
const ZEITZONEN = ['UTC', 'Europe/Rome', 'America/New_York'];

/**
 * Laedt public/js/app.js in einem Kindprozess mit gesetzter Zeitzone
 * und gibt das Ergebnis von `ausdruck` als JSON zurueck.
 *
 * app.js ist ein einzelnes `const App = { ... }` plus ein
 * DOMContentLoaded-Listener. Im vm-Kontext wird der Listener nur
 * registriert, nie ausgefuehrt - App.init() laeuft also nicht.
 */
function imBrowserKontext(ausdruck, zeitzone) {
    const skript = `
        const fs = require('fs');
        const vm = require('vm');
        const code = fs.readFileSync(${JSON.stringify(APP_JS)}, 'utf8') + '\\n;globalThis.__App = App;';
        const sandbox = {
            document: { addEventListener() {}, querySelectorAll: () => [], getElementById: () => null },
            window: {}, console, setTimeout, clearTimeout,
            localStorage: { getItem() { return null; }, setItem() {} },
            navigator: { language: 'de' }
        };
        sandbox.globalThis = sandbox;
        vm.createContext(sandbox);
        vm.runInContext(code, sandbox, { filename: 'app.js' });
        const App = sandbox.__App;
        process.stdout.write(JSON.stringify(${ausdruck}));
    `;
    const ausgabe = execFileSync(process.execPath, ['-e', skript], {
        env: { ...process.env, TZ: zeitzone },
        encoding: 'utf8'
    });
    return JSON.parse(ausgabe);
}

test('app.js laesst sich ueberhaupt laden und hat die Datums-Helfer', () => {
    const vorhanden = imBrowserKontext(
        '[typeof App, typeof App.formatDate, typeof App.datumFuerFeld]', 'UTC');
    assert.deepEqual(vorhanden, ['object', 'function', 'function'],
        'App oder die Datums-Helfer fehlen - der Rest des Tests wuerde nichts pruefen');
});

test('reine Datumswerte sind in jeder Zeitzone gleich', () => {
    // Jahreswechsel und Monatsanfang sind die Faelle, in denen ein
    // Versatz um einen Tag sofort ins Auge fallen wuerde.
    const faelle = [
        ['2026-01-01', '01.01.2026'],
        ['2025-12-31', '31.12.2025'],
        ['2026-03-01', '01.03.2026'],
        ['2026-07-15', '15.07.2026']
    ];

    for (const zeitzone of ZEITZONEN) {
        for (const [wert, erwartet] of faelle) {
            const angezeigt = imBrowserKontext(
                `App.formatDate(${JSON.stringify(wert)})`, zeitzone);
            assert.equal(angezeigt, erwartet,
                `formatDate("${wert}") ergibt in ${zeitzone} "${angezeigt}" statt "${erwartet}"`);

            const feldwert = imBrowserKontext(
                `App.datumFuerFeld(${JSON.stringify(wert)})`, zeitzone);
            assert.equal(feldwert, wert,
                `datumFuerFeld("${wert}") ergibt in ${zeitzone} "${feldwert}"`);
        }
    }
});

test('datumFuerFeld liefert immer etwas, das input type=date akzeptiert', () => {
    // Das Feld verwirft jeden Wert, der nicht genau YYYY-MM-DD ist -
    // und zwar still. Deshalb hier jede Eingabeform, die in den Daten
    // vorkommen kann.
    const eingaben = [
        '2026-01-01',
        '2026-01-01T00:00:00.000Z',
        '2025-12-31T23:00:00.000Z',
        null, undefined, '', 'kein Datum', '01.01.2026'
    ];
    for (const eingabe of eingaben) {
        const ergebnis = imBrowserKontext(
            `App.datumFuerFeld(${JSON.stringify(eingabe)})`, 'Europe/Rome');
        assert.ok(ergebnis === '' || /^\d{4}-\d{2}-\d{2}$/.test(ergebnis),
            `datumFuerFeld(${JSON.stringify(eingabe)}) gab "${ergebnis}" zurueck - das Feld wuerde den Wert verwerfen`);
    }
});

test('Gegenprobe: der alte Rechenweg weicht je Zeitzone ab', () => {
    // Beweist, dass die Tests oben den alten Stand gefunden haetten.
    // So sah formatDate vor der Korrektur aus: immer durch new Date().
    const alterWeg = (zeitzone) => {
        const skript = `
            const d = new Date('2026-01-01');
            process.stdout.write(String(d.getDate()).padStart(2, '0') + '.' +
                String(d.getMonth() + 1).padStart(2, '0') + '.' + d.getFullYear());
        `;
        return execFileSync(process.execPath, ['-e', skript], {
            env: { ...process.env, TZ: zeitzone }, encoding: 'utf8'
        });
    };
    assert.equal(alterWeg('Europe/Rome'), '01.01.2026');
    assert.equal(alterWeg('America/New_York'), '31.12.2025',
        'Gegenprobe greift nicht - dann sagt der Test oben nichts aus');
});

test('pg liefert date-Spalten als Text, nicht als Date', () => {
    const { types } = require('pg');
    require('../pg-datumstypen');
    const parser = types.getTypeParser(1082);   // 1082 = date
    const ergebnis = parser('2026-01-01');
    assert.equal(typeof ergebnis, 'string',
        'date-Spalten kommen wieder als Date-Objekt - dann verschiebt JSON.stringify sie nach UTC');
    assert.equal(ergebnis, '2026-01-01');
});

test('timestamp-Spalten bleiben unberuehrt', () => {
    // created_at/updated_at brauchen die Uhrzeit, dort darf der Parser
    // nichts veraendern.
    const { types } = require('pg');
    require('../pg-datumstypen');
    const parser = types.getTypeParser(1184);   // 1184 = timestamptz
    const ergebnis = parser('2026-01-01 12:30:00+01');
    assert.ok(ergebnis instanceof Date,
        'timestamptz kommt nicht mehr als Date - formatDateTime verliert die Uhrzeit');
});

test('server.js laedt den Parser vor dem ersten Pool', () => {
    // setTypeParser wirkt global auf das pg-Modul. Wird es erst nach
    // der ersten Abfrage geladen, greift es fuer die nicht mehr.
    const quelle = fs.readFileSync(SERVER_JS, 'utf8');
    const parserZeile = quelle.indexOf("require('./pg-datumstypen')");
    const poolZeile = quelle.indexOf('new Pool(');
    assert.ok(parserZeile !== -1, 'server.js laedt api/pg-datumstypen.js nicht');
    assert.ok(poolZeile !== -1, 'new Pool( nicht gefunden - Test angepasst?');
    assert.ok(parserZeile < poolZeile,
        'pg-datumstypen wird erst nach dem Pool geladen');
});
