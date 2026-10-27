// =====================================================================
// Kontenbereiche beim internen Projekt
// =====================================================================
//
// Gewuenscht am 27.10.2026: "hier sollte man eigentlich beim projekt
// intern eine range auswaehlen koennen konto von bis oder das konto
// das das und das also vielleicht mit flags?".
//
// Eine Zeile in project_konten ist jetzt entweder ein Muster ("2211",
// "22%") oder ein Bereich (von-bis); mischen geht. Verglichen wird
// ueber den Praefix, nicht numerisch - Kontonummern sind Text und
// unterschiedlich lang (600151051 neben 6800). Dieselbe Regel in der
// Datenbank (projekt_konto_trifft), in der API und im Browser; laufen
// die auseinander, zeigt die Oberflaeche etwas anderes an, als
// zugeordnet wird.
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
const MIGRATION = path.join(WURZEL, 'database', 'migrations',
    '20261027d_projekt-konten-bereich.sql');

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
    return { App, meldungen };
}

/** kontenAusBody aus der Route holen - sie wird nicht exportiert. */
function ladeKontenAusBody() {
    const quelle = fs.readFileSync(ROUTE_JS, 'utf8');
    const anfang = quelle.indexOf('function kontenAusBody(body) {');
    assert.ok(anfang > -1, 'kontenAusBody nicht gefunden');
    const ende = quelle.indexOf('\n}\n', anfang);
    const sandbox = { console: { log() {}, warn() {}, error() {} } };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext('const KONTO_MAX = '
        + (quelle.match(/const KONTO_MAX = (\d+);/) || [, '50'])[1] + ';\n'
        + quelle.slice(anfang, ende + 2)
        + '\n;globalThis.__f = kontenAusBody;', sandbox);
    return sandbox.__f;
}

function felder() {
    return {
        'project-konten-liste': { style: {}, innerHTML: '' },
        'project-konto-von': { value: '' },
        'project-konto-bis': { value: '' },
        'project-konto-auswahl': { value: '' },
        'project-konto-eingabe': { value: '' }
    };
}

// ---------------------------------------------------------------------
// API
// ---------------------------------------------------------------------

test('ein Bereich wird als von-bis uebernommen', () => {
    const kontenAusBody = ladeKontenAusBody();
    const konten = kontenAusBody({ konten: [{ von: '600000', bis: '679999' }] });
    assert.equal(JSON.stringify(konten),
        JSON.stringify([{ muster: null, von: '600000', bis: '679999' }]));
});

test('Muster und Bereiche lassen sich mischen', () => {
    const kontenAusBody = ladeKontenAusBody();
    const konten = kontenAusBody({ konten: ['2211', { von: '600000', bis: '679999' }, '22%'] });
    assert.equal(konten.length, 3);
    assert.equal(konten.filter(k => k.muster !== null).length, 2);
    assert.equal(konten.filter(k => k.von !== null).length, 1);
});

test('ein halber Bereich wird abgewiesen', () => {
    const kontenAusBody = ladeKontenAusBody();
    assert.throws(() => kontenAusBody({ konten: [{ von: '600000' }] }), /beide Grenzen/);
    assert.throws(() => kontenAusBody({ konten: [{ bis: '679999' }] }), /beide Grenzen/);
});

test('ein verkehrt herum eingegebener Bereich wird abgewiesen', () => {
    const kontenAusBody = ladeKontenAusBody();
    assert.throws(() => kontenAusBody({ konten: [{ von: '679999', bis: '600000' }] }),
        /verkehrt herum/);
});

test('derselbe Bereich zweimal wird einmal gespeichert', () => {
    const kontenAusBody = ladeKontenAusBody();
    const konten = kontenAusBody({ konten: [
        { von: '600000', bis: '679999' },
        { von: '600000', bis: '679999' }
    ] });
    assert.equal(konten.length, 1);
});

test('"%" allein bleibt verboten', () => {
    const kontenAusBody = ladeKontenAusBody();
    assert.throws(() => kontenAusBody({ konten: ['%'] }), /alle Buchungen/);
});

test('die Zuordnung fragt die Datenbankfunktion, nicht ein eigenes LIKE', () => {
    const quelle = fs.readFileSync(ROUTE_JS, 'utf8');
    assert.ok(!quelle.includes('konto_nr LIKE k.konto_pattern'),
        'eine Abfrage vergleicht noch von Hand und sieht keine Bereiche');
    const treffer = quelle.match(/projekt_konto_trifft\(/g) || [];
    assert.ok(treffer.length >= 2,
        'beide Abfragen (zaehlen und zuordnen) muessen dieselbe Pruefung benutzen');
});

// ---------------------------------------------------------------------
// Migration
// ---------------------------------------------------------------------

test('die Migration ist wiederholbar und schuetzt die Form', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS konto_von'));
    assert.ok(sql.includes('ALTER COLUMN konto_pattern DROP NOT NULL'));
    assert.ok(sql.includes('project_konten_form'), 'kein CHECK auf Muster ODER Bereich');
    assert.ok(sql.includes('CREATE UNIQUE INDEX IF NOT EXISTS idx_project_konten_bereich'));
    assert.ok(!/^\s*(BEGIN|COMMIT);/m.test(sql),
        'die Migration bringt eine eigene Transaktion mit - der Runner umschliesst sie schon');
});

test('der Praefixvergleich steht in der Datenbankfunktion', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    assert.ok(sql.includes('left(konto, length(von)) >= von'),
        'der Vergleich laeuft nicht ueber den Praefix');
    assert.ok(!/konto::numeric|to_number/.test(sql),
        'numerisch verglichen waere 6800 kleiner als 600151051');
});

// ---------------------------------------------------------------------
// Oberflaeche
// ---------------------------------------------------------------------

test('ein Bereich landet in der Liste', () => {
    const f = felder();
    const { App } = ladeApp(f);
    App.projektKonten = [];
    f['project-konto-von'].value = '600000';
    f['project-konto-bis'].value = '679999';

    App.projektKontoBereichHinzufuegen();

    assert.equal(App.projektKonten.length, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(App.projektKonten[0])),
        { muster: null, von: '600000', bis: '679999' });
    assert.equal(f['project-konto-von'].value, '', 'Feld nicht geleert');
});

test('ein halber Bereich wird in der Oberflaeche abgefangen', () => {
    const f = felder();
    const { App, meldungen } = ladeApp(f);
    App.projektKonten = [];
    f['project-konto-von'].value = '600000';

    App.projektKontoBereichHinzufuegen();

    assert.equal(App.projektKonten.length, 0);
    assert.equal(meldungen[0].art, 'warning');
});

test('ein verkehrt herum eingegebener Bereich wird in der Oberflaeche abgefangen', () => {
    const f = felder();
    const { App, meldungen } = ladeApp(f);
    App.projektKonten = [];
    f['project-konto-von'].value = '679999';
    f['project-konto-bis'].value = '600000';

    App.projektKontoBereichHinzufuegen();

    assert.equal(App.projektKonten.length, 0);
    assert.equal(meldungen[0].art, 'error');
});

test('derselbe Bereich wird nicht zweimal aufgenommen', () => {
    const f = felder();
    const { App, meldungen } = ladeApp(f);
    App.projektKonten = [{ muster: null, von: '600000', bis: '679999' }];
    f['project-konto-von'].value = '600000';
    f['project-konto-bis'].value = '679999';

    App.projektKontoBereichHinzufuegen();

    assert.equal(App.projektKonten.length, 1);
    assert.equal(meldungen[0].art, 'warning');
});

test('die Liste zeigt Muster und Bereiche', () => {
    const f = felder();
    const { App } = ladeApp(f);
    App.projektKontenNamen = { '2211': 'Miete' };
    App.projektKonten = [
        { muster: '2211', von: null, bis: null },
        { muster: null, von: '600000', bis: '679999' }
    ];

    App.renderProjektKonten();
    const html = f['project-konten-liste'].innerHTML;

    assert.ok(html.includes('2211'), 'Muster fehlt');
    assert.ok(html.includes('Miete'), 'Kontobezeichnung fehlt');
    assert.ok(html.includes('600000'), 'Bereich fehlt');
    assert.ok(html.includes('679999'));
    assert.ok(html.includes('Bereich'), 'ein Bereich ist nicht als solcher erkennbar');
});

test('eine alte Kontenliste aus blossen Zeichenketten wird noch verstanden', () => {
    const f = felder();
    const { App } = ladeApp(f);
    App.projektKontenNamen = {};
    App.projektKonten = ['2211', '22%'];

    App.renderProjektKonten();
    const html = f['project-konten-liste'].innerHTML;

    assert.ok(html.includes('2211'));
    assert.ok(html.includes('22%'));
    assert.equal(App.kontenEintragText('2211'), '2211');
});

test('das Formular hat Felder fuer von und bis', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    assert.ok(html.includes('id="project-konto-von"'));
    assert.ok(html.includes('id="project-konto-bis"'));
    assert.ok(html.includes('App.projektKontoBereichHinzufuegen()'));
});

test('App und API sind sich ueber die Reihenfolge der Grenzen einig', () => {
    const { App } = ladeApp(felder());
    const kontenAusBody = ladeKontenAusBody();

    for (const [von, bis] of [['600000', '679999'], ['600', '679'], ['68', '6799'], ['2', '2']]) {
        let apiNimmt = true;
        try { kontenAusBody({ konten: [{ von, bis }] }); } catch (e) { apiNimmt = false; }

        const f = felder();
        const paar = ladeApp(f);
        paar.App.projektKonten = [];
        f['project-konto-von'].value = von;
        f['project-konto-bis'].value = bis;
        paar.App.projektKontoBereichHinzufuegen();
        const browserNimmt = paar.App.projektKonten.length === 1;

        assert.equal(browserNimmt, apiNimmt,
            `uneinig bei ${von}-${bis}: Browser ${browserNimmt}, API ${apiNimmt}`);
    }
    assert.ok(App);
});
