// =====================================================================
// Die Finanzierung eines Projekts in der Projektansicht
// =====================================================================
//
// Gewuenscht am 27.10.2026: "man sollte eine einnahmeplanung mit einem
// projekt synchronisieren koennen praktisch wenn ich eine projekt
// nummer mit einer einnahmeplanung finanzier dann soll ich im projekt
// sehen wie viel geld vom geldgeber geplant ist".
//
// Die Verknuepfung gab es schon (funding_sources.project_id), aber nur
// als Tabelle weiter unten auf der Seite. Die Budget-Uebersicht zeigt
// jetzt, was geplant/zugesagt ist, was davon gebucht wurde und von
// welchem Geldgeber wie viel kommt.
//
// Zwei Zahlen, die nicht verwechselt werden duerfen:
//   geplant - Einnahmenplanung, also die Zusage
//   gebucht - DATEV-Buchungen des Projekts auf Ertragskonten, also
//             tatsaechlich eingegangenes Geld
//
// Abgelehnte Einnahmen sind kein Geld und zaehlen nirgends mit.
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

function anzeige() {
    return { style: {}, innerHTML: '', textContent: '' };
}

function felder() {
    return {
        'fp-finanzierung': anzeige(),
        'fp-finanzierung-geplant': anzeige(),
        'fp-finanzierung-gebucht': anzeige(),
        'fp-finanzierung-deckung': anzeige(),
        'fp-finanzierung-geldgeber': anzeige()
    };
}

function ladeApp(elemente) {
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
    // Zahl statt formatiertem Text - sonst prueft der Test die
    // Tausenderpunkte statt die Rechnung.
    App.formatCurrency = (betrag) => String(Math.round(betrag));
    return App;
}

const EINNAHMEN = [
    { id: 'e1', code: '2026-01', name: 'Förderung Einrichtung', source: 'Aut.Prov.Bozen', amount: 36100, status: 'zugesagt' },
    { id: 'e2', code: '2026-02', name: 'Jahresbeitrag', source: 'Gemeinde Meran', amount: 10000, status: 'beantragt' },
    { id: 'e3', code: '2026-03', name: 'Zweite Rate', source: 'Aut.Prov.Bozen', amount: 4000, status: 'offen' },
    { id: 'e4', code: '2026-04', name: 'Abgelehnter Antrag', source: 'Stiftung', amount: 99000, status: 'abgelehnt' }
];

const GEBUCHT = [
    { id: 1, kontoNr: '600151051', betrag: 36100, datum: '2026-03-04' }
];

test('geplant ist die Summe der Einnahmenplanung ohne Abgelehnte', () => {
    const f = felder();
    const App = ladeApp(f);
    App.renderProjektFinanzierung(EINNAHMEN, GEBUCHT, { budget: 80000, istTotal: 50000 });

    assert.equal(f['fp-finanzierung-geplant'].textContent, '50100',
        '36100 + 10000 + 4000, ohne die abgelehnten 99000');
});

test('gebucht ist das, was in DATEV auf einem Ertragskonto liegt', () => {
    const f = felder();
    const App = ladeApp(f);
    App.renderProjektFinanzierung(EINNAHMEN, GEBUCHT, { budget: 80000, istTotal: 50000 });

    assert.equal(f['fp-finanzierung-gebucht'].textContent, '36100');
});

test('die Deckung rechnet gegen die IST-Kosten', () => {
    const f = felder();
    const App = ladeApp(f);
    App.renderProjektFinanzierung(EINNAHMEN, GEBUCHT, { budget: 80000, istTotal: 50100 });

    assert.equal(f['fp-finanzierung-deckung'].textContent, '100 %');
});

test('ohne Kosten gibt es keine Deckungsquote statt einer Division durch Null', () => {
    const f = felder();
    const App = ladeApp(f);
    App.renderProjektFinanzierung(EINNAHMEN, GEBUCHT, { budget: 80000, istTotal: 0 });

    assert.equal(f['fp-finanzierung-deckung'].textContent, '-');
});

test('die Aufschluesselung zeigt, wie viel von welchem Geldgeber kommt', () => {
    const f = felder();
    const App = ladeApp(f);
    App.renderProjektFinanzierung(EINNAHMEN, GEBUCHT, { budget: 80000, istTotal: 50000 });

    const html = f['fp-finanzierung-geldgeber'].innerHTML;
    assert.ok(html.includes('Aut.Prov.Bozen'), 'Geldgeber fehlt');
    assert.ok(html.includes('40100'), 'die beiden Posten desselben Geldgebers sind nicht summiert');
    assert.ok(html.includes('Gemeinde Meran'));
    assert.ok(!html.includes('Stiftung'), 'der abgelehnte Antrag steht in der Aufstellung');
});

test('ohne Quelle faellt die Aufschluesselung auf den Namen zurueck', () => {
    const f = felder();
    const App = ladeApp(f);
    App.renderProjektFinanzierung(
        [{ id: 'x', name: 'Spende Privat', source: '', amount: 500, status: 'zugesagt' }],
        [], { istTotal: 1000 });

    assert.ok(f['fp-finanzierung-geldgeber'].innerHTML.includes('Spende Privat'));
});

test('ohne Einnahmen bleibt der Block verborgen', () => {
    const f = felder();
    const App = ladeApp(f);
    App.renderProjektFinanzierung([], [], { budget: 80000, istTotal: 50000 });

    assert.equal(f['fp-finanzierung'].style.display, 'none');
});

test('gebuchte Einnahmen allein zeigen den Block trotzdem', () => {
    const f = felder();
    const App = ladeApp(f);
    App.renderProjektFinanzierung([], GEBUCHT, { istTotal: 1000 });

    assert.equal(f['fp-finanzierung'].style.display, '');
    assert.equal(f['fp-finanzierung-gebucht'].textContent, '36100');
});

test('der Name des Geldgebers wird escaped', () => {
    const f = felder();
    const App = ladeApp(f);
    App.renderProjektFinanzierung(
        [{ id: 'x', name: '', source: '<img src=x onerror=alert(1)>', amount: 1, status: 'offen' }],
        [], { istTotal: 10 });

    assert.ok(!f['fp-finanzierung-geldgeber'].innerHTML.includes('<img'),
        'der Geldgeber landet ungefiltert im HTML');
});

test('die Projektseite reicht ihre Kennzahlen an die Einnahmen-Ansicht weiter', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    assert.ok(quelle.includes('this.ladeProjektEinnahmen(projectId, erloesBuchungen, { budget, istTotal })'),
        'ohne die Kennzahlen kann der Block keine Deckung rechnen');
});

test('die Budget-Uebersicht hat die Felder dafuer', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    for (const id of ['fp-finanzierung', 'fp-finanzierung-geplant',
                      'fp-finanzierung-gebucht', 'fp-finanzierung-deckung',
                      'fp-finanzierung-geldgeber']) {
        assert.ok(html.includes(`id="${id}"`), `${id} fehlt im Formular`);
    }
});

test('eine Einnahme laesst sich vom Projekt aus zuordnen', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    assert.ok(html.includes('App.einnahmeFuerProjektAnlegen()'),
        'kein Weg von der Projektseite in die Einnahmenplanung');

    const quelle = fs.readFileSync(APP_JS, 'utf8');
    assert.ok(quelle.includes('einnahmeFuerProjektAnlegen: async function'));
    assert.ok(quelle.includes('this.einnahmeZurueckZumProjekt = projectId'),
        'nach dem Speichern muesste die Projektseite neu geladen werden');
});

test('nach dem Speichern geht es dorthin zurueck, wo es geoeffnet wurde', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    assert.ok(quelle.includes('await this.loadProjectDetails(zurueck)'),
        'vom Projekt aus gespeichert, landet man in der Einnahmenplanung');
    assert.ok(quelle.includes("App.editEinnahme('${e.id}', true)"),
        'Bearbeiten aus der Projekttabelle merkt sich das Projekt nicht');
});
