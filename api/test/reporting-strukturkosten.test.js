// =====================================================================
// Projektuebersicht im Reporting: Strukturkosten sind sichtbar
// =====================================================================
//
// Gemeldet im Gespraech vom 26.10.2026: "bei Reporting siehst du noch
// die Fixkosten und die Projektkosten. Da siehst du noch, dass die da
// jetzt zack seh ich. Wo ist denn? Ah, ich seh doch gar nicht da die."
//
// Zwei Ursachen:
//
// 1. Projekte mit hide_in_reporting wurden aus der Projektuebersicht
//    einfach herausgefiltert. Das Flag ist dafuer gedacht, dass Shop
//    und Strukturkosten den Projektvergleich nicht verzerren (so steht
//    es im Kommentar der Spalte) - aber weggelassen heisst eben auch:
//    nicht zu finden.
//
// 2. Die Spalte "DATEV-ID" las project.datev_kostenstelle. Dieses Feld
//    gibt es nicht - weder in der Tabelle projects noch im Adapter. Die
//    Spalte zeigte bei JEDEM Projekt "-". Damit sah ein Projekt ohne
//    DATEV-Nummer genauso aus wie eines mit, und ohne DATEV-Nummer
//    findet getProjectCosts keine Buchungen: IST-Kosten 0, ohne Hinweis.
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
const SCHEMA = path.join(WURZEL, 'database', 'migrations', '003_complete_schema.sql');

/** Sammelt, was in die Tabelle gerendert wird. */
function baueTabelle() {
    const zeilen = [];
    const tbody = {
        set innerHTML(w) { this._html = String(w); if (w === '') zeilen.length = 0; },
        get innerHTML() { return this._html || ''; },
        appendChild(el) { zeilen.push(el); }
    };
    const tfoot = { innerHTML: '' };
    return { tbody, tfoot, zeilen };
}

function ladeApp(elemente) {
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            getElementById: (id) => elemente[id] || null,
            // Dient zwei Zwecken: die Zeilen der Tabelle (style,
            // dataset, innerHTML) und escapeHtml, das ueber
            // textContent/innerHTML escaped - wie im Browser bleiben
            // Anfuehrungszeichen stehen, & < > werden ersetzt.
            createElement: () => {
                const el = { style: {}, dataset: {}, _html: '' };
                Object.defineProperty(el, 'innerHTML', {
                    get() {
                        if (this._text === undefined) return this._html;
                        return String(this._text).replace(/&/g, '&amp;')
                            .replace(/</g, '&lt;').replace(/>/g, '&gt;');
                    },
                    set(wert) { this._html = String(wert); }
                });
                Object.defineProperty(el, 'textContent', {
                    set(wert) { this._text = String(wert); }
                });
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
    return { App: sandbox.__App, sandbox };
}

const PROJEKTE = [
    { id: 'p1', name: 'Ausstellung Fruehjahr', datevId: '5100', budget: 50000, hideInReporting: false },
    { id: 'p2', name: 'Strukturkosten 26', datevId: '9000', budget: 0, hideInReporting: true },
    { id: 'p3', name: 'Shop', datevId: '', budget: 0, hideInReporting: true }
];

async function rendere(projekte, kostenJeProjekt = {}) {
    const { tbody, tfoot, zeilen } = baueTabelle();
    const { App, sandbox } = ladeApp({
        'reporting-projekte-table': tbody,
        'reporting-projekte-footer': tfoot
    });
    sandbox.SupabaseDataAdapter = {
        getProjects: async () => projekte,
        getProjectCosts: async (id) => kostenJeProjekt[id] || []
    };
    await App.loadReportingProjekte(2026);
    return { zeilen, tfoot, html: zeilen.map((z) => z.innerHTML).join('\n') };
}

// ---------------------------------------------------------------------

test('Strukturkosten stehen in der Uebersicht, nur ausserhalb des Vergleichs', async () => {
    const { html } = await rendere(PROJEKTE, {
        p1: [{ betrag_gesamt: 10000 }],
        p2: [{ betrag_gesamt: 7000 }, { betrag_gesamt: 500 }]
    });

    assert.match(html, /Ausstellung Fruehjahr/);
    assert.match(html, /Strukturkosten 26/,
        'das war der gemeldete Fehler: die Zeile fehlte ganz');
    assert.match(html, /Nicht im Projektvergleich/);
});

test('die Summe oben bleibt ohne die Strukturkosten', async () => {
    // Sonst verzerren sie Budgetauslastung und Vergleich - das ist der
    // Grund, warum es das Flag ueberhaupt gibt.
    const { tfoot } = await rendere(PROJEKTE, {
        p1: [{ betrag_gesamt: 10000 }],
        p2: [{ betrag_gesamt: 7000 }]
    });

    const summen = tfoot.innerHTML;
    assert.match(summen, /SUMME/);
    assert.ok(summen.includes('10.000') || summen.includes('10,000'),
        `IST-Summe sollte 10000 sein: ${summen}`);
    assert.match(summen, /nicht im Vergleich \(2\)/,
        'die Summe der ausgenommenen Projekte muss daneben stehen');
    assert.ok(summen.includes('7.000') || summen.includes('7,000'),
        'die Summe der ausgenommenen Projekte fehlt');
});

test('ohne ausgenommene Projekte sieht der Footer aus wie vorher', async () => {
    const { tfoot, html } = await rendere(
        [PROJEKTE[0]], { p1: [{ betrag_gesamt: 10000 }] });

    assert.doesNotMatch(html, /Nicht im Projektvergleich/);
    assert.doesNotMatch(tfoot.innerHTML, /nicht im Vergleich/);
});

test('ganz ohne Projekte steht da nicht einfach eine leere Tabelle', async () => {
    const { tbody } = baueTabelle();
    const { App, sandbox } = ladeApp({ 'reporting-projekte-table': tbody });
    sandbox.SupabaseDataAdapter = { getProjects: async () => [], getProjectCosts: async () => [] };

    await App.loadReportingProjekte(2026);
    assert.match(tbody.innerHTML, /Keine Projekte gefunden/);
});

test('sind NUR ausgenommene Projekte da, werden sie trotzdem gezeigt', async () => {
    // Vorher lief die Funktion in "Keine Projekte gefunden" und man
    // sah die Strukturkosten auch dann nicht.
    const { html } = await rendere([PROJEKTE[1]], { p2: [{ betrag_gesamt: 7000 }] });
    assert.match(html, /Strukturkosten 26/);
});

// ---------------------------------------------------------------------

test('die DATEV-Nummer wird aus dem Feld gelesen, das es gibt', () => {
    const { App } = ladeApp({});
    assert.equal(App.projektDatevNummer({ datevId: '5100' }), '5100');
    // Die API liefert snake_case, der Adapter camelCase - beides
    assert.equal(App.projektDatevNummer({ datev_id: '5100' }), '5100');
});

test('ein Projekt ohne DATEV-Nummer sagt es', () => {
    // Ohne Nummer findet getProjectCosts nichts und die IST-Kosten
    // sind 0. Das muss man sehen koennen.
    const { App } = ladeApp({});
    const zelle = App.projektDatevNummer({ name: 'Shop' });
    assert.match(zelle, /keine/);
    assert.match(zelle, /title=/, 'ohne Erklaerung ist "keine" auch nur ein Strich');
});

test('das Feld datev_kostenstelle kommt nicht mehr vor', () => {
    // Es existiert nirgends - nicht in der Tabelle projects, nicht im
    // Adapter. Jede Verwendung ist immer leer.
    const schema = fs.readFileSync(SCHEMA, 'utf8');
    assert.doesNotMatch(schema, /datev_kostenstelle/,
        'wenn es die Spalte doch gibt, ist dieser Test falsch');

    for (const datei of [APP_JS, ADAPTER_JS]) {
        const code = fs.readFileSync(datei, 'utf8').split('\n')
            .filter((z) => !/^\s*(\/\/|\*)/.test(z)).join('\n');
        assert.doesNotMatch(code, /datev_kostenstelle/,
            `${path.basename(datei)} liest noch datev_kostenstelle`);
    }
});
