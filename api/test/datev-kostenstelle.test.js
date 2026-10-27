// =====================================================================
// Die Kostenstelle aus DATEV hat Vorrang
// =====================================================================
//
// Gewuenscht am 27.10.2026: "wenn es datev- auf eine andere
// kostenstelle d.h. auf ein anderes projekt verweist dann soll das
// verwendet werden".
//
// Eine Buchung kommt auf drei Wegen zu ihrem Projekt: aus dem Export
// (Spalte "Centro di costo"), ueber die Bilanzkonten eines internen
// Projekts (project_konten) oder von Hand. Ohne zu wissen, welcher es
// war, laesst sich keine Rangfolge umsetzen - deshalb
// datev_bookings.projekt_quelle (20261027c).
//
// Die Luecke war der Re-Import: eine schon vorhandene Buchung wird
// uebersprungen, und der Duplikat-Schluessel
// (dokument_nr|datum|betrag|konto_nr) enthaelt die Kostenstelle nicht.
// Gibt der Buchhalter einer Buchung spaeter eine Kostenstelle, saehe
// die Zeile auf ewig gleich aus und die Zuordnung kaeme nie an.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const WURZEL = path.join(__dirname, '..', '..');
const SERVICE_JS = path.join(WURZEL, 'public', 'js', 'excel-import-service.js');
const APP_JS = path.join(WURZEL, 'public', 'js', 'app.js');
const ROUTE_JS = path.join(__dirname, '..', 'routes', 'projects.js');
const MIGRATION = path.join(WURZEL, 'database', 'migrations',
    '20261027c_projekt-quelle.sql');

function ladeService(vorhanden = [], excel = []) {
    const sandbox = {
        document: { addEventListener() {}, querySelectorAll: () => [], getElementById: () => null },
        window: { addEventListener() {}, removeEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { language: 'de' }, XLSX: {}
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(SERVICE_JS, 'utf8') + '\n;globalThis.__S = ExcelImportService;',
        sandbox, { filename: 'excel-import-service.js' });

    const Service = sandbox.__S;
    Service.parseExcelFile = async () => excel;

    const geschrieben = [];
    const geaendert = [];
    sandbox.ApiClient = {
        getDatevBookings: async () => vorhanden,
        getSuppliers: async () => [],
        importLaufEroeffnen: async () => ({ id: 'lauf-1' }),
        importLaufAbschliessen: async () => {},
        importDatevBookings: async (chunk) => { geschrieben.push(...chunk); return { imported: chunk.length }; },
        updateDatevBooking: async (id, daten) => { geaendert.push({ id, daten }); }
    };
    return { Service, geschrieben, geaendert, sandbox };
}

const DATEI = { name: 'datev.xlsx' };

/** Dieselbe Buchung in Excel und in der Datenbank. */
const EXCEL_MIT_KST = [{
    'Data registrazione': '2026-03-01', 'Conto': '2212', 'Importo': 100,
    'Numero documento': 'A/1', 'Denominazione': 'Alperia', 'Centro di costo': '2602'
}];
const VORHANDEN = (projekt_id, projekt_quelle) => ([{
    id: 42, dokument_nr: 'A/1', datum: '2026-03-01', betrag: 100, konto_nr: '2212',
    projekt_id, projekt_quelle
}]);

// ---------------------------------------------------------------------
// Neue Buchungen
// ---------------------------------------------------------------------

test('eine neue Buchung uebernimmt die Kostenstelle mit Herkunft', async () => {
    const { Service, geschrieben } = ladeService([], EXCEL_MIT_KST);
    await Service.importDatevBookings(DATEI, {});

    assert.equal(geschrieben.length, 1);
    assert.equal(geschrieben[0].projekt_id, '2602');
    assert.equal(geschrieben[0].projekt_quelle, 'datev');
});

test('ohne Kostenstelle bleibt die Herkunft leer', async () => {
    const ohne = [{ ...EXCEL_MIT_KST[0], 'Centro di costo': '' }];
    const { Service, geschrieben } = ladeService([], ohne);
    await Service.importDatevBookings(DATEI, {});

    assert.equal(geschrieben[0].projekt_id, null);
    assert.equal(geschrieben[0].projekt_quelle, null);
});

// ---------------------------------------------------------------------
// Vorhandene Buchungen
// ---------------------------------------------------------------------

test('eine neu hinzugekommene Kostenstelle wird nachgetragen', async () => {
    // Die Zeile selbst wird uebersprungen - sie ist schon da -, aber
    // die Kostenstelle gehoert uebernommen.
    const { Service, geschrieben, geaendert } = ladeService(VORHANDEN(null, null), EXCEL_MIT_KST);

    const ergebnis = await Service.importDatevBookings(DATEI, {});

    assert.equal(geschrieben.length, 0, 'die Buchung darf nicht doppelt importiert werden');
    assert.equal(geaendert.length, 1);
    assert.equal(geaendert[0].id, 42);
    assert.equal(geaendert[0].daten.projekt_id, '2602');
    assert.equal(geaendert[0].daten.projekt_quelle, 'datev');
    assert.equal(ergebnis.kostenstellen.aktualisiert, 1);
});

test('DATEV ueberschreibt eine Zuordnung der Kontenregel', async () => {
    // Die Regel sammelt ein, was noch niemandem gehoert; DATEV ist
    // naeher an der Buchhaltung.
    const { Service, geaendert } = ladeService(
        VORHANDEN('uuid-intern', 'regel'), EXCEL_MIT_KST);

    await Service.importDatevBookings(DATEI, {});

    assert.equal(geaendert.length, 1);
    assert.equal(geaendert[0].daten.projekt_id, '2602');
});

test('von Hand Zugewiesenes bleibt unangetastet', async () => {
    const { Service, geaendert } = ladeService(VORHANDEN('2601', 'hand'), EXCEL_MIT_KST);

    const ergebnis = await Service.importDatevBookings(DATEI, {});

    assert.equal(geaendert.length, 0);
    assert.equal(ergebnis.kostenstellen.uebergangen, 1,
        'das muss gemeldet werden, nicht stillschweigend uebergangen');
});

test('Bestandsdaten ohne bekannte Herkunft bleiben ebenfalls', async () => {
    // projekt_quelle ist NULL = unbekannt. In projekt_id steht heute
    // beides nebeneinander, aus dem Import und von Hand - das ist im
    // Nachhinein nicht zu trennen, also nicht anfassen.
    const { Service, geaendert } = ladeService(VORHANDEN('2601', null), EXCEL_MIT_KST);

    const ergebnis = await Service.importDatevBookings(DATEI, {});

    assert.equal(geaendert.length, 0);
    assert.equal(ergebnis.kostenstellen.uebergangen, 1);
});

test('dieselbe Kostenstelle wird nicht noch einmal geschrieben', async () => {
    const { Service, geaendert } = ladeService(VORHANDEN('2602', 'datev'), EXCEL_MIT_KST);
    await Service.importDatevBookings(DATEI, {});
    assert.equal(geaendert.length, 0);
});

test('ohne Kostenstelle im Export wird nichts geloescht', async () => {
    // Eine leere Spalte heisst "keine Angabe", nicht "Zuordnung weg".
    const ohne = [{ ...EXCEL_MIT_KST[0], 'Centro di costo': '' }];
    const { Service, geaendert } = ladeService(VORHANDEN('2601', 'datev'), ohne);

    await Service.importDatevBookings(DATEI, {});
    assert.equal(geaendert.length, 0);
});

test('ein Fehler beim Nachtragen bricht den Import nicht ab', async () => {
    const { Service, sandbox } = ladeService(VORHANDEN(null, null), EXCEL_MIT_KST);
    sandbox.ApiClient.updateDatevBooking = async () => { throw new Error('permission denied'); };

    const ergebnis = await Service.importDatevBookings(DATEI, {});
    assert.equal(ergebnis.success, true);
    assert.equal(ergebnis.kostenstellen.aktualisiert, 0);
});

// ---------------------------------------------------------------------
// Die anderen beiden Wege
// ---------------------------------------------------------------------

test('die Kontenregel vermerkt sich als Quelle', () => {
    const quelle = fs.readFileSync(ROUTE_JS, 'utf8');
    const stelle = quelle.indexOf('UPDATE datev_bookings b');
    const befehl = quelle.slice(stelle, stelle + 400);
    assert.match(befehl, /projekt_quelle = 'regel'/);
});

test('die Zuweisung von Hand vermerkt sich als Quelle', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const stelle = quelle.indexOf('setProjektForRechnung: async function');
    const koerper = quelle.slice(stelle, stelle + 1200);
    assert.match(koerper, /projekt_quelle: projektId \? 'hand' : null/);
});

test('die Migration erlaubt nur die drei Herkuenfte', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    assert.match(sql, /ADD COLUMN IF NOT EXISTS projekt_quelle text/);
    assert.match(sql, /CHECK \(projekt_quelle IS NULL OR projekt_quelle IN \('datev', 'regel', 'hand'\)\)/);
    // Bestandszeilen bekommen bewusst keinen Wert
    assert.doesNotMatch(sql, /UPDATE datev_bookings[\s\S]*SET projekt_quelle/);
});
