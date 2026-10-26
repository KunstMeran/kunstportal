// =====================================================================
// Bezahlt-Status und Zahldatum
// =====================================================================
//
// Gemeldet im Gespraech vom 26.10.2026. Barbara klickte Rechnungen an,
// die schon auf "bezahlt" standen: "Der fragt dich, da klopf nicht" -
// "OK, der Knopf nicht." Und zum Datum: "wenn ich praktisch auf
// 'Bezahlt' drucke, dann steht's Datum. Ja, und das muesste ich halt
// als Admin aendern koennen."
//
// Dahinter lagen drei verschiedene Fehler:
//
// 1. "bezahlt" war eine Einbahnstrasse. Das Status-Zeichen hatte in
//    diesem Zustand keinen Handler mehr - eine irrtuemlich als bezahlt
//    markierte Rechnung liess sich in der Liste nicht zuruecksetzen.
//
// 2. Die Detailmaske schrieb ueberhaupt nicht in die Datenbank. Sie
//    gibt partitaIva_dokumentNr als Id weiter (verstecktes Feld
//    rd-rechnung-id), und das ging unveraendert an PUT /datev/:id.
//    datev_bookings.id ist bigserial; PostgreSQL bricht den Vergleich
//    mit "invalid input syntax for type bigint" ab, die API antwortet
//    mit HTTP 500. Sichtbar war davon nichts: Haken und Datum wurden
//    im Formular sofort gesetzt, der Fehler landete in der Konsole,
//    und beim naechsten Laden war die Aenderung weg.
//
// 3. Vier Spalten fuer zwei Sachverhalte. Die Detailmaske schrieb in
//    kontrolliert_am/kontrolliert_von/bezahlt_am, gelesen wurden
//    kontrolled_at und paid_at. Ein hier geaendertes Kontrolldatum war
//    damit auch dann verschwunden, wenn das Schreiben geklappt haette.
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
const DATA_JS = path.join(WURZEL, 'public', 'js', 'data.js');
const LIQUIDITAET_JS = path.join(__dirname, '..', 'routes', 'liquiditaet.js');
const MIGRATION = path.join(WURZEL, 'database', 'migrations',
    '20261026i_bezahlt-spalten-zusammenfuehren.sql');

function baueSandbox() {
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [], getElementById: () => null,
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
    return sandbox;
}

function ladeAdapter() {
    const sandbox = baueSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
        fs.readFileSync(ADAPTER_JS, 'utf8') + '\n;globalThis.__A = SupabaseDataAdapter;',
        sandbox, { filename: 'data-adapter.js' });
    const Adapter = sandbox.__A;
    Adapter.getCurrentUserId = async () => 'user-1';
    Adapter.invalidateRechnungenCache = () => {};
    return { Adapter, sandbox };
}

function ladeApp() {
    const meldungen = [];
    const sandbox = baueSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
        fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;',
        sandbox, { filename: 'app.js' });
    const App = sandbox.__App;
    App.showToast = (art, titel, text) => meldungen.push({ art, titel, text });
    return { App, sandbox, meldungen };
}

// ---------------------------------------------------------------------
// 1. Die Id wird aufgeloest, statt als Id durchgereicht
// ---------------------------------------------------------------------

test('partitaIva_dokumentNr wird in Buchungen aufgeloest', async () => {
    const { Adapter, sandbox } = ladeAdapter();
    const gesucht = [];
    sandbox.ApiClient = {
        getDatevBookings: async (f) => { gesucht.push(f); return [{ id: 11 }, { id: 12 }]; }
    };

    const buchungen = await Adapter.buchungenZuRechnungId('01596020212_A/1');

    assert.equal(JSON.stringify(buchungen.map((b) => b.id)), '[11,12]');
    assert.equal(gesucht.length, 1);
    assert.equal(gesucht[0].partita_iva, '01596020212');
    assert.equal(gesucht[0].dokument_nr, 'A/1');
});

test('eine Rechnungsnummer mit Unterstrich bleibt heil', async () => {
    const { Adapter, sandbox } = ladeAdapter();
    let filter = null;
    sandbox.ApiClient = { getDatevBookings: async (f) => { filter = f; return []; } };

    await Adapter.buchungenZuRechnungId('0159_RE_2026_7');

    assert.equal(filter.partita_iva, '0159');
    assert.equal(filter.dokument_nr, 'RE_2026_7');
});

test('eine Buchungs-Id wird nicht gesucht, sondern genommen', async () => {
    const { Adapter, sandbox } = ladeAdapter();
    sandbox.ApiClient = {
        getDatevBookings: async () => { throw new Error('darf nicht gesucht werden'); }
    };

    // Vergleich ueber JSON: Arrays aus dem vm-Kontext haben einen
    // anderen Prototyp, deepStrictEqual scheitert daran.
    assert.equal(JSON.stringify((await Adapter.buchungenZuRechnungId('id:4711')).map((b) => b.id)), '["4711"]');
    assert.equal(JSON.stringify((await Adapter.buchungenZuRechnungId('4711')).map((b) => b.id)), '["4711"]');
    assert.equal((await Adapter.buchungenZuRechnungId('')).length, 0);
    assert.equal((await Adapter.buchungenZuRechnungId(null)).length, 0);
});

// ---------------------------------------------------------------------
// 2. Es werden die Spalten geschrieben, die auch gelesen werden
// ---------------------------------------------------------------------

test('das Zahldatum landet in paid_at - fuer alle Buchungen der Rechnung', async () => {
    const { Adapter, sandbox } = ladeAdapter();
    const geschrieben = [];
    sandbox.ApiClient = {
        getDatevBookings: async () => [{ id: 11 }, { id: 12 }],
        updateDatevBooking: async (id, daten) => { geschrieben.push({ id, daten }); return { id }; }
    };

    const ergebnis = await Adapter.setRechnungStatus('0159_A/1', { bezahltAm: '2026-10-20' });

    assert.equal(ergebnis.updated, 2);
    assert.equal(JSON.stringify(geschrieben.map((g) => g.id)), '[11,12]');
    assert.equal(geschrieben[0].daten.paid_at, '2026-10-20');
    assert.equal(geschrieben[0].daten.paid_by, 'user-1');
    assert.equal(geschrieben[0].daten.bezahlt_am, undefined,
        'bezahlt_am gibt es nicht mehr - der Aufruf waere mit HTTP 400 zurueckgekommen');
});

test('das Kontrolldatum landet in kontrolled_at', async () => {
    const { Adapter, sandbox } = ladeAdapter();
    const geschrieben = [];
    sandbox.ApiClient = {
        getDatevBookings: async () => [{ id: 11 }],
        updateDatevBooking: async (id, daten) => { geschrieben.push(daten); return { id }; }
    };

    await Adapter.setRechnungStatus('0159_A/1', { kontrolliertAm: '2026-10-05' });

    assert.equal(geschrieben[0].kontrolled_at, '2026-10-05');
    assert.equal(geschrieben[0].kontrolled_by, 'user-1');
    assert.equal(geschrieben[0].kontrolliert_am, undefined);
    assert.equal(geschrieben[0].kontrolliert_von, undefined);
});

test('ein geloeschtes Datum loescht auch den Benutzer dazu', async () => {
    // Sonst steht da, wer bezahlt hat, aber nicht wann - und die
    // Rechnung gilt nebenan als unbezahlt.
    const { Adapter, sandbox } = ladeAdapter();
    const geschrieben = [];
    sandbox.ApiClient = {
        getDatevBookings: async () => [{ id: 11 }],
        updateDatevBooking: async (id, daten) => { geschrieben.push(daten); return { id }; }
    };

    await Adapter.setRechnungStatus('0159_A/1', { bezahltAm: null });

    assert.equal(geschrieben[0].paid_at, null);
    assert.equal(geschrieben[0].paid_by, null);
});

test('ohne Treffer wird nichts geschrieben und das Ergebnis sagt es', async () => {
    const { Adapter, sandbox } = ladeAdapter();
    sandbox.ApiClient = {
        getDatevBookings: async () => [],
        updateDatevBooking: async () => { throw new Error('darf nicht aufgerufen werden'); }
    };

    const ergebnis = await Adapter.setRechnungStatus('0159_A/1', { bezahltAm: '2026-10-20' });
    assert.equal(ergebnis.updated, 0);
});

test('ein Status-Update ohne zuordenbares Feld geht nicht als leeres PUT raus', async () => {
    // Die API antwortet darauf mit 400 "Keine Daten uebergeben".
    const { Adapter, sandbox } = ladeAdapter();
    sandbox.ApiClient = {
        getDatevBookings: async () => { throw new Error('darf nicht gesucht werden'); },
        updateDatevBooking: async () => { throw new Error('darf nicht aufgerufen werden'); }
    };

    const ergebnis = await Adapter.setRechnungStatus('0159_A/1', { projektId: 'abc' });
    assert.equal(ergebnis.updated, 0);
});

test('gelesen wird paid_at, nicht mehr bezahlt_am', () => {
    for (const datei of [ADAPTER_JS, DATA_JS]) {
        const quelle = fs.readFileSync(datei, 'utf8');
        const zeilen = quelle.split('\n').filter((z) => /bezahltAm:\s*b\./.test(z));
        assert.ok(zeilen.length > 0, `keine Zuweisung von bezahltAm in ${path.basename(datei)}`);
        for (const z of zeilen) {
            assert.doesNotMatch(z, /bezahlt_am/,
                `${path.basename(datei)} liest noch bezahlt_am: ${z.trim()}`);
        }
    }
});

test('keine Datei schreibt mehr in die entfallenen Spalten', () => {
    const dateien = [APP_JS, ADAPTER_JS, DATA_JS, LIQUIDITAET_JS];
    for (const datei of dateien) {
        const quelle = fs.readFileSync(datei, 'utf8');
        // Kommentare ausnehmen - dort stehen die Namen zur Erklaerung
        const code = quelle.split('\n')
            .filter((z) => !/^\s*(\/\/|\*|--)/.test(z))
            .join('\n');
        for (const spalte of ['kontrolliert_am', 'kontrolliert_von', 'bezahlt_am']) {
            // Als Alias in SQL ("AS bezahlt_am") ist der Name in Ordnung
            const treffer = code.split('\n').filter((z) =>
                z.includes(spalte) && !/AS\s+bezahlt_am/i.test(z));
            assert.equal(treffer.length, 0,
                `${path.basename(datei)} verwendet ${spalte}: ${treffer.join(' | ')}`);
        }
    }
});

test('die Migration zieht die Werte um und entfernt die Spalten', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    assert.match(sql, /COALESCE\(kontrolled_at, kontrolliert_am\)/);
    assert.match(sql, /COALESCE\(paid_at, bezahlt_am\)/);
    assert.match(sql, /DROP COLUMN IF EXISTS kontrolliert_am/);
    assert.match(sql, /DROP COLUMN IF EXISTS kontrolliert_von/);
    assert.match(sql, /DROP COLUMN IF EXISTS bezahlt_am/);
    // Und sie meldet, wenn sie dabei etwas verwirft
    assert.match(sql, /RAISE WARNING/);
});

// ---------------------------------------------------------------------
// 3. Zahlung zuruecknehmen
// ---------------------------------------------------------------------

test('ein Admin kann eine bezahlte Rechnung wieder anklicken', () => {
    const { App, sandbox } = ladeApp();
    sandbox.DataManager = { isAdmin: () => true };

    const html = App.getStatusDropdown({ id: 11, workflowStatus: 'bezahlt' });
    assert.match(html, /onclick="App\.zurueckAufKontrolliert\(/);
});

test('wer nicht Admin ist, bekommt keinen Handler, sondern eine Erklaerung', () => {
    const { App, sandbox } = ladeApp();
    sandbox.DataManager = { isAdmin: () => false };

    const html = App.getStatusDropdown({ id: 11, workflowStatus: 'bezahlt' });
    assert.doesNotMatch(html, /onclick=/);
    assert.match(html, /Admins/);
});

test('zuruecknehmen fragt nach und setzt auf kontrolliert', async () => {
    const { App, sandbox } = ladeApp();
    sandbox.DataManager = { isAdmin: () => true };
    const gefragt = [];
    sandbox.confirm = (frage) => { gefragt.push(frage); return true; };
    const gesetzt = [];
    App.updateWorkflowStatus = async (id, status) => { gesetzt.push({ id, status }); };

    await App.zurueckAufKontrolliert('11', false);

    assert.equal(gefragt.length, 1, 'ohne Rueckfrage verwirft ein Fehlklick das Zahldatum');
    assert.match(gefragt[0], /Zahldatum/);
    assert.equal(gesetzt[0].status, 'kontrolliert');
});

test('wird die Rueckfrage abgelehnt, passiert nichts', async () => {
    const { App, sandbox } = ladeApp();
    sandbox.DataManager = { isAdmin: () => true };
    sandbox.confirm = () => false;
    App.updateWorkflowStatus = async () => { throw new Error('darf nicht aufgerufen werden'); };

    await App.zurueckAufKontrolliert('11', false);
});

test('ohne Adminrechte wird auch der direkte Aufruf abgelehnt', async () => {
    // Der Handler steht im HTML; die Pruefung darf nicht nur daran
    // haengen, dass die Oberflaeche ihn weglaesst.
    const { App, sandbox, meldungen } = ladeApp();
    sandbox.DataManager = { isAdmin: () => false };
    sandbox.confirm = () => true;
    App.updateWorkflowStatus = async () => { throw new Error('darf nicht aufgerufen werden'); };

    await App.zurueckAufKontrolliert('11', false);

    assert.equal(meldungen[0].art, 'error');
});

// ---------------------------------------------------------------------
// 4. Doppelte Methodennamen
// ---------------------------------------------------------------------

test('App hat keine zwei Methoden mit demselben Namen', () => {
    // Im Objektliteral gewinnt die spaetere Definition, die fruehere
    // ist nicht erreichbar - ohne jede Fehlermeldung. Am 26.10.2026
    // betraf das zwei Faelle:
    //
    //   updateBezahltDatum      Projektansicht (toter Code) und
    //                           Detailmaske. Der Aufruf aus der
    //                           Projektansicht landete in der
    //                           Detailmaske, die ihre Argumente
    //                           ignoriert und ein verstecktes Feld
    //                           liest - das Datum ging ins Nichts.
    //   updateSelectAllCheckbox Kostenplanung (toter Code) und
    //                           Rechnungsliste. Der Haken "alle
    //                           auswaehlen" in der Kostenplanung wurde
    //                           nie nachgezogen.
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const gefunden = new Map();

    for (const zeile of quelle.split('\n')) {
        // Nur die oberste Ebene des Objektliterals: genau vier Leerzeichen
        const treffer = /^    (?:async )?([A-Za-z_$][\w$]*)\s*(?::\s*(?:async\s+)?function|\()/.exec(zeile);
        if (!treffer) continue;
        const name = treffer[1];
        // Schluesselwoerter, die wie ein Methodenkopf aussehen
        if (['if', 'for', 'while', 'switch', 'catch', 'return'].includes(name)) continue;
        gefunden.set(name, (gefunden.get(name) || 0) + 1);
    }

    const doppelt = [...gefunden.entries()].filter(([, n]) => n > 1).map(([name]) => name);
    assert.deepEqual(doppelt, [],
        `doppelte Methodennamen in App - die frueheren sind nicht erreichbar: ${doppelt.join(', ')}`);

    // Gegenprobe: der Test sieht ueberhaupt Methoden
    assert.ok(gefunden.size > 200, `nur ${gefunden.size} Methoden erkannt - das Muster passt nicht mehr`);
});
