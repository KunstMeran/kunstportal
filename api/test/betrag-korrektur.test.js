// =====================================================================
// Rechnungsbetrag von Hand korrigieren
// =====================================================================
//
// Gemeldet von Barbara am 26.10.2026: "Euren Betrag kann ich nicht
// aendern, gell?" Gebraucht wird das fuer Honorarnoten und fuer
// Rechnungen mit teilweise nicht absetzbarer Mehrwertsteuer (Telefon
// 50 %, Repraesentationsspesen) - dort sind die tatsaechlichen Kosten
// hoeher als der importierte Netto-Betrag.
//
// Der Wert aus DATEV bleibt dabei stehen. Das ist keine Vorsicht aus
// Prinzip: der Duplikat-Schluessel des Excel-Imports lautet
// dokument_nr|datum|betrag|konto_nr, und der UNIQUE-Index
// idx_unique_datev_booking_v2 enthaelt betrag ebenfalls. Wer betrag
// ueberschreibt, laesst dieselbe DATEV-Zeile beim naechsten Import als
// neue Buchung ein zweites Mal herein.
//
// Geprueft wird deshalb dreierlei:
//   1. effektiverBetrag nimmt die Korrektur, sonst DATEV.
//   2. Die Eingabe wird so verstanden, wie sie getippt wird (Komma).
//   3. Die Migration laesst betrag und den Index unberuehrt und legt
//      betrag_effektiv als generierte Spalte an.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const WURZEL = path.join(__dirname, '..', '..');
const APP_JS = path.join(WURZEL, 'public', 'js', 'app.js');
const ADAPTER_JS = path.join(WURZEL, 'public', 'js', 'data-adapter.js');
const APP_HTML = path.join(WURZEL, 'public', 'app.html');
const LIQUIDITAET_JS = path.join(__dirname, '..', 'routes', 'liquiditaet.js');
const MIGRATION = path.join(WURZEL, 'database', 'migrations',
    '20261026h_betrag-korrigiert.sql');

function baueSandbox() {
    const sandbox = {
        document: { addEventListener() {}, querySelectorAll: () => [], getElementById: () => null },
        // data-adapter.js haengt sich beim Laden an window
        window: { addEventListener() {}, removeEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { language: 'de' }
    };
    sandbox.globalThis = sandbox;
    return sandbox;
}

/** Laedt eine Browser-Datei und gibt das genannte Objekt zurueck. */
function ladeBrowserObjekt(datei, name) {
    const sandbox = baueSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
        fs.readFileSync(datei, 'utf8') + `\n;globalThis.__ZIEL = ${name};`,
        sandbox,
        { filename: path.basename(datei) }
    );
    return sandbox.__ZIEL;
}

// ---------------------------------------------------------------------
// 1. Welcher Betrag gilt
// ---------------------------------------------------------------------

test('effektiverBetrag nimmt die Korrektur, sonst den DATEV-Wert', () => {
    const Adapter = ladeBrowserObjekt(ADAPTER_JS, 'SupabaseDataAdapter');

    // So liefert die Datenbank es nach der Migration
    assert.equal(Adapter.effektiverBetrag({ betrag: 39.44, betrag_korrigiert: 43.78, betrag_effektiv: 43.78 }), 43.78);
    assert.equal(Adapter.effektiverBetrag({ betrag: 50, betrag_korrigiert: null, betrag_effektiv: 50 }), 50);

    // Und so, solange die Migration auf einer Instanz noch fehlt
    assert.equal(Adapter.effektiverBetrag({ betrag: 39.44, betrag_korrigiert: 43.78 }), 43.78);
    assert.equal(Adapter.effektiverBetrag({ betrag: 39.44 }), 39.44);
});

test('eine Korrektur auf 0 gilt - sie ist kein fehlender Wert', () => {
    // Sonst koennte eine Buchung nicht auf null gestellt werden, und
    // genau das braucht man bei einer irrtuemlich importierten Zeile.
    const Adapter = ladeBrowserObjekt(ADAPTER_JS, 'SupabaseDataAdapter');
    assert.equal(Adapter.effektiverBetrag({ betrag: 50, betrag_korrigiert: 0, betrag_effektiv: 0 }), 0);
});

test('negative Betraege bleiben negativ', () => {
    // Erloes- und Habenbuchungen kommen mit negativem Betrag herein.
    const Adapter = ladeBrowserObjekt(ADAPTER_JS, 'SupabaseDataAdapter');
    assert.equal(Adapter.effektiverBetrag({ betrag: -120.5, betrag_effektiv: -120.5 }), -120.5);
});

test('ohne brauchbaren Wert kommt 0 heraus, nicht NaN', () => {
    const Adapter = ladeBrowserObjekt(ADAPTER_JS, 'SupabaseDataAdapter');
    assert.equal(Adapter.effektiverBetrag({}), 0);
    assert.equal(Adapter.effektiverBetrag(null), 0);
    assert.equal(Adapter.effektiverBetrag({ betrag: 'keine Zahl' }), 0);
});

// ---------------------------------------------------------------------
// 2. Die Eingabe
// ---------------------------------------------------------------------

test('die Betrags-Eingabe wird so verstanden, wie sie getippt wird', () => {
    const App = ladeBrowserObjekt(APP_JS, 'App');

    assert.equal(App.parseBetragEingabe('43,78'), 43.78);   // hier ueblich
    assert.equal(App.parseBetragEingabe('43.78'), 43.78);
    assert.equal(App.parseBetragEingabe('1.234,56'), 1234.56);
    assert.equal(App.parseBetragEingabe('1,234.56'), 1234.56);
    assert.equal(App.parseBetragEingabe('€ 43,78'), 43.78);
    assert.equal(App.parseBetragEingabe(' 43,78 '), 43.78);
    assert.equal(App.parseBetragEingabe('-43,78'), -43.78);
    assert.equal(App.parseBetragEingabe('50'), 50);
    assert.equal(App.parseBetragEingabe('0'), 0);
});

test('Unsinn wird nicht still zu einer Zahl', () => {
    // parseFloat('43,78x') waere 43 - ein stiller Datenfehler im
    // Rechnungsbetrag. Hier muss null herauskommen, damit die
    // Oberflaeche nichts speichert und es sagt.
    const App = ladeBrowserObjekt(APP_JS, 'App');
    for (const unsinn of ['', 'abc', '43,78x', '4,3,78', '--5', '.', ',']) {
        assert.equal(App.parseBetragEingabe(unsinn), null,
            `"${unsinn}" haette nicht als Zahl durchgehen duerfen`);
    }
});

// ---------------------------------------------------------------------
// 3. Migration und Anbindung
// ---------------------------------------------------------------------

test('die Migration legt betrag_effektiv generiert an und laesst betrag stehen', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');

    assert.match(sql, /ADD COLUMN IF NOT EXISTS betrag_korrigiert numeric/);
    assert.match(sql, /GENERATED ALWAYS AS \(COALESCE\(betrag_korrigiert, betrag\)\) STORED/);

    // Kein UPDATE auf betrag, kein Eingriff in den Duplikat-Index -
    // sonst waere der Zweck der Trennung dahin.
    assert.doesNotMatch(sql, /UPDATE\s+datev_bookings[\s\S]*SET\s+betrag\s*=/i,
        'betrag darf von dieser Migration nicht veraendert werden');
    assert.doesNotMatch(sql, /DROP INDEX[\s\S]*idx_unique_datev_booking/i,
        'der Duplikat-Index muss bleiben, er haengt an betrag');
});

test('die Duplikat-Erkennung des Imports haengt weiter am DATEV-Betrag', () => {
    // Wuerde generateBookingKey auf den korrigierten Wert umgestellt,
    // kaeme dieselbe DATEV-Zeile beim naechsten Import erneut herein.
    const quelle = fs.readFileSync(
        path.join(WURZEL, 'public', 'js', 'excel-import-service.js'), 'utf8');
    const funktion = quelle.slice(quelle.indexOf('generateBookingKey'),
        quelle.indexOf('async importDatevBookings'));

    assert.match(funktion, /booking\.betrag\b/);
    assert.doesNotMatch(funktion, /betrag_korrigiert|betrag_effektiv/,
        'der Import-Schluessel muss der unveraenderte DATEV-Betrag bleiben');
});

test('die offenen Rechnungen rechnen mit demselben Betrag wie die Liste', () => {
    const quelle = fs.readFileSync(LIQUIDITAET_JS, 'utf8');
    assert.match(quelle, /COALESCE\(db\.betrag_effektiv, db\.betrag, 0\)/,
        'sonst zeigt die Liquiditaetsplanung einen anderen Betrag als die Rechnungsliste');
});

test('die Netto-Spalte ist anklickbar und haengt an der Speicher-Funktion', () => {
    const appJs = fs.readFileSync(APP_JS, 'utf8');
    assert.match(appJs, /getNettoCell: function/);
    assert.match(appJs, /this\.getNettoCell\(r, netto\)/,
        'die Rechnungsliste muss die neue Zelle benutzen');
    assert.match(appJs, /updateBetragKorrigiert: async function/);
    assert.match(appJs, /betrag_korrigiert: betrag/,
        'gespeichert wird betrag_korrigiert, nicht betrag');
    assert.doesNotMatch(appJs, /updateDatevBooking\([^)]*\{\s*betrag:/,
        'der DATEV-Betrag darf aus der Oberflaeche nicht ueberschrieben werden');
});

test('die geaenderten Frontend-Dateien haben einen neuen Versionsparameter', () => {
    // Sonst erreicht die Aenderung nur, wer mit Strg+F5 neu laedt.
    const html = fs.readFileSync(APP_HTML, 'utf8');
    for (const datei of ['js/app.js', 'js/data-adapter.js']) {
        const treffer = new RegExp(`${datei.replace('/', '\\/')}\\?v=([0-9a-z]+)`).exec(html);
        assert.ok(treffer, `${datei} ohne Versionsparameter`);
        assert.notEqual(treffer[1], '20261026c',
            `${datei} wurde geaendert, der Versionsparameter steht aber noch auf dem alten Wert`);
    }
});
