// =====================================================================
// Die Kosten eines Projekts ohne DATEV-Kostenstelle
// =====================================================================
//
// Gemeldet am 27.10.2026, mit einem Bildschirmfoto der Liste, in der
// mehrere Bewegungen dem Projekt "2026 - Strukturkosten" zugewiesen
// sind: "es sind keine kosten drin bei dem projekt strukturkosten?
// geht das nur mit rechnungen weil hier sind zuweisungen".
//
// Nein, es liegt nicht an den Rechnungen. An fuenf Stellen wurde die
// Zuordnung nur gegen project.datevId verglichen:
//
//   Dashboard, Projektliste, Projekt-Detailseite, CSV-Export, Forecast
//
// Das Dropdown in der Bewegungsliste schreibt aber
// project.datevId || project.id - ein Projekt ohne Kostenstelle
// bekommt also die UUID in die Buchung. Die Zuordnung sah richtig aus,
// und ueberall sonst stand IST 0.
//
// Das ist dieselbe Ursache wie in getProjectCosts (behoben am
// 27.10.2026 mit 9fce7ad), nur an fuenf weiteren Stellen - deshalb
// jetzt ein gemeinsamer Helfer statt fuenf Vergleiche.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP_JS = path.join(__dirname, '..', '..', 'public', 'js', 'app.js');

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
    return { App: sandbox.__App, sandbox };
}

const AUSSTELLUNG = { id: 'uuid-a', datevId: '2601', name: 'Ausstellung' };
const INTERN = { id: 'uuid-i', datevId: '', name: '2026 - Strukturkosten' };

const BEWEGUNGEN = [
    { id: 1, projektId: '2601', betrag: 100 },                 // ueber Kostenstelle
    { id: 2, projektId: 'uuid-i', betrag: 193 },               // ueber UUID
    { id: 3, projektId: 'uuid-i', betrag: 57 },
    { id: 4, projektId: null, betrag: 900 },                   // nicht zugeordnet
    { id: 5, projektId: '', betrag: 40 },                      // leer
    { id: 6, projektId: 'uuid-i', betrag: 10, isSupabaseOnly: true } // PDF ohne Buchung
];

// ---------------------------------------------------------------------

test('ein Projekt ohne Kostenstelle findet seine Buchungen ueber die UUID', () => {
    const { App } = ladeApp();
    const treffer = App.buchungenZuProjekt(BEWEGUNGEN, INTERN);

    assert.equal(JSON.stringify(treffer.map((r) => r.id)), '[2,3]');
    const summe = treffer.reduce((n, r) => n + r.betrag, 0);
    assert.equal(summe, 250, 'genau das stand vorher als 0 da');
});

test('ein Projekt mit Kostenstelle findet seine Buchungen weiter darueber', () => {
    const { App } = ladeApp();
    const treffer = App.buchungenZuProjekt(BEWEGUNGEN, AUSSTELLUNG);
    assert.equal(JSON.stringify(treffer.map((r) => r.id)), '[1]');
});

test('nicht zugeordnete Buchungen bleiben draussen', () => {
    // Der gefaehrliche Fall: das interne Projekt hat datevId '' - ein
    // Vergleich ohne Absicherung wuerde jede Buchung ohne Zuordnung
    // einsammeln und als Kosten des Projekts ausweisen.
    const { App } = ladeApp();
    const treffer = App.buchungenZuProjekt(BEWEGUNGEN, INTERN).map((r) => r.id);
    assert.ok(!treffer.includes(4));
    assert.ok(!treffer.includes(5));
});

test('PDFs ohne DATEV-Buchung zaehlen nicht mit', () => {
    // Sonst stuende dieselbe Rechnung zweimal in den Kosten.
    const { App } = ladeApp();
    assert.ok(!App.buchungenZuProjekt(BEWEGUNGEN, INTERN).map((r) => r.id).includes(6));
});

test('ein Projekt ohne jede Kennung sammelt nichts ein', () => {
    const { App } = ladeApp();
    assert.equal(App.buchungenZuProjekt(BEWEGUNGEN, { name: 'Neu' }).length, 0);
    assert.equal(App.buchungenZuProjekt(BEWEGUNGEN, null).length, 0);
});

test('projektKennungen liefert Kostenstelle und UUID, ohne Leeres', () => {
    const { App } = ladeApp();
    assert.equal(JSON.stringify(App.projektKennungen(AUSSTELLUNG)), '["2601","uuid-a"]');
    assert.equal(JSON.stringify(App.projektKennungen(INTERN)), '["uuid-i"]');
    assert.equal(JSON.stringify(App.projektKennungen({ datevId: '  ', id: null })), '[]');
});

test('alle fuenf Stellen benutzen denselben Helfer', () => {
    // Dashboard, Projektliste, Detailseite, CSV-Export, Forecast.
    // Fuenf eigene Vergleiche waren der Grund, dass der Fehler an
    // einer Stelle behoben und an vier weiteren stehen geblieben ist.
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const treffer = quelle.match(/this\.buchungenZuProjekt\(/g) || [];
    assert.ok(treffer.length >= 5, `nur ${treffer.length} Verwendungen gefunden`);

    assert.doesNotMatch(quelle, /String\(r\.projektId\) === String\(project\.datevId\)/,
        'es gibt noch einen eigenen Vergleich gegen datevId');
});
