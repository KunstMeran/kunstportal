// =====================================================================
// Synchronisation: Konten und Zeitraum auswaehlen
// =====================================================================
//
// Gewuenscht am 27.10.2026: "man soll auswaehlen koennen welche konten
// und welchen zeitraum man synchronisieren moechte und dann da die
// kosten sehen".
//
// Bisher ging alles in die Datenbank, was in der DATEV-Datei stand,
// und was drin war, sah man erst danach an der Liste der
// uebersprungenen Zeilen.
//
// Jetzt zwei Schritte: analysiereDatevDatei() sieht die Datei durch,
// ohne etwas zu schreiben, und liefert je Konto Anzahl, Summe und wie
// viele Zeilen noch nicht in der Datenbank stehen. Danach importiert
// importDatevBookings() nur die gewaehlten Konten und den gewaehlten
// Zeitraum.
//
// Ohne Auswahl verhaelt sich der Import wie vorher - der Knopf "Alles
// importieren" ist derselbe Weg wie bisher.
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
const APP_HTML = path.join(WURZEL, 'public', 'app.html');

/** Zeilen, wie sie der DATEV-Export liefert. */
const EXCEL = [
    { 'Data registrazione': '2026-03-01', 'Conto': '2212', 'Importo': 100, 'Numero documento': 'A/1', 'Denominazione': 'Alperia' },
    { 'Data registrazione': '2026-03-15', 'Conto': '2212', 'Importo': 50, 'Numero documento': 'A/2', 'Denominazione': 'Alperia' },
    { 'Data registrazione': '2026-04-02', 'Conto': '2216', 'Importo': 30, 'Numero documento': 'B/1', 'Denominazione': 'Telekom' },
    { 'Data registrazione': '2026-05-09', 'Conto': '3203', 'Importo': 8.33, 'Numero documento': '', 'Denominazione': 'Sparkasse' }
];

function ladeService(vorhandeneBuchungen = [], excel = EXCEL) {
    const sandbox = {
        document: { addEventListener() {}, querySelectorAll: () => [], getElementById: () => null },
        window: { addEventListener() {}, removeEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { language: 'de' },
        XLSX: {}
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(SERVICE_JS, 'utf8') + '\n;globalThis.__S = ExcelImportService;',
        sandbox, { filename: 'excel-import-service.js' });

    const Service = sandbox.__S;
    Service.parseExcelFile = async () => excel;

    const geschrieben = [];
    sandbox.ApiClient = {
        getDatevBookings: async () => vorhandeneBuchungen,
        getSuppliers: async () => [],
        importLaufEroeffnen: async () => ({ id: 'lauf-1' }),
        importDatevBookings: async (chunk) => { geschrieben.push(...chunk); return { imported: chunk.length }; }
    };
    return { Service, geschrieben, sandbox };
}

const DATEI = { name: 'datev.xlsx' };

// ---------------------------------------------------------------------
// Durchsehen
// ---------------------------------------------------------------------

test('die Analyse fasst je Konto Anzahl und Summe zusammen', async () => {
    const { Service } = ladeService();
    const analyse = await Service.analysiereDatevDatei(DATEI);

    assert.equal(analyse.success, true);
    assert.equal(analyse.zeilen, 4);

    const konten = analyse.konten.map((k) => k.konto);
    assert.equal(JSON.stringify(konten), '["2212","2216","3203"]');

    const strom = analyse.konten.find((k) => k.konto === '2212');
    assert.equal(strom.anzahl, 2);
    assert.equal(strom.summe, 150);
});

test('die Analyse nennt den Zeitraum der Datei', async () => {
    // Damit die Felder von/bis vorbelegt sind und man nicht raten muss,
    // was ueberhaupt drin ist.
    const { Service } = ladeService();
    const analyse = await Service.analysiereDatevDatei(DATEI);

    assert.equal(analyse.datumVon, '2026-03-01');
    assert.equal(analyse.datumBis, '2026-05-09');
});

test('die Analyse sagt, was davon neu ist', async () => {
    const { Service } = ladeService();
    // Eine Zeile liegt schon in der Datenbank
    const vorhanden = [{ dokument_nr: 'A/1', datum: '2026-03-01', betrag: 100, konto_nr: '2212' }];
    const { Service: Service2 } = ladeService(vorhanden);

    const ohne = await Service.analysiereDatevDatei(DATEI);
    const mit = await Service2.analysiereDatevDatei(DATEI);

    assert.equal(ohne.neu, 4);
    assert.equal(mit.neu, 3);
    assert.equal(mit.konten.find((k) => k.konto === '2212').neu, 1);
});

test('die Analyse schreibt nichts', async () => {
    const { Service, geschrieben } = ladeService();
    await Service.analysiereDatevDatei(DATEI);
    assert.equal(geschrieben.length, 0);
});

test('eine unlesbare Datei ergibt eine Meldung, keinen Absturz', async () => {
    const { Service } = ladeService([], []);
    const analyse = await Service.analysiereDatevDatei(DATEI);
    assert.equal(analyse.success, false);
    assert.ok(analyse.error);
    assert.equal(JSON.stringify(analyse.konten), '[]');
});

test('ohne erreichbare Datenbank kommt die Analyse trotzdem', async () => {
    // Lieber die Spalte "davon neu" unvollstaendig als keine Analyse.
    const { Service, sandbox } = ladeService();
    sandbox.ApiClient.getDatevBookings = async () => { throw new Error('Netzwerk weg'); };

    const analyse = await Service.analysiereDatevDatei(DATEI);
    assert.equal(analyse.success, true);
    assert.equal(analyse.konten.length, 3);
});

// ---------------------------------------------------------------------
// Importieren mit Auswahl
// ---------------------------------------------------------------------

test('nur die gewaehlten Konten werden importiert', async () => {
    const { Service, geschrieben } = ladeService();

    const ergebnis = await Service.importDatevBookings(DATEI, { konten: ['2212'] });

    assert.equal(geschrieben.length, 2);
    assert.ok(geschrieben.every((b) => b.konto_nr === '2212'));
    // Und die anderen stehen mit Grund in der Liste
    const uebersprungen = ergebnis.skippedRows.filter((z) => z.reasonCode === 'KONTO_NICHT_AUSGEWAEHLT');
    assert.equal(uebersprungen.length, 2);
});

test('der Zeitraum grenzt zusaetzlich ein', async () => {
    const { Service, geschrieben } = ladeService();

    const ergebnis = await Service.importDatevBookings(DATEI, {
        datumVon: '2026-03-10', datumBis: '2026-04-30'
    });

    assert.equal(JSON.stringify(geschrieben.map((b) => b.dokument_nr)), '["A/2","B/1"]');
    assert.equal(ergebnis.skippedRows.filter((z) => z.reasonCode === 'AUSSERHALB_ZEITRAUM').length, 2);
});

test('Konten und Zeitraum wirken zusammen', async () => {
    const { Service, geschrieben } = ladeService();

    await Service.importDatevBookings(DATEI, {
        konten: ['2212'], datumVon: '2026-03-10', datumBis: '2026-12-31'
    });

    assert.equal(geschrieben.length, 1);
    assert.equal(geschrieben[0].dokument_nr, 'A/2');
});

test('die Grenzen des Zeitraums gehoeren dazu', async () => {
    const { Service, geschrieben } = ladeService();

    await Service.importDatevBookings(DATEI, {
        datumVon: '2026-03-01', datumBis: '2026-03-01'
    });

    assert.equal(geschrieben.length, 1);
    assert.equal(geschrieben[0].dokument_nr, 'A/1');
});

test('ohne Auswahl laeuft der Import wie vorher', async () => {
    // "Alles importieren" muss derselbe Weg bleiben.
    const { Service, geschrieben } = ladeService();

    await Service.importDatevBookings(DATEI, {});

    assert.equal(geschrieben.length, 4);
});

test('eine leere Kontenliste heisst nicht "nichts"', async () => {
    // Sonst wuerde ein Aufruf mit konten: [] still gar nichts
    // importieren, und das sieht aus wie ein Import ohne Wirkung.
    const { Service, geschrieben } = ladeService();

    await Service.importDatevBookings(DATEI, { konten: [] });

    assert.equal(geschrieben.length, 4);
});

// ---------------------------------------------------------------------
// Oberflaeche
// ---------------------------------------------------------------------

test('die Oberflaeche hat beide Schritte', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    assert.match(html, /App\.datevDateiPruefen\(\)/);
    assert.match(html, /App\.importDatevBookings\(\)/);
    assert.match(html, /id="datev-auswahl"/);
});
