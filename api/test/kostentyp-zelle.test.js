// =====================================================================
// Kostentyp direkt in der Bewegungsliste
// =====================================================================
//
// Gewuenscht am 27.10.2026: "beim kostentyp sollte es auch ein
// dropdown geben und wie gesagt bei den ausstellungen nur die mit 5
// und bei den internen eigentlich alle".
//
// Zwei Dinge:
//
// 1. In der Spalte Kostentyp stand nur Text. Zum Zuweisen musste man
//    die Bewegung oeffnen - bei einer Liste, die man Zeile fuer Zeile
//    durchgeht, ein Umweg pro Zeile.
//
// 2. Korrektur zur Regel von heute Vormittag (0727f02): bei internen
//    Projekten stehen ALLE Kostentypen zur Auswahl, nicht nur die vor
//    5. Ein internes Projekt kann Kosten tragen, die nach Ausstellung
//    aussehen - ein Kuenstlerhonorar fuer ein Rahmenprogramm, das
//    keiner Ausstellung zugeordnet ist. Umgekehrt gilt es weiter:
//    in einer Ausstellung hat eine Miete nichts verloren.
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
const DATA_JS = path.join(WURZEL, 'public', 'js', 'data.js');

const COST_TYPES = [
    { id: '2212', name: 'Strom', gruppe: '2200 Betriebsspesen', active: true },
    { id: '2211', name: 'Wasser', gruppe: '2200 Betriebsspesen', active: true },
    { id: '5101', name: 'Kuratorenhonorare', gruppe: '5000 Ausstellungen/Projekte', active: true },
    { id: '5102', name: 'Künstlerhonorare', gruppe: '5000 Ausstellungen/Projekte', active: true }
];

const PROJEKTE = [
    { id: 'uuid-a', datevId: '2601', name: 'Ausstellung', istAusstellung: true },
    { id: 'uuid-i', datevId: '', name: 'Strukturkosten', istAusstellung: false }
];

function baueSandbox() {
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [], getElementById: () => null,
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
    return sandbox;
}

function ladeApp() {
    const meldungen = [];
    const sandbox = baueSandbox();
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;',
        sandbox, { filename: 'app.js' });

    const dmBox = baueSandbox();
    vm.createContext(dmBox);
    vm.runInContext(fs.readFileSync(DATA_JS, 'utf8') + '\n;globalThis.__DM = DataManager;',
        dmBox, { filename: 'data.js' });
    const DM = dmBox.__DM;
    DM.getCostTypes = () => COST_TYPES;
    DM.getActiveCostTypes = () => COST_TYPES;
    DM.clearCache = async () => {};

    const App = sandbox.__App;
    App.cachedProjekteForRechnungen = PROJEKTE;
    App.showToast = (art, titel, text) => meldungen.push({ art, titel, text });
    App.reloadRechnungenKeepState = async () => {};
    sandbox.DataManager = DM;
    return { App, sandbox, meldungen, DM };
}

// ---------------------------------------------------------------------
// Die Regel
// ---------------------------------------------------------------------

test('bei einer Ausstellung stehen nur die 5xxx zur Auswahl', () => {
    const { App, DM } = ladeApp();
    const ids = App.kostentypOptionenFuerProjekt(PROJEKTE[0], DM.getKostentypOptionen())
        .map((o) => o.id);
    assert.equal(JSON.stringify(ids), '["5101","5102"]');
});

test('bei einem internen Projekt stehen alle zur Auswahl', () => {
    // Korrektur zur ersten Fassung: dort waren es nur die vor 5.
    const { App, DM } = ladeApp();
    const alle = DM.getKostentypOptionen();
    const ids = App.kostentypOptionenFuerProjekt(PROJEKTE[1], alle).map((o) => o.id);

    assert.equal(ids.length, alle.length);
    assert.ok(ids.includes('5102'), 'ein Künstlerhonorar kann auch intern anfallen');
    assert.ok(ids.includes('2212'));
});

test('ohne Projekt bleibt ebenfalls alles stehen', () => {
    const { App, DM } = ladeApp();
    const alle = DM.getKostentypOptionen();
    assert.equal(App.kostentypOptionenFuerProjekt(null, alle).length, alle.length);
});

// ---------------------------------------------------------------------
// Die Zelle
// ---------------------------------------------------------------------

test('die Zelle ist ein Dropdown und schreibt auf die Buchung', () => {
    const { App } = ladeApp();
    const html = App.getKostentypCell({ id: 11, projektId: '2601', kostentyp: '' });

    assert.match(html, /<select/);
    assert.match(html, /App\.setKostentypFuerBewegung\(&quot;11&quot;/);
});

test('der gesetzte Kostentyp ist vorausgewaehlt', () => {
    // Ein Dropdown aus innerHTML laesst sich nicht nachtraeglich
    // setzen - die Auswahl muss im Markup stehen.
    const { App } = ladeApp();
    const html = App.getKostentypCell({ id: 11, projektId: '2601', kostentyp: '5102' });
    assert.match(html, /<option value="5102" selected>/);
});

test('ohne Kostentyp ist der Strich vorausgewaehlt', () => {
    const { App } = ladeApp();
    const html = App.getKostentypCell({ id: 11, projektId: '2601', kostentyp: null });
    assert.match(html, /<option value="" selected>-<\/option>/);
});

test('die Auswahl richtet sich nach dem Projekt der Zeile', () => {
    const { App } = ladeApp();
    const ausstellung = App.getKostentypCell({ id: 11, projektId: '2601', kostentyp: '' });
    const intern = App.getKostentypCell({ id: 12, projektId: 'uuid-i', kostentyp: '' });

    assert.doesNotMatch(ausstellung, /value="2212"/, 'Strom gehört nicht in eine Ausstellung');
    assert.match(intern, /value="2212"/);
    assert.match(intern, /value="5102"/, 'intern steht alles zur Auswahl');
});

test('ein nicht passender Kostentyp bleibt sichtbar und ausgewaehlt', () => {
    // Nach einem Wechsel der Projektart. Sonst stuende die Zeile auf
    // "nicht zugeordnet" und die naechste Auswahl ueberschriebe ihn.
    const { App } = ladeApp();
    const html = App.getKostentypCell({ id: 11, projektId: '2601', kostentyp: '2212' });
    assert.match(html, /value="2212" selected/);
});

test('eine Zeile ohne DATEV-Buchung bleibt Text', () => {
    const { App } = ladeApp();
    const html = App.getKostentypCell({ invoiceId: 'inv-1', isSupabaseOnly: true, kostentyp: '5102' });
    assert.doesNotMatch(html, /<select/);
    assert.match(html, /Künstlerhonorare/);
});

test('zwei Zeilen bekommen verschiedene Element-Ids', () => {
    const { App } = ladeApp();
    const a = App.getKostentypCell({ id: 11, projektId: '2601', rechnungId: '0159_13' });
    const b = App.getKostentypCell({ id: 12, projektId: '2601', rechnungId: '0159_13' });
    const idA = /id="([^"]+)"/.exec(a)[1];
    const idB = /id="([^"]+)"/.exec(b)[1];
    assert.notEqual(idA, idB);
});

// ---------------------------------------------------------------------
// Speichern
// ---------------------------------------------------------------------

test('die Auswahl wird gespeichert und gemeldet', async () => {
    const { App, sandbox, meldungen } = ladeApp();
    const geschrieben = [];
    sandbox.DataManager.setKostentyp = async (id, kostentyp) => {
        geschrieben.push({ id, kostentyp });
        return { updated: 1 };
    };

    await App.setKostentypFuerBewegung('11', '5102');

    assert.equal(geschrieben[0].id, '11');
    assert.equal(geschrieben[0].kostentyp, '5102');
    const erfolg = meldungen.find((m) => m.art === 'success');
    assert.match(erfolg.text, /Künstlerhonorare/);
});

test('der Strich entfernt den Kostentyp', () => {
    const { App, sandbox } = ladeApp();
    const geschrieben = [];
    sandbox.DataManager.setKostentyp = async (id, kostentyp) => {
        geschrieben.push(kostentyp);
        return { updated: 1 };
    };

    return App.setKostentypFuerBewegung('11', '').then(() => {
        assert.equal(geschrieben[0], null);
    });
});

test('trifft es keine Buchung, wird das gemeldet', async () => {
    const { App, sandbox, meldungen } = ladeApp();
    sandbox.DataManager.setKostentyp = async () => ({ updated: 0 });

    await App.setKostentypFuerBewegung('11', '5102');

    assert.equal(meldungen[0].art, 'warning');
});

test('ein Fehler wird genannt, nicht verschluckt', async () => {
    const { App, sandbox, meldungen } = ladeApp();
    sandbox.DataManager.setKostentyp = async () => { throw new Error('permission denied'); };

    await App.setKostentypFuerBewegung('11', '5102');

    const fehler = meldungen.find((m) => m.art === 'error');
    assert.match(fehler.text, /permission denied/);
});

test('kein script-Tag im erzeugten Markup', () => {
    // Ein <script> aus innerHTML wird nicht ausgefuehrt - der Versuch,
    // die Auswahl so zu setzen, haette still nichts getan.
    const { App } = ladeApp();
    const html = App.getKostentypCell({ id: 11, projektId: '2601', kostentyp: '5102' });
    assert.doesNotMatch(html, /<script/);
});
