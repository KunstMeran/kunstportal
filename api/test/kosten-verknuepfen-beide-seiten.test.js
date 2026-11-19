// =====================================================================
// Kosten verknuepfen: von beiden Seiten nur einen Teil - und das sehen
// =====================================================================
//
// Gewuenscht am 19.11.2026: "dass man bei Verknuepfen im Projekt, wenn
// man geplante und IST-Kosten verknuepft, sowohl von den IST als auch
// von den Soll nur einen Teil nehmen kann."
//
// Gerechnet wurde das schon (seit 18.11.): Der Betrag einer
// Verknuepfung wird von der Rechnung genommen UND auf die geplante
// Position angerechnet. 200 von einer Rechnung ueber 800 an eine
// geplante Position ueber 300 heisst: bei der Rechnung bleiben 600
// offen, der geplanten Position fehlen noch 100.
//
// Zu sehen war im Dialog aber nur die Seite der Rechnung ("Rest
// offen"). Was der Betrag fuer die geplante Position bedeutet, stand
// erst nach dem Speichern da - und ein einzelnes Feld ohne
// Beschriftung sah aus, als ginge es nur um die Rechnung.
//
// Jetzt:
//   - Ueber den Feldern stehen Spaltenkoepfe: Geplante Position | Von
//     der Rechnung | Geplant danach.
//   - Neben jedem Feld steht, was nach dieser Zuordnung bei der
//     geplanten Position gedeckt ist und was ihr noch fehlt (oder wie
//     viel ueber Plan) - und das aendert sich beim Tippen.
//   - Der Hinweis sagt, dass von beiden Seiten nur ein Teil genommen
//     werden kann.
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

function element(start = {}) {
    const el = {
        value: '', disabled: false, style: {}, dataset: {},
        classList: { add() {}, remove() {}, toggle() {} },
        ...start
    };
    let html = '';
    let roh;
    Object.defineProperty(el, 'innerHTML', {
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

const GEPLANT = () => [
    { id: 'cuffie', description: 'Tecnica Cuffie', category: 'Abos und Bibliothek', amount: '300.00' },
    { id: 'licht', description: 'Lichttechnik', category: 'Technik', amount: '500.00' }
];
const IST = () => [
    { id: '11', beschreibung: 'Fattura acquisti', fornitore_name: 'Huber Sophie', datum: '2026-11-02', betrag: '800.00' },
    { id: '12', beschreibung: 'Fattura acquisti', fornitore_name: 'M. BRUGNARA SRL', datum: '2026-11-02', betrag: '44.93' },
    { id: '13', beschreibung: 'Nota di credito', fornitore_name: 'Huber Sophie', datum: '2026-11-03', betrag: '-100.00' }
];
const bestehend = (geplant, buchung, betrag, rechnungsbetrag = '800.00') =>
    ({ id: `l-${geplant}-${buchung}`, planned_cost_id: geplant, datev_booking_id: buchung, amount: betrag, datev_amount: rechnungsbetrag });

/** Dialog mit Daten, ohne Server. links: bestehende Verknuepfungen. */
function dialog(links = []) {
    const elemente = { 'cost-link-filter': element({ value: 'all' }), 'cost-link-search': element() };
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            getElementById: (id) => elemente[id] || (elemente[id] = element()),
            createElement: () => element()
        },
        window: { addEventListener() {}, removeEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { language: 'de' }
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;', sandbox, { filename: 'app.js' });
    const App = sandbox.__App;
    App.showToast = () => {};
    App.costLinkState.projectId = 'projekt';
    App.costLinkState.plannedCosts = GEPLANT();
    App.costLinkState.istCosts = IST();
    App.costLinkState.existingLinks = links;
    App.markLinkedItems();
    App.filterCostLinkLists();
    // Text ohne Tags, Leerraum (auch das geschuetzte Leerzeichen vor €) zusammengezogen
    const text = (id) => (elemente[id] ? elemente[id].innerHTML : '')
        .replace(/<[^>]+>/g, ' ').replace(/[\s\u00a0\u202f]+/g, ' ').trim();
    const danach = (geplant, ist) => text(`cost-link-plan-${geplant}|${ist}`);
    return { App, elemente, text, danach };
}

// ---------------------------------------------------------------------
// Was die geplante Position nach der Zuordnung hat
// ---------------------------------------------------------------------

test('Teil der Rechnung an einen Teil der geplanten Position: beide Seiten zeigen ihren Rest', () => {
    const { App, text, danach } = dialog();
    App.selectPlannedCost('cuffie');
    App.selectIstCost('11');
    App.costLinkBetragGeaendert('cuffie|11', '200');
    // Rechnung 800: 200 genommen, 600 bleiben
    assert.match(text('cost-link-rest-11'), /Rest offen: 600,00\s€/);
    // Geplant 300: 200 gedeckt, 100 fehlen noch
    assert.equal(danach('cuffie', '11'), 'gedeckt: 200,00 € · offen: 100,00 €');
});

test('beim Tippen aendert sich, was bei der geplanten Position offen bleibt', () => {
    const { App, danach } = dialog();
    App.selectPlannedCost('cuffie');
    App.selectIstCost('11');
    // Vorschlag: was der Position fehlt
    assert.equal(danach('cuffie', '11'), 'gedeckt: 300,00 € · ganz gedeckt');
    App.costLinkBetragGeaendert('cuffie|11', '120,50');
    assert.equal(danach('cuffie', '11'), 'gedeckt: 120,50 € · offen: 179,50 €');
    App.costLinkBetragGeaendert('cuffie|11', '340');
    assert.equal(danach('cuffie', '11'), 'gedeckt: 340,00 € · über Plan: 40,00 €');
    App.costLinkBetragGeaendert('cuffie|11', '');
    assert.equal(danach('cuffie', '11'), 'gedeckt: 0,00 € · offen: 300,00 €');
});

test('was schon verknuepft ist, zaehlt mit', () => {
    // Lichttechnik 500, davon 300 schon aus einer anderen Rechnung gedeckt
    const { App, danach } = dialog([bestehend('licht', '11', '300.00')]);
    App.selectPlannedCost('licht');
    App.selectIstCost('12');
    assert.equal(danach('licht', '12'), 'gedeckt: 344,93 € · offen: 155,07 €');
});

test('zwei Rechnungen fuer eine geplante Position: beide Zeilen zeigen den gemeinsamen Stand', () => {
    const { App, danach } = dialog();
    App.selectPlannedCost('licht');
    App.selectIstCost('11');
    App.selectIstCost('12');
    App.costLinkBetragGeaendert('licht|11', '100');
    App.costLinkBetragGeaendert('licht|12', '44,93');
    const erwartet = 'gedeckt: 144,93 € · offen: 355,07 €';
    assert.equal(danach('licht', '11'), erwartet);
    assert.equal(danach('licht', '12'), erwartet);
});

test('eine Rechnung fuer zwei geplante Positionen: jede zeigt ihren eigenen Stand', () => {
    const { App, text, danach } = dialog();
    App.selectPlannedCost('cuffie');
    App.selectPlannedCost('licht');
    App.selectIstCost('11');
    App.costLinkBetragGeaendert('cuffie|11', '150');
    App.costLinkBetragGeaendert('licht|11', '250');
    assert.equal(danach('cuffie', '11'), 'gedeckt: 150,00 € · offen: 150,00 €');
    assert.equal(danach('licht', '11'), 'gedeckt: 250,00 € · offen: 250,00 €');
    assert.match(text('cost-link-rest-11'), /Rest offen: 400,00\s€/);
});

test('eine Gutschrift senkt, was gedeckt ist', () => {
    const { App, danach } = dialog([bestehend('cuffie', '11', '300.00')]);
    App.selectPlannedCost('cuffie');
    App.selectIstCost('13');
    assert.equal(danach('cuffie', '13'), 'gedeckt: 200,00 € · offen: 100,00 €');
});

test('geplante Position ohne Betrag: nur, was gedeckt ist', () => {
    const { App, danach } = dialog();
    App.costLinkState.plannedCosts.push({ id: 'frei', description: 'Ohne Plan', amount: null });
    App.markLinkedItems();
    App.filterCostLinkLists();
    App.selectPlannedCost('frei');
    App.selectIstCost('12');
    assert.equal(danach('frei', '12'), 'gedeckt: 44,93 €');
});

// ---------------------------------------------------------------------
// Beschriftung
// ---------------------------------------------------------------------

test('ueber den Feldern stehen die Spaltenkoepfe', () => {
    const { App, elemente } = dialog();
    App.selectPlannedCost('cuffie');
    App.selectIstCost('11');
    const html = elemente['cost-link-zuordnung'].innerHTML;
    const koepfe = [...html.matchAll(/class="cost-link-kopf"[^>]*>([^<]+)</g)].map((m) => m[1].trim());
    assert.deepEqual(koepfe, ['Geplante Position', 'Von der Rechnung', 'Geplant danach']);
    // einmal, nicht je Rechnung
    App.selectIstCost('12');
    assert.equal((elemente['cost-link-zuordnung'].innerHTML.match(/class="cost-link-kopf"/g) || []).length, 3);
    // das Feld traegt eine sprechende Beschriftung
    assert.match(elemente['cost-link-zuordnung'].innerHTML, /aria-label="Von der Rechnung"/);
});

test('der Hinweis sagt, dass von beiden Seiten nur ein Teil genommen werden kann', () => {
    for (const sprache of ['de', 'it', 'en']) {
        const sandbox = {};
        vm.createContext(sandbox);
        vm.runInContext(fs.readFileSync(path.join(WURZEL, 'public', 'js', 'translations', `${sprache}.js`), 'utf8')
            + `\n;globalThis.__t = translations_${sprache};`, sandbox);
        const t = sandbox.__t.costLinks;
        for (const schluessel of ['hint', 'colPlanned', 'colFromInvoice', 'colPlanAfter', 'fullyCovered']) {
            assert.ok(typeof t[schluessel] === 'string' && t[schluessel].trim(), `${sprache}: costLinks.${schluessel}`);
        }
    }
    const de = fs.readFileSync(path.join(WURZEL, 'public', 'js', 'translations', 'de.js'), 'utf8');
    assert.match(de, /hint: "[^"]*Rechnung[^"]*geplanten Position[^"]*"/);
    // und der Text in app.html ist derselbe wie in de.js
    const hint = /hint: "([^"]+)"/.exec(de.slice(de.indexOf('    costLinks: {')))[1];
    assert.ok(APP_HTML.includes(`data-i18n="costLinks.hint">${hint}</p>`));
});
