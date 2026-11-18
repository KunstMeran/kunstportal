// =====================================================================
// Einnahme: einmal eingetragene Geber danach auswaehlen
// =====================================================================
//
// Gewuenscht am 18.11.2026: "Beim Geber: wenn man einmal einen
// reinschreibt, kann man ihn danach im Dropdown auswaehlen".
//
// "Quelle / Geber" war ein reines Textfeld. Derselbe Geber stand
// dadurch in mehreren Schreibweisen in der Liste ("Gemeinde Meran",
// "Gem. Meran"), und wer nach Geber auswerten will, findet nicht alle.
//
// Jetzt haengt am Feld eine Vorschlagsliste (datalist) mit allen
// Gebern, die es schon gibt - aus allen Jahren. Das Feld bleibt ein
// Textfeld: ein neuer Geber wird einfach hingeschrieben und steht ab
// dem naechsten Oeffnen in der Liste.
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

function ladeApp(elemente = {}) {
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            getElementById: (id) => elemente[id] || null,
            // escapeHtml arbeitet ueber textContent/innerHTML eines Elements
            createElement: () => {
                const el = {};
                Object.defineProperty(el, 'innerHTML', {
                    get() {
                        return String(this._text === undefined ? '' : this._text)
                            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                    }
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
    return { App: sandbox.__App, sandbox };
}

const werte = (liste) => [...liste.innerHTML.matchAll(/<option value="([^"]*)"><\/option>/g)].map((m) => m[1]);

// ---------------------------------------------------------------------
// Die Liste der Geber
// ---------------------------------------------------------------------

test('jeder Geber einmal, alphabetisch', () => {
    const { App } = ladeApp();
    const liste = App.einnahmeGeberListe([
        { source: 'Stiftung Sparkasse' },
        { source: 'Gemeinde Meran' },
        { source: 'Stiftung Sparkasse' },
        { source: 'Autonome Provinz Bozen' }
    ]);
    assert.deepEqual([...liste], ['Autonome Provinz Bozen', 'Gemeinde Meran', 'Stiftung Sparkasse']);
});

test('Gross-/Kleinschreibung und Leerzeichen machen keinen zweiten Geber', () => {
    const { App } = ladeApp();
    const liste = App.einnahmeGeberListe([
        { source: 'Gemeinde Meran' },
        { source: '  gemeinde  meran ' },
        { source: 'GEMEINDE MERAN' }
    ]);
    // es bleibt die zuerst gefundene Schreibweise
    assert.deepEqual([...liste], ['Gemeinde Meran']);
});

test('Einnahmen ohne Geber ergeben keinen leeren Vorschlag', () => {
    const { App } = ladeApp();
    assert.deepEqual([...App.einnahmeGeberListe([{ source: '' }, { source: null }, {}, { source: '   ' }])], []);
    assert.deepEqual([...App.einnahmeGeberListe(null)], []);
});

test('Umlaute sortieren deutsch, nicht hinter z', () => {
    const { App } = ladeApp();
    const liste = App.einnahmeGeberListe([{ source: 'Zeller' }, { source: 'Österreichischer Kulturfonds' }, { source: 'Oberrauch' }]);
    assert.deepEqual([...liste], ['Oberrauch', 'Österreichischer Kulturfonds', 'Zeller']);
});

// ---------------------------------------------------------------------
// Die Vorschlagsliste im Formular
// ---------------------------------------------------------------------

test('die Vorschlaege kommen aus allen Jahren', async () => {
    const liste = { innerHTML: '' };
    const { App, sandbox } = ladeApp({ 'einnahme-quelle-liste': liste });
    let gefragtesJahr = 'nicht gefragt';
    sandbox.DataManager = {
        getFundingSources: async (jahr) => {
            gefragtesJahr = jahr;
            return [{ source: 'Gemeinde Meran', year: 2025 }, { source: 'Raiffeisenkasse', year: 2026 }];
        }
    };

    await App.befuelleEinnahmeGeberVorschlaege();

    assert.equal(gefragtesJahr, undefined, 'mit Jahr gefragt - Geber aus anderen Jahren fehlen dann');
    assert.deepEqual(werte(liste), ['Gemeinde Meran', 'Raiffeisenkasse']);
});

test('Anfuehrungszeichen im Namen brechen die Liste nicht auf', async () => {
    const liste = { innerHTML: '' };
    const { App, sandbox } = ladeApp({ 'einnahme-quelle-liste': liste });
    sandbox.DataManager = { getFundingSources: async () => [{ source: 'Verein "Freunde" <Meran>' }] };

    await App.befuelleEinnahmeGeberVorschlaege();

    assert.equal(liste.innerHTML,
        '<option value="Verein &quot;Freunde&quot; &lt;Meran&gt;"></option>');
});

test('sind die Einnahmen nicht ladbar, bleibt das Feld ein normales Textfeld', async () => {
    const liste = { innerHTML: '<option value="alt"></option>' };
    const { App, sandbox } = ladeApp({ 'einnahme-quelle-liste': liste });
    sandbox.DataManager = { getFundingSources: async () => { throw new Error('Server weg'); } };

    await App.befuelleEinnahmeGeberVorschlaege(); // darf nicht werfen
    assert.equal(liste.innerHTML, '');
});

// ---------------------------------------------------------------------
// Einbindung
// ---------------------------------------------------------------------

test('das Feld "Quelle / Geber" haengt an der Vorschlagsliste und bleibt ein Textfeld', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const start = html.indexOf('<div id="einnahme-form-modal"');
    const popup = html.slice(start, html.indexOf('<div id="', start + 30 + html.slice(start + 30).indexOf('</form>')));
    assert.match(popup, /<input type="text" id="einnahme-quelle"[^>]* list="einnahme-quelle-liste"/);
    assert.match(popup, /<datalist id="einnahme-quelle-liste"><\/datalist>/);
});

test('beide Wege ins Formular fuellen die Vorschlaege', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    for (const name of ['showNewEinnahmeForm', 'editEinnahme']) {
        const start = quelle.indexOf(`\n    ${name}: async function`);
        assert.notEqual(start, -1, `${name} nicht gefunden`);
        const rumpf = quelle.slice(start, quelle.indexOf('\n    },\n', start));
        assert.match(rumpf, /this\.befuelleEinnahmeGeberVorschlaege\(\)/, name);
    }
});
