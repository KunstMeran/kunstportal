// =====================================================================
// Kosten erfassen: die Projekt-Auswahl ist nie leer
// =====================================================================
//
// Gemeldet am 18.11.2026: im Popup "Kosten erfassen" laesst sich unter
// "Projekt" nichts auswaehlen, das Feld darunter (Lieferant) geht.
//
// Ursache: das Popup nahm die Projekte aus App.allProjectsUnfiltered.
// Diese Liste fuellt nur die Ansicht "Projekte" (loadProjects). Wer ein
// Projekt ueber das Dashboard (die Startseite) oder ueber die Einnahmen
// oeffnet, hat sie nicht. In der Auswahl stand dann nur "Bitte
// waehlen...", und weil das Feld Pflicht ist, liessen sich die Kosten
// nicht speichern. Beim Bearbeiten war die Auswahl ganz leer.
// Der Lieferant kommt aus einer Liste, die schon beim Start geladen
// wird - deshalb ging dieses Feld.
//
// Jetzt: fuelleKostenProjektAuswahl nimmt die Liste der Ansicht, wenn es
// sie gibt (Popup steht ohne Wartezeit), und laedt sonst vom Server
// nach. Das Projekt, aus dem das Popup geoeffnet wurde, ist immer
// waehlbar.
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

const P1 = { id: 'p1', name: 'Ausstellung Frangi', pl1: 'rossi', pl2: '', pl3: '' };
const P2 = { id: 'p2', name: 'Sommerfest', pl1: '', pl2: '', pl3: '' };
const BENUTZER = [{ id: 'u1', username: 'rossi', displayName: 'Anna Rossi' }];

/**
 * Stellvertreter fuer ein DOM-Element. Bei einer Auswahl bestimmt wie im
 * Browser die Option mit "selected" den Wert, sonst die erste Option.
 */
function element() {
    const el = {
        value: '', textContent: '', placeholder: '', style: {}, dataset: {},
        classList: { add() {}, remove() {}, toggle() {} },
        reset() {}
    };
    let html = '';
    Object.defineProperty(el, 'innerHTML', {
        get: () => html,
        set(wert) {
            html = String(wert);
            const gewaehlt = html.match(/<option value="([^"]*)" selected/);
            const erste = html.match(/<option value="([^"]*)"/);
            el.value = gewaehlt ? gewaehlt[1] : (erste ? erste[1] : '');
        }
    });
    return el;
}

/**
 * Laedt app.js in eine Sandbox.
 * server: was der Server liefert - { liste: [...], einzeln: {id: projekt} }
 */
function ladeApp(server = {}) {
    const elemente = {};
    const aufrufe = { getProjects: 0, getProjectById: 0 };
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            querySelector: () => element(),
            getElementById: (id) => elemente[id] || (elemente[id] = element()),
            // escapeHtml arbeitet ueber textContent/innerHTML eines Elements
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
    App.allUsers = BENUTZER;
    App.allProjectsUnfiltered = [];
    sandbox.DataManager = {
        getActiveCostTypes: () => [],
        getKostentypOptionen: () => [],
        getKostentypGruppen: () => [],
        getKostentypName: () => '',
        getActiveSuppliers: () => [],
        getProjects: async () => {
            aufrufe.getProjects++;
            if (server.wartezeit) await new Promise((r) => setTimeout(r, server.wartezeit));
            if (server.fehler) throw new Error('Server nicht erreichbar');
            return server.liste || [];
        },
        getProjectById: async (id) => {
            aufrufe.getProjectById++;
            return (server.einzeln || {})[id] || (server.liste || []).find((p) => p.id === id) || null;
        }
    };
    sandbox.Auth = { getCurrentUser: async () => ({ id: 'u1' }) };
    return { App, elemente, aufrufe };
}

const warte = (ms = 20) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------
// Der gemeldete Fall
// ---------------------------------------------------------------------

test('Projekt ueber das Dashboard geoeffnet: Auswahl wird nachgeladen, Projekt ist gewaehlt', async () => {
    const { App, elemente, aufrufe } = ladeApp({ liste: [P1, P2] });
    // allProjectsUnfiltered ist leer - die Ansicht "Projekte" war nie offen
    App.showNewCostForm('p1');
    await warte();

    const select = elemente['cost-project'];
    assert.match(select.innerHTML, /<option value="p1" selected>Ausstellung Frangi<\/option>/);
    assert.match(select.innerHTML, /<option value="p2">Sommerfest<\/option>/);
    assert.equal(select.value, 'p1', 'das Projekt, aus dem das Popup kommt, ist nicht gewaehlt');
    assert.equal(aufrufe.getProjects, 1);
});

test('nach dem Nachladen stehen auch die PL-Namen des Projekts da', async () => {
    const { App, elemente } = ladeApp({ liste: [P1, P2] });
    App.showNewCostForm('p1');
    await warte();

    const pl = elemente['cost-pl'];
    assert.match(pl.innerHTML, /<option value="PL1">Anna Rossi \(PL1\)<\/option>/);
    assert.equal(pl.value, 'PL1', 'der angemeldete PL wird nicht vorgeschlagen');
});

test('Kosten bearbeiten: Auswahl ist nicht leer, das Projekt der Buchung ist gewaehlt', async () => {
    const { App, elemente } = ladeApp({ liste: [P1, P2] });
    App.currentProjectManuelleKosten = [{
        id: 'c-1', projectId: 'p2', type: 'ist', category: 'transport',
        plCategory: 'PL1', description: 'Spedition', amount: 100, date: '2026-11-13'
    }];
    App.editCost('c-1');
    await warte();

    const select = elemente['cost-project'];
    assert.match(select.innerHTML, /<option value="p2" selected>Sommerfest<\/option>/);
    assert.equal(select.value, 'p2');
    assert.doesNotMatch(select.innerHTML, /<option value="">/,
        'beim Bearbeiten gibt es kein "Bitte waehlen..."');
});

// ---------------------------------------------------------------------
// Der bisherige Weg bleibt schnell
// ---------------------------------------------------------------------

test('Projekt ueber die Projektliste geoeffnet: sofort gefuellt, kein Serveraufruf', async () => {
    const { App, elemente, aufrufe } = ladeApp({ liste: [P1, P2] });
    App.allProjectsUnfiltered = [P1, P2];
    App.showNewCostForm('p1');

    // ohne zu warten: die Auswahl steht, bevor irgendetwas geladen wird
    assert.equal(elemente['cost-project'].value, 'p1');
    await warte();
    assert.equal(aufrufe.getProjects, 0, 'die vorhandene Liste wurde nicht verwendet');
    assert.equal(elemente['cost-project'].value, 'p1');
});

test('einmal nachgeladen, beim naechsten Oeffnen kein weiterer Serveraufruf', async () => {
    const { App, elemente, aufrufe } = ladeApp({ liste: [P1, P2] });
    App.showNewCostForm('p1');
    await warte();
    App.showNewCostForm('p2');
    assert.equal(elemente['cost-project'].value, 'p2');
    await warte();
    assert.equal(aufrufe.getProjects, 1);
});

// ---------------------------------------------------------------------
// Randfaelle
// ---------------------------------------------------------------------

test('Projekt fehlt in der vorhandenen Liste (inzwischen neu angelegt): wird nachgeladen', async () => {
    const { App, elemente, aufrufe } = ladeApp({ liste: [P1, P2] });
    App.allProjectsUnfiltered = [P2];
    App.showNewCostForm('p1');
    await warte();
    assert.equal(aufrufe.getProjects, 1);
    assert.equal(elemente['cost-project'].value, 'p1');
});

test('Bearbeiten mit veralteter Liste: nicht das erste Projekt, sondern das der Buchung', async () => {
    const { App, elemente } = ladeApp({ liste: [P1, P2] });
    App.allProjectsUnfiltered = [P1]; // p2 fehlt, der Browser waehlt erst einmal p1
    const fertig = App.fuelleKostenProjektAuswahl('p2', false);
    assert.equal(elemente['cost-project'].value, 'p1');
    assert.equal(await fertig, true);
    assert.equal(elemente['cost-project'].value, 'p2');
});

test('Server liefert keine Liste: das geoeffnete Projekt ist trotzdem waehlbar', async () => {
    const { App, elemente } = ladeApp({ fehler: true, einzeln: { p1: P1 } });
    App.showNewCostForm('p1');
    await warte();
    const select = elemente['cost-project'];
    assert.match(select.innerHTML, /<option value="p1" selected>Ausstellung Frangi<\/option>/);
    assert.equal(select.value, 'p1');
});

test('wer waehrend des Ladens selbst waehlt, behaelt seine Wahl', async () => {
    const { App, elemente } = ladeApp({ liste: [P1, P2], wartezeit: 30 });
    App.allProjectsUnfiltered = [P2];
    const fertig = App.fuelleKostenProjektAuswahl('p1', true);
    elemente['cost-project'].value = 'p2'; // Benutzer waehlt
    assert.equal(await fertig, true);
    assert.equal(elemente['cost-project'].value, 'p2');
});

test('eine spaete Antwort ueberschreibt nicht das inzwischen neu geoeffnete Popup', async () => {
    const { App, elemente } = ladeApp({ liste: [P1, P2], wartezeit: 30 });
    const erste = App.fuelleKostenProjektAuswahl('p1', true);   // laedt nach
    App.allProjectsUnfiltered = [P1, P2];
    const zweite = App.fuelleKostenProjektAuswahl('p2', false); // sofort da
    assert.equal(await zweite, false);
    assert.equal(await erste, false, 'die ueberholte Anfrage meldet sich als nachgeladen');
    const select = elemente['cost-project'];
    assert.equal(select.value, 'p2');
    assert.doesNotMatch(select.innerHTML, /<option value="">/);
});

test('Projektnamen werden escaped', async () => {
    const boese = { id: 'p9', name: '<img src=x onerror=alert(1)>' };
    const { App, elemente } = ladeApp({ liste: [boese] });
    await App.fuelleKostenProjektAuswahl('p9', true);
    const html = elemente['cost-project'].innerHTML;
    assert.doesNotMatch(html, /<img/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

// ---------------------------------------------------------------------
// Quelltext
// ---------------------------------------------------------------------

/** Rumpf einer Methode von App, bis zur naechsten Methode. */
function rumpf(quelle, name) {
    const start = quelle.indexOf(`\n    ${name}: `);
    assert.notEqual(start, -1, `${name} nicht gefunden`);
    const ende = quelle.indexOf('\n    },\n', start);
    return quelle.slice(start, ende);
}

test('beide Popups fuellen die Auswahl ueber fuelleKostenProjektAuswahl', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    for (const name of ['showNewCostForm', 'editCost']) {
        const text = rumpf(quelle, name);
        assert.match(text, /this\.fuelleKostenProjektAuswahl\(/, name);
        assert.doesNotMatch(text, /allProjectsUnfiltered/,
            `${name} liest wieder direkt aus der Liste der Ansicht "Projekte"`);
    }
});

test('app.js hat eine Cache-Version ab dem 18.11.2026', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const treffer = html.match(/src="js\/app\.js\?v=(\d{8})/);
    assert.ok(treffer, 'Einbindung von js/app.js nicht gefunden');
    assert.ok(treffer[1] >= '20261118',
        `Cache-Version ${treffer[1]} ist aelter als die Korrektur - Browser behalten die alte app.js`);
});
