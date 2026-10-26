// =====================================================================
// Rechnungsnummer bearbeiten: richtige Zeile, ehrliche Rueckmeldung
// =====================================================================
//
// Gemeldet von Barbara am 26.10.2026: "Die koennt eine aendern, aber
// net allem. Ich weiss net wieso." Und kurz davor: "die haben da so
// verdeppete Nummerierung ... jetzt 3 mit der gleichen Nummerierung".
//
// Beides hing zusammen. Die Element-Ids der Bearbeiten-Felder wurden
// aus rechnungId gebaut - und rechnungId ist partitaIva_dokumentNr,
// also fuer alle Buchungen derselben Rechnung gleich; bei Buchungen
// ohne Partita IVA sogar fuer verschiedene Lieferanten mit derselben
// Nummer ("_13"). Zwei Elemente mit derselben Id sind nicht nur
// unschoen: getElementById liefert das erste. Der Stift in Zeile 7
// oeffnete damit das Eingabefeld von Zeile 2, und in Zeile 7 schien
// nichts zu passieren.
//
// Zweitens meldete updateDokumentNr "Gespeichert", auch wenn die
// Suche keine einzige Buchung traf - die Schleife lief dann einfach
// nicht. Wer so eine Zeile aenderte, bekam eine Erfolgsmeldung und
// einen unveraenderten Wert.
//
// Der Schreibweg selbst bleibt rechnungsweit: eine Rechnung steht oft
// auf mehreren Konten und damit in mehreren Zeilen. Wuerde nur die
// angeklickte Zeile umbenannt, zerfiele die Rechnung in zwei.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP_JS = path.join(__dirname, '..', '..', 'public', 'js', 'app.js');

/**
 * Laedt app.js in einer Sandbox und gibt App samt Sandbox zurueck,
 * damit Tests ApiClient, DataManager und die Toasts ersetzen koennen.
 */
function ladeApp() {
    const meldungen = [];
    const sandbox = {
        document: {
            addEventListener() {},
            querySelectorAll: () => [],
            getElementById: () => null,
            createElement: () => ({
                set textContent(wert) { this._text = String(wert); },
                get innerHTML() {
                    // Wie der Browser: &, < und > werden ersetzt,
                    // Anfuehrungszeichen nicht.
                    return String(this._text || '')
                        .replace(/&/g, '&amp;')
                        .replace(/</g, '&lt;')
                        .replace(/>/g, '&gt;');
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
    vm.runInContext(
        fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;',
        sandbox, { filename: 'app.js' }
    );

    const App = sandbox.__App;
    App.showToast = (art, titel, text) => meldungen.push({ art, titel, text });
    App.reloadRechnungenKeepState = async () => {};
    sandbox.DataManager = { clearCache: async () => {} };
    return { App, sandbox, meldungen };
}

// ---------------------------------------------------------------------
// Die richtige Zeile
// ---------------------------------------------------------------------

test('zwei Buchungen derselben Rechnung bekommen verschiedene Element-Ids', () => {
    const { App } = ladeApp();

    // So sieht es in den Daten aus: eine Rechnung auf zwei Konten
    const zeile1 = { id: 'aaaa-1111', dokumentNr: '13', rechnungId: '01596020212_13' };
    const zeile2 = { id: 'bbbb-2222', dokumentNr: '13', rechnungId: '01596020212_13' };

    assert.notEqual(App.getZeilenId(zeile1), App.getZeilenId(zeile2));

    const html1 = App.getDokumentNrCell(zeile1);
    const html2 = App.getDokumentNrCell(zeile2);
    const id1 = /id="(docnr-edit-[^"]+)-display"/.exec(html1);
    const id2 = /id="(docnr-edit-[^"]+)-display"/.exec(html2);

    assert.ok(id1 && id2, 'Anzeige-Element ohne Id');
    assert.notEqual(id1[1], id2[1],
        'gleiche Id in zwei Zeilen - getElementById trifft dann immer die erste');
});

test('auch Buchungen ohne Partita IVA kollidieren nicht', () => {
    // rechnungId ist hier "_13" fuer jeden Lieferanten ohne Partita IVA.
    const { App } = ladeApp();
    const a = App.getZeilenId({ id: 'cccc-3333', dokumentNr: '13', rechnungId: '_13' });
    const b = App.getZeilenId({ id: 'dddd-4444', dokumentNr: '13', rechnungId: '_13' });
    assert.notEqual(a, b);
});

test('die Element-Id enthaelt nur unbedenkliche Zeichen', () => {
    // Rechnungsnummern wie "1/1405" oder "A-7" landen sonst roh in der Id.
    const { App } = ladeApp();
    const id = App.getZeilenId({ id: 'id/mit"zeichen', dokumentNr: '1/1405', rechnungId: 'x' });
    assert.match(id, /^[a-zA-Z0-9-]*$/);
});

test('eine PDF-Zeile ohne DATEV-Buchung hat trotzdem eine Id', () => {
    const { App } = ladeApp();
    assert.notEqual(App.getZeilenId({ invoiceId: 'inv-9', isSupabaseOnly: true }), '');
});

// ---------------------------------------------------------------------
// Anfuehrungszeichen in Attributen
// ---------------------------------------------------------------------

test('eine Nummer mit Anfuehrungszeichen bricht den Handler nicht auf', () => {
    const { App } = ladeApp();
    const html = App.getDokumentNrCell({
        id: 'eeee-5555', dokumentNr: 'A"1', rechnungId: '0159_A"1'
    });

    // Im Attribut darf kein nacktes " stehen, sonst endet onclick dort
    const onclick = /onclick="([^"]*)"/.exec(html);
    assert.ok(onclick, 'onclick nicht gefunden oder vorzeitig beendet');
    assert.match(onclick[1], /&quot;/, 'Anfuehrungszeichen muessen als Entity im Attribut stehen');
});

test('jsArg und escapeAttr lassen kein Anfuehrungszeichen stehen', () => {
    const { sandbox } = ladeApp();
    assert.equal(sandbox.jsArg('A"1'), '&quot;A\\&quot;1&quot;');
    assert.equal(sandbox.jsArg(undefined), 'null');
    assert.match(sandbox.escapeAttr('ein "Wert" & mehr'), /&quot;.*&quot;/);
    assert.doesNotMatch(sandbox.escapeAttr('ein "Wert"'), /"/);
});

// ---------------------------------------------------------------------
// Ehrliche Rueckmeldung
// ---------------------------------------------------------------------

test('trifft die Suche keine Buchung, meldet es das - und nicht "Gespeichert"', async () => {
    const { App, sandbox, meldungen } = ladeApp();
    sandbox.ApiClient = {
        getDatevBookings: async () => [],
        updateDatevBooking: async () => { throw new Error('darf nicht aufgerufen werden'); }
    };

    await App.updateDokumentNr('01596020212_13', '14');

    assert.equal(meldungen.length, 1);
    assert.equal(meldungen[0].art, 'warning');
    assert.match(meldungen[0].titel, /Nicht gespeichert/);
});

test('alle Buchungen derselben Rechnung werden umbenannt und gezaehlt', async () => {
    const { App, sandbox, meldungen } = ladeApp();
    const geschrieben = [];
    sandbox.ApiClient = {
        getDatevBookings: async (f) => {
            // Zweiter Aufruf: Pruefung auf doppelte Nummern
            if (f.dokument_nr === '14') return [{ id: 'a' }, { id: 'b' }];
            return [{ id: 'a' }, { id: 'b' }];
        },
        updateDatevBooking: async (id, daten) => { geschrieben.push({ id, daten }); }
    };

    await App.updateDokumentNr('01596020212_13', '14');

    assert.deepEqual(geschrieben.map((g) => g.id), ['a', 'b']);
    // Vergleich ueber JSON: Objekte aus dem vm-Kontext haben einen
    // anderen Prototyp, deepStrictEqual scheitert daran.
    assert.equal(JSON.stringify(geschrieben[0].daten), '{"dokument_nr":"14"}');
    const erfolg = meldungen.find((m) => m.art === 'success');
    assert.ok(erfolg, 'kein Erfolg gemeldet');
    assert.match(erfolg.text, /2 Buchungen/);
});

test('eine Nummer, die es beim Lieferanten schon gibt, wird gemeldet - aber gespeichert', async () => {
    const { App, sandbox, meldungen } = ladeApp();
    sandbox.ApiClient = {
        getDatevBookings: async (f) => {
            if (f.dokument_nr === '13') return [{ id: 'a' }];       // die eine umzubenennende
            return [{ id: 'a' }, { id: 'fremd-1' }, { id: 'fremd-2' }]; // danach: 3 mit dieser Nummer
        },
        updateDatevBooking: async () => {}
    };

    await App.updateDokumentNr('01596020212_13', '14');

    assert.ok(meldungen.some((m) => m.art === 'success'), 'muss gespeichert werden');
    const hinweis = meldungen.find((m) => m.art === 'warning');
    assert.ok(hinweis, 'doppelte Nummer muss auffallen');
    assert.match(hinweis.text, /3 Buchungen/);
});

test('ueber die Buchungs-Id wird genau eine Zeile geschrieben', async () => {
    // Das ist der Weg fuer Zeilen, die bisher keine Nummer hatten.
    const { App, sandbox, meldungen } = ladeApp();
    const geschrieben = [];
    sandbox.ApiClient = {
        getDatevBookings: async () => { throw new Error('darf nicht gesucht werden'); },
        updateDatevBooking: async (id, daten) => { geschrieben.push({ id, daten }); }
    };

    await App.updateDokumentNr('id:aaaa-1111', ' 42 ');

    assert.equal(geschrieben.length, 1);
    assert.equal(geschrieben[0].id, 'aaaa-1111');
    assert.equal(JSON.stringify(geschrieben[0].daten), '{"dokument_nr":"42"}');
    assert.ok(meldungen.some((m) => m.art === 'success'));
});

test('eine leere Eingabe loescht die Nummer nicht', async () => {
    const { App, sandbox, meldungen } = ladeApp();
    sandbox.ApiClient = {
        getDatevBookings: async () => { throw new Error('darf nicht aufgerufen werden'); },
        updateDatevBooking: async () => { throw new Error('darf nicht aufgerufen werden'); }
    };

    await App.updateDokumentNr('01596020212_13', '   ');
    assert.equal(meldungen.length, 0);
});

test('ein Fehler der API wird gemeldet, nicht verschluckt', async () => {
    const { App, sandbox, meldungen } = ladeApp();
    sandbox.ApiClient = {
        getDatevBookings: async () => [{ id: 'a' }],
        updateDatevBooking: async () => { throw new Error('permission denied'); }
    };

    await App.updateDokumentNr('01596020212_13', '14');

    const fehler = meldungen.find((m) => m.art === 'error');
    assert.ok(fehler, 'kein Fehler gemeldet');
    assert.match(fehler.text, /permission denied/);
});
