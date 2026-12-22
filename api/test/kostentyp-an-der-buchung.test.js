// =====================================================================
// Der Kostentyp gehoert zur Buchung, nicht zum PDF
// =====================================================================
//
// Gemeldet am 18.11.2026: "bei den Strukturkosten bleibt der Kostentyp
// nicht".
//
// Der Kostentyp stand an zwei Stellen. Das Dropdown in der
// Bewegungsliste schrieb in die Buchung (datev_bookings.kostentyp), die
// Massenzuweisung in der Projektansicht bei Zeilen mit PDF in die
// Rechnung (invoices.kostentyp). Angezeigt wurde bei jeder Zeile mit
// PDF nur der Wert der Rechnung:
//
//   - In der Bewegungsliste gewaehlt oder entfernt -> gespeichert in
//     der Buchung -> nach dem Neuladen stand wieder der Wert des PDFs
//     da. Die Auswahl blieb nicht, ein entfernter Kostentyp kam wieder.
//   - Ein PDF haengt an allen Buchungszeilen derselben Rechnung. Eine
//     auf mehrere Konten aufgeteilte Rechnung - bei den Strukturkosten
//     der Normalfall - konnte nur einen Kostentyp haben.
//
// Jetzt steht der Kostentyp an der Buchungszeile und nur dort.
// 20261118b_kostentyp-an-der-buchung.sql zieht die Werte nach, die
// bisher nur an der Rechnung standen.
//
// Die Migration selbst ist am 18.11.2026 gegen eine PostgreSQL 16
// gelaufen (Ergebnis in docs/AENDERUNGEN_KOSTEN_20261118.md). Hier wird
// nur ihr Text geprueft - der Testlauf hat keine Datenbank.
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
const MIGRATION = fs.readFileSync(path.join(WURZEL, 'database', 'migrations',
    '20261118b_kostentyp-an-der-buchung.sql'), 'utf8');
const MIGRATION_SQL = MIGRATION.split('\n').filter((z) => !z.trim().startsWith('--')).join('\n');

function baueSandbox(elemente = {}) {
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            getElementById: (id) => elemente[id] || null,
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
    return sandbox;
}

/**
 * Laedt den Adapter ueber einer kleinen "Datenbank".
 * db: { buchungen: [datev_bookings-Zeilen], rechnungen: [invoices-Zeilen] }
 */
function ladeAdapter(db) {
    const sandbox = baueSandbox();
    vm.runInContext(fs.readFileSync(ADAPTER_JS, 'utf8') + '\n;globalThis.__A = SupabaseDataAdapter;',
        sandbox, { filename: 'data-adapter.js' });
    const Adapter = sandbox.__A;
    const geschrieben = { buchungen: [], rechnungen: [] };

    sandbox.ApiClient = {
        getSuppliers: async () => [],
        getInvoices: async () => db.rechnungen.map((r) => ({ ...r })),
        updateDatevBooking: async (id, daten) => {
            geschrieben.buchungen.push({ id: String(id), daten });
            const zeile = db.buchungen.find((b) => String(b.id) === String(id));
            Object.assign(zeile, daten);
            return { ...zeile };
        },
        updateInvoice: async (id, daten) => {
            geschrieben.rechnungen.push({ id, daten });
            return { id, ...daten };
        }
    };
    sandbox.DataManager = { _getRechnungenMitStatusOriginal: () => { throw new Error('Rueckfall auf die alte Liste'); } };
    Adapter.getCurrentUserId = async () => 'user-1';
    // Die Buchungen kommen im Betrieb ueber loadBuchungenFromSupabase
    // in diesen Cache; hier dieselben Felder, direkt aus der "Datenbank"
    Adapter.loadBuchungenFromSupabase = async function () {
        this.datevBuchungenCache = db.buchungen.map((b) => ({
            id: b.id,
            partitaIva: b.partita_iva || '',
            dokumentNr: b.dokument_nr || '',
            fornitoreName: b.fornitore_name || '',
            betrag: b.betrag || 0,
            konto: b.konto_nr || null,
            projektId: b.projekt_id || null,
            belegdatum: b.datum,
            kostentyp: b.kostentyp || '',
            kostentypAm: b.kostentyp_am || null
        }));
    };
    const liste = async () => Array.from(await Adapter.getRechnungenMitStatus());
    const zeile = async (id) => (await liste()).find((r) => String(r.id) === String(id));
    return { Adapter, sandbox, geschrieben, liste, zeile };
}

const buchung = (id, mehr = {}) => ({
    id, partita_iva: 'IT01234567890', dokument_nr: 'A/100', fornitore_name: 'Etschwerke',
    betrag: 100, konto_nr: '420010', projekt_id: 'struktur', datum: '2026-11-02', kostentyp: null, ...mehr
});
const pdf = (id, mehr = {}) => ({
    id, file_path: `invoices/${id}.pdf`, file_name: `${id}.pdf`, partita_iva: 'IT01234567890',
    invoice_number: 'A/100', linked_booking_id: null, kostentyp: null, status: 'neu',
    created_at: '2026-11-03T08:00:00Z', ...mehr
});

// ---------------------------------------------------------------------
// Anzeige: der Wert der Buchung
// ---------------------------------------------------------------------

test('Zeile mit PDF zeigt den Kostentyp der Buchung, nicht den des PDFs', async () => {
    const { zeile } = ladeAdapter({
        buchungen: [buchung(1, { kostentyp: '2212' })],
        rechnungen: [pdf('p1', { linked_booking_id: 1, kostentyp: '5101' })]
    });
    const r = await zeile(1);
    assert.equal(r.pdfExists, true, 'das PDF haengt nicht an der Zeile - der Test prueft sonst nichts');
    assert.equal(r.kostentyp, '2212');
});

test('aufgeteilte Rechnung: jede Buchungszeile hat ihren eigenen Kostentyp', async () => {
    // Eine Rechnung, zwei Konten, ein PDF. Das PDF haengt ueber die
    // Rechnungsnummer an beiden Zeilen.
    const { zeile } = ladeAdapter({
        buchungen: [
            buchung(1, { konto_nr: '420010', kostentyp: '2212' }), // Strom
            buchung(2, { konto_nr: '420020', kostentyp: '2211' })  // Wasser
        ],
        rechnungen: [pdf('p1', { kostentyp: '2212' })]
    });
    assert.equal((await zeile(1)).pdfExists, true);
    assert.equal((await zeile(2)).pdfExists, true);
    assert.equal((await zeile(1)).kostentyp, '2212');
    assert.equal((await zeile(2)).kostentyp, '2211', 'die zweite Zeile zeigt den Kostentyp der Rechnung statt ihren eigenen');
});

test('Buchung ohne Kostentyp bleibt leer, auch wenn am PDF einer steht', async () => {
    // Kein Rueckgriff auf die Rechnung: sonst kaeme ein entfernter
    // Kostentyp von dort wieder. Was bisher nur an der Rechnung stand,
    // traegt die Migration in die Buchung ein.
    const { zeile } = ladeAdapter({
        buchungen: [buchung(1)],
        rechnungen: [pdf('p1', { linked_booking_id: 1, kostentyp: '5101' })]
    });
    assert.equal((await zeile(1)).kostentyp, '');
});

test('ein PDF ohne Buchung zeigt weiter seinen eigenen Kostentyp', async () => {
    const { liste } = ladeAdapter({
        buchungen: [],
        rechnungen: [pdf('p9', { partita_iva: 'IT999', invoice_number: 'X1', kostentyp: '5102' })]
    });
    const zeilen = await liste();
    assert.equal(zeilen.length, 1);
    assert.equal(zeilen[0].isSupabaseOnly, true);
    assert.equal(zeilen[0].kostentyp, '5102');
});

// ---------------------------------------------------------------------
// Der gemeldete Ablauf: waehlen bzw. entfernen, neu laden
// ---------------------------------------------------------------------

test('gewaehlter Kostentyp steht nach dem Neuladen da - auch bei einer Zeile mit PDF', async () => {
    const { Adapter, zeile } = ladeAdapter({
        buchungen: [buchung(1)],
        rechnungen: [pdf('p1', { linked_booking_id: 1 })]
    });
    assert.equal((await zeile(1)).kostentyp, '');

    await Adapter.setKostentyp('1', '2212');

    assert.equal((await zeile(1)).kostentyp, '2212', 'die Auswahl bleibt nicht');
});

test('entfernter Kostentyp bleibt nach dem Neuladen weg', async () => {
    // Der Fall "bleibt nicht raus": am PDF steht noch ein Wert aus der
    // frueheren Massenzuweisung.
    const { Adapter, zeile } = ladeAdapter({
        buchungen: [buchung(1, { kostentyp: '5101' })],
        rechnungen: [pdf('p1', { linked_booking_id: 1, kostentyp: '5101' })]
    });
    assert.equal((await zeile(1)).kostentyp, '5101');

    await Adapter.setKostentyp('1', null);

    assert.equal((await zeile(1)).kostentyp, '', 'der entfernte Kostentyp kommt vom PDF wieder');
});

test('geaenderter Kostentyp ersetzt den alten', async () => {
    const { Adapter, zeile } = ladeAdapter({
        buchungen: [buchung(1, { kostentyp: '5101' })],
        rechnungen: [pdf('p1', { linked_booking_id: 1, kostentyp: '5101' })]
    });
    await Adapter.setKostentyp('1', '2111');
    assert.equal((await zeile(1)).kostentyp, '2111');
});

// ---------------------------------------------------------------------
// Massenzuweisung in der Projektansicht
// ---------------------------------------------------------------------

test('Massenzuweisung schreibt in die Buchung, auch wenn ein PDF an der Zeile haengt', async () => {
    const elemente = {
        'fp-mass-kostentyp': { value: '2212' },
        'fp-select-all': { checked: false }
    };
    const sandbox = baueSandbox(elemente);
    vm.runInContext(fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;',
        sandbox, { filename: 'app.js' });
    const App = sandbox.__App;
    const aufrufe = [];
    sandbox.alert = () => {};
    sandbox.DataManager = {
        getActiveCostTypes: () => [{ id: '2212', name: 'Strom' }],
        setKostentyp: async (id, wert) => { aufrufe.push(['buchung', String(id), wert]); return { updated: 1 }; },
        updateInvoiceKostentyp: async (id, wert) => { aufrufe.push(['rechnung', id, wert]); },
        updateCost: async (id, daten) => { aufrufe.push(['kosten ueber DataManager', id, daten]); }
    };
    sandbox.ApiClient = { updateCost: async (id, daten) => { aufrufe.push(['kosten', id, { ...daten }]); } };
    App.clearCostSelection = () => {};
    App.renderProjectCostsPage = () => {};
    App.fpZustand.rechnungen.zeilen = [
        { id: 11, rechnungId: 11, isDatev: true, invoiceId: 'p1' },   // mit PDF
        { id: 12, rechnungId: 12, isDatev: true, invoiceId: null },   // ohne PDF
        { id: 'k1', costId: 'k1', isDatev: false },                   // von Hand erfasst
        { id: 13, rechnungId: 13, isDatev: true, invoiceId: null }    // nicht angehakt
    ];
    App.selectedCostIds = new Set([11, '12', 'k1']);

    await App.applyMassKostentyp('rechnungen');

    // Von Hand erfasste Kosten: nur die Kategorie, als Name - bis zum
    // 22.12.2026 ging die Zuweisung ueber DataManager.updateCost(), das die
    // ganze Position erwartet, und scheiterte am fehlenden Betrag
    assert.deepEqual(aufrufe, [['buchung', '11', '2212'], ['buchung', '12', '2212'], ['kosten', 'k1', { category: 'Strom' }]]);
});

// ---------------------------------------------------------------------
// Migration (Text)
// ---------------------------------------------------------------------

test('Migration: fuellt nur Buchungen ohne Kostentyp', () => {
    assert.match(MIGRATION_SQL, /UPDATE datev_bookings b/);
    assert.match(MIGRATION_SQL, /b2\.kostentyp IS NULL OR btrim\(b2\.kostentyp\) = ''/,
        'ein in der Bewegungsliste gewaehlter Kostentyp wuerde ueberschrieben');
    assert.match(MIGRATION_SQL, /b2\.deleted_at IS NULL/);
    assert.match(MIGRATION_SQL, /i\.deleted_at IS NULL/);
});

test('Migration: ordnet zu wie die Oberflaeche - Verknuepfung, alte Verknuepfung, Rechnungsnummer', () => {
    assert.match(MIGRATION_SQL, /i\.linked_booking_id = b2\.id/);
    assert.match(MIGRATION_SQL, /b2\.linked_invoice_id = i\.id/);
    assert.match(MIGRATION_SQL, /i\.partita_iva = COALESCE\(b2\.partita_iva, ''\)/);
    // "1/1405" und "11405" sind dieselbe Nummer
    assert.match(MIGRATION_SQL, /replace\(btrim\(i\.invoice_number\), '\/', ''\)\s*=\s*replace\(btrim\(b2\.dokument_nr\), '\/', ''\)/);
    // genau ein Wert je Buchung, die ausdrueckliche Verknuepfung zuerst
    assert.match(MIGRATION_SQL, /SELECT DISTINCT ON \(b2\.id\)/);
});

test('Migration: laesst die Rechnungen stehen und bringt keine eigene Transaktion mit', () => {
    assert.doesNotMatch(MIGRATION_SQL, /UPDATE\s+invoices/i,
        'invoices.kostentyp wird veraendert - PDFs ohne Buchung brauchen den Wert noch');
    assert.doesNotMatch(MIGRATION_SQL, /^\s*(BEGIN|COMMIT);\s*$/m);
});

// ---------------------------------------------------------------------
// Auslieferung
// ---------------------------------------------------------------------

test('data-adapter.js und app.js haben eine Cache-Version nach dem Stand von heute frueh', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    for (const [datei, mindestens] of [['js/data-adapter.js', '20261118b'], ['js/app.js', '20261118c']]) {
        const treffer = html.match(new RegExp(`src="${datei.replace(/[./]/g, '\\$&')}\\?v=(\\w+)"`));
        assert.ok(treffer, `Einbindung von ${datei} nicht gefunden`);
        assert.ok(treffer[1] >= mindestens,
            `${datei}: Cache-Version ${treffer[1]} - Browser behalten die Fassung mit dem Fehler`);
    }
});
