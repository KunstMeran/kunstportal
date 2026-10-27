// =====================================================================
// Kostentypen passen zur Art des Projekts
// =====================================================================
//
// Gewuenscht am 27.10.2026: "immer wenns eine ausstellung ist dann bei
// kostentyp die kostenstelle mit 5 und bei internen die vor 5".
// Wenige Stunden spaeter praezisiert: "bei den ausstellungen nur die
// mit 5 und bei den internen eigentlich alle". Die Einschraenkung gilt
// also nur in eine Richtung - siehe den zweiten Test.
//
// Die 5xxx sind die Kosten einer Ausstellung (Kuratorenhonorare,
// Transport, Publikation), alles davor sind die laufenden Kosten des
// Hauses (Personal, Miete, Betriebsspesen, Beratungen, Spesen,
// Werbung, Shop) und 6000 die Investitionen.
//
// Seit die Kostenstellen aus Barbaras Excel in cost_types stehen
// (20261027_kostenstellen-ergaenzen.sql) sind es ueber 60 Eintraege.
// Ohne Filter stuende bei einer Ausstellung "Miete Kunsthaus" zur
// Auswahl - ein Vertipper, kein Sonderfall. Umgekehrt gilt das nicht:
// ein internes Projekt kann ein Kuenstlerhonorar tragen, etwa fuer ein
// Rahmenprogramm ohne eigene Ausstellung.
//
// Ohne Projekt wird nicht gefiltert: dann ist nicht entschieden,
// worum es geht.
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
    { id: '1100', name: 'Festes Team', gruppe: '1000 Personal', active: true },
    { id: '2111', name: 'Miete Kunsthaus', gruppe: '2100 Mieten', active: true },
    { id: '2212', name: 'Strom', gruppe: '2200 Betriebsspesen', active: true },
    { id: '5101', name: 'Kuratorenhonorare', gruppe: '5000 Ausstellungen/Projekte', active: true },
    { id: '5102', name: 'Künstlerhonorare', gruppe: '5000 Ausstellungen/Projekte', active: true },
    { id: '6000', name: 'Investitionen', gruppe: '6000 Investitionen', active: true }
];

const PROJEKTE = [
    { id: 'uuid-a', datevId: '2601', name: 'Ausstellung Frühjahr', istAusstellung: true },
    { id: 'uuid-i', datevId: '', name: 'Verwaltung 2026', istAusstellung: false }
];

function baueSandbox(elemente = {}) {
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
    return sandbox;
}

function ladeApp(elemente = {}) {
    const sandbox = baueSandbox(elemente);
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;',
        sandbox, { filename: 'app.js' });

    const dmSandbox = baueSandbox();
    vm.createContext(dmSandbox);
    vm.runInContext(fs.readFileSync(DATA_JS, 'utf8') + '\n;globalThis.__DM = DataManager;',
        dmSandbox, { filename: 'data.js' });
    const DM = dmSandbox.__DM;
    DM.getCostTypes = () => COST_TYPES;
    DM.getActiveCostTypes = () => COST_TYPES;

    const App = sandbox.__App;
    App.cachedProjekteForRechnungen = PROJEKTE;
    sandbox.DataManager = DM;
    return { App, sandbox, DM };
}

// ---------------------------------------------------------------------

test('eine Ausstellung bekommt nur die 5xxx', () => {
    const { App, DM } = ladeApp();
    const ids = App.kostentypOptionenFuerProjekt(PROJEKTE[0], DM.getKostentypOptionen())
        .map((o) => o.id);
    assert.equal(JSON.stringify(ids), '["5101","5102"]');
});

test('ein internes Projekt bekommt alle Kostentypen', () => {
    // Erste Fassung waren es nur die vor 5. Praezisiert am 27.10.2026:
    // "bei den internen eigentlich alle". Ein internes Projekt kann
    // sehr wohl Kosten tragen, die nach Ausstellung aussehen.
    const { App, DM } = ladeApp();
    const alle = DM.getKostentypOptionen();
    const ids = App.kostentypOptionenFuerProjekt(PROJEKTE[1], alle).map((o) => o.id);

    assert.equal(ids.length, alle.length);
    assert.ok(ids.includes('5101'));
    assert.ok(ids.includes('1100'));
});

test('6000 Investitionen steht intern zur Auswahl', () => {
    const { App, DM } = ladeApp();
    const ids = App.kostentypOptionenFuerProjekt(PROJEKTE[1], DM.getKostentypOptionen())
        .map((o) => o.id);
    assert.ok(ids.includes('6000'));
});

test('die Einschraenkung gilt nur fuer Ausstellungen', () => {
    // Die Asymmetrie ist der Punkt: in einer Ausstellung hat eine
    // Miete nichts verloren, umgekehrt ist es kein Fehler.
    const { App, DM } = ladeApp();
    const alle = DM.getKostentypOptionen();
    assert.ok(App.kostentypOptionenFuerProjekt(PROJEKTE[0], alle).length < alle.length);
    assert.equal(App.kostentypOptionenFuerProjekt(PROJEKTE[1], alle).length, alle.length);
});

test('ohne Projekt bleibt die ganze Liste', () => {
    const { App, DM } = ladeApp();
    const alle = DM.getKostentypOptionen();
    assert.equal(App.kostentypOptionenFuerProjekt(null, alle).length, alle.length);
});

test('ein Projekt ohne gesetzte Art gilt als Ausstellung', () => {
    // Bestandsdaten: ist_ausstellung hat DEFAULT true, und wo nichts
    // steht, war es bisher ueberall eine Ausstellung.
    const { App, DM } = ladeApp();
    const ids = App.kostentypOptionenFuerProjekt({ id: 'x', name: 'Alt' }, DM.getKostentypOptionen())
        .map((o) => o.id);
    assert.equal(JSON.stringify(ids), '["5101","5102"]');
});

// ---------------------------------------------------------------------
// Die Kennung aus der Buchung
// ---------------------------------------------------------------------

test('die Kostenstelle findet das Projekt', () => {
    // datev_bookings.projekt_id enthaelt die DATEV-Kostenstelle ...
    const { App } = ladeApp();
    assert.equal(App.projektZuKennung('2601').name, 'Ausstellung Frühjahr');
});

test('die UUID findet das Projekt auch', () => {
    // ... und bei einem Projekt ohne Kostenstelle dessen UUID.
    const { App } = ladeApp();
    assert.equal(App.projektZuKennung('uuid-i').name, 'Verwaltung 2026');
});

test('eine unbekannte Kennung ergibt kein Projekt', () => {
    const { App } = ladeApp();
    assert.equal(App.projektZuKennung('9999'), null);
    assert.equal(App.projektZuKennung(''), null);
    assert.equal(App.projektZuKennung(null), null);
});

test('ein leeres datevId trifft nicht jede Buchung ohne Kostenstelle', () => {
    // Das interne Projekt hat datevId: '' - ein Vergleich ohne
    // Absicherung wuerde es fuer jede Buchung ohne Kostenstelle
    // zurueckgeben.
    const { App } = ladeApp();
    assert.equal(App.projektZuKennung(''), null);
});

// ---------------------------------------------------------------------
// Der gesetzte Wert bleibt sichtbar
// ---------------------------------------------------------------------

test('ein nicht passender Kostentyp verschwindet nicht aus der Maske', () => {
    // Sonst zeigte das Feld "nicht zugeordnet" und das naechste
    // Speichern wuerde den Kostentyp loeschen.
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const stelle = quelle.indexOf('const projektDerRechnung = this.projektZuKennung');
    assert.ok(stelle > -1, 'die Detailmaske filtert nicht nach Projekt');
    const abschnitt = quelle.slice(stelle, stelle + 1400);
    assert.match(abschnitt, /querySelector\(`option\[value="\$\{CSS\.escape\(rechnung\.kostentyp\)\}"\]`\)/,
        'der gespeicherte Wert muss nachgetragen werden, wenn er fehlt');
    assert.ok(abschnitt.indexOf('kostentypSelect.innerHTML')
        < abschnitt.indexOf('querySelector(`option'),
        'erst die Liste bauen, dann den fehlenden Wert nachtragen - sonst wird er wieder weggeworfen');
});

test('die Massen-Zuweisung filtert ebenfalls nach dem Projekt', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    // Die Definition, nicht den Aufruf weiter oben
    const stelle = quelle.indexOf('    populateMassKostentypDropdown() {');
    assert.ok(stelle > -1, 'populateMassKostentypDropdown nicht gefunden');
    const koerper = quelle.slice(stelle, stelle + 1200);
    assert.match(koerper, /kostentypOptionenFuerProjekt/);
});

test('der Filter in der Liste bleibt vollstaendig', () => {
    // Er filtert, er weist nichts zu - eine Einschraenkung waere dort
    // nur im Weg.
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const stelle = quelle.indexOf("document.getElementById('rechnung-filter-kostentyp')");
    const koerper = quelle.slice(stelle, stelle + 400);
    assert.doesNotMatch(koerper, /kostentypOptionenFuerProjekt/);
});
