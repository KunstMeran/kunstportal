// =====================================================================
// Konten ankreuzen, Zuordnungen wieder loesen, nichts ueberschreiben
// =====================================================================
//
// Drei Punkte vom 27.10.2026:
//
// 1. "warum geht nicht ein auswaehlen? dass man bestimmte konten
//    einfach nur auswaehlen kann mit flag" - der Haken ist jetzt die
//    Auswahl, kein Dropdown plus Hinzufuegen-Knopf.
//
// 2. "man sollte wenn man eine verknuepfung aendert auswaehlen bereits
//    verknuepfte entfernen ja oder nein weil ich hab testweise mal
//    hinzugefuegt und jetzt hab ichs entfernt aber die kosten sind
//    noch drin" - eine geloeschte Regel laesst die Buchungen nicht von
//    selbst los. Jetzt wird gefragt, und geloest wird nur, was diese
//    Regeln selbst zugeordnet haben (projekt_quelle = 'regel').
//
// 3. "unbedingt einstellen, dass wenn irgendwo schon eine
//    projektnummer ist, und wenn ich so ein projekt mit konten erstell
//    dann moecht ich nicht dass andere ueberschrieben werden" - das
//    UPDATE fasst ausschliesslich Buchungen ohne Projekt an. Der Test
//    haelt das fest, weil es eine Zeile ist, die beim naechsten Umbau
//    leicht verschwindet.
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
const APP_HTML = path.join(WURZEL, 'public', 'app.html');
const ROUTE_JS = path.join(__dirname, '..', 'routes', 'projects.js');
const CLIENT_JS = path.join(WURZEL, 'public', 'js', 'api-client.js');

/** Ein Kaestchen, wie es im Browser ankommt. */
function kaestchen(konto, checked) {
    return { dataset: { konto }, checked, type: 'checkbox' };
}

function ladeApp(elemente) {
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
    return { App, sandbox, meldungen };
}

const KONTENPLAN = [
    { konto_nr: '2211', beschreibung_de: 'Miete' },
    { konto_nr: '2212', beschreibung_de: 'Strom' },
    { konto_nr: '2213', beschreibung_de: 'Telefon' }
];

function felder(haken = []) {
    return {
        'project-konten-liste': { style: {}, innerHTML: '' },
        'project-konten-auswahl': {
            style: {}, innerHTML: '',
            querySelectorAll: () => haken
        },
        'project-konto-suche': { value: '' },
        'project-konto-eingabe': { value: '' },
        'project-konto-von': { value: '' },
        'project-konto-bis': { value: '' }
    };
}

// ---------------------------------------------------------------------
// 1. Ankreuzen
// ---------------------------------------------------------------------

test('die Liste zeigt jedes Konto mit einem Kaestchen', () => {
    const f = felder();
    const { App } = ladeApp(f);
    App.projektKonten = [];
    App.projektKontenplan = KONTENPLAN;
    App.projektKontenNamen = { '2211': 'Miete', '2212': 'Strom', '2213': 'Telefon' };

    App.renderProjektKontenAuswahl();
    const html = f['project-konten-auswahl'].innerHTML;

    assert.ok(html.includes('type="checkbox"'), 'kein Kaestchen');
    assert.ok(html.includes('data-konto="2211"'));
    assert.ok(html.includes('Miete'), 'Bezeichnung fehlt - dann muss man die Nummer auswendig wissen');
});

test('ein Haken nimmt das Konto auf, ein entfernter Haken nimmt es weg', () => {
    const f = felder();
    const { App } = ladeApp(f);
    App.projektKonten = [];
    App.projektKontenplan = KONTENPLAN;

    App.projektKontoAngekreuzt(kaestchen('2211', true));
    assert.equal(App.projektKonten.length, 1);
    assert.equal(App.kontenEintragText(App.projektKonten[0]), '2211');

    App.projektKontoAngekreuzt(kaestchen('2211', false));
    assert.equal(App.projektKonten.length, 0, 'das Konto haengt noch in der Auswahl');
});

test('zweimal ankreuzen nimmt das Konto nicht zweimal auf', () => {
    const f = felder();
    const { App } = ladeApp(f);
    App.projektKonten = [];
    App.projektKontenplan = KONTENPLAN;

    App.projektKontoAngekreuzt(kaestchen('2211', true));
    App.projektKontoAngekreuzt(kaestchen('2211', true));
    assert.equal(App.projektKonten.length, 1);
});

test('ein Haken entfernt nur sein Konto, nicht die Bereiche', () => {
    const f = felder();
    const { App } = ladeApp(f);
    App.projektKontenplan = KONTENPLAN;
    App.projektKonten = [
        { muster: '2211', von: null, bis: null },
        { muster: null, von: '600000', bis: '679999' }
    ];

    App.projektKontoAngekreuzt(kaestchen('2211', false));

    assert.equal(App.projektKonten.length, 1);
    assert.equal(App.kontenEintragText(App.projektKonten[0]), '600000 – 679999');
});

test('angekreuzte Konten stehen oben', () => {
    const f = felder();
    const { App } = ladeApp(f);
    App.projektKontenplan = KONTENPLAN;
    App.projektKontenNamen = {};
    App.projektKonten = [{ muster: '2213', von: null, bis: null }];

    App.renderProjektKontenAuswahl();
    const html = f['project-konten-auswahl'].innerHTML;
    assert.ok(html.indexOf('2213') < html.indexOf('2211'),
        'die eigene Auswahl steht irgendwo in der Liste');
});

test('die Suche filtert nach Nummer und Bezeichnung', () => {
    const f = felder();
    const { App } = ladeApp(f);
    App.projektKonten = [];
    App.projektKontenplan = KONTENPLAN;
    App.projektKontenNamen = { '2211': 'Miete', '2212': 'Strom', '2213': 'Telefon' };

    f['project-konto-suche'].value = 'strom';
    App.filtereProjektKontenAuswahl();
    let html = f['project-konten-auswahl'].innerHTML;
    assert.ok(html.includes('2212'));
    assert.ok(!html.includes('data-konto="2211"'), 'die Suche filtert nicht');

    f['project-konto-suche'].value = '2213';
    App.filtereProjektKontenAuswahl();
    html = f['project-konten-auswahl'].innerHTML;
    assert.ok(html.includes('2213'));
});

test('das Entfernen aus der Liste nimmt den Haken mit', () => {
    const haken = [kaestchen('2211', true), kaestchen('2212', true)];
    const f = felder(haken);
    const { App } = ladeApp(f);
    App.projektKontenplan = KONTENPLAN;
    App.projektKonten = [
        { muster: '2211', von: null, bis: null },
        { muster: '2212', von: null, bis: null }
    ];

    App.projektKontoEntfernen(0);

    assert.equal(haken[0].checked, false, 'der Haken steht noch, das Konto ist weg');
    assert.equal(haken[1].checked, true);
});

test('die Kontonummer steht im data-Attribut, nicht im onclick', () => {
    const f = felder();
    const { App } = ladeApp(f);
    App.projektKonten = [];
    App.projektKontenplan = KONTENPLAN;
    App.projektKontenNamen = {};

    App.renderProjektKontenAuswahl();
    const html = f['project-konten-auswahl'].innerHTML;
    assert.ok(html.includes('onchange="App.projektKontoAngekreuzt(this)"'));
    assert.ok(!/onchange="[^"]*2211/.test(html), 'Daten im Attribut - siehe xss-escaping.test.js');
});

test('das Formular hat die Ankreuzliste statt des alten Dropdowns', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    assert.ok(html.includes('id="project-konten-auswahl"'));
    assert.ok(html.includes('id="project-konto-suche"'));
    assert.ok(!html.includes('id="project-konto-auswahl"'),
        'das alte Auswahlfeld steht noch da und fuehrt ins Leere');
});

// ---------------------------------------------------------------------
// 2. Zuordnungen wieder loesen
// ---------------------------------------------------------------------

test('ohne verwaiste Buchungen wird nicht gefragt', async () => {
    const { App, sandbox } = ladeApp(felder());
    let gefragt = false;
    sandbox.confirm = () => { gefragt = true; return true; };

    await App.projektKontenAufraeumen('p1', 0);
    assert.equal(gefragt, false);
});

test('bei verwaisten Buchungen wird gefragt und bei Ja geloest', async () => {
    const { App, sandbox, meldungen } = ladeApp(felder());
    let frage = '';
    sandbox.confirm = (text) => { frage = text; return true; };
    let geloestFuer = null;
    sandbox.ApiClient = { projektKontenLoesen: async (id) => { geloestFuer = id; return { geloest: 3 }; } };
    sandbox.DataManager = { clearCache: async () => {} };

    await App.projektKontenAufraeumen('p1', 3);

    assert.ok(frage.includes('3 Buchungen'), 'die Frage nennt die Anzahl nicht');
    assert.ok(frage.includes('Von Hand zugeordnete Buchungen bleiben unberührt'),
        'die Frage sagt nicht, was unberuehrt bleibt');
    assert.equal(geloestFuer, 'p1');
    assert.equal(meldungen[0].art, 'success');
});

test('bei Nein bleibt alles, wie es ist', async () => {
    const { App, sandbox } = ladeApp(felder());
    sandbox.confirm = () => false;
    let gerufen = false;
    sandbox.ApiClient = { projektKontenLoesen: async () => { gerufen = true; return { geloest: 3 }; } };

    await App.projektKontenAufraeumen('p1', 3);
    assert.equal(gerufen, false, 'trotz Nein geloest');
});

test('die API loest nur, was eine Regel zugeordnet hat', () => {
    const quelle = fs.readFileSync(ROUTE_JS, 'utf8');
    const anfang = quelle.indexOf("router.post('/:id/konten-loesen'");
    assert.ok(anfang > -1, 'kein Weg, eine Zuordnung wieder zu loesen');
    const block = quelle.slice(anfang, anfang + 2000);

    assert.ok(block.includes("projekt_quelle = 'regel'"),
        'das UPDATE wuerde auch von Hand zugeordnete Buchungen loesen');
    assert.ok(block.includes('projekt_id = NULL'));
    assert.ok(block.includes('projekt_konto_trifft('),
        'ohne die Pruefung wuerde es auch passende Buchungen loesen');
});

test('es gibt einen Weg, die verwaisten zu zaehlen, ohne sie zu aendern', () => {
    const quelle = fs.readFileSync(ROUTE_JS, 'utf8');
    assert.ok(quelle.includes("router.get('/:id/konten-verwaist'"));
    const client = fs.readFileSync(CLIENT_JS, 'utf8');
    assert.ok(client.includes('projektKontenVerwaist'));
    assert.ok(client.includes('projektKontenLoesen'));
});

test('nach dem Speichern der Konten wird nachgefragt', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    assert.ok(quelle.includes('await ApiClient.projektKontenVerwaist(projektId)'),
        'eine entfernte Regel bleibt beim Speichern unbemerkt haengen');
    assert.ok(quelle.includes('this.projektKontenAufraeumen(projektId'));
});

// ---------------------------------------------------------------------
// 3. Nichts ueberschreiben
// ---------------------------------------------------------------------

test('die Zuordnung fasst nur Buchungen ohne Projekt an', () => {
    const quelle = fs.readFileSync(ROUTE_JS, 'utf8');
    const anfang = quelle.indexOf("router.post('/:id/konten-zuordnen'");
    const ende = quelle.indexOf("router.get('/:id/konten-verwaist'", anfang);
    const block = quelle.slice(anfang, ende);

    const update = block.indexOf('UPDATE datev_bookings');
    assert.ok(update > -1, 'kein UPDATE gefunden');
    const sql = block.slice(update, block.indexOf('RETURNING', update));

    assert.ok(sql.includes("COALESCE(b.projekt_id, '') = ''"),
        'die Regel wuerde bestehende Projektzuordnungen ueberschreiben');
    assert.ok(!/projekt_id\s*=\s*COALESCE\(p\.datev_id[\s\S]*WHERE[\s\S]*COALESCE\(b\.projekt_id, ''\)\s*<>/.test(sql),
        'das UPDATE darf keine belegten Zuordnungen treffen');
});

test('belegte Zuordnungen werden gezaehlt und gemeldet statt still uebergangen', () => {
    const quelle = fs.readFileSync(ROUTE_JS, 'utf8');
    assert.ok(quelle.includes('schonZugeordnet'),
        'wer sein Projekt nicht wiederfindet, bekommt keinen Hinweis warum');

    const app = fs.readFileSync(APP_JS, 'utf8');
    assert.ok(app.includes('gehören schon zu einem anderen Projekt und bleiben dort'));
});
