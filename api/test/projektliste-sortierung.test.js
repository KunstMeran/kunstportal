// =====================================================================
// Projektliste: alle Spalten sortierbar
// =====================================================================
//
// Gemeldet am 26.10.2026: "bei den projekten sollte man alle spalten
// sortieren koennen". Vorher war die Liste fest nach created_at DESC
// sortiert, wie die API sie liefert.
//
// Geprueft wird dreierlei, weil genau das die Stolperstellen sind:
//
//  1. Sortiert wird auf der ganzen Liste, nicht auf der sichtbaren
//     Seite. Sonst ordnet ein Klick nur die aktuellen 20 Zeilen.
//  2. Leere Werte landen immer am Ende - auch beim Umschalten der
//     Richtung. Ein Projekt ohne Startdatum soll nicht vor dem
//     aeltesten Projekt stehen.
//  3. Ohne gewaehlte Spalte bleibt die Reihenfolge der API unberuehrt.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP_JS = path.join(__dirname, '..', '..', 'public', 'js', 'app.js');
const APP_HTML = path.join(__dirname, '..', '..', 'public', 'app.html');

// Spalten, die der Tabellenkopf anbietet. Bleibt die Liste und der
// Kopf auseinander, faellt der letzte Test.
const SPALTEN = ['name', 'location', 'status', 'startDate', 'endDate',
    'budget', 'geplanteKosten', 'verfuegbarGeplant', 'istKosten', 'verfuegbar', 'updated'];

function ladeApp() {
    const code = fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;';
    const sandbox = {
        document: { addEventListener() {}, querySelectorAll: () => [], getElementById: () => null },
        window: {}, console, setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {} },
        navigator: { language: 'de' }
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox, { filename: 'app.js' });
    return sandbox.__App;
}

const PROJEKTE = [
    { name: 'Zebra', location: 'Meran', status: 'active', startDate: '2026-05-01', endDate: '2026-06-01', budget: 100, istKosten: 10, verfuegbar: 90, updated_at: '2026-03-01T10:00:00Z' },
    { name: 'Alpha', location: 'Bozen', status: 'planned', startDate: null, endDate: null, budget: 300, istKosten: 0, verfuegbar: 300, updated_at: null },
    { name: 'Mitte', location: 'Brixen', status: 'done', startDate: '2025-01-15', endDate: '2025-02-20', budget: 200, istKosten: 50, verfuegbar: 150, updated_at: '2026-01-01T10:00:00Z' }
];

function sortiert(App, spalte, richtung) {
    App.allProjects = PROJEKTE.map((p) => ({ ...p }));
    App.projectsSortColumn = spalte;
    App.projectsSortDirection = richtung;
    App.sortiereProjekte();
    return App.allProjects.map((p) => p.name);
}

test('Text, Zahlen und Daten sortieren in beide Richtungen', () => {
    const App = ladeApp();
    assert.deepEqual(sortiert(App, 'name', 'asc'), ['Alpha', 'Mitte', 'Zebra']);
    assert.deepEqual(sortiert(App, 'name', 'desc'), ['Zebra', 'Mitte', 'Alpha']);
    assert.deepEqual(sortiert(App, 'budget', 'asc'), ['Zebra', 'Mitte', 'Alpha']);
    assert.deepEqual(sortiert(App, 'budget', 'desc'), ['Alpha', 'Mitte', 'Zebra']);
    assert.deepEqual(sortiert(App, 'startDate', 'asc'), ['Mitte', 'Zebra', 'Alpha']);
    assert.deepEqual(sortiert(App, 'updated', 'desc'), ['Zebra', 'Mitte', 'Alpha']);
});

test('leere Werte stehen in beiden Richtungen am Ende', () => {
    const App = ladeApp();
    // Alpha hat kein Startdatum und kein updated_at.
    assert.equal(sortiert(App, 'startDate', 'asc').at(-1), 'Alpha');
    assert.equal(sortiert(App, 'startDate', 'desc').at(-1), 'Alpha');
    assert.equal(sortiert(App, 'updated', 'asc').at(-1), 'Alpha');
    assert.equal(sortiert(App, 'updated', 'desc').at(-1), 'Alpha');
});

test('ohne gewaehlte Spalte bleibt die Reihenfolge der API', () => {
    const App = ladeApp();
    assert.deepEqual(sortiert(App, '', 'asc'), ['Zebra', 'Alpha', 'Mitte']);
});

test('sortProjects springt auf Seite 1 zurueck', () => {
    // Sonst steht man nach dem Sortieren auf Seite 4 einer neu
    // geordneten Liste und sieht scheinbar nichts Sortiertes.
    const App = ladeApp();
    App.allProjects = PROJEKTE.map((p) => ({ ...p }));
    App.currentProjectsPage = 4;
    App.displayProjects = () => {};   // kein DOM im Test
    App.sortProjects('name');
    assert.equal(App.currentProjectsPage, 1);
});

test('erneuter Klick auf dieselbe Spalte dreht die Richtung', () => {
    const App = ladeApp();
    App.displayProjects = () => {};
    App.projectsSortColumn = '';
    App.sortProjects('name');
    const erste = App.projectsSortDirection;
    App.sortProjects('name');
    assert.notEqual(App.projectsSortDirection, erste);
    App.sortProjects('name');
    assert.equal(App.projectsSortDirection, erste);
});

test('jede Spalte im Tabellenkopf hat einen Sortierwert', () => {
    const App = ladeApp();
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const projektAnsicht = html.slice(html.indexOf('id="view-projekte"'),
        html.indexOf('id="view-rechnungen"'));

    const imKopf = [...projektAnsicht.matchAll(/data-sort="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(imKopf.length > 0, 'kein sortierbarer Spaltenkopf in der Projektansicht gefunden');
    assert.deepEqual(imKopf, SPALTEN,
        'Tabellenkopf und erwartete Spaltenliste weichen ab');

    // projektSortierwert gibt fuer unbekannte Spalten null zurueck -
    // die Spalte waere dann klickbar, aber ohne Wirkung.
    const beispiel = PROJEKTE[0];
    for (const spalte of imKopf) {
        assert.notEqual(App.projektSortierwert(beispiel, spalte), null,
            `Spalte "${spalte}" ist klickbar, liefert aber keinen Sortierwert`);
    }
    assert.equal(App.projektSortierwert(beispiel, 'gibtsnicht'), null,
        'Gegenprobe greift nicht - dann sagt die Pruefung oben nichts aus');
});

test('jeder sortierbare Kopf ruft auch App.sortProjects auf', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const projektAnsicht = html.slice(html.indexOf('id="view-projekte"'),
        html.indexOf('id="view-rechnungen"'));
    const koepfe = [...projektAnsicht.matchAll(/<th[^>]*data-sort="([^"]+)"[^>]*>/g)];
    assert.equal(koepfe.length, SPALTEN.length);
    for (const [kopf, spalte] of koepfe) {
        assert.ok(kopf.includes(`App.sortProjects('${spalte}')`),
            `Kopf "${spalte}" hat data-sort, aber keinen passenden onclick`);
        assert.ok(kopf.includes('class="sortable"'),
            `Kopf "${spalte}" fehlt die Klasse sortable - kein Pfeil, kein Zeiger`);
    }
});

test('Start und Ende stehen in der Projektliste', () => {
    // Gemeldet: "bei der projektauflistung sollte das start u das
    // enddatum der projekte sichtbar sein"
    const appJs = fs.readFileSync(APP_JS, 'utf8');
    const zeilenbau = appJs.slice(appJs.indexOf('displayProjects: function()'),
        appJs.indexOf('renderProjectsPagination: function('));
    assert.ok(zeilenbau.includes('this.formatDate(project.startDate)'),
        'Startdatum wird in der Projektzeile nicht ausgegeben');
    assert.ok(zeilenbau.includes('this.formatDate(project.endDate)'),
        'Enddatum wird in der Projektzeile nicht ausgegeben');
});
