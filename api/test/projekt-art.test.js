// =====================================================================
// Projektart: Ausstellung oder intern
// =====================================================================
//
// Gewuenscht am 27.10.2026: "man sollte eben auch bei den projekten
// ein projekt als intern oder als ausstellung markieren koennen und
// vielleicht die internen ausserhalb von den ausstellungen sehen
// (vielleicht nicht ein extra menuepunkt aber klar unterscheiden von
// einem und dem anderen)".
//
// Die Spalte projects.ist_ausstellung gab es schon (DEFAULT true), nur
// hat sie nie jemand gesetzt: das Formular kannte sie nicht, der
// Adapter schrieb sie nicht, und gelesen wurde sie nur an zwei
// Stellen in der Deckungsbeitragsrechnung. Damit war jedes Projekt
// eine Ausstellung.
//
// Fehlender Wert heisst weiterhin Ausstellung - alles andere waere
// eine stille Umdeutung der Bestandsdaten.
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
const APP_HTML = path.join(WURZEL, 'public', 'app.html');
const SPRACHEN = ['de', 'en', 'it'];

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
    return { App: sandbox.__App, sandbox };
}

function ladeAdapter() {
    const sandbox = baueSandbox();
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(ADAPTER_JS, 'utf8') + '\n;globalThis.__A = SupabaseDataAdapter;',
        sandbox, { filename: 'data-adapter.js' });
    const Adapter = sandbox.__A;
    Adapter.addUpdateMetadata = async (d) => d;
    Adapter.mapStatusToSupabase = (s) => s;
    return { Adapter, sandbox };
}

/** Tabelle fuer die Projektuebersicht im Reporting. */
function baueTabelle() {
    const zeilen = [];
    const tbody = {
        set innerHTML(w) { this._html = String(w); if (w === '') zeilen.length = 0; },
        get innerHTML() { return this._html || ''; },
        appendChild(el) { zeilen.push(el); }
    };
    return { tbody, tfoot: { innerHTML: '' }, zeilen };
}

async function rendereReporting(projekte, kosten = {}) {
    const { tbody, tfoot, zeilen } = baueTabelle();
    const { App, sandbox } = ladeApp({
        'reporting-projekte-table': tbody,
        'reporting-projekte-footer': tfoot
    });
    sandbox.SupabaseDataAdapter = {
        getProjects: async () => projekte,
        getProjectCosts: async (id) => kosten[id] || []
    };
    await App.loadReportingProjekte(2026);
    return { zeilen, tfoot, html: zeilen.map((z) => z.innerHTML).join('\n') };
}

// ---------------------------------------------------------------------
// Lesen und Schreiben
// ---------------------------------------------------------------------

test('fehlender Wert heisst Ausstellung', () => {
    const { Adapter } = ladeAdapter();
    assert.equal(Adapter.convertProjectFromSupabase({ id: 'p1', name: 'x' }).istAusstellung, true);
    assert.equal(Adapter.convertProjectFromSupabase({ id: 'p1', name: 'x', ist_ausstellung: true }).istAusstellung, true);
    assert.equal(Adapter.convertProjectFromSupabase({ id: 'p1', name: 'x', ist_ausstellung: false }).istAusstellung, false);
});

test('die Art wird beim Aendern mitgeschickt', async () => {
    const { Adapter, sandbox } = ladeAdapter();
    let gesendet = null;
    sandbox.ApiClient = { updateProject: async (id, daten) => { gesendet = daten; return { id, ...daten }; } };
    Adapter.convertProjectFromSupabase = (x) => x;

    await Adapter.updateProject('p1', { name: 'x', istAusstellung: false });
    assert.equal(gesendet.ist_ausstellung, false);
});

test('ein Aufruf ohne Art laesst sie unberuehrt', async () => {
    // Sonst wuerde ein Speichern, das nur das Budget aendert, jedes
    // interne Projekt zur Ausstellung machen.
    const { Adapter, sandbox } = ladeAdapter();
    let gesendet = null;
    sandbox.ApiClient = { updateProject: async (id, daten) => { gesendet = daten; return { id }; } };
    Adapter.convertProjectFromSupabase = (x) => x;

    await Adapter.updateProject('p1', { name: 'x', budget: 1000 });
    assert.equal('ist_ausstellung' in gesendet, false);
});

test('das Formular hat die Auswahl', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    assert.match(html, /id="project-art"/);
    assert.match(html, /value="intern"/);
    assert.match(html, /value="ausstellung" selected/,
        'Vorbelegung Ausstellung - sonst wird jedes neue Projekt intern');
});

test('die Texte stehen in allen drei Sprachen', () => {
    for (const sprache of SPRACHEN) {
        const quelle = fs.readFileSync(
            path.join(WURZEL, 'public', 'js', 'translations', `${sprache}.js`), 'utf8');
        for (const schluessel of ['projectKind:', 'projectKindExhibition:',
            'projectKindInternal:', 'projectKindHint:']) {
            assert.ok(quelle.includes(schluessel), `${schluessel} fehlt in ${sprache}.js`);
        }
    }
});

// ---------------------------------------------------------------------
// Getrennt sichtbar
// ---------------------------------------------------------------------

const PROJEKTE = [
    { id: 'p1', name: 'Ausstellung Fruehjahr', datevId: '5100', budget: 50000, istAusstellung: true, hideInReporting: false },
    { id: 'p2', name: 'Ausstellung Herbst', datevId: '5200', budget: 30000, istAusstellung: true, hideInReporting: false },
    { id: 'p3', name: 'Verwaltung 26', datevId: '9000', budget: 10000, istAusstellung: false, hideInReporting: false }
];

test('Ausstellungen und interne Projekte stehen in eigenen Abschnitten', async () => {
    const { html } = await rendereReporting(PROJEKTE, {
        p1: [{ betrag_gesamt: 10000 }], p2: [{ betrag_gesamt: 5000 }], p3: [{ betrag_gesamt: 7000 }]
    });

    assert.match(html, /Ausstellungen und Projekte/);
    assert.match(html, /Interne Projekte/);
    // Reihenfolge: Ausstellungen zuerst
    assert.ok(html.indexOf('Ausstellungen und Projekte') < html.indexOf('Interne Projekte'));
    // Und die internen stehen nach ihrer Ueberschrift
    assert.ok(html.indexOf('Interne Projekte') < html.indexOf('Verwaltung 26'));
});

test('jeder Abschnitt hat eine Zwischensumme', async () => {
    const { html } = await rendereReporting(PROJEKTE, {
        p1: [{ betrag_gesamt: 10000 }], p2: [{ betrag_gesamt: 5000 }], p3: [{ betrag_gesamt: 7000 }]
    });

    assert.match(html, /Zwischensumme Ausstellungen und Projekte/);
    assert.match(html, /Zwischensumme Interne Projekte/);
    // 10.000 + 5.000 bei den Ausstellungen, 7.000 bei den internen
    assert.ok(html.includes('15.000') || html.includes('15,000'), 'Zwischensumme Ausstellungen fehlt');
    assert.ok(html.includes('7.000') || html.includes('7,000'), 'Zwischensumme intern fehlt');
});

test('ohne interne Projekte bleibt die Uebersicht wie vorher', async () => {
    // Keine Ueberschrift, keine Zwischensumme - das waere nur Rahmen
    // um die eine Liste.
    const { html } = await rendereReporting([PROJEKTE[0], PROJEKTE[1]], {
        p1: [{ betrag_gesamt: 10000 }], p2: [{ betrag_gesamt: 5000 }]
    });

    assert.doesNotMatch(html, /Ausstellungen und Projekte/);
    assert.doesNotMatch(html, /Zwischensumme/);
    assert.match(html, /Ausstellung Fruehjahr/);
});

test('nur interne Projekte: sie werden gezeigt, ohne Ueberschrift', async () => {
    const { html } = await rendereReporting([PROJEKTE[2]], { p3: [{ betrag_gesamt: 7000 }] });
    assert.match(html, /Verwaltung 26/);
    assert.doesNotMatch(html, /Zwischensumme/);
});

test('die Gesamtsumme umfasst beide Abschnitte', async () => {
    const { tfoot } = await rendereReporting(PROJEKTE, {
        p1: [{ betrag_gesamt: 10000 }], p2: [{ betrag_gesamt: 5000 }], p3: [{ betrag_gesamt: 7000 }]
    });

    assert.match(tfoot.innerHTML, /SUMME/);
    assert.ok(tfoot.innerHTML.includes('22.000') || tfoot.innerHTML.includes('22,000'),
        `IST-Summe sollte 22000 sein: ${tfoot.innerHTML}`);
});

test('ein ausgeblendetes Projekt bleibt ausserhalb beider Abschnitte', async () => {
    // Die Trennung nach Art ist etwas anderes als "nicht im
    // Projektvergleich" - beides muss nebeneinander funktionieren.
    const projekte = [...PROJEKTE,
        { id: 'p4', name: 'Shop', datevId: '', budget: 0, istAusstellung: false, hideInReporting: true }];
    const { html } = await rendereReporting(projekte, {
        p1: [{ betrag_gesamt: 10000 }], p3: [{ betrag_gesamt: 7000 }], p4: [{ betrag_gesamt: 900 }]
    });

    assert.match(html, /Nicht im Projektvergleich/);
    assert.ok(html.indexOf('Interne Projekte') < html.indexOf('Nicht im Projektvergleich'));
});

test('die Projektliste kennzeichnet interne Projekte', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const stelle = quelle.indexOf('displayProjects: function');
    const koerper = quelle.slice(stelle, stelle + 4000);
    assert.match(koerper, /istAusstellung === false/,
        'in der Projektliste muss zu sehen sein, was intern ist');
});
