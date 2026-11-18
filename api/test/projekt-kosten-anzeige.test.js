// =====================================================================
// Projektdetail: Schalter "Anzeigen" ueber der Bewegungstabelle
// =====================================================================
//
// Gewuenscht am 18.11.2026: "bitte einstellen, ob man moechte
// zugeordnete, geplante oder IST-Spesen sehen ... und man sollte
// geplante und zugeordnete auch gleichzeitig filtern koennen".
//
// Bisher gab es das Auswahlfeld "Typ" mit Alle / IST-Kosten /
// Provisorisch - eines von dreien, und von der Zuordnung wusste es
// nichts. Jetzt sind es Schalter, die sich kombinieren lassen:
//
//   Geplant            die geplanten Positionen
//   IST                alle IST-Kosten (Rechnungen und von Hand erfasste)
//   Zugeordnet         IST-Kosten, die einer geplanten Position
//                      zugeordnet sind - auch teilweise
//   Nicht zugeordnet   IST-Kosten ohne Zuordnung oder mit offenem Rest
//
// Auf Rueckfrage festgelegt:
//   - Mehrere Schalter zeigen ihre Gruppen NEBENEINANDER (Vereinigung):
//     "Geplant" + "Zugeordnet" = alle geplanten Positionen und dazu die
//     zugeordneten Rechnungen; nicht zugeordnete sind ausgeblendet.
//   - "Nicht zugeordnet" als vierter Schalter.
//
// Dabei aufgefallen und mit behoben, weil die Schalter genau diesen Weg
// benutzen:
//   - Sobald irgendein Filter benutzt wurde, standen die Einnahmen des
//     Projekts (Ertragskonten) wieder in der Kostentabelle und in der
//     IST-Summe. Beim Oeffnen des Projekts werden sie seit dem
//     27.10.2026 ausgelassen, der Filterweg tat das nicht.
//   - Nach dem Neuladen des Projekts (z. B. nach dem Verknuepfen) zeigte
//     die Tabelle wieder alles, die Filter standen aber noch auf ihrem
//     Wert.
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
const APP_HTML = fs.readFileSync(path.join(WURZEL, 'public', 'app.html'), 'utf8');

const SCHALTER = ['', 'geplant', 'ist', 'zugeordnet', 'nicht_zugeordnet'];

/** Ein Schalter aus app.html, soweit die App ihn anfasst. */
function chip(schluessel) {
    const klassen = new Set(schluessel === '' ? ['filter-chip', 'active'] : ['filter-chip']);
    const attribute = { 'aria-pressed': schluessel === '' ? 'true' : 'false' };
    return {
        dataset: { anzeige: schluessel },
        classList: {
            toggle: (name, an) => (an ? klassen.add(name) : klassen.delete(name)),
            contains: (name) => klassen.has(name)
        },
        setAttribute: (name, wert) => { attribute[name] = String(wert); },
        getAttribute: (name) => attribute[name]
    };
}

/**
 * App mit einem geoeffneten Projekt:
 *
 *   Rechnung 501   800,00  davon 300 zugeordnet (teilweise)
 *   Rechnung 502   250,00  ganz zugeordnet (alte Verknuepfung ohne Betrag)
 *   Rechnung 503   120,00  nicht zugeordnet
 *   Buchung  504   36.100  Einnahme (Ertragskonto 6010) - gehoert nie in die Tabelle
 *   von Hand m1     90,00  ganz zugeordnet
 *   von Hand m2     60,00  nicht zugeordnet
 *   geplant  cuffie 300,00 und licht 450,00
 */
function ladeApp(felder = {}) {
    const elemente = {};
    for (const id of ['fp-search', 'fp-filter-category', 'fp-filter-supplier', 'fp-filter-kontrolle']) {
        elemente[id] = { value: felder[id] || '' };
    }
    const chips = SCHALTER.map(chip);
    const sandbox = {
        document: {
            addEventListener() {},
            querySelectorAll: (auswahl) => (auswahl === '#fp-filter-anzeige [data-anzeige]' ? chips : []),
            getElementById: (id) => elemente[id] || null,
            createElement: () => ({ style: {}, classList: { add() {}, remove() {} } })
        },
        window: { addEventListener() {}, removeEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { language: 'de' },
        DataManager: { getKostentypName: () => '', getSupplierById: () => null }
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;',
        sandbox, { filename: 'app.js' });
    const App = sandbox.__App;

    App.currentProjectId = 'projekt';
    App.currentProjectRechnungen = [
        { id: 501, betrag: 800, fornitoreName: 'Huber Sophie', beschreibung: 'Fattura acquisti', kontoNr: '4100', workflowStatus: 'kontrolliert' },
        { id: 502, betrag: 250, fornitoreName: 'Elektro Pichler', beschreibung: 'Fattura acquisti', kontoNr: '4100' },
        { id: 503, betrag: 120, fornitoreName: 'Tipografia Alto Adige', beschreibung: 'Fattura acquisti', kontoNr: '4200' },
        { id: 504, betrag: 36100, fornitoreName: 'Aut.Prov.Bozen', beschreibung: 'Foerderung', kontoNr: '6010' }
    ];
    App.currentProjectManuelleKosten = [
        { id: 'cuffie', type: 'geplant', description: 'Tecnica Cuffie', amount: 300 },
        { id: 'licht', type: 'provisorisch', description: 'Lichttechnik', amount: 450 },
        { id: 'm1', type: 'effektiv', description: 'Barauslage Material', amount: 90 },
        { id: 'm2', type: 'ist', description: 'Barauslage Porto', amount: 60 }
    ];
    App.currentProjectCostLinks = [
        { id: 'l1', planned_cost_id: 'cuffie', datev_booking_id: 501, actual_cost_id: null, amount: '300.00', datev_amount: '800.00' },
        { id: 'l2', planned_cost_id: 'licht', datev_booking_id: 502, actual_cost_id: null, amount: null, datev_amount: '250.00' },
        { id: 'l3', planned_cost_id: 'licht', datev_booking_id: null, actual_cost_id: 'm1', amount: '90.00', actual_amount: '90.00' }
    ];

    let gezeigt = null;
    App.displayProjectCosts = (rechnungen, geplante, manuelleIst) => {
        gezeigt = {
            rechnungen: Array.from(rechnungen, (r) => r.id),
            geplante: Array.from(geplante, (k) => k.id),
            manuelleIst: Array.from(manuelleIst, (k) => k.id)
        };
    };
    /** Schalter umlegen und zurueckgeben, was die Tabelle bekommt. */
    const mit = (...schluessel) => {
        App.schalteProjektKostenAnzeige('');
        schluessel.forEach((s) => App.schalteProjektKostenAnzeige(s));
        return gezeigt;
    };
    const aktiv = () => chips.filter((c) => c.classList.contains('active')).map((c) => c.dataset.anzeige);
    return { App, sandbox, elemente, chips, mit, aktiv, gezeigt: () => gezeigt };
}

// =====================================================================
// 1. Jeder Schalter fuer sich
// =====================================================================

test('kein Schalter: alles - Rechnungen, von Hand erfasste und geplante', () => {
    const { mit } = ladeApp();
    assert.deepEqual(mit(), { rechnungen: [501, 502, 503], geplante: ['cuffie', 'licht'], manuelleIst: ['m1', 'm2'] });
});

test('"Geplant": nur die geplanten Positionen', () => {
    const { mit } = ladeApp();
    assert.deepEqual(mit('geplant'), { rechnungen: [], geplante: ['cuffie', 'licht'], manuelleIst: [] });
});

test('"IST": alle IST-Kosten, keine geplanten', () => {
    const { mit } = ladeApp();
    assert.deepEqual(mit('ist'), { rechnungen: [501, 502, 503], geplante: [], manuelleIst: ['m1', 'm2'] });
});

test('"Zugeordnet": IST-Kosten mit Zuordnung - auch die nur teilweise zugeordnete Rechnung', () => {
    const { mit } = ladeApp();
    assert.deepEqual(mit('zugeordnet'), { rechnungen: [501, 502], geplante: [], manuelleIst: ['m1'] });
});

test('"Nicht zugeordnet": IST-Kosten ohne Zuordnung - und die mit offenem Rest', () => {
    const { mit } = ladeApp();
    // 501: 300 von 800 zugeordnet, 500 sind noch offen. 502: alte
    // Verknuepfung ohne Betrag gilt ueber den ganzen Betrag.
    assert.deepEqual(mit('nicht_zugeordnet'), { rechnungen: [501, 503], geplante: [], manuelleIst: ['m2'] });
});

// =====================================================================
// 2. Mehrere gleichzeitig: nebeneinander
// =====================================================================

test('"Geplant" und "Zugeordnet" gleichzeitig: alle geplanten und dazu die zugeordneten', () => {
    const { mit } = ladeApp();
    assert.deepEqual(mit('geplant', 'zugeordnet'),
        { rechnungen: [501, 502], geplante: ['cuffie', 'licht'], manuelleIst: ['m1'] });
});

test('"Geplant" und "Nicht zugeordnet": der Plan und was noch zuzuordnen ist', () => {
    const { mit } = ladeApp();
    assert.deepEqual(mit('geplant', 'nicht_zugeordnet'),
        { rechnungen: [501, 503], geplante: ['cuffie', 'licht'], manuelleIst: ['m2'] });
});

test('"Zugeordnet" und "Nicht zugeordnet" zusammen sind alle IST-Kosten', () => {
    const { mit } = ladeApp();
    assert.deepEqual(mit('zugeordnet', 'nicht_zugeordnet'), mit('ist'));
});

test('"IST" schliesst die zugeordneten ein - ein zweiter Schalter nimmt nichts weg', () => {
    const { mit } = ladeApp();
    assert.deepEqual(mit('ist', 'zugeordnet'), mit('ist'));
});

test('alle vier Schalter zeigen dasselbe wie keiner', () => {
    const { mit } = ladeApp();
    assert.deepEqual(mit('geplant', 'ist', 'zugeordnet', 'nicht_zugeordnet'), mit());
});

// =====================================================================
// 3. Umlegen
// =====================================================================

test('ein zweiter Klick schaltet wieder aus, "Alle" schaltet alles aus', () => {
    const { App, aktiv } = ladeApp();
    App.schalteProjektKostenAnzeige('geplant');
    App.schalteProjektKostenAnzeige('zugeordnet');
    assert.deepEqual(Array.from(App.projektKostenAnzeige), ['geplant', 'zugeordnet']);
    assert.deepEqual(aktiv(), ['geplant', 'zugeordnet'], '"Alle" ist noch als aktiv markiert');

    App.schalteProjektKostenAnzeige('geplant');
    assert.deepEqual(aktiv(), ['zugeordnet']);

    App.schalteProjektKostenAnzeige('');
    assert.deepEqual(Array.from(App.projektKostenAnzeige), []);
    assert.deepEqual(aktiv(), ['']);
});

test('ist der letzte Schalter aus, ist wieder "Alle" aktiv', () => {
    const { App, aktiv, gezeigt } = ladeApp();
    App.schalteProjektKostenAnzeige('ist');
    App.schalteProjektKostenAnzeige('ist');
    assert.deepEqual(aktiv(), ['']);
    assert.equal(gezeigt().geplante.length, 2);
});

test('aria-pressed folgt dem Zustand', () => {
    const { App, chips } = ladeApp();
    App.schalteProjektKostenAnzeige('nicht_zugeordnet');
    const gedrueckt = Object.fromEntries(chips.map((c) => [c.dataset.anzeige || 'alle', c.getAttribute('aria-pressed')]));
    assert.deepEqual(gedrueckt, { alle: 'false', geplant: 'false', ist: 'false', zugeordnet: 'false', nicht_zugeordnet: 'true' });
});

test('ein unbekannter Schluessel aendert nichts', () => {
    const { App, mit } = ladeApp();
    const vorher = mit('geplant');
    App.schalteProjektKostenAnzeige('sonstwas');
    assert.deepEqual(Array.from(App.projektKostenAnzeige), ['geplant']);
    assert.deepEqual(vorher.geplante, ['cuffie', 'licht']);
});

test('jeder Klick beginnt wieder auf Seite 1', () => {
    const { App } = ladeApp();
    App.projectCostsPage = 4;
    App.schalteProjektKostenAnzeige('ist');
    assert.equal(App.projectCostsPage, 1);
});

// =====================================================================
// 4. Zusammen mit den anderen Filtern
// =====================================================================

test('Schalter und Suche gelten zusammen', () => {
    const { mit } = ladeApp({ 'fp-search': 'huber' });
    assert.deepEqual(mit('geplant', 'zugeordnet'), { rechnungen: [501], geplante: [], manuelleIst: [] });
});

test('Schalter und Kontrolle: der Stand der Rechnung grenzt weiter ein', () => {
    const { mit } = ladeApp({ 'fp-filter-kontrolle': 'kontrolliert' });
    assert.deepEqual(mit('nicht_zugeordnet'), { rechnungen: [501], geplante: [], manuelleIst: [] });
});

// =====================================================================
// 5. Die beiden Fehler auf demselben Weg
// =====================================================================

test('Einnahmen stehen auch nach dem Filtern nicht in der Kostentabelle', () => {
    for (const felder of [{ 'fp-search': 'foerderung' }, { 'fp-search': 'a' }, {}]) {
        const { App, gezeigt } = ladeApp(felder);
        App.filterProjectCosts();
        assert.ok(!gezeigt().rechnungen.includes(504), `mit ${JSON.stringify(felder)} steht die Einnahme in der Tabelle`);
    }
    const { mit } = ladeApp();
    assert.ok(!mit('ist').rechnungen.includes(504));
    assert.ok(!mit('nicht_zugeordnet').rechnungen.includes(504));
});

test('gefilterteProjektKosten laesst die Seite stehen, erst ein Filterwechsel springt auf Seite 1', () => {
    const { App } = ladeApp();
    App.projectCostsPage = 3;
    const ergebnis = App.gefilterteProjektKosten();
    assert.equal(App.projectCostsPage, 3);
    assert.equal(ergebnis.rechnungen.length, 3);
    App.wendeProjektKostenFilterAn();
    assert.equal(App.projectCostsPage, 1);
});

test('nach dem Neuladen des Projekts gelten die eingestellten Filter weiter', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const start = quelle.indexOf('    async loadProjectDetails(projectId) {');
    assert.notEqual(start, -1);
    const block = quelle.slice(start, quelle.indexOf('\n    },\n', start));
    assert.match(block, /const gefiltert = this\.gefilterteProjektKosten\(\);\s*this\.displayProjectCosts\(gefiltert\.rechnungen, gefiltert\.geplante, gefiltert\.manuelleIst\);/);
    assert.doesNotMatch(block, /this\.displayProjectCosts\(kostenBuchungen, geplanteKosten, manuelleIstKosten\)/,
        'die Tabelle wird wieder ungefiltert gezeichnet');
});

// =====================================================================
// 6. Seite und Texte
// =====================================================================

test('fuenf Schalter stehen in der Seite, das Auswahlfeld "Typ" ist weg', () => {
    assert.doesNotMatch(APP_HTML, /id="fp-filter-type"/);
    const start = APP_HTML.indexOf('<div class="filter-chips" id="fp-filter-anzeige"');
    assert.notEqual(start, -1);
    const gruppe = APP_HTML.slice(start, APP_HTML.indexOf('</div>', start));
    const gefunden = [...gruppe.matchAll(/<button type="button" class="filter-chip( active)?" data-anzeige="(\w*)" aria-pressed="(true|false)" onclick="App\.schalteProjektKostenAnzeige\('(\w*)'\)" data-i18n="projectDetails\.(\w+)" data-i18n-title="projectDetails\.(\w+)" title="[^"]+">[^<]+<\/button>/g)];
    assert.deepEqual(gefunden.map((m) => m[2]), SCHALTER);
    gefunden.forEach((m) => assert.equal(m[2], m[4], 'data-anzeige und onclick nennen verschiedene Schalter'));
    // Am Anfang ist nur "Alle" aktiv
    assert.deepEqual(gefunden.map((m) => [!!m[1], m[3]]),
        [[true, 'true'], [false, 'false'], [false, 'false'], [false, 'false'], [false, 'false']]);
    assert.match(APP_HTML, /role="group" aria-labelledby="fp-anzeige-label"/);
    assert.match(APP_HTML, /<label class="form-label" id="fp-anzeige-label" data-i18n="projectDetails\.showLabel">Anzeigen<\/label>/);
});

test('die App kennt genau die Schalter der Seite', () => {
    const { App } = ladeApp();
    assert.deepEqual(Array.from(App.PROJEKT_KOSTEN_ANZEIGEN), SCHALTER.filter(Boolean));
});

test('die Schalter haben ein eigenes Aussehen, aktiv ist ausgefuellt', () => {
    assert.match(APP_HTML, /\.filter-chip \{[^}]*border-radius: var\(--r-pill\);/);
    assert.match(APP_HTML, /\.filter-chip\.active \{[^}]*background: var\(--c-ink\);[^}]*color: var\(--c-paper\);/);
});

test('alle Texte der Schalter gibt es auf Deutsch, Italienisch und Englisch', () => {
    const start = APP_HTML.indexOf('id="fp-anzeige-label"');
    const block = APP_HTML.slice(start - 200, APP_HTML.indexOf('</div>', APP_HTML.indexOf('id="fp-filter-anzeige"')));
    const schluessel = new Set([...block.matchAll(/data-i18n(?:-title)?="projectDetails\.(\w+)"/g)].map((m) => m[1]));
    assert.equal(schluessel.size, 11, [...schluessel].join(', '));

    const texte = {};
    for (const sprache of ['de', 'it', 'en']) {
        const sandbox = {};
        vm.createContext(sandbox);
        vm.runInContext(fs.readFileSync(path.join(WURZEL, 'public', 'js', 'translations', `${sprache}.js`), 'utf8')
            + `\n;globalThis.__t = translations_${sprache};`, sandbox);
        texte[sprache] = sandbox.__t.projectDetails;
        const fehlen = [...schluessel].filter((s) => typeof texte[sprache][s] !== 'string' || !texte[sprache][s]);
        assert.deepEqual(fehlen, [], `${sprache}.js`);
    }
    assert.equal(texte.de.showAssigned, 'Zugeordnet');
    assert.equal(texte.de.showUnassigned, 'Nicht zugeordnet');
    assert.equal(texte.it.showAssigned, 'Assegnati');
    assert.notEqual(texte.it.showUnassignedTitle, texte.de.showUnassignedTitle);
});

test('app.js und die Sprachdateien haben eine neue Cache-Version', () => {
    const app = APP_HTML.match(/src="js\/app\.js\?v=(\w+)"/);
    assert.ok(app && app[1] >= '20261118f', app && app[1]);
    for (const sprache of ['de', 'it', 'en']) {
        const treffer = APP_HTML.match(new RegExp(`src="js/translations/${sprache}\\.js\\?v=(\\w+)"`));
        assert.ok(treffer && treffer[1] >= '20261118e', `${sprache}: ${treffer && treffer[1]}`);
    }
});
