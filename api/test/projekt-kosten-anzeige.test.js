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
//   Zugeordnet         IST-Kosten, die einer geplanten Position
//                      zugeordnet sind - auch teilweise
//   Nicht zugeordnet   IST-Kosten ohne Zuordnung oder mit offenem Rest
//
// Auf Rueckfrage festgelegt: Mehrere Schalter zeigen ihre Gruppen
// NEBENEINANDER (Vereinigung).
//
// Seit 22.12.2026 (Wunsch Adriana Ghimp) stehen Geplantes und Rechnungen
// in zwei Listen. Die Schalter "Geplant" und "IST" sind damit weg; die
// Budgetliste hat "Mit Rechnung" / "Ohne Rechnung", und jede Liste hat
// ihre eigenen Filter.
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

const SCHALTER = ['', 'zugeordnet', 'nicht_zugeordnet'];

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
 *   geplant  cuffie 300,00, licht 450,00 (PL1) und stampa 88,00
 *            (Person, noch ohne Rechnung)
 */
function ladeApp(felder = {}) {
    const elemente = {};
    for (const id of ['fp-search', 'fp-filter-category', 'fp-filter-supplier', 'fp-filter-kontrolle', 'fp-filter-pl',
        'fp-b-search', 'fp-b-filter-category', 'fp-b-filter-supplier', 'fp-b-filter-pl']) {
        elemente[id] = { value: felder[id] || '' };
    }
    const chips = SCHALTER.map(chip);
    const chipsBudget = SCHALTER.map(chip);
    const sandbox = {
        document: {
            addEventListener() {},
            querySelectorAll: (auswahl) => ({
                '#fp-filter-anzeige [data-anzeige]': chips,
                '#fp-b-filter-anzeige [data-anzeige]': chipsBudget
            }[auswahl] || []),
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
        { id: 'licht', type: 'provisorisch', description: 'Lichttechnik', amount: 450, plCategory: 'PL1' },
        { id: 'stampa', type: 'geplant', description: 'Stampa Blueback', amount: 88, plPerson: 'Paula Beispiel' },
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
    /** Schalter einer Liste umlegen und zurueckgeben, was die Tabellen bekommen. */
    const schalte = (liste) => (...schluessel) => {
        App.schalteProjektKostenAnzeige(liste, '');
        schluessel.forEach((s) => App.schalteProjektKostenAnzeige(liste, s));
        return gezeigt;
    };
    const aktiv = () => chips.filter((c) => c.classList.contains('active')).map((c) => c.dataset.anzeige);
    return { App, sandbox, elemente, chips, chipsBudget, mit: schalte('rechnungen'), mitBudget: schalte('budget'), aktiv, gezeigt: () => gezeigt };
}

const ALLE_GEPLANTEN = ['cuffie', 'licht', 'stampa'];

// =====================================================================
// 1. Rechnungen
// =====================================================================

test('kein Schalter: alles - Rechnungen, von Hand erfasste und geplante', () => {
    const { mit } = ladeApp();
    assert.deepEqual(mit(), { rechnungen: [501, 502, 503], geplante: ALLE_GEPLANTEN, manuelleIst: ['m1', 'm2'] });
});

test('"Zugeordnet": IST-Kosten mit Zuordnung - auch die nur teilweise zugeordnete Rechnung', () => {
    const { mit } = ladeApp();
    assert.deepEqual(mit('zugeordnet'), { rechnungen: [501, 502], geplante: ALLE_GEPLANTEN, manuelleIst: ['m1'] });
});

test('"Nicht zugeordnet": IST-Kosten ohne Zuordnung - und die mit offenem Rest', () => {
    const { mit } = ladeApp();
    // 501: 300 von 800 zugeordnet, 500 sind noch offen. 502: alte
    // Verknuepfung ohne Betrag gilt ueber den ganzen Betrag.
    assert.deepEqual(mit('nicht_zugeordnet'), { rechnungen: [501, 503], geplante: ALLE_GEPLANTEN, manuelleIst: ['m2'] });
});

test('"Zugeordnet" und "Nicht zugeordnet" zusammen sind alle IST-Kosten', () => {
    const { mit } = ladeApp();
    assert.deepEqual(mit('zugeordnet', 'nicht_zugeordnet'), mit());
});

// =====================================================================
// 2. Budgetliste
// =====================================================================

test('Budgetliste "Mit Rechnung" / "Ohne Rechnung" - die Rechnungen bleiben, wie sie sind', () => {
    const { mitBudget } = ladeApp();
    assert.deepEqual(mitBudget('zugeordnet'), { rechnungen: [501, 502, 503], geplante: ['cuffie', 'licht'], manuelleIst: ['m1', 'm2'] });
    assert.deepEqual(mitBudget('nicht_zugeordnet').geplante, ['stampa']);
    assert.deepEqual(mitBudget('zugeordnet', 'nicht_zugeordnet').geplante, ALLE_GEPLANTEN);
});

test('die Suche einer Liste laesst die andere unveraendert', () => {
    const budget = ladeApp({ 'fp-b-search': 'licht' }).mit();
    assert.deepEqual(budget, { rechnungen: [501, 502, 503], geplante: ['licht'], manuelleIst: ['m1', 'm2'] });
    const rechnungen = ladeApp({ 'fp-search': 'huber' }).mit();
    assert.deepEqual(rechnungen, { rechnungen: [501], geplante: ALLE_GEPLANTEN, manuelleIst: [] });
});

test('Filter PL / Person: PL, Person und "Ohne PL"', () => {
    assert.deepEqual(ladeApp({ 'fp-b-filter-pl': 'PL1' }).mit().geplante, ['licht']);
    assert.deepEqual(ladeApp({ 'fp-b-filter-pl': 'person:Paula Beispiel' }).mit().geplante, ['stampa']);
    assert.deepEqual(ladeApp({ 'fp-b-filter-pl': 'ohne' }).mit().geplante, ['cuffie']);
});

// =====================================================================
// 3. Umlegen
// =====================================================================

test('ein zweiter Klick schaltet wieder aus, "Alle" schaltet alles aus', () => {
    const { App, aktiv, chipsBudget } = ladeApp();
    App.schalteProjektKostenAnzeige('rechnungen', 'zugeordnet');
    App.schalteProjektKostenAnzeige('rechnungen', 'nicht_zugeordnet');
    assert.deepEqual(Array.from(App.fpZustand.rechnungen.anzeige), ['zugeordnet', 'nicht_zugeordnet']);
    assert.deepEqual(aktiv(), ['zugeordnet', 'nicht_zugeordnet'], '"Alle" ist noch als aktiv markiert');
    assert.ok(chipsBudget[0].classList.contains('active'), 'die Schalter der Budgetliste haben sich mitbewegt');

    App.schalteProjektKostenAnzeige('rechnungen', 'zugeordnet');
    assert.deepEqual(aktiv(), ['nicht_zugeordnet']);

    App.schalteProjektKostenAnzeige('rechnungen', '');
    assert.deepEqual(Array.from(App.fpZustand.rechnungen.anzeige), []);
    assert.deepEqual(aktiv(), ['']);
});

test('ist der letzte Schalter aus, ist wieder "Alle" aktiv', () => {
    const { App, aktiv } = ladeApp();
    App.schalteProjektKostenAnzeige('rechnungen', 'zugeordnet');
    App.schalteProjektKostenAnzeige('rechnungen', 'zugeordnet');
    assert.deepEqual(aktiv(), ['']);
});

test('aria-pressed folgt dem Zustand', () => {
    const { App, chips } = ladeApp();
    App.schalteProjektKostenAnzeige('rechnungen', 'nicht_zugeordnet');
    const gedrueckt = Object.fromEntries(chips.map((c) => [c.dataset.anzeige || 'alle', c.getAttribute('aria-pressed')]));
    assert.deepEqual(gedrueckt, { alle: 'false', zugeordnet: 'false', nicht_zugeordnet: 'true' });
});

test('ein unbekannter Schluessel aendert nichts', () => {
    const { App, mit } = ladeApp();
    mit('zugeordnet');
    App.schalteProjektKostenAnzeige('rechnungen', 'geplant');
    assert.deepEqual(Array.from(App.fpZustand.rechnungen.anzeige), ['zugeordnet']);
});

test('jeder Klick beginnt wieder auf Seite 1 - nur in dieser Liste', () => {
    const { App } = ladeApp();
    App.fpZustand.rechnungen.seite = 4;
    App.fpZustand.budget.seite = 2;
    App.schalteProjektKostenAnzeige('rechnungen', 'zugeordnet');
    assert.equal(App.fpZustand.rechnungen.seite, 1);
    assert.equal(App.fpZustand.budget.seite, 2);
});

// =====================================================================
// 4. Zusammen mit den anderen Filtern
// =====================================================================

test('Schalter und Suche gelten zusammen', () => {
    const { mit } = ladeApp({ 'fp-search': 'huber' });
    assert.deepEqual(mit('zugeordnet').rechnungen, [501]);
});

test('Schalter und Kontrolle: der Stand der Rechnung grenzt weiter ein', () => {
    const { mit } = ladeApp({ 'fp-filter-kontrolle': 'kontrolliert' });
    assert.deepEqual(mit('nicht_zugeordnet'), { rechnungen: [501], geplante: ALLE_GEPLANTEN, manuelleIst: [] });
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
    assert.ok(!mit('zugeordnet').rechnungen.includes(504));
    assert.ok(!mit('nicht_zugeordnet').rechnungen.includes(504));
});

test('gefilterteProjektKosten laesst die Seite stehen, erst ein Filterwechsel springt auf Seite 1', () => {
    const { App } = ladeApp();
    App.fpZustand.rechnungen.seite = 3;
    const ergebnis = App.gefilterteProjektKosten();
    assert.equal(App.fpZustand.rechnungen.seite, 3);
    assert.equal(ergebnis.rechnungen.length, 3);
    App.wendeProjektKostenFilterAn();
    assert.equal(App.fpZustand.rechnungen.seite, 1);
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

test('jede Liste hat ihre drei Schalter, "Geplant" und "IST" gibt es nicht mehr', () => {
    assert.doesNotMatch(APP_HTML, /id="fp-filter-type"/);
    for (const [liste, praefix] of [['budget', 'fp-b-'], ['rechnungen', 'fp-']]) {
        const start = APP_HTML.indexOf(`<div class="filter-chips" id="${praefix}filter-anzeige"`);
        assert.notEqual(start, -1, liste);
        const gruppe = APP_HTML.slice(start, APP_HTML.indexOf('</div>', start));
        const gefunden = [...gruppe.matchAll(/<button type="button" class="filter-chip( active)?" data-anzeige="(\w*)" aria-pressed="(true|false)" onclick="App\.schalteProjektKostenAnzeige\('(\w+)', '(\w*)'\)" data-i18n="[\w.]+" data-i18n-title="[\w.]+" title="[^"]+">[^<]+<\/button>/g)];
        assert.deepEqual(gefunden.map((m) => m[2]), SCHALTER, liste);
        gefunden.forEach((m) => {
            assert.equal(m[4], liste, 'ein Schalter bedient die andere Liste');
            assert.equal(m[2], m[5], 'data-anzeige und onclick nennen verschiedene Schalter');
        });
        // Am Anfang ist nur "Alle" aktiv
        assert.deepEqual(gefunden.map((m) => [!!m[1], m[3]]), [[true, 'true'], [false, 'false'], [false, 'false']]);
        assert.ok(APP_HTML.includes(`role="group" aria-labelledby="${praefix}anzeige-label"`));
    }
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
    const schluessel = new Set();
    for (const praefix of ['fp-b-', 'fp-']) {
        const start = APP_HTML.indexOf(`id="${praefix}anzeige-label"`);
        const block = APP_HTML.slice(start - 200, APP_HTML.indexOf('</div>', APP_HTML.indexOf(`id="${praefix}filter-anzeige"`)));
        [...block.matchAll(/data-i18n(?:-title)?="(\w+\.\w+)"/g)].forEach((m) => schluessel.add(m[1]));
    }
    assert.ok(schluessel.size >= 11, [...schluessel].join(', '));

    const texte = {};
    for (const sprache of ['de', 'it', 'en']) {
        const sandbox = {};
        vm.createContext(sandbox);
        vm.runInContext(fs.readFileSync(path.join(WURZEL, 'public', 'js', 'translations', `${sprache}.js`), 'utf8')
            + `\n;globalThis.__t = translations_${sprache};`, sandbox);
        texte[sprache] = sandbox.__t.projectDetails;
        const hole = (s) => s.split('.').reduce((o, teil) => (o || {})[teil], sandbox.__t);
        const fehlen = [...schluessel].filter((s) => typeof hole(s) !== 'string' || !hole(s));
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
