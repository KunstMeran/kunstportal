// =====================================================================
// Lieferanten-Zelle der Rechnungsliste
// =====================================================================
//
// Derselbe Fehler wie bei der Rechnungsnummer (To-do 2 vom
// 26.10.2026), hier nachgezogen: die Element-Ids kamen aus rechnungId,
// also partitaIva_dokumentNr und damit fuer alle Buchungen derselben
// Rechnung gleich. getElementById liefert das erste Element - das
// Autocomplete ging in einer anderen Zeile auf als angeklickt.
//
// Am 26.10. nicht mitgeaendert, weil hier noch etwas dazukam:
// filterLieferantDropdown rechnete sein Schreibziel aus dem Namen des
// Elements zurueck ("lieferant-dropdown-" abschneiden). Aufgeklappt
// wurde das Dropdown mit der Buchungs-Id, nach dem ersten Tastendruck
// stand dort die rechnungId. Je nachdem, ob man getippt hat oder
// nicht, wurde eine andere Buchung geschrieben.
//
// Das Ziel haengt jetzt als data-ziel am Dropdown und wird
// weitergegeben, nicht zurueckgerechnet.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP_JS = path.join(__dirname, '..', '..', 'public', 'js', 'app.js');

function ladeApp(elemente = {}) {
    const meldungen = [];
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            getElementById: (id) => elemente[id] || null,
            createElement: () => {
                const el = { style: {}, dataset: {}, _html: '' };
                Object.defineProperty(el, 'innerHTML', {
                    get() {
                        if (this._text === undefined) return this._html;
                        return String(this._text).replace(/&/g, '&amp;')
                            .replace(/</g, '&lt;').replace(/>/g, '&gt;');
                    },
                    set(w) { this._html = String(w); }
                });
                Object.defineProperty(el, 'textContent', { set(w) { this._text = String(w); } });
                return el;
            }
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
    sandbox.DataManager = { clearCache: async () => {}, isAdmin: () => true };
    return { App, sandbox, meldungen };
}

/** Dropdown-Element mit dataset, wie im Browser. */
function baueDropdown(id) {
    return { id, dataset: {}, style: {}, innerHTML: '' };
}

/**
 * Klickt eine Option im Dropdown an - wie der Browser: das Ereignis
 * trifft ein Kind, closest() findet die Option mit ihren
 * data-Attributen.
 */
function klickeOption(dropdown, daten) {
    const option = { dataset: daten };
    const ziel = { closest: (auswahl) => (auswahl === '.lieferant-option' ? option : null) };
    dropdown.onclick({ target: ziel });
}

// ---------------------------------------------------------------------
// Eindeutige Zeilen
// ---------------------------------------------------------------------

test('zwei Buchungen derselben Rechnung bekommen verschiedene Element-Ids', () => {
    const { App } = ladeApp();
    const a = { id: 11, fornitoreName: 'Costi altri servizi', rechnungId: '0159_13', beschreibung: 'x' };
    const b = { id: 12, fornitoreName: 'Costi altri servizi', rechnungId: '0159_13', beschreibung: 'x' };

    const idsA = [...App.getLieferantCell(a).matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
    const idsB = [...App.getLieferantCell(b).matchAll(/id="([^"]+)"/g)].map((m) => m[1]);

    assert.ok(idsA.length >= 2 && idsB.length >= 2);
    for (const id of idsA) {
        assert.ok(!idsB.includes(id),
            `Id "${id}" kommt in beiden Zeilen vor - getElementById trifft dann immer die erste`);
    }
});

test('das Schreibziel steht am Dropdown und ist die Buchungs-Id', () => {
    const { App } = ladeApp();
    const html = App.getLieferantCell({ id: 11, fornitoreName: 'Musterfirma', rechnungId: '0159_13' });

    const ziel = /data-ziel="([^"]*)"/.exec(html);
    assert.ok(ziel, 'data-ziel fehlt - dann rechnet das Filtern es wieder aus dem Namen zurueck');
    assert.equal(ziel[1], '11');
});

test('ohne Buchungs-Id bleibt die rechnungId das Ziel', () => {
    // PDFs ohne DATEV-Zuordnung haben keine Buchungs-Id.
    const { App } = ladeApp();
    const html = App.getLieferantCell({ fornitoreName: 'Musterfirma', rechnungId: '0159_13', invoiceId: 'inv-9' });
    assert.match(html, /data-ziel="0159_13"/);
});

// ---------------------------------------------------------------------
// Das Ziel bleibt dasselbe, ob getippt oder nicht
// ---------------------------------------------------------------------

test('beim Tippen bleibt das Ziel, mit dem aufgeklappt wurde', async () => {
    const dropdown = baueDropdown('lieferant-dropdown-11');
    const { App } = ladeApp({ 'lieferant-dropdown-11': dropdown });
    App.loadSuppliersForAutocomplete = async () => [
        { fornitore_name: 'Alpha GmbH', partita_iva: '111' },
        { fornitore_name: 'Beta AG', partita_iva: '222' }
    ];
    const geschrieben = [];
    App.updateLieferantWithPartitaIva = async (ziel, name, piva) => {
        geschrieben.push({ ziel, name, piva });
    };

    await App.showLieferantDropdown('lieferant-input-11', 'lieferant-dropdown-11', '11');
    assert.equal(dropdown.dataset.ziel, '11');

    // Erster Tastendruck: vorher stand das Ziel danach auf der
    // rechnungId, weil es aus dem Elementnamen zurueckgerechnet wurde
    await App.filterLieferantDropdown('lieferant-dropdown-11', 'Alp');
    assert.equal(dropdown.dataset.ziel, '11');

    // Und ein Klick auf eine Option schreibt genau diese Buchung
    klickeOption(dropdown, { name: 'Alpha GmbH', piva: '111' });
    await new Promise((fertig) => setTimeout(fertig, 0));

    assert.equal(geschrieben.length, 1);
    assert.equal(geschrieben[0].ziel, '11',
        'nach dem Tippen muss dieselbe Buchung geschrieben werden wie davor');
    assert.equal(geschrieben[0].name, 'Alpha GmbH');
});

test('der Lieferantenname steht in data-Attributen, nicht im onclick', async () => {
    // In einem onclick-Attribut landet der Name in einem
    // JavaScript-String innerhalb von HTML; ein Anfuehrungszeichen
    // bricht aus beiden aus. Dieselbe Regel haelt
    // api/test/xss-escaping.test.js fest.
    const dropdown = baueDropdown('lieferant-dropdown-11');
    const { App } = ladeApp({ 'lieferant-dropdown-11': dropdown });
    App.loadSuppliersForAutocomplete = async () => [
        { fornitore_name: 'Gasthof "Stern"', partita_iva: '111' }
    ];

    await App.showLieferantDropdown('lieferant-input-11', 'lieferant-dropdown-11', '11');

    assert.doesNotMatch(dropdown.innerHTML, /onclick="[^"]*Stern/);
    assert.match(dropdown.innerHTML, /data-name="Gasthof &quot;Stern&quot;"/,
        'der Name muss als Entity im Attribut stehen, sonst endet es am Anfuehrungszeichen');
});

test('ein Anfuehrungszeichen im Namen kommt beim Speichern unversehrt an', async () => {
    const dropdown = baueDropdown('lieferant-dropdown-11');
    const { App } = ladeApp({ 'lieferant-dropdown-11': dropdown });
    App.loadSuppliersForAutocomplete = async () => [
        { fornitore_name: 'Gasthof "Stern"', partita_iva: '111' }
    ];
    const geschrieben = [];
    App.updateLieferantWithPartitaIva = async (ziel, name) => { geschrieben.push({ ziel, name }); };

    await App.showLieferantDropdown('lieferant-input-11', 'lieferant-dropdown-11', '11');
    klickeOption(dropdown, { name: 'Gasthof "Stern"', piva: '111' });
    await new Promise((fertig) => setTimeout(fertig, 0));

    assert.equal(geschrieben[0].name, 'Gasthof "Stern"');
});

test('die Auswahl schliesst das Dropdown, das sie geoeffnet hat', async () => {
    // Vorher wurde die Element-Id aus dem Ziel zusammengesetzt
    // ("lieferant-dropdown-" + rechnungId). Beim Aufklappen war das
    // Ziel aber die Buchungs-Id - das Dropdown blieb offen stehen.
    const dropdown = baueDropdown('lieferant-dropdown-11');
    dropdown.style.display = 'block';
    const input = { value: '' };
    const { App } = ladeApp({
        'lieferant-dropdown-11': dropdown,
        'lieferant-input-11': input
    });
    App.updateLieferantWithPartitaIva = async () => {};

    await App.selectLieferant('11', 'Alpha GmbH', '111', 'lieferant-dropdown-11');

    assert.equal(dropdown.style.display, 'none');
    assert.equal(input.value, 'Alpha GmbH');
});

// ---------------------------------------------------------------------
// Schreiben
// ---------------------------------------------------------------------

test('der Name wird fuer alle Buchungen der Rechnung gesetzt und gezaehlt', async () => {
    const { App, sandbox, meldungen } = ladeApp();
    const geschrieben = [];
    sandbox.SupabaseDataAdapter = {
        buchungenZuRechnungId: async () => [{ id: 11 }, { id: 12 }]
    };
    sandbox.ApiClient = {
        updateDatevBooking: async (id, daten) => { geschrieben.push({ id, daten }); }
    };

    await App.updateLieferantName('0159_13', '  Alpha GmbH  ');

    assert.equal(JSON.stringify(geschrieben.map((g) => g.id)), '[11,12]');
    assert.equal(JSON.stringify(geschrieben[0].daten), '{"fornitore_name":"Alpha GmbH"}');
    const erfolg = meldungen.find((m) => m.art === 'success');
    assert.match(erfolg.text, /2 Buchungen/);
});

test('ohne Treffer kommt eine Warnung, kein "Gespeichert"', async () => {
    const { App, sandbox, meldungen } = ladeApp();
    sandbox.SupabaseDataAdapter = { buchungenZuRechnungId: async () => [] };
    sandbox.ApiClient = {
        updateDatevBooking: async () => { throw new Error('darf nicht aufgerufen werden'); }
    };

    await App.updateLieferantName('0159_13', 'Alpha GmbH');

    assert.equal(meldungen.length, 1);
    assert.equal(meldungen[0].art, 'warning');
});

test('eine Buchungs-Id wird nicht an Unterstrichen zerlegt', async () => {
    // Vorher wurde blind an '_' getrennt - eine Buchungs-Id ergab
    // dabei einen leeren Lieferanten-Filter und traf alles oder nichts.
    const { App, sandbox } = ladeApp();
    const gefragt = [];
    sandbox.SupabaseDataAdapter = {
        buchungenZuRechnungId: async (ziel) => { gefragt.push(ziel); return [{ id: 11 }]; }
    };
    sandbox.ApiClient = { updateDatevBooking: async () => {} };

    await App.updateLieferantName('11', 'Alpha GmbH');

    assert.equal(gefragt[0], '11');
});

test('ein leerer Name loescht den Lieferanten nicht', async () => {
    const { App, sandbox, meldungen } = ladeApp();
    sandbox.SupabaseDataAdapter = {
        buchungenZuRechnungId: async () => { throw new Error('darf nicht aufgerufen werden'); }
    };

    await App.updateLieferantName('0159_13', '   ');
    assert.equal(meldungen.length, 0);
});

test('die rechnungId-Form schreibt alle Buchungen, nicht nur die erste', async () => {
    const { App, sandbox } = ladeApp();
    const geschrieben = [];
    sandbox.SupabaseDataAdapter = {
        buchungenZuRechnungId: async () => [{ id: 11 }, { id: 12 }],
        invalidateCache: () => {}
    };
    sandbox.ApiClient = {
        updateDatevBooking: async (id, daten) => { geschrieben.push({ id, daten }); }
    };

    await App.updateLieferantWithPartitaIva('0159_13', 'Alpha GmbH', '111');

    assert.equal(geschrieben.length, 2);
    assert.equal(geschrieben[0].daten.partita_iva, '111');
});

test('das Ziel wird nirgends mehr aus einer Element-Id zurueckgerechnet', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const code = quelle.split('\n').filter((z) => !/^\s*(\/\/|\*)/.test(z)).join('\n');
    assert.doesNotMatch(code, /replace\('lieferant-dropdown-',\s*''\)\s*;[\s\S]{0,80}renderLieferantDropdown/,
        'das Ziel gehoert an das Dropdown, nicht in seinen Namen');
});
