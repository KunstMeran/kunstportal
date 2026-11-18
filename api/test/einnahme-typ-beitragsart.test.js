// =====================================================================
// Einnahmenplanung: Typ, Beitragsart und Status
// =====================================================================
//
// Gewuenscht am 18.11.2026:
//
//   "Dropdown bei Name/Bezeichnung: Sponsoring, Spende, Oeffentlicher
//    Beitrag, Crowdfunding, Anderes und dann nochmal Bezeichnung. Das
//    kann vom Typ-Filter uebernommen werden ... die Zuschuss Provinz,
//    Gemeinde usw. braucht's nicht, da soll wirklich Oeffentlicher
//    Beitrag genommen werden."
//   "Auch den Status kann man nicht eingeben."
//   "Man sollte auch auswaehlen: Publikation, Investition oder
//    Ordentlicher Beitrag."
//
// Was vorher war:
//   - Der Typ-Filter filterte auf ein Feld, das es in der Tabelle nicht
//     gab, mit Werten, die man nirgends eingeben konnte. Er fand nie
//     etwas.
//   - Der Status-Filter bot Bestaetigt / Erwartet / Unsicher / Abgesagt
//     an, das Formular speichert Offen / Beantragt / Zugesagt /
//     Eingegangen / Abgelehnt. Auch er fand nie etwas.
//
// Festgelegt auf Rueckfrage am 18.11.2026:
//   - "Bezeichnung" gibt es nur beim Typ "Anderes".
//   - Die Beitragsart ist bei allen Typen waehlbar und freiwillig.
//   - Beim Status gelten ueberall die Werte aus dem Formular.
//
// Laeuft ohne Datenbank: der Pool ist ein Stub.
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
const APP_HTML = fs.readFileSync(path.join(WURZEL, 'public', 'app.html'), 'utf8');
const ROUTE = path.join(__dirname, '..', 'routes', 'funding-sources.js');
const MIGRATION = fs.readFileSync(path.join(WURZEL, 'database', 'migrations',
    '20261118_einnahme-typ-beitragsart.sql'), 'utf8');
// Nur die Anweisungen - die Kommentare beschreiben, was NICHT geschieht
const MIGRATION_SQL = MIGRATION.split('\n').filter((z) => !z.trim().startsWith('--')).join('\n');

const TYPEN = ['sponsoring', 'spende', 'oeffentlicher_beitrag', 'crowdfunding', 'anderes'];
const BEITRAGSARTEN = ['publikation', 'investition', 'ordentlich'];
const STATUS = ['offen', 'beantragt', 'zugesagt', 'eingegangen', 'abgelehnt'];

// ---------------------------------------------------------------------
// Hilfen: Seite
// ---------------------------------------------------------------------

/** Werte der Optionen einer Auswahl, in der Reihenfolge der Seite. */
function optionen(id) {
    const start = APP_HTML.indexOf(`<select id="${id}"`);
    assert.notEqual(start, -1, `Auswahl ${id} nicht gefunden`);
    const block = APP_HTML.slice(start, APP_HTML.indexOf('</select>', start));
    return [...block.matchAll(/<option value="([^"]*)"(?: data-i18n="([^"]+)")?>([^<]*)</g)]
        .map((m) => ({ wert: m[1], i18n: m[2], text: m[3] }));
}
const werte = (id) => optionen(id).map((o) => o.wert);

/**
 * Die Werte einer Liste aus app.js. Array.from, weil ein Array aus der
 * Sandbox einen anderen Prototyp hat und deepEqual das unterscheidet.
 */
const werteAus = (liste) => Array.from(liste, (eintrag) => eintrag.wert);

function abschnitt(anfang, naechstes) {
    const start = APP_HTML.indexOf(anfang);
    assert.notEqual(start, -1, `${anfang} nicht gefunden`);
    const nachTag = APP_HTML.indexOf('>', start) + 1;
    return APP_HTML.slice(start, APP_HTML.indexOf(naechstes, nachTag));
}
const ANSICHT = abschnitt('<div id="view-einnahmen"', 'class="view-content');
const POPUP = abschnitt('<div id="einnahme-form-modal"', 'class="modal-overlay"');

function ladeSprache(sprache) {
    const sandbox = {};
    vm.createContext(sandbox);
    vm.runInContext(
        fs.readFileSync(path.join(WURZEL, 'public', 'js', 'translations', `${sprache}.js`), 'utf8')
            + `\n;globalThis.__t = translations_${sprache};`, sandbox);
    return sandbox.__t;
}
const TEXTE = { de: ladeSprache('de'), it: ladeSprache('it'), en: ladeSprache('en') };
const text = (sprache, schluessel) => schluessel.split('.')
    .reduce((wert, teil) => (wert && typeof wert === 'object' ? wert[teil] : undefined), TEXTE[sprache]);

// ---------------------------------------------------------------------
// Hilfen: app.js und data-adapter.js in einer Sandbox
// ---------------------------------------------------------------------

/** Stellvertreter fuer ein Element; unbekannte Ids entstehen bei Bedarf. */
function element(start = {}) {
    const el = {
        value: '', checked: false, required: false, style: {}, dataset: {}, files: [],
        kinder: [],
        classList: { add() {}, remove() {}, toggle() {} },
        focus() { this.fokussiert = true; },
        appendChild(kind) { this.kinder.push(kind); },
        querySelector: () => null,
        ...start
    };
    let html = '';
    let roh;
    Object.defineProperty(el, 'innerHTML', {
        // escapeHtml schreibt textContent und liest innerHTML
        get: () => (roh === undefined ? html
            : String(roh).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')),
        set: (wert) => { html = String(wert); roh = undefined; }
    });
    Object.defineProperty(el, 'textContent', {
        get: () => (roh === undefined ? '' : roh),
        set: (wert) => { roh = String(wert); }
    });
    return el;
}

function baueSandbox(elemente) {
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            querySelector: () => element(),
            getElementById: (id) => elemente[id] || (elemente[id] = element()),
            createElement: () => element()
        },
        window: { addEventListener() {}, removeEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { language: 'de' },
        CSS: { escape: (s) => s }
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    return sandbox;
}

function ladeApp(elemente = {}) {
    const sandbox = baueSandbox(elemente);
    vm.runInContext(fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;',
        sandbox, { filename: 'app.js' });
    const App = sandbox.__App;
    const meldungen = [];
    App.showToast = (art, titel, hinweis) => meldungen.push({ art, titel, hinweis });
    App.hideModal = () => {};
    App.showModal = () => {};
    App.loadEinnahmen = async () => {};
    App.allEinnahmen = [];
    return { App, sandbox, elemente, meldungen };
}

function ladeAdapter() {
    const sandbox = baueSandbox({});
    vm.runInContext(fs.readFileSync(ADAPTER_JS, 'utf8') + '\n;globalThis.__A = SupabaseDataAdapter;',
        sandbox, { filename: 'data-adapter.js' });
    return { Adapter: sandbox.__A, sandbox };
}

/** Ausgefuelltes Formular. */
function formular(inhalt = {}) {
    return {
        'einnahme-id': element({ value: inhalt.id || '' }),
        'einnahme-code': element({ value: inhalt.code || '2026-07' }),
        'einnahme-typ': element({ value: inhalt.typ === undefined ? 'sponsoring' : inhalt.typ }),
        'einnahme-name': element({ value: inhalt.bezeichnung || '' }),
        'einnahme-name-gruppe': element(),
        'einnahme-quelle': element({ value: inhalt.geber || '' }),
        'einnahme-beitragsart': element({ value: inhalt.beitragsart || '' }),
        'einnahme-jahr': element({ value: '2026' }),
        'einnahme-betrag': element({ value: '5000' }),
        'einnahme-status': element({ value: 'offen' }),
        'einnahme-notizen': element(),
        'einnahme-projekt': element(),
        'einnahme-abgabestelle': element(),
        'einnahme-dokument': element()
    };
}

// =====================================================================
// 1. Eine Liste, vier Stellen
// =====================================================================

test('Typen: Migration, API, app.js, Formular und Filter nennen dieselben, in derselben Reihenfolge', () => {
    const router = require('../routes/funding-sources');
    const { App } = ladeApp();

    assert.deepEqual(router.EINNAHME_TYPEN, TYPEN, 'API');
    assert.deepEqual(werteAus(App.EINNAHME_TYPEN), TYPEN, 'app.js');
    assert.deepEqual(werte('einnahme-typ'), ['', ...TYPEN], 'Formular');
    assert.deepEqual(werte('einnahmen-filter-typ'), ['', ...TYPEN], 'Filter');

    const check = MIGRATION_SQL.match(/CHECK \(typ IN \(([^)]+)\)\)/);
    assert.ok(check, 'CHECK fuer typ fehlt');
    assert.deepEqual(check[1].split(',').map((s) => s.trim().replace(/'/g, '')), TYPEN, 'Migration');
});

test('die alten Filterwerte sind weg - Oeffentlicher Beitrag statt Zuschuss Provinz/Gemeinde/...', () => {
    const imFilter = werte('einnahmen-filter-typ');
    for (const alt of ['zuschuss_provinz', 'zuschuss_gemeinde', 'zuschuss_region', 'zuschuss_stiftung',
        'mitgliedsbeitrag', 'erloese', 'sonstige']) {
        assert.ok(!imFilter.includes(alt), `${alt} steht noch im Filter`);
    }
    assert.ok(imFilter.includes('oeffentlicher_beitrag'));
});

test('Beitragsarten: Migration, API, app.js und Formular stimmen ueberein', () => {
    const router = require('../routes/funding-sources');
    const { App } = ladeApp();

    assert.deepEqual(router.EINNAHME_BEITRAGSARTEN, BEITRAGSARTEN, 'API');
    assert.deepEqual(werteAus(App.EINNAHME_BEITRAGSARTEN), BEITRAGSARTEN, 'app.js');
    assert.deepEqual(werte('einnahme-beitragsart'), ['', ...BEITRAGSARTEN], 'Formular');

    const check = MIGRATION_SQL.match(/beitragsart IS NULL OR beitragsart IN \(([^)]+)\)/);
    assert.ok(check, 'CHECK fuer beitragsart fehlt oder verbietet NULL');
    assert.deepEqual(check[1].split(',').map((s) => s.trim().replace(/'/g, '')), BEITRAGSARTEN, 'Migration');
});

test('Status: Formular, Filter und Liste verwenden dieselben Werte', () => {
    const { App } = ladeApp();
    assert.deepEqual(werte('einnahme-status'), STATUS, 'Formular');
    assert.deepEqual(werte('einnahmen-filter-status'), ['', ...STATUS], 'Filter');
    assert.deepEqual(werteAus(App.EINNAHME_STATUS), STATUS, 'app.js');
    // und dieselben Texte: wer "Zugesagt" eingibt, filtert nach "Zugesagt"
    assert.deepEqual(optionen('einnahmen-filter-status').slice(1).map((o) => o.i18n),
        optionen('einnahme-status').map((o) => o.i18n));
});

test('die Texte in app.js sind die deutschen Texte der Sprachdatei', () => {
    const { App } = ladeApp();
    for (const liste of [App.EINNAHME_TYPEN, App.EINNAHME_BEITRAGSARTEN, App.EINNAHME_STATUS]) {
        for (const eintrag of liste) {
            assert.equal(text('de', eintrag.i18n), eintrag.text, eintrag.i18n);
        }
    }
});

// =====================================================================
// 2. Migration
// =====================================================================

test('Migration: beide Spalten, wiederholbar, vom Runner eingefasst', () => {
    assert.match(MIGRATION_SQL, /ADD COLUMN IF NOT EXISTS typ text NOT NULL DEFAULT 'anderes'/);
    assert.match(MIGRATION_SQL, /ADD COLUMN IF NOT EXISTS beitragsart text;/);
    for (const name of ['funding_sources_typ_check', 'funding_sources_beitragsart_check']) {
        const weg = MIGRATION_SQL.indexOf(`DROP CONSTRAINT IF EXISTS ${name}`);
        const neu = MIGRATION_SQL.indexOf(`ADD CONSTRAINT ${name}`);
        assert.ok(weg !== -1 && neu > weg, `${name}: ein zweiter Lauf braeche bei ADD CONSTRAINT ab`);
    }
    assert.doesNotMatch(MIGRATION_SQL, /^\s*(BEGIN|COMMIT);\s*$/m,
        'neue Migrationen bringen kein eigenes BEGIN/COMMIT mit');
    assert.match(MIGRATION_SQL, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE funding_sources TO kunstmeran_app/);
});

test('Migration: bestehende Einnahmen werden nicht umbenannt und nicht geraten', () => {
    // Sie bekommen ueber den Default den Typ "anderes" - ihr Name ist
    // dann die Bezeichnung und bleibt, wie er ist.
    assert.doesNotMatch(MIGRATION_SQL, /UPDATE\s+funding_sources/i);
    assert.doesNotMatch(MIGRATION_SQL, /ILIKE|LIKE '%/i, 'der Typ wird aus dem Namen geraten');
});

// =====================================================================
// 3. API
// =====================================================================

function ladeFelderFunktion() {
    const quelle = fs.readFileSync(ROUTE, 'utf8');
    const start = quelle.indexOf('const FS_FELDER');
    const ende = quelle.indexOf('// POST create funding source');
    // eslint-disable-next-line no-new-func
    return new Function(`${quelle.slice(start, ende)} return { fsFelderAusBody, fsWertFehler };`)();
}

test('API: Typ und Beitragsart werden uebernommen', () => {
    const { fsFelderAusBody } = ladeFelderFunktion();
    const daten = fsFelderAusBody({ typ: 'spende', beitragsart: 'investition' });
    assert.deepEqual({ ...daten }, { typ: 'spende', beitragsart: 'investition' });
});

test('API: leere Beitragsart heisst "keine Angabe", leerer Typ heisst "nicht mitgeschickt"', () => {
    const { fsFelderAusBody } = ladeFelderFunktion();
    assert.equal(fsFelderAusBody({ beitragsart: '' }).beitragsart, null);
    // typ ist NOT NULL - '' oder null duerfen nicht in die Spalte
    assert.ok(!('typ' in fsFelderAusBody({ typ: '' })));
    assert.ok(!('typ' in fsFelderAusBody({ typ: null })));
});

test('API: ein Teil-Update fasst Typ und Beitragsart nicht an', () => {
    const { fsFelderAusBody } = ladeFelderFunktion();
    assert.deepEqual(Object.keys(fsFelderAusBody({ status: 'zugesagt' })), ['status']);
});

test('API: unbekannte Werte werden erkannt, bekannte nicht', () => {
    const { fsWertFehler } = ladeFelderFunktion();
    assert.equal(fsWertFehler({ typ: 'sponsoring', beitragsart: 'ordentlich' }), null);
    assert.equal(fsWertFehler({ typ: 'anderes', beitragsart: null }), null);
    assert.equal(fsWertFehler({ name: 'ohne beides' }), null);
    assert.match(fsWertFehler({ typ: 'zuschuss_provinz' }), /Typ/);
    assert.match(fsWertFehler({ beitragsart: 'ausserordentlich' }), /Beitragsart/);
});

/** Ruft den letzten Handler einer Route mit einem Pool-Stub auf. */
async function ruf(methode, pfad, { body = {}, params = {}, fehler = null } = {}) {
    const router = require('../routes/funding-sources');
    const layer = router.stack.find((l) => l.route && l.route.path === pfad && l.route.methods[methode]);
    assert.ok(layer, `${methode.toUpperCase()} ${pfad} fehlt`);
    const handler = layer.route.stack[layer.route.stack.length - 1].handle;

    const abfragen = [];
    const spalten = ['id', 'code', 'name', 'source', 'amount', 'year', 'fiscal_year', 'is_abgabestelle',
        'status', 'notes', 'document_path', 'project_id', 'typ', 'beitragsart',
        'created_by', 'updated_by', 'created_at', 'updated_at'];
    const pool = {
        query: async (sql, werte) => {
            if (/information_schema\.columns/.test(sql)) {
                return { rows: spalten.map((s) => ({ column_name: s, is_generated: 'NEVER' })) };
            }
            abfragen.push({ sql, werte });
            if (fehler) throw fehler;
            return { rows: [{ id: 'fs-1' }] };
        }
    };
    const res = {
        statusCode: 200, body: null,
        status(code) { this.statusCode = code; return this; },
        json(inhalt) { this.body = inhalt; return this; }
    };
    await handler({ app: { locals: { pool } }, user: { id: 'u-1' }, params, body }, res);
    return { res, abfragen };
}

test('API: POST schreibt Typ und Beitragsart', async () => {
    const { res, abfragen } = await ruf('post', '/', {
        body: { code: '2026-07', name: 'Sponsoring – Raiffeisen', year: 2026, typ: 'sponsoring', beitragsart: 'publikation' }
    });
    assert.equal(res.statusCode, 201);
    assert.equal(abfragen.length, 1);
    assert.match(abfragen[0].sql, /"typ"/);
    assert.match(abfragen[0].sql, /"beitragsart"/);
    assert.ok(abfragen[0].werte.includes('sponsoring'));
    assert.ok(abfragen[0].werte.includes('publikation'));
});

test('API: POST ohne Typ ueberlaesst ihn dem Default der Spalte', async () => {
    const { res, abfragen } = await ruf('post', '/', { body: { code: '2026-08', name: 'Alt', year: 2026 } });
    assert.equal(res.statusCode, 201);
    assert.doesNotMatch(abfragen[0].sql, /"typ"/);
});

test('API: ein unbekannter Typ ist ein 400 und erreicht die Datenbank nicht', async () => {
    for (const methode of [['post', '/', {}], ['put', '/:id', { id: 'fs-1' }]]) {
        const { res, abfragen } = await ruf(methode[0], methode[1], {
            params: methode[2], body: { name: 'x', typ: 'zuschuss_provinz' }
        });
        assert.equal(res.statusCode, 400, methode[0]);
        assert.match(res.body.error, /Typ/);
        assert.equal(abfragen.length, 0, `${methode[0]}: es wurde trotzdem geschrieben`);
    }
});

test('API: eine unbekannte Beitragsart ist ein 400', async () => {
    const { res, abfragen } = await ruf('put', '/:id', { params: { id: 'fs-1' }, body: { beitragsart: 'sonstiges' } });
    assert.equal(res.statusCode, 400);
    assert.equal(abfragen.length, 0);
});

test('API: PUT mit leerer Beitragsart setzt sie zurueck', async () => {
    const { res, abfragen } = await ruf('put', '/:id', { params: { id: 'fs-1' }, body: { beitragsart: '' } });
    assert.equal(res.statusCode, 200);
    assert.match(abfragen[0].sql, /"beitragsart" = \$1/);
    assert.equal(abfragen[0].werte[0], null);
});

test('API: greift doch einmal der CHECK der Tabelle, ist das ein 400 und kein 500', async () => {
    const { res } = await ruf('post', '/', {
        body: { code: '2026-09', name: 'x', typ: 'spende' },
        fehler: Object.assign(new Error('violates check constraint'), { code: '23514' })
    });
    assert.equal(res.statusCode, 400);
});

// =====================================================================
// 4. Adapter zwischen Oberflaeche und API
// =====================================================================

test('Adapter: typ kommt als type an; ohne Typ gilt "anderes"', async () => {
    const { Adapter, sandbox } = ladeAdapter();
    sandbox.ApiClient = {
        getFundingSources: async () => [
            { id: 'a', code: '2026-01', name: 'Spende – Huber', amount: '100', typ: 'spende', beitragsart: 'investition' },
            { id: 'b', code: '2026-02', name: 'Alte Einnahme', amount: '50' } // alte API / vor der Migration
        ]
    };
    const liste = await Adapter.getFundingSources(2026);
    assert.equal(liste[0].type, 'spende');
    assert.equal(liste[0].beitragsart, 'investition');
    assert.equal(liste[1].type, 'anderes', 'ohne Typ ist der Name die Bezeichnung, wie bisher');
    assert.equal(liste[1].beitragsart, '');
});

test('Adapter: beim Anlegen und Aendern gehen typ und beitragsart an die API', async () => {
    const { Adapter, sandbox } = ladeAdapter();
    const gesendet = {};
    sandbox.ApiClient = {
        createFundingSource: async (daten) => { gesendet.neu = daten; return { id: 'n', ...daten }; },
        updateFundingSource: async (id, daten) => { gesendet.aendern = daten; return { id, ...daten }; }
    };

    const neu = await Adapter.addFundingSource({ code: '2026-03', name: 'Crowdfunding', year: 2026, type: 'crowdfunding', beitragsart: '' });
    assert.equal(gesendet.neu.typ, 'crowdfunding');
    assert.equal(gesendet.neu.beitragsart, null, "'' aus dem Dropdown wird NULL");
    assert.equal(neu.type, 'crowdfunding');

    await Adapter.updateFundingSource('n', { type: 'spende', beitragsart: 'ordentlich' });
    assert.deepEqual({ ...gesendet.aendern }, { typ: 'spende', beitragsart: 'ordentlich' });

    await Adapter.updateFundingSource('n', { status: 'zugesagt' });
    assert.deepEqual(Object.keys(gesendet.aendern), ['status'], 'ein Teil-Update schickt Typ/Beitragsart nicht mit');
});

// =====================================================================
// 5. Der gespeicherte Name
// =====================================================================

test('Name: bei "Anderes" die Bezeichnung, sonst Typ – Geber (Beitragsart)', () => {
    const { App } = ladeApp();
    assert.equal(App.einnahmeName('anderes', '  Förderung Webseite ', 'Gemeinde Meran', 'investition'), 'Förderung Webseite');
    assert.equal(App.einnahmeName('sponsoring', '', 'Raiffeisenkasse Meran', ''), 'Sponsoring – Raiffeisenkasse Meran');
    assert.equal(App.einnahmeName('oeffentlicher_beitrag', '', 'Autonome Provinz Bozen', 'investition'),
        'Öffentlicher Beitrag – Autonome Provinz Bozen (Investition)');
    assert.equal(App.einnahmeName('spende', '', '', ''), 'Spende');
    assert.equal(App.einnahmeName('crowdfunding', '', '', 'publikation'), 'Crowdfunding (Publikation)');
});

test('Name: eine alte Bezeichnung im ausgeblendeten Feld geht bei festen Typen nicht in den Namen', () => {
    const { App } = ladeApp();
    assert.equal(App.einnahmeName('spende', 'stand noch im Feld', 'Huber', ''), 'Spende – Huber');
});

test('Name: drei Beitraege desselben Gebers bleiben unterscheidbar', () => {
    // Sonst stuenden bei den Rechnungen drei gleiche Abgabestellen, und
    // der Vorjahresvergleich (gleicher Name) griffe den falschen.
    const { App } = ladeApp();
    const namen = BEITRAGSARTEN.map((art) => App.einnahmeName('oeffentlicher_beitrag', '', 'Provinz', art));
    assert.equal(new Set(namen).size, 3, namen.join(' | '));
});

test('Name: immer deutsch, auch wenn die Oberflaeche italienisch ist', () => {
    const { App, sandbox } = ladeApp();
    sandbox.I18n = { t: (schluessel) => text('it', schluessel) || schluessel };
    assert.equal(App.einnahmeName('spende', '', 'Huber', 'ordentlich'), 'Spende – Huber (Ordentlicher Beitrag)');
    // die Liste dagegen zeigt den Typ in der Sprache der Oberflaeche
    assert.equal(App.einnahmeAnzeige({ type: 'spende', name: 'Spende – Huber', source: 'Huber', beitragsart: 'ordentlich' }).titel,
        'Donazione');
});

// =====================================================================
// 6. Formular
// =====================================================================

test('Formular: Typ ist Pflicht und steht anfangs auf "Bitte waehlen"', () => {
    assert.match(POPUP, /<select id="einnahme-typ" class="form-control" required onchange="App\.einnahmeTypGeaendert\(\)">/);
    assert.equal(optionen('einnahme-typ')[0].wert, '');
});

test('Formular: "Bezeichnung" ist anfangs ausgeblendet und im HTML nicht Pflicht', () => {
    assert.match(POPUP, /<div class="form-group" id="einnahme-name-gruppe" style="display: none;">/);
    const feld = POPUP.match(/<input type="text" id="einnahme-name"[^>]*>/);
    assert.ok(feld, 'Feld einnahme-name fehlt');
    assert.doesNotMatch(feld[0], /\brequired\b/,
        'ein ausgeblendetes Pflichtfeld blockiert das Speichern, ohne dass man es sieht');
});

test('Formular: Bezeichnung erscheint nur bei "Anderes" und ist dort Pflicht', () => {
    const felder = formular({ typ: 'sponsoring' });
    const { App } = ladeApp(felder);
    App.einnahmeTypGeaendert();
    assert.equal(felder['einnahme-name-gruppe'].style.display, 'none');
    assert.equal(felder['einnahme-name'].required, false);

    felder['einnahme-typ'].value = 'anderes';
    App.einnahmeTypGeaendert();
    assert.equal(felder['einnahme-name-gruppe'].style.display, '');
    assert.equal(felder['einnahme-name'].required, true);
});

test('Formular: beim Umstellen des Typs bleibt eine eingegebene Bezeichnung stehen', () => {
    const felder = formular({ typ: 'anderes', bezeichnung: 'Förderung Webseite' });
    const { App } = ladeApp(felder);
    felder['einnahme-typ'].value = 'spende';
    App.einnahmeTypGeaendert();
    felder['einnahme-typ'].value = 'anderes';
    App.einnahmeTypGeaendert();
    assert.equal(felder['einnahme-name'].value, 'Förderung Webseite');
});

test('Neue Einnahme: Typ leer, Beitragsart leer, Bezeichnung ausgeblendet', async () => {
    const felder = formular({ typ: 'anderes', bezeichnung: 'vom letzten Mal', beitragsart: 'investition' });
    const { App, sandbox } = ladeApp(felder);
    sandbox.DataManager = { getProjects: async () => [], getFundingSources: async () => [] };
    await App.showNewEinnahmeForm();
    assert.equal(felder['einnahme-typ'].value, '');
    assert.equal(felder['einnahme-beitragsart'].value, '');
    assert.equal(felder['einnahme-name'].value, '');
    assert.equal(felder['einnahme-name-gruppe'].style.display, 'none');
});

// =====================================================================
// 7. Speichern und Bearbeiten
// =====================================================================

test('Speichern, fester Typ: Name zusammengesetzt, Typ und Beitragsart gehen mit', async () => {
    const felder = formular({ typ: 'oeffentlicher_beitrag', geber: 'Autonome Provinz Bozen', beitragsart: 'publikation' });
    const { App, sandbox, meldungen } = ladeApp(felder);
    let gespeichert = null;
    sandbox.DataManager = { addFundingSource: async (daten) => { gespeichert = daten; return { id: 'neu' }; } };

    await App.saveEinnahme({ preventDefault() {} });

    assert.ok(gespeichert, meldungen.map((m) => m.titel).join(', '));
    assert.equal(gespeichert.type, 'oeffentlicher_beitrag');
    assert.equal(gespeichert.beitragsart, 'publikation');
    assert.equal(gespeichert.source, 'Autonome Provinz Bozen');
    assert.equal(gespeichert.name, 'Öffentlicher Beitrag – Autonome Provinz Bozen (Publikation)');
});

test('Speichern, "Anderes": die Bezeichnung ist der Name', async () => {
    const felder = formular({ typ: 'anderes', bezeichnung: 'Förderung Webseite', geber: 'Gemeinde Meran' });
    const { App, sandbox } = ladeApp(felder);
    let gespeichert = null;
    sandbox.DataManager = { addFundingSource: async (daten) => { gespeichert = daten; return { id: 'neu' }; } };

    await App.saveEinnahme({ preventDefault() {} });

    assert.equal(gespeichert.name, 'Förderung Webseite');
    assert.equal(gespeichert.type, 'anderes');
});

test('Speichern, "Anderes" ohne Bezeichnung: wird nicht gespeichert, mit verstaendlicher Meldung', async () => {
    const felder = formular({ typ: 'anderes', bezeichnung: '   ' });
    const { App, sandbox, meldungen } = ladeApp(felder);
    sandbox.DataManager = { addFundingSource: async () => { throw new Error('darf nicht gespeichert werden'); } };

    await App.saveEinnahme({ preventDefault() {} });

    assert.equal(meldungen.length, 1);
    assert.equal(meldungen[0].art, 'error');
    assert.match(meldungen[0].titel, /Bezeichnung/);
    assert.ok(felder['einnahme-name'].fokussiert);
});

test('Speichern ohne Typ: wird nicht gespeichert', async () => {
    const felder = formular({ typ: '' });
    const { App, sandbox, meldungen } = ladeApp(felder);
    sandbox.DataManager = { addFundingSource: async () => { throw new Error('darf nicht gespeichert werden'); } };

    await App.saveEinnahme({ preventDefault() {} });

    assert.equal(meldungen[0].art, 'error');
    assert.match(meldungen[0].titel, /Typ/);
});

test('Bearbeiten, fester Typ: Typ und Beitragsart vorbelegt, keine Bezeichnung', async () => {
    const felder = formular({ typ: '', bezeichnung: 'Rest vom letzten Mal' });
    const { App, sandbox } = ladeApp(felder);
    sandbox.DataManager = {
        getFundingSourceById: async () => ({
            id: 'fs-1', code: '2026-03', name: 'Sponsoring – Raiffeisen (Publikation)', source: 'Raiffeisen',
            year: 2026, amount: 3000, status: 'zugesagt', type: 'sponsoring', beitragsart: 'publikation'
        }),
        getProjects: async () => [], getFundingSources: async () => []
    };

    await App.editEinnahme('fs-1');

    assert.equal(felder['einnahme-typ'].value, 'sponsoring');
    assert.equal(felder['einnahme-beitragsart'].value, 'publikation');
    assert.equal(felder['einnahme-name'].value, '', 'der zusammengesetzte Name ist keine Bezeichnung');
    assert.equal(felder['einnahme-name-gruppe'].style.display, 'none');
    assert.equal(felder['einnahme-name'].required, false);
});

const ALTE_EINNAHME = {
    // so liefert der Adapter eine Zeile von vor der Umstellung
    id: 'alt', code: '2026-01', name: 'Förderung Gemeinde Webseite', source: 'Gemeinde Meran',
    year: 2026, amount: 8000, status: 'offen', type: 'anderes', beitragsart: ''
};

test('Bearbeiten, bestehende Einnahme von vor der Umstellung: "Anderes" mit ihrem Namen', async () => {
    const felder = formular({ typ: '' });
    const { App, sandbox } = ladeApp(felder);
    sandbox.DataManager = {
        getFundingSourceById: async () => ({ ...ALTE_EINNAHME }),
        getProjects: async () => [], getFundingSources: async () => []
    };

    await App.editEinnahme('alt');

    assert.equal(felder['einnahme-typ'].value, 'anderes');
    assert.equal(felder['einnahme-name'].value, 'Förderung Gemeinde Webseite');
    assert.equal(felder['einnahme-name-gruppe'].style.display, '');
    assert.equal(felder['einnahme-name'].required, true);
});

test('Bearbeiten und unveraendert speichern laesst eine alte Einnahme, wie sie ist', async () => {
    const felder = formular({ typ: '' });
    const { App, sandbox } = ladeApp(felder);
    let geaendert = null;
    sandbox.DataManager = {
        getFundingSourceById: async () => ({ ...ALTE_EINNAHME }),
        getProjects: async () => [], getFundingSources: async () => [],
        updateFundingSource: async (id, daten) => { geaendert = daten; return { id }; }
    };

    await App.editEinnahme('alt');
    await App.saveEinnahme({ preventDefault() {} });

    assert.equal(geaendert.name, 'Förderung Gemeinde Webseite');
    assert.equal(geaendert.type, 'anderes');
    assert.equal(geaendert.source, 'Gemeinde Meran');
});

// =====================================================================
// 8. Liste und Filter
// =====================================================================

const BESTAND = [
    { id: '1', code: '2026-01', name: 'Sponsoring – Raiffeisen', source: 'Raiffeisen', amount: 3000, status: 'zugesagt', type: 'sponsoring', beitragsart: '' },
    { id: '2', code: '2026-02', name: 'Öffentlicher Beitrag – Provinz (Investition)', source: 'Provinz', amount: 20000, status: 'beantragt', type: 'oeffentlicher_beitrag', beitragsart: 'investition' },
    { id: '3', code: '2026-03', name: 'Förderung Webseite', source: 'Gemeinde Meran', amount: 8000, status: 'offen', type: 'anderes', beitragsart: '' }
];

test('Anzeige: fester Typ als Titel, darunter Geber und Beitragsart', () => {
    const { App } = ladeApp();
    assert.deepEqual({ ...App.einnahmeAnzeige(BESTAND[1]) }, { titel: 'Öffentlicher Beitrag', zusatz: 'Provinz · Investition' });
    assert.deepEqual({ ...App.einnahmeAnzeige(BESTAND[0]) }, { titel: 'Sponsoring', zusatz: 'Raiffeisen' });
});

test('Anzeige: bei "Anderes" die Bezeichnung als Titel', () => {
    const { App } = ladeApp();
    assert.deepEqual({ ...App.einnahmeAnzeige(BESTAND[2]) }, { titel: 'Förderung Webseite', zusatz: 'Gemeinde Meran' });
    // und eine Zeile, die noch gar keinen Typ kennt
    assert.equal(App.einnahmeAnzeige({ name: 'Alt', source: '' }).titel, 'Alt');
});

function gefiltert(typ, status) {
    const felder = { 'einnahmen-filter-typ': element({ value: typ }), 'einnahmen-filter-status': element({ value: status }) };
    const { App } = ladeApp(felder);
    App.allEinnahmen = BESTAND;
    let angezeigt = null;
    App.renderEinnahmenTable = (liste) => { angezeigt = liste.map((e) => e.id); };
    App.filterEinnahmen();
    return angezeigt;
}

test('der Typ-Filter findet jetzt etwas', () => {
    assert.deepEqual(gefiltert('oeffentlicher_beitrag', ''), ['2']);
    assert.deepEqual(gefiltert('anderes', ''), ['3']);
    assert.deepEqual(gefiltert('', ''), ['1', '2', '3']);
});

test('der Status-Filter findet jetzt etwas - mit jedem Wert, den er anbietet', () => {
    assert.deepEqual(gefiltert('', 'zugesagt'), ['1']);
    assert.deepEqual(gefiltert('', 'beantragt'), ['2']);
    // jeder angebotene Wert ist einer, den das Formular speichern kann
    for (const wert of werte('einnahmen-filter-status').slice(1)) {
        assert.ok(werte('einnahme-status').includes(wert), `${wert} kann man nicht eingeben`);
    }
});

test('die Liste zeigt Typ, Geber, Beitragsart und den Status im Klartext', () => {
    const felder = { 'einnahmen-table-body': element() };
    const { App } = ladeApp(felder);
    App.einnahmenRatenBySource = {};
    App.projekteFuerEinnahmen = [];
    App.renderEinnahmenTable(BESTAND);

    const zeilen = felder['einnahmen-table-body'].kinder.map((tr) => tr.innerHTML);
    assert.equal(zeilen.length, 3);
    assert.match(zeilen[1], /<div>Öffentlicher Beitrag<\/div>\s*<small[^>]*>Provinz · Investition<\/small>/);
    assert.match(zeilen[1], />\s*Beantragt\s*</);
    assert.match(zeilen[2], /<div>Förderung Webseite<\/div>\s*<small[^>]*>Gemeinde Meran<\/small>/);
    // der zusammengesetzte Name steht nicht noch einmal ueber dem Geber
    assert.doesNotMatch(zeilen[1], /Öffentlicher Beitrag – Provinz/);
});

test('CSV-Export: Typ und Beitragsart hinten angefuegt, bisherige Spalten am alten Platz', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    assert.match(quelle, /'Code;Name;Geldgeber;Jahr;Budget;Status;Abgabestelle;Notizen;Typ;Beitragsart\\n'/);
    // Nebenbei: die Spalte Abgabestelle las ein Feld, das der Adapter
    // anders nennt, und stand deshalb immer auf "Nein".
    const start = quelle.indexOf('exportEinnahmenCSV: async function');
    const rumpf = quelle.slice(start, quelle.indexOf('\n    },\n', start));
    assert.doesNotMatch(rumpf, /fs\.is_abgabestelle/);
    assert.match(rumpf, /fs\.isAbgabestelle/);
});

// =====================================================================
// 9. Texte
// =====================================================================

test('Einnahmenplanung und Formular: kein Schluessel fehlt, in keiner Sprache', () => {
    const schluessel = new Set([...ANSICHT.matchAll(/data-i18n(?:-placeholder|-title)?="([^"]+)"/g),
        ...POPUP.matchAll(/data-i18n(?:-placeholder|-title)?="([^"]+)"/g)].map((m) => m[1]));
    assert.ok(schluessel.size >= 40, 'Ansicht/Formular nicht vollstaendig erfasst');
    const fehlend = [];
    for (const s of schluessel) {
        for (const sprache of ['de', 'it', 'en']) {
            if (typeof text(sprache, s) !== 'string') fehlend.push(`${sprache}: ${s}`);
        }
    }
    assert.deepEqual(fehlend, []);
});

test('die Texte im HTML sind die deutschen Texte der Sprachdatei', () => {
    // Sonst steht im Formular etwas anderes, als die Uebersetzung
    // einsetzt - beim Status stand "Zugesagt" im HTML, angezeigt wurde
    // "Genehmigt".
    for (const id of ['einnahme-typ', 'einnahmen-filter-typ', 'einnahme-beitragsart',
        'einnahme-status', 'einnahmen-filter-status']) {
        for (const o of optionen(id)) {
            assert.equal(text('de', o.i18n), o.text, `${id}: ${o.i18n}`);
        }
    }
});

test('Typen heissen wie gewuenscht - auf Deutsch und Italienisch', () => {
    const namen = (sprache) => optionen('einnahme-typ').slice(1).map((o) => text(sprache, o.i18n));
    assert.deepEqual(namen('de'), ['Sponsoring', 'Spende', 'Öffentlicher Beitrag', 'Crowdfunding', 'Anderes']);
    assert.deepEqual(namen('it'), ['Sponsorizzazione', 'Donazione', 'Contributo pubblico', 'Crowdfunding', 'Altro']);
    const arten = (sprache) => optionen('einnahme-beitragsart').slice(1).map((o) => text(sprache, o.i18n));
    assert.deepEqual(arten('de'), ['Publikation', 'Investition', 'Ordentlicher Beitrag']);
    assert.deepEqual(arten('it'), ['Pubblicazione', 'Investimento', 'Contributo ordinario']);
});

// =====================================================================
// 10. Auslieferung
// =====================================================================

test('geaenderte Dateien haben eine Cache-Version ab dem 18.11.2026', () => {
    for (const datei of ['js/app.js', 'js/data-adapter.js', 'js/i18n.js',
        'js/translations/de.js', 'js/translations/it.js', 'js/translations/en.js']) {
        const treffer = APP_HTML.match(new RegExp(`src="${datei.replace(/[./]/g, '\\$&')}\\?v=(\\d{8})`));
        assert.ok(treffer, `Einbindung von ${datei} nicht gefunden`);
        assert.ok(treffer[1] >= '20261118', `${datei}: Cache-Version ${treffer[1]} - Browser behalten die alte Fassung`);
    }
});
