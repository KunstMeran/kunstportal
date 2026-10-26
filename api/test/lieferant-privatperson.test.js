// =====================================================================
// Lieferant als Privatperson
// =====================================================================
//
// Gemeldet im Gespraech vom 26.10.2026. Barbara wollte den Vermieter
// anlegen, um die Miete von Hand erfassen zu koennen: "Der hat keine
// Partita IVA ... Mehrwertsteuernummer hat er." Nach dem Versuch:
// "Ah, es ist Partitaiva. Na, logisch, die kann ja gar nicht
// hingehen." Derselbe Fall bei Honorarnoten von Kleinunternehmerinnen.
//
// Das Formular verlangte "IT + 11 Ziffern oder 11 Ziffern". Eine
// Steuernummer (codice fiscale) hat 16 Zeichen aus Buchstaben und
// Ziffern und kam damit nicht durch.
//
// suppliers.partita_iva bleibt der Schluessel - datev_bookings und
// invoices verknuepfen darueber, und es ist die idColumn des
// CRUD-Routers. Bei einer Privatperson steht dort die Steuernummer.
// Was sich aendert, ist die neue Spalte typ und damit Beschriftung,
// Hinweis und erlaubtes Format im Formular.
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
const MIGRATION = path.join(WURZEL, 'database', 'migrations',
    '20261026j_lieferant-privatperson.sql');
const SPRACHEN = ['de', 'en', 'it'];

/** Minimalnachbau der Formularfelder, die das Umschalten anfasst. */
function baueFormular(typ) {
    const felder = {
        'supplier-typ': { value: typ },
        'supplier-partita-iva': { value: '', pattern: '', title: '', placeholder: '' },
        'supplier-steuerkennung-label': {
            textContent: '', attribute: {},
            setAttribute(n, w) { this.attribute[n] = w; }
        },
        'supplier-steuerkennung-hint': {
            textContent: '', attribute: {},
            setAttribute(n, w) { this.attribute[n] = w; }
        }
    };
    return felder;
}

function ladeApp(felder) {
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            getElementById: (id) => felder[id] || null,
            createElement: () => ({
                set textContent(w) { this._t = String(w); },
                get innerHTML() {
                    return String(this._t || '').replace(/&/g, '&amp;')
                        .replace(/</g, '&lt;').replace(/>/g, '&gt;');
                }
            })
        },
        window: { addEventListener() {}, removeEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { language: 'de' }
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;',
        sandbox, { filename: 'app.js' });
    return { App: sandbox.__App, sandbox };
}

function ladeAdapter() {
    const sandbox = {
        document: { addEventListener() {}, querySelectorAll: () => [], getElementById: () => null },
        window: { addEventListener() {}, removeEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { language: 'de' }
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(ADAPTER_JS, 'utf8') + '\n;globalThis.__A = SupabaseDataAdapter;',
        sandbox, { filename: 'data-adapter.js' });
    const Adapter = sandbox.__A;
    Adapter.addCreateMetadata = async (d) => d;
    Adapter.addUpdateMetadata = async (d) => d;
    Adapter.invalidateLieferantenCache = () => {};
    return { Adapter, sandbox };
}

// ---------------------------------------------------------------------
// Formular
// ---------------------------------------------------------------------

test('bei einer Privatperson laesst das Feld eine Steuernummer zu', () => {
    const felder = baueFormular('privatperson');
    const { App } = ladeApp(felder);

    App.supplierTypGewechselt();

    const muster = new RegExp(`^(${felder['supplier-partita-iva'].pattern})$`);
    assert.ok(muster.test('RSSMRA80A01H612K'),
        'eine Steuernummer mit 16 Zeichen muss durchgehen - daran ist es gescheitert');
    assert.ok(muster.test('01596020212'),
        'eine Partita IVA soll weiter gehen, es gibt Einzelunternehmer mit beidem');
    assert.ok(!muster.test('zu kurz'), 'Unsinn soll nicht durchgehen');
});

test('bei einer Organisation bleibt das Format wie bisher', () => {
    const felder = baueFormular('organisation');
    const { App } = ladeApp(felder);

    App.supplierTypGewechselt();

    const muster = new RegExp(`^(${felder['supplier-partita-iva'].pattern})$`);
    assert.ok(muster.test('IT01234567890'));
    assert.ok(muster.test('01596020212'));
    assert.ok(!muster.test('RSSMRA80A01H612K'));
});

test('die Beschriftung wechselt mit und behaelt ihren i18n-Schluessel', () => {
    // Ohne den Schluessel setzt i18n beim Sprachwechsel wieder
    // "Partita IVA" ein, obwohl Privatperson gewaehlt ist.
    const felder = baueFormular('privatperson');
    const { App } = ladeApp(felder);

    App.supplierTypGewechselt();

    assert.match(felder['supplier-steuerkennung-label'].textContent, /Steuernummer/);
    assert.equal(felder['supplier-steuerkennung-label'].attribute['data-i18n'],
        'suppliers.steuernummer');
    assert.equal(felder['supplier-steuerkennung-hint'].attribute['data-i18n'],
        'modals.steuernummerHint');

    felder['supplier-typ'].value = 'organisation';
    App.supplierTypGewechselt();
    assert.equal(felder['supplier-steuerkennung-label'].attribute['data-i18n'],
        'suppliers.partitaIva');
});

test('die neuen Texte stehen in allen drei Sprachen', () => {
    for (const sprache of SPRACHEN) {
        const quelle = fs.readFileSync(
            path.join(WURZEL, 'public', 'js', 'translations', `${sprache}.js`), 'utf8');
        for (const schluessel of ['typ:', 'typOrganisation:', 'typPrivatperson:',
            'steuernummer:', 'supplierTypHint:', 'steuernummerHint:']) {
            assert.ok(quelle.includes(schluessel),
                `${schluessel} fehlt in ${sprache}.js - dort stuende dann der Schluesselname`);
        }
    }
});

test('das Formular hat die Auswahl und die Felder dafuer', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    assert.match(html, /id="supplier-typ"/);
    assert.match(html, /value="privatperson"/);
    assert.match(html, /id="supplier-steuerkennung-label"/);
    assert.match(html, /id="supplier-steuerkennung-hint"/);
    assert.match(html, /onchange="App\.supplierTypGewechselt\(\)"/);
});

// ---------------------------------------------------------------------
// Speichern
// ---------------------------------------------------------------------

test('eine Privatperson wird mit Typ und Steuernummer gespeichert', async () => {
    const { Adapter, sandbox } = ladeAdapter();
    let gesendet = null;
    sandbox.ApiClient = {
        createSupplier: async (d) => { gesendet = d; return { ...d }; }
    };

    await Adapter.addSupplier({
        partitaIva: 'RSSMRA80A01H612K',
        typ: 'privatperson',
        codiceFiscale: 'RSSMRA80A01H612K',
        name: 'Rossi Mario'
    });

    assert.equal(gesendet.typ, 'privatperson');
    assert.equal(gesendet.partita_iva, 'RSSMRA80A01H612K');
    assert.equal(gesendet.codice_fiscale, 'RSSMRA80A01H612K',
        'codice_fiscale soll enthalten, was es heisst');
});

test('ohne Angabe ist ein Lieferant eine Organisation', async () => {
    // Bestandsdaten und alle bisherigen Aufrufe duerfen sich nicht
    // anders verhalten als vorher.
    const { Adapter, sandbox } = ladeAdapter();
    let gesendet = null;
    sandbox.ApiClient = { createSupplier: async (d) => { gesendet = d; return { ...d }; } };

    await Adapter.addSupplier({ partitaIva: '01596020212', name: 'Musterfirma' });

    assert.equal(gesendet.typ, 'organisation');
    assert.equal(gesendet.codice_fiscale, null);
});

test('ein erfundener Typ wird nicht durchgereicht', async () => {
    // Die Datenbank hat dafuer eine CHECK-Pruefung; die Oberflaeche
    // soll nicht erst in einen Fehler laufen.
    const { Adapter, sandbox } = ladeAdapter();
    let gesendet = null;
    sandbox.ApiClient = { createSupplier: async (d) => { gesendet = d; return { ...d }; } };

    await Adapter.addSupplier({ partitaIva: '0159', name: 'x', typ: 'firma' });

    assert.equal(gesendet.typ, 'organisation');
});

test('die Fehlermeldung nennt das Feld, das der Benutzer sieht', async () => {
    const { Adapter } = ladeAdapter();
    await assert.rejects(
        () => Adapter.addSupplier({ partitaIva: '', typ: 'privatperson', name: 'x' }),
        (err) => /Steuernummer/.test(err.message)
    );
    await assert.rejects(
        () => Adapter.addSupplier({ partitaIva: '', name: 'x' }),
        (err) => /Partita IVA/.test(err.message)
    );
});

test('beim Lesen kommt der Typ mit, Bestandszeilen gelten als Organisation', async () => {
    const { Adapter, sandbox } = ladeAdapter();
    sandbox.ApiClient = {
        getSuppliers: async () => [
            { partita_iva: '0159', fornitore_name: 'Alt' },
            { partita_iva: 'RSSMRA80A01H612K', fornitore_name: 'Rossi', typ: 'privatperson',
              codice_fiscale: 'RSSMRA80A01H612K' }
        ]
    };

    const liste = await Adapter.getSuppliers();

    assert.equal(liste[0].typ, 'organisation');
    assert.equal(liste[1].typ, 'privatperson');
    assert.equal(liste[1].codiceFiscale, 'RSSMRA80A01H612K');
});

// ---------------------------------------------------------------------
// Migration
// ---------------------------------------------------------------------

test('die Migration legt typ an, mit Pruefung und Vorbelegung', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    assert.match(sql, /ADD COLUMN IF NOT EXISTS typ text NOT NULL DEFAULT 'organisation'/);
    assert.match(sql, /CHECK \(typ IN \('organisation', 'privatperson'\)\)/);

    // Der Schluessel darf nicht angetastet werden: datev_bookings und
    // invoices verknuepfen ueber partita_iva.
    assert.doesNotMatch(sql, /ALTER COLUMN partita_iva DROP NOT NULL/,
        'partita_iva muss Pflicht bleiben - es ist der Schluessel zu den Buchungen');
    assert.doesNotMatch(sql, /RENAME COLUMN partita_iva/);
});
