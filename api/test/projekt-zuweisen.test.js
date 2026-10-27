// =====================================================================
// Projekt zuweisen - aus der Liste und aus der Detailmaske
// =====================================================================
//
// Aufgefallen beim Arbeiten an To-do 3 (26.10.2026): die Detailmaske
// einer Rechnung schrieb das Projekt ueber
// DataManager.setRechnungStatus({ projektId }). Diese Funktion bildet
// ihre Felder einzeln auf Spalten ab und kennt projektId nicht - der
// Wert fiel durch, das PUT ging ohne Spalten raus und die API
// antwortete mit 400 "Keine Daten uebergeben".
//
// In der Maske war davon nichts zu sehen: das Dropdown stand auf dem
// neuen Projekt, und beim naechsten Laden stand wieder das alte da.
//
// Die Rechnungsliste macht denselben Vorgang schon richtig. Der Weg
// der Maske geht jetzt dort durch, statt ein zweites Mal gebaut zu
// werden. Dabei zwei Luecken in diesem Weg geschlossen: ein PDF ohne
// DATEV-Buchung (Zeile in invoices, Spalte project_id) und die
// Erfolgsmeldung bei null Treffern.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP_JS = path.join(__dirname, '..', '..', 'public', 'js', 'app.js');

function ladeApp(felder = {}) {
    const meldungen = [];
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            getElementById: (id) => felder[id] || null,
            createElement: () => ({ style: {}, dataset: {}, innerHTML: '' })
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
    const App = sandbox.__App;
    App.showToast = (art, titel, text) => meldungen.push({ art, titel, text });
    App.reloadRechnungenKeepState = async () => {};
    sandbox.DataManager = { clearCache: async () => {} };
    sandbox.ApiClient = { getSession: async () => ({ id: 'user-1' }) };
    return { App, sandbox, meldungen };
}

// ---------------------------------------------------------------------

test('alle Buchungen einer Rechnung bekommen das Projekt', async () => {
    const { App, sandbox, meldungen } = ladeApp();
    const geschrieben = [];
    sandbox.SupabaseDataAdapter = {
        buchungenZuRechnungId: async () => [{ id: 11 }, { id: 12 }]
    };
    sandbox.ApiClient.updateDatevBooking = async (id, daten) => { geschrieben.push({ id, daten }); };

    await App.setProjektForRechnung('0159_A/1', 'projekt-7');

    assert.equal(JSON.stringify(geschrieben.map((g) => g.id)), '[11,12]');
    assert.equal(geschrieben[0].daten.projekt_id, 'projekt-7');
    const erfolg = meldungen.find((m) => m.art === 'success');
    assert.match(erfolg.text, /2 Buchungen/);
});

test('ein leeres Projekt hebt die Zuweisung auf', async () => {
    const { App, sandbox, meldungen } = ladeApp();
    const geschrieben = [];
    sandbox.SupabaseDataAdapter = { buchungenZuRechnungId: async () => [{ id: 11 }] };
    sandbox.ApiClient.updateDatevBooking = async (id, daten) => { geschrieben.push(daten); };

    await App.setProjektForRechnung('id:11', '');

    assert.equal(geschrieben[0].projekt_id, null);
    assert.match(meldungen[0].titel, /Projekt entfernt/);
});

test('ein PDF ohne DATEV-Buchung wird in invoices geschrieben', async () => {
    // Die Detailmaske kann mit so einer Zeile aufgerufen werden; ihre
    // rechnungId ist dann die Invoice-UUID. Vorher landete die UUID im
    // Lieferanten-Filter der Buchungssuche und traf nichts.
    const { App, sandbox, meldungen } = ladeApp();
    const geschrieben = [];
    sandbox.SupabaseDataAdapter = {
        buchungenZuRechnungId: async () => { throw new Error('darf nicht gesucht werden'); }
    };
    sandbox.ApiClient.updateInvoice = async (id, daten) => { geschrieben.push({ id, daten }); };

    await App.setProjektForRechnung('3f1b9c2e-1111-4a2b-8c3d-9e8f7a6b5c4d', 'projekt-7');

    assert.equal(geschrieben.length, 1);
    assert.equal(geschrieben[0].id, '3f1b9c2e-1111-4a2b-8c3d-9e8f7a6b5c4d');
    assert.equal(geschrieben[0].daten.project_id, 'projekt-7',
        'die Tabelle invoices hat project_id, nicht projekt_id');
    assert.ok(meldungen.some((m) => m.art === 'success'));
});

test('ohne Treffer kommt eine Warnung, kein "Projekt gesetzt"', async () => {
    const { App, sandbox, meldungen } = ladeApp();
    sandbox.SupabaseDataAdapter = { buchungenZuRechnungId: async () => [] };
    sandbox.ApiClient.updateDatevBooking = async () => { throw new Error('darf nicht aufgerufen werden'); };

    await App.setProjektForRechnung('0159_A/1', 'projekt-7');

    assert.equal(meldungen.length, 1);
    assert.equal(meldungen[0].art, 'warning');
});

test('ein Fehler der API wird genannt', async () => {
    const { App, sandbox, meldungen } = ladeApp();
    sandbox.SupabaseDataAdapter = { buchungenZuRechnungId: async () => [{ id: 11 }] };
    sandbox.ApiClient.updateDatevBooking = async () => { throw new Error('permission denied'); };

    await App.setProjektForRechnung('0159_A/1', 'projekt-7');

    const fehler = meldungen.find((m) => m.art === 'error');
    assert.match(fehler.text, /permission denied/);
});

// ---------------------------------------------------------------------

test('die Detailmaske nimmt denselben Weg wie die Liste', async () => {
    const felder = {
        'rd-rechnung-id': { value: '0159_A/1' },
        'rd-projekt': { value: 'projekt-7' }
    };
    const { App } = ladeApp(felder);
    const aufrufe = [];
    App.setProjektForRechnung = async (id, projekt) => { aufrufe.push({ id, projekt }); };

    await App.updateRechnungProjekt();

    assert.equal(aufrufe.length, 1);
    assert.equal(aufrufe[0].id, '0159_A/1');
    assert.equal(aufrufe[0].projekt, 'projekt-7');
});

test('die Detailmaske schreibt nicht mehr ueber setRechnungStatus', () => {
    // Das war die Ursache: setRechnungStatus bildet projektId auf
    // keine Spalte ab, und das leere PUT kam mit 400 zurueck.
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    assert.doesNotMatch(quelle, /setRechnungStatus\([^)]*\{\s*projektId/,
        'projektId gehoert nicht in setRechnungStatus - dort faellt es durch');
});

test('updateRechnungProjekt wartet auf das Speichern', () => {
    // Ohne await laed die Oberflaeche neu, waehrend geschrieben wird -
    // und zeigt den alten Stand.
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const stelle = quelle.indexOf('updateRechnungProjekt: async function');
    assert.ok(stelle > -1, 'updateRechnungProjekt muss async sein');
    const koerper = quelle.slice(stelle, stelle + 400);
    assert.match(koerper, /await this\.setProjektForRechnung/);
});
