// =====================================================================
// Einnahmen zaehlen nicht als IST-Kosten
// =====================================================================
//
// Gemeldet am 27.10.2026 mit einem Bildschirmfoto der Kostenliste
// eines Projekts, in der eine Buchung der Aut.Prov.Bozen ueber
// 36.100 EUR stand ("Foerderung kulturellen Investitionen 2026 -
// EINRICHTUNG"): "aber das sind einnahmen keine kosten".
//
// Die Buchung liegt auf einem Ertragskonto. Die Zuordnung zum Projekt
// stimmt - sie gehoert nur auf die andere Seite.
//
// Abgrenzung wie in api/routes/liquiditaet.js: Ertraege sind 600-679
// und 840-849. 71x (Personal), 72x (Abschreibungen) und 73x
// (Bestandsveraenderungen) sind dort nur aus der Liquiditaet
// ausgenommen - Kosten bleiben sie, und hier zaehlen sie mit.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP_JS = path.join(__dirname, '..', '..', 'public', 'js', 'app.js');
const ADAPTER_JS = path.join(__dirname, '..', '..', 'public', 'js', 'data-adapter.js');

function ladeApp() {
    const sandbox = {
        document: { addEventListener() {}, querySelectorAll: () => [], getElementById: () => null },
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
    return sandbox.__App;
}

const PROJEKT = { id: 'uuid-i', datevId: '', name: '2026 - Strukturkosten' };

const BUCHUNGEN = [
    { id: 1, projektId: 'uuid-i', kontoNr: '680100', betrag: 1000 },   // Kosten
    { id: 2, projektId: 'uuid-i', kontoNr: '600151', betrag: 36100 },  // Erloes
    { id: 3, projektId: 'uuid-i', kontoNr: '840200', betrag: 500 },    // Finanzertrag
    { id: 4, projektId: 'uuid-i', kontoNr: '710100', betrag: 2000 },   // Personal = Kosten
    { id: 5, projektId: 'uuid-i', kontoNr: '720100', betrag: 300 },    // Abschreibung = Kosten
    { id: 6, projektId: 'uuid-i', kontoNr: '680900', betrag: 60 }      // Kosten
];

test('Ertragskonten werden erkannt', () => {
    const App = ladeApp();
    assert.equal(App.istErloesBuchung({ kontoNr: '600151051' }), true, '600 = Erloes');
    assert.equal(App.istErloesBuchung({ kontoNr: '679999' }), true, '679 = Erloes');
    assert.equal(App.istErloesBuchung({ kontoNr: '840200' }), true, '840 = Finanzertrag');
    assert.equal(App.istErloesBuchung({ konto_nr: '600151051' }), true, 'auch konto_nr aus der API');

    assert.equal(App.istErloesBuchung({ kontoNr: '680100' }), false, '68x ist Aufwand');
    assert.equal(App.istErloesBuchung({ kontoNr: '710100' }), false, 'Personal ist Kosten');
    assert.equal(App.istErloesBuchung({ kontoNr: '720100' }), false, 'Abschreibung ist Kosten');
    assert.equal(App.istErloesBuchung({ kontoNr: '730100' }), false, 'Bestandsveraenderung ist Kosten');
    assert.equal(App.istErloesBuchung({ kontoNr: '' }), false);
    assert.equal(App.istErloesBuchung({}), false);
    assert.equal(App.istErloesBuchung(null), false);
    assert.equal(App.istErloesBuchung({ kontoNr: 'XX' }), false, 'kein Zahlenkonto');
});

test('die IST-Summe eines Projekts laesst Einnahmen aus', () => {
    const App = ladeApp();
    const kosten = App.kostenZuProjekt(BUCHUNGEN, PROJEKT);
    const ist = kosten.reduce((s, r) => s + r.betrag, 0);

    assert.equal(ist, 3360, '1000 + 2000 + 300 + 60, ohne 36100 und 500');
    assert.ok(!kosten.some(r => r.id === 2), 'Foerderung steht in den Kosten');
});

test('die Einnahmen des Projekts sind separat abrufbar', () => {
    const App = ladeApp();
    const erloese = App.erloeseZuProjekt(BUCHUNGEN, PROJEKT);
    assert.deepEqual(erloese.map(r => r.id), [2, 3]);
});

test('zusammen ergeben Kosten und Einnahmen wieder alle Buchungen', () => {
    const App = ladeApp();
    const alle = App.buchungenZuProjekt(BUCHUNGEN, PROJEKT).length;
    const summe = App.kostenZuProjekt(BUCHUNGEN, PROJEKT).length
        + App.erloeseZuProjekt(BUCHUNGEN, PROJEKT).length;
    assert.equal(summe, alle, 'eine Buchung ist verschwunden oder doppelt');
});

test('die Kostentabelle des Projekts bekommt nur Kosten', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    // Seit dem 18.11.2026 zeichnet loadProjectDetails die Tabelle mit
    // dem Ergebnis von gefilterteProjektKosten() - und dort werden die
    // Einnahmen als Erstes ausgelassen. Bis dahin tat das nur der Weg
    // beim Oeffnen; nach jedem Filtern standen die Einnahmen wieder in
    // der Tabelle (siehe projekt-kosten-anzeige.test.js).
    assert.ok(quelle.includes('this.displayProjectCosts(gefiltert.rechnungen,'),
        'displayProjectCosts bekommt nicht das gefilterte Ergebnis');
    assert.match(quelle,
        /gefilterteProjektKosten\(\) \{[\s\S]{0,4000}?const rechnungen = \(this\.currentProjectRechnungen \|\| \[\]\)\s*\.filter\(r => !this\.istErloesBuchung\(r\)\)/,
        'displayProjectCosts bekaeme wieder alle Buchungen');
    // Seit 16.12.2026 ist die Kategorie-Auswertung die Karte
    // "Nach Kostentyp: Budget, Geplant, IST" (renderBudgetPositionen)
    assert.ok(quelle.includes('this.renderBudgetPositionen(project, manuelleKosten, kostenBuchungen)'),
        'die Kategorie-Auswertung bekaeme wieder alle Buchungen');
});

test('die gebuchten Einnahmen landen in der Einnahmen-Tabelle', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    assert.ok(quelle.includes('this.ladeProjektEinnahmen(projectId, erloesBuchungen,'),
        'die Ertragsbuchungen werden der Einnahmen-Ansicht nicht uebergeben');
});

test('Adapter und App benutzen dieselbe Abgrenzung', () => {
    const App = ladeApp();
    const adapter = fs.readFileSync(ADAPTER_JS, 'utf8');
    assert.ok(adapter.includes('istErloesKonto'), 'Adapter kennt keine Ertragskonten');
    assert.ok(adapter.includes('ist_erloes:'), 'getProjectCosts markiert Einnahmen nicht');

    // Gleiche Grenzen - sonst weicht das Reporting von der Projektseite ab
    const sandbox = { console: { log() {}, warn() {}, error() {} } };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    const anfang = adapter.indexOf('    istErloesKonto(kontoNr) {');
    const ende = adapter.indexOf('\n    },', anfang);
    vm.runInContext('globalThis.f = function (kontoNr) {'
        + adapter.slice(adapter.indexOf('{', anfang) + 1, ende) + '};', sandbox);

    for (const konto of ['600151051', '679999', '840200', '680100', '710100', '720100', '', 'XX']) {
        assert.equal(sandbox.f(konto), App.istErloesBuchung({ kontoNr: konto }),
            `Adapter und App sind sich bei ${konto} uneinig`);
    }
});
