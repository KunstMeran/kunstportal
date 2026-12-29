// =====================================================================
// Kosten verknuepfen: Teilbetrag, mehr als 10, Betrag sichtbar
// =====================================================================
//
// Gewuenscht am 18.11.2026:
//
//   "Projekte: man soll mehr als 10 Bewegungen verknuepfen koennen."
//   "Man sollte sehen, wie viel der Betrag des Verknuepften ist."
//   "IST-Kosten: davon nur einen Teil hinzufuegen, dann soll der Rest,
//    der offen ist, noch als offen erscheinen, also die Differenz."
//
// Das Beispiel dazu: geplant "Tecnica Cuffie" 300,00 EUR, Rechnung
// "Fattura acquisti" 800,00 EUR. Von der Rechnung gehoeren 300 zu
// dieser Position, die uebrigen 500 zu etwas anderem.
//
// Was vorher war:
//   - Je Seite liessen sich hoechstens 10 Positionen waehlen.
//   - Jede Verknuepfung bekam den GANZEN Betrag der Rechnung. Eine
//     Rechnung, mit zwei geplanten Positionen verknuepft, zaehlte
//     doppelt - und war nach der ersten Verknuepfung "erledigt".
//   - In der Bewegungstabelle stand nur die Anzahl der Verknuepfungen.
//
// Jetzt:
//   - cost_links.amount ist der Teil der IST-Position, der zugeordnet
//     wird. Vorgeschlagen wird der offene Rest, er laesst sich kuerzen.
//   - Eine IST-Position gilt erst als verknuepft, wenn ihr ganzer
//     Betrag zugeordnet ist. Bis dahin bleibt sie mit ihrem offenen
//     Rest in der Liste.
//   - Die API prueft, dass nicht mehr zugeordnet wird, als offen ist.
//
// Laeuft ohne Datenbank: Pool und Client sind Stubs.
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
const ROUTE_JS = fs.readFileSync(path.join(__dirname, '..', 'routes', 'cost-links.js'), 'utf8');
const router = require('../routes/cost-links');

// =====================================================================
// 1. API
// =====================================================================

test('offener Rest: Betrag minus das schon Zugeordnete', () => {
    assert.equal(router.offenerRest(800, []), 800);
    assert.equal(router.offenerRest(800, [300]), 500);
    assert.equal(router.offenerRest(800, [300, 500]), 0);
    // pg liefert numeric als Text
    assert.equal(router.offenerRest('800.00', ['300.00']), 500);
});

test('offener Rest: eine alte Verknuepfung ohne Betrag gilt ueber den ganzen Betrag', () => {
    assert.equal(router.offenerRest(800, [null]), 0);
});

test('offener Rest: nie unter null, auch wenn frueher doppelt verknuepft wurde', () => {
    // So sehen Daten von vor dem 18.11.2026 aus: zwei geplante
    // Positionen, jede mit dem ganzen Betrag der Rechnung.
    assert.equal(router.offenerRest(800, [800, 800]), 0);
});

test('offener Rest: eine Gutschrift hat einen negativen Rest', () => {
    assert.equal(router.offenerRest(-100, []), -100);
    assert.equal(router.offenerRest(-100, [-40]), -60);
    assert.equal(router.offenerRest(-100, [-100]), 0);
});

/**
 * Ruft POST /bulk mit einer kleinen "Datenbank" auf.
 * buchungen: { id: betrag }, bestehend: { id: [betraege] }
 */
async function verknuepfe(links, { buchungen = { 1: 800 }, bestehend = {}, fehlerBeimSchreiben = null } = {}) {
    const layer = router.stack.find((l) => l.route && l.route.path === '/bulk' && l.route.methods.post);
    const handler = layer.route.stack[layer.route.stack.length - 1].handle;
    const protokoll = [];
    const geschrieben = [];
    const client = {
        query: async (sql, werte) => {
            const kurz = sql.trim().split(/\s+/).slice(0, 4).join(' ');
            protokoll.push(kurz);
            if (/FROM datev_bookings WHERE id = \$1/.test(sql)) {
                const betrag = buchungen[werte[0]];
                return { rows: betrag === undefined ? [] : [{ betrag: String(betrag) }] };
            }
            if (/SELECT cl\.amount FROM cost_links cl[\s\S]*WHERE cl\.datev_booking_id = \$1/.test(sql)) {
                return { rows: (bestehend[werte[0]] || []).map((amount) => ({ amount })) };
            }
            if (/INSERT INTO cost_links/.test(sql)) {
                if (fehlerBeimSchreiben) throw fehlerBeimSchreiben;
                geschrieben.push({ geplant: werte[0], buchung: werte[1], betrag: werte[3] });
                return { rows: [{ id: `l-${geschrieben.length}` }] };
            }
            return { rows: [] };
        },
        release() { protokoll.push('release'); }
    };
    const res = {
        statusCode: 200, body: null,
        status(code) { this.statusCode = code; return this; },
        json(inhalt) { this.body = inhalt; return this; }
    };
    await handler({ app: { locals: { pool: { connect: async () => client } } }, user: { id: 'u-1' }, body: { links } }, res);
    return { res, geschrieben, protokoll };
}

const link = (geplant, buchung, betrag) =>
    ({ planned_cost_id: geplant, datev_booking_id: buchung, actual_cost_id: null, amount: betrag });

test('API: ein Teil der Rechnung laesst sich zuordnen', async () => {
    const { res, geschrieben } = await verknuepfe([link('p1', 1, 300)]);
    assert.equal(res.statusCode, 201);
    assert.deepEqual(geschrieben, [{ geplant: 'p1', buchung: 1, betrag: 300 }]);
});

test('API: der Rest laesst sich spaeter einer anderen Position zuordnen', async () => {
    const { res } = await verknuepfe([link('p2', 1, 500)], { bestehend: { 1: ['300.00'] } });
    assert.equal(res.statusCode, 201);
});

test('API: mehr als der offene Rest wird abgewiesen und nichts geschrieben', async () => {
    const { res, geschrieben, protokoll } = await verknuepfe([link('p2', 1, 600)], { bestehend: { 1: ['300.00'] } });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /offenen Rest/);
    assert.equal(geschrieben.length, 0);
    assert.ok(protokoll.includes('ROLLBACK'));
    assert.ok(protokoll.includes('release'), 'die Verbindung geht nicht in den Pool zurueck');
});

test('API: zwei Verknuepfungen in einer Anfrage zaehlen zusammen', async () => {
    const zuViel = await verknuepfe([link('p1', 1, 500), link('p2', 1, 400)]);
    assert.equal(zuViel.res.statusCode, 400);
    assert.equal(zuViel.geschrieben.length, 0, 'die erste wurde angelegt, obwohl die Anfrage insgesamt zu viel zuordnet');

    const passt = await verknuepfe([link('p1', 1, 300), link('p2', 1, 500)]);
    assert.equal(passt.res.statusCode, 201);
    assert.equal(passt.geschrieben.length, 2);
});

test('API: ohne Betrag oder mit 0 gibt es keine Verknuepfung', async () => {
    for (const betrag of [0, null, undefined, '', 'viel']) {
        const { res, geschrieben } = await verknuepfe([link('p1', 1, betrag)]);
        assert.equal(res.statusCode, 400, `Betrag ${JSON.stringify(betrag)}`);
        assert.equal(geschrieben.length, 0);
    }
});

test('API: bei einer Rechnung ist ein negativer Betrag ein Eingabefehler', async () => {
    const { res } = await verknuepfe([link('p1', 1, -50)]);
    assert.equal(res.statusCode, 400);
});

test('API: eine Gutschrift wird mit ihrem negativen Betrag verknuepft', async () => {
    const gut = await verknuepfe([link('p1', 7, -100)], { buchungen: { 7: -100 } });
    assert.equal(gut.res.statusCode, 201);
    const falsch = await verknuepfe([link('p1', 7, 100)], { buchungen: { 7: -100 } });
    assert.equal(falsch.res.statusCode, 400);
    const zuViel = await verknuepfe([link('p1', 7, -120)], { buchungen: { 7: -100 } });
    assert.equal(zuViel.res.statusCode, 400);
});

test('API: eine alte Verknuepfung ohne Betrag laesst keinen Rest', async () => {
    const { res } = await verknuepfe([link('p2', 1, 100)], { bestehend: { 1: [null] } });
    assert.equal(res.statusCode, 400);
});

test('API: eine Bewegung, die es nicht (mehr) gibt, ist ein 400', async () => {
    const { res } = await verknuepfe([link('p1', 99, 100)]);
    assert.equal(res.statusCode, 400);
});

test('API: mehr als 10 Verknuepfungen in einer Anfrage', async () => {
    const buchungen = {};
    const links = [];
    for (let i = 1; i <= 25; i++) { buchungen[i] = 100; links.push(link('p1', i, 100)); }
    const { res, geschrieben } = await verknuepfe(links, { buchungen });
    assert.equal(res.statusCode, 201);
    assert.equal(geschrieben.length, 25);
    assert.equal(res.body.created, 25);
});

test('API: ein Datenbankfehler bleibt ein 500', async () => {
    const { res, protokoll } = await verknuepfe([link('p1', 1, 100)], { fehlerBeimSchreiben: new Error('connection lost') });
    assert.equal(res.statusCode, 500);
    assert.ok(protokoll.includes('ROLLBACK'));
});

test('API: gerechnet wird mit dem korrigierten Betrag, und die Buchung wird gesperrt', () => {
    // betrag_effektiv ist der Betrag der Bewegungstabelle (Handkorrektur
    // vor DATEV-Wert). FOR UPDATE: zwei gleichzeitige Anfragen duerfen
    // nicht denselben Rest vergeben.
    assert.match(ROUTE_JS, /COALESCE\(betrag_effektiv, betrag, 0\) AS betrag FROM datev_bookings WHERE id = \$1 AND deleted_at IS NULL FOR UPDATE/);
    assert.match(ROUTE_JS, /SELECT id, projekt_id, COALESCE\(betrag_effektiv, betrag\) AS betrag/);
    assert.match(ROUTE_JS, /COALESCE\(db\.betrag_effektiv, db\.betrag\) as datev_amount/);
});

// =====================================================================
// 2. Dialog "Kosten verknuepfen"
// =====================================================================

/** Stellvertreter fuer ein Element; unbekannte Ids entstehen bei Bedarf. */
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

function ladeApp(elemente = {}) {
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
    vm.runInContext(fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;',
        sandbox, { filename: 'app.js' });
    const App = sandbox.__App;
    const meldungen = [];
    App.showToast = (art, titel, hinweis) => meldungen.push({ art, titel, hinweis });
    App.loadProjectDetails = async () => {};
    return { App, sandbox, elemente, meldungen };
}

// Das Beispiel aus der Meldung, dazu eine zweite geplante Position und
// weitere Rechnungen
const GEPLANT = () => [
    { id: 'cuffie', description: 'Tecnica Cuffie', category: 'Abos und Bibliothek', amount: '300.00' },
    { id: 'licht', description: 'Lichttechnik', category: 'Technik', amount: '500.00' }
];
const IST = () => [
    { id: '11', beschreibung: 'Fattura acquisti', fornitore_name: 'Huber Sophie', datum: '2026-11-02', betrag: '800.00' },
    { id: '12', beschreibung: 'Fattura acquisti', fornitore_name: 'M. BRUGNARA SRL', datum: '2026-11-02', betrag: '44.93' },
    { id: '13', beschreibung: 'Nota di credito', fornitore_name: 'Huber Sophie', datum: '2026-11-03', betrag: '-100.00' }
];

/** Dialog mit Daten, ohne Server. links: bestehende Verknuepfungen. */
function dialog(links = [], { geplant = GEPLANT(), ist = IST(), filter = 'unlinked' } = {}) {
    const elemente = { 'cost-link-filter': element({ value: filter }), 'cost-link-search': element() };
    const umgebung = ladeApp(elemente);
    const { App } = umgebung;
    App.costLinkState.projectId = 'projekt';
    App.costLinkState.plannedCosts = geplant;
    App.costLinkState.istCosts = ist;
    App.costLinkState.existingLinks = links;
    App.markLinkedItems();
    App.filterCostLinkLists();
    const gezeigt = () => Array.from(App.costLinkState.filteredIst, (c) => String(c.id));
    const position = (id) => App.costLinkState.istCosts.find((c) => String(c.id) === String(id));
    const gezeigtGeplant = () => Array.from(App.costLinkState.filteredPlanned, (c) => String(c.id));
    const geplante = (id) => App.costLinkState.plannedCosts.find((c) => String(c.id) === String(id));
    return { ...umgebung, gezeigt, position, gezeigtGeplant, geplante };
}
const bestehend = (geplant, buchung, betrag, rechnungsbetrag = '800.00') =>
    ({ id: `l-${geplant}-${buchung}`, planned_cost_id: geplant, datev_booking_id: buchung, amount: betrag, datev_amount: rechnungsbetrag });

// ---------------------------------------------------------------------
// Offen, teilweise, verknuepft
// ---------------------------------------------------------------------

test('nur ein Teil zugeordnet: die Rechnung bleibt mit ihrem Rest in der Liste der offenen', () => {
    const { gezeigt, position, elemente } = dialog([bestehend('cuffie', '11', '300.00')]);
    const rechnung = position('11');
    assert.equal(rechnung.isLinked, false);
    assert.equal(rechnung.isTeilweise, true);
    assert.equal(rechnung.verknuepftBetrag, 300);
    assert.equal(rechnung.offenBetrag, 500, 'die Differenz');
    assert.ok(gezeigt().includes('11'), 'die Rechnung ist aus der Liste verschwunden, obwohl 500 offen sind');
    // und man sieht beide Betraege
    const html = elemente['cost-link-ist-list'].innerHTML;
    assert.match(html, /teilweise/);
    assert.match(html, /verknüpft: 300,00\s€/);
    assert.match(html, /offen: 500,00\s€/);
});

test('ganz zugeordnet: die Rechnung ist erledigt und steht nicht mehr bei den offenen', () => {
    const { gezeigt, position } = dialog([bestehend('cuffie', '11', '300.00'), bestehend('licht', '11', '500.00')]);
    assert.equal(position('11').isLinked, true);
    assert.equal(position('11').offenBetrag, 0);
    assert.ok(!gezeigt().includes('11'));
});

test('Filter "Nur verknuepfte" zeigt auch die teilweise verknuepften', () => {
    const { gezeigt } = dialog([bestehend('cuffie', '11', '300.00')], { filter: 'linked' });
    assert.deepEqual(gezeigt(), ['11']);
});

test('eine alte Verknuepfung ohne Betrag gilt als ganz verknuepft', () => {
    const { position } = dialog([bestehend('cuffie', '11', null)]);
    assert.equal(position('11').isLinked, true);
    assert.equal(position('11').verknuepftBetrag, 800);
});

// ---------------------------------------------------------------------
// Die geplante Seite rechnet auch nach Betrag
// ---------------------------------------------------------------------
//
// Zuerst galt eine geplante Position als verknuepft, sobald irgendeine
// Rechnung an ihr hing - auch wenn erst ein Teil ihres Betrags gedeckt
// war. Auf Rueckfrage am 18.11.2026 gewuenscht: auch hier nach Betrag
// ("300 von 450 gedeckt").
//
// Anders als bei der Rechnung ist der geplante Betrag keine Obergrenze:
// was eine Sache am Ende kostet, darf ueber dem Plan liegen.

test('geplante Position, nur ein Teil gedeckt: bleibt bei den offenen, mit gedeckt und offen', () => {
    const { geplante, gezeigtGeplant, elemente } = dialog([bestehend('licht', '11', '300.00')]);
    const licht = geplante('licht');   // geplant 500
    assert.equal(licht.verknuepftBetrag, 300);
    assert.equal(licht.offenBetrag, 200);
    assert.equal(licht.isTeilweise, true);
    assert.equal(licht.isLinked, false);
    assert.ok(gezeigtGeplant().includes('licht'), 'die Position ist aus der Liste verschwunden, obwohl 200 fehlen');
    const html = elemente['cost-link-planned-list'].innerHTML;
    assert.match(html, /teilweise/);
    assert.match(html, /gedeckt: 300,00\s€/);
    assert.match(html, /offen: 200,00\s€/);
});

test('geplante Position, ganz gedeckt: erledigt, steht nicht mehr bei den offenen', () => {
    const { geplante, gezeigtGeplant } = dialog([bestehend('licht', '11', '300.00'), bestehend('licht', '12', '200.00', '200.00')]);
    assert.equal(geplante('licht').isLinked, true);
    assert.equal(geplante('licht').isTeilweise, false);
    assert.equal(geplante('licht').offenBetrag, 0);
    assert.deepEqual(gezeigtGeplant(), ['cuffie']);
});

test('geplante Position ueber Plan: gilt als gedeckt, der Mehrbetrag steht dabei', () => {
    const { geplante, elemente } = dialog([bestehend('cuffie', '11', '340.00')], { filter: 'all' });
    const cuffie = geplante('cuffie');   // geplant 300
    assert.equal(cuffie.isLinked, true);
    assert.equal(cuffie.offenBetrag, 0);
    assert.equal(cuffie.ueberPlan, 40);
    const html = elemente['cost-link-planned-list'].innerHTML;
    assert.match(html, /gedeckt: 340,00\s€/);
    assert.match(html, /über Plan: 40,00\s€/);
});

test('geplante Position ohne Verknuepfung: weder teilweise noch gedeckt', () => {
    const { geplante, elemente } = dialog([], { filter: 'all' });
    assert.equal(geplante('cuffie').isLinked, false);
    assert.equal(geplante('cuffie').isTeilweise, false);
    assert.doesNotMatch(elemente['cost-link-planned-list'].innerHTML, /gedeckt|teilweise/);
});

test('Filter "Nur verknuepfte" zeigt auch die teilweise gedeckten geplanten Positionen', () => {
    const { gezeigtGeplant } = dialog([bestehend('licht', '11', '300.00')], { filter: 'linked' });
    assert.deepEqual(gezeigtGeplant(), ['licht']);
});

test('geplante Position: eine alte Verknuepfung ohne Betrag zaehlt mit dem Betrag der Rechnung', () => {
    const { geplante } = dialog([bestehend('licht', '12', null, '44.93')]);
    assert.equal(geplante('licht').verknuepftBetrag, 44.93);
    assert.equal(geplante('licht').offenBetrag, 455.07);
    assert.equal(geplante('licht').isTeilweise, true);
});

test('in der Zuordnung steht bei einer teilweise gedeckten Position, was ihr noch fehlt', () => {
    const { App, elemente } = dialog([bestehend('licht', '11', '300.00')]);
    App.selectPlannedCost('licht');
    App.selectIstCost('12');
    const html = elemente['cost-link-zuordnung'].innerHTML;
    assert.match(html, /Lichttechnik\s*<span[^>]*>\(500,00\s€, offen: 200,00\s€\)<\/span>/);
});

// ---------------------------------------------------------------------
// Mehr als 10
// ---------------------------------------------------------------------

test('es lassen sich mehr als 10 Bewegungen waehlen', () => {
    const viele = [];
    for (let i = 1; i <= 25; i++) viele.push({ id: String(100 + i), beschreibung: `Rechnung ${i}`, betrag: '10.00' });
    const { App, meldungen } = dialog([], { ist: viele });
    viele.forEach((c) => App.selectIstCost(c.id));
    assert.equal(App.costLinkState.selectedIstIds.length, 25);
    assert.equal(meldungen.length, 0, 'es gab eine Meldung zur Auswahlgrenze');
    assert.doesNotMatch(fs.readFileSync(APP_JS, 'utf8'), /Maximum 10/);
});

// ---------------------------------------------------------------------
// Der Vorschlag
// ---------------------------------------------------------------------

const betraege = (zeilen) => Array.from(zeilen, (z) => `${z.plannedId}<-${z.istId}: ${z.betrag}`);

// Zuerst wurde bei einer einzelnen geplanten Position der ganze offene
// Rest der Rechnung vorgeschlagen - im gemeldeten Beispiel 800 fuer
// eine Position von 300, die 300 musste man von Hand eintragen. Auf
// Rueckfrage am 18.11.2026 geaendert: vorgeschlagen wird hoechstens,
// was der Position noch fehlt.

test('Vorschlag, eine geplante Position: so viel, wie ihr fehlt - der Rest der Rechnung bleibt offen', () => {
    const { App, elemente } = dialog();
    App.selectPlannedCost('cuffie'); // geplant 300
    App.selectIstCost('11');         // Rechnung 800
    assert.deepEqual(betraege(App.costLinkZuordnung()), ['cuffie<-11: 300']);
    assert.match(elemente['cost-link-rest-11'].innerHTML, /Rest offen: 500,00\s€/);
});

test('Vorschlag: ist die Rechnung kleiner als das, was fehlt, die ganze Rechnung', () => {
    const { App, elemente } = dialog();
    App.selectPlannedCost('licht'); // geplant 500
    App.selectIstCost('12');        // Rechnung 44,93
    assert.deepEqual(betraege(App.costLinkZuordnung()), ['licht<-12: 44.93']);
    assert.match(elemente['cost-link-rest-12'].innerHTML, /ganz zugeordnet/);
});

test('Vorschlag bei einer teilweise gedeckten Position: nur noch, was ihr fehlt', () => {
    const { App } = dialog([bestehend('licht', '12', '44.93', '44.93')]);
    App.selectPlannedCost('licht'); // 500, davon 44,93 gedeckt
    App.selectIstCost('11');
    assert.deepEqual(betraege(App.costLinkZuordnung()), ['licht<-11: 455.07']);
});

test('Vorschlag: ist die Position schon gedeckt, der ganze offene Rest der Rechnung', () => {
    // Wer eine gedeckte Position waehlt, will ihr Mehrkosten zuordnen.
    // Ein Vorschlag von 0 waere hier nur ein leeres Feld.
    const { App } = dialog([bestehend('cuffie', '11', '300.00')], { filter: 'all' });
    App.selectPlannedCost('cuffie'); // 300, gedeckt
    App.selectIstCost('12');
    assert.deepEqual(betraege(App.costLinkZuordnung()), ['cuffie<-12: 44.93']);
});

test('Vorschlag: eine geplante Position ohne Betrag bekommt die ganze Rechnung', () => {
    const { App } = dialog([], { geplant: [{ id: 'offen', description: 'Betrag noch unbekannt', amount: '0.00' }] });
    App.selectPlannedCost('offen');
    App.selectIstCost('11');
    assert.deepEqual(betraege(App.costLinkZuordnung()), ['offen<-11: 800']);
});

test('Vorschlag bei einer teilweise verknuepften Rechnung: nur noch ihr Rest', () => {
    const { App } = dialog([bestehend('cuffie', '11', '300.00')]);
    App.selectPlannedCost('licht');
    App.selectIstCost('11');
    assert.deepEqual(betraege(App.costLinkZuordnung()), ['licht<-11: 500']);
});

test('Vorschlag, eine Rechnung fuer zwei geplante Positionen: aufgeteilt, nicht doppelt', () => {
    const { App } = dialog();
    App.selectPlannedCost('cuffie'); // 300
    App.selectPlannedCost('licht');  // 500
    App.selectIstCost('11');         // 800
    const zeilen = App.costLinkZuordnung();
    assert.deepEqual(betraege(zeilen), ['cuffie<-11: 300', 'licht<-11: 500']);
    assert.equal(Array.from(zeilen).reduce((s, z) => s + z.betrag, 0), 800, 'die Rechnung wird mehr als einmal verteilt');
});

test('Vorschlag: was den geplanten Positionen nicht fehlt, bleibt bei der Rechnung offen', () => {
    const { App, elemente } = dialog([], { geplant: [
        { id: 'a', description: 'A', amount: '300.00' }, { id: 'b', description: 'B', amount: '400.00' }] });
    App.selectPlannedCost('a');
    App.selectPlannedCost('b');
    App.selectIstCost('11'); // 800
    assert.deepEqual(betraege(App.costLinkZuordnung()), ['a<-11: 300', 'b<-11: 400']);
    assert.match(elemente['cost-link-rest-11'].innerHTML, /Rest offen: 100,00\s€/);
});

test('Vorschlag: mehrere Rechnungen fuer eine geplante Position - bis ihr Betrag gedeckt ist', () => {
    const { App } = dialog();
    App.selectPlannedCost('licht'); // 500
    App.selectIstCost('12');        // 44,93
    App.selectIstCost('11');        // 800
    assert.deepEqual(betraege(App.costLinkZuordnung()), ['licht<-12: 44.93', 'licht<-11: 455.07']);
});

test('Vorschlag: ist die Position mit der ersten Rechnung gedeckt, bekommt die zweite nichts', () => {
    const { App, elemente } = dialog();
    App.selectPlannedCost('licht'); // 500
    App.selectIstCost('11');        // 800
    App.selectIstCost('12');        // 44,93
    assert.deepEqual(betraege(App.costLinkZuordnung()), ['licht<-11: 500', 'licht<-12: 0']);
    assert.match(elemente['cost-link-rest-12'].innerHTML, /Rest offen: 44,93\s€/);
});

test('Vorschlag: eine einzelne Gutschrift geht ganz an die Position', () => {
    const { App } = dialog();
    App.selectPlannedCost('cuffie');
    App.selectIstCost('13');
    assert.deepEqual(betraege(App.costLinkZuordnung()), ['cuffie<-13: -100']);
});

test('Vorschlag: eine Gutschrift geht mit ihrem negativen Betrag an die letzte Position', () => {
    const { App } = dialog();
    App.selectPlannedCost('cuffie');
    App.selectPlannedCost('licht');
    App.selectIstCost('13');
    assert.deepEqual(betraege(App.costLinkZuordnung()), ['cuffie<-13: 0', 'licht<-13: -100']);
});

// ---------------------------------------------------------------------
// Der gemeldete Ablauf: nur einen Teil zuordnen
// ---------------------------------------------------------------------

test('nur 300 von 800 zuordnen: gespeichert werden 300, als offen angezeigt werden 500', async () => {
    const { App, sandbox, elemente, meldungen } = dialog();
    let gesendet = null;
    sandbox.DataManager = { createBulkCostLinks: async (links) => { gesendet = links; return { created: links.length }; } };
    App.loadCostLinkData = async () => {};

    App.selectPlannedCost('cuffie');
    App.selectIstCost('11');
    // Vorgeschlagen sind die 300 der Position - ohne etwas einzutragen
    assert.match(elemente['cost-link-zuordnung'].innerHTML, /value="300\.00"/);
    assert.match(elemente['cost-link-rest-11'].innerHTML, /Rest offen: 500,00\s€/);
    assert.equal(elemente['cost-link-confirm'].disabled, false);

    await App.confirmCostLinks();

    assert.equal(gesendet.length, 1, meldungen.map((m) => m.titel).join(', '));
    assert.equal(gesendet[0].planned_cost_id, 'cuffie');
    assert.equal(gesendet[0].datev_booking_id, '11');
    assert.equal(gesendet[0].amount, 300);
    assert.equal(meldungen[0].art, 'success');
});

test('der Vorschlag laesst sich ueberschreiben - nach unten und ueber den Plan hinaus', () => {
    const { App, elemente } = dialog();
    App.selectPlannedCost('cuffie');
    App.selectIstCost('11');
    App.costLinkBetragGeaendert('cuffie|11', '250');
    assert.match(elemente['cost-link-rest-11'].innerHTML, /Rest offen: 550,00\s€/);
    // Die Sache hat mehr gekostet als geplant: 340 statt 300
    App.costLinkBetragGeaendert('cuffie|11', '340');
    assert.match(elemente['cost-link-rest-11'].innerHTML, /Rest offen: 460,00\s€/);
    assert.equal(elemente['cost-link-confirm'].disabled, false, 'der geplante Betrag ist keine Obergrenze');
});

test('Betrag mit Komma eingegeben', () => {
    const { App } = dialog();
    App.selectPlannedCost('cuffie');
    App.selectIstCost('11');
    App.costLinkBetragGeaendert('cuffie|11', '300,50');
    assert.equal(App.costLinkZuordnung()[0].betrag, 300.5);
});

test('zu viel zugeordnet: Knopf gesperrt, nichts wird gespeichert', async () => {
    const { App, sandbox, elemente, meldungen } = dialog();
    sandbox.DataManager = { createBulkCostLinks: async () => { throw new Error('darf nicht gespeichert werden'); } };

    App.selectPlannedCost('cuffie');
    App.selectIstCost('11');
    App.costLinkBetragGeaendert('cuffie|11', '900');

    assert.match(elemente['cost-link-rest-11'].innerHTML, /zu viel zugeordnet: 100,00\s€/);
    assert.equal(elemente['cost-link-confirm'].disabled, true);

    await App.confirmCostLinks();
    assert.equal(meldungen.length, 1);
    assert.equal(meldungen[0].art, 'error');
});

test('zwei geplante Positionen an einer Rechnung: zusammen nicht mehr als die Rechnung', () => {
    const { App, elemente } = dialog();
    App.selectPlannedCost('cuffie');
    App.selectPlannedCost('licht');
    App.selectIstCost('11');
    App.costLinkBetragGeaendert('cuffie|11', '400'); // 400 + 500 > 800
    assert.equal(elemente['cost-link-confirm'].disabled, true);
    App.costLinkBetragGeaendert('licht|11', '400');
    assert.equal(elemente['cost-link-confirm'].disabled, false);
    assert.match(elemente['cost-link-rest-11'].innerHTML, /ganz zugeordnet/);
});

test('ein Paar mit Betrag 0 wird nicht angelegt', async () => {
    const { App, sandbox } = dialog();
    let gesendet = null;
    sandbox.DataManager = { createBulkCostLinks: async (links) => { gesendet = links; return {}; } };
    App.loadCostLinkData = async () => {};
    App.selectPlannedCost('cuffie');
    App.selectPlannedCost('licht');
    App.selectIstCost('11');
    App.costLinkBetragGeaendert('cuffie|11', '0');

    await App.confirmCostLinks();

    assert.deepEqual(Array.from(gesendet, (l) => `${l.planned_cost_id}: ${l.amount}`), ['licht: 500']);
});

test('eingetragene Betraege zu abgewaehlten Positionen werden verworfen', () => {
    const { App } = dialog();
    App.selectPlannedCost('cuffie');
    App.selectIstCost('11');
    App.costLinkBetragGeaendert('cuffie|11', '120');
    App.selectIstCost('11'); // abwaehlen
    App.selectIstCost('11'); // wieder waehlen
    assert.deepEqual(betraege(App.costLinkZuordnung()), ['cuffie<-11: 300'], 'ein alter Betrag steht noch im Feld');
});

test('lehnt die API ab, steht ihre Begruendung in der Meldung', async () => {
    const { App, sandbox, meldungen } = dialog();
    sandbox.DataManager = { createBulkCostLinks: async () => { throw new Error('Der Betrag uebersteigt den offenen Rest der IST-Position'); } };
    App.selectPlannedCost('cuffie');
    App.selectIstCost('11');
    await App.confirmCostLinks();
    assert.equal(meldungen[0].art, 'error');
    assert.match(meldungen[0].hinweis, /offenen Rest/);
});

// ---------------------------------------------------------------------
// Bewegungstabelle des Projekts: Betrag in der Spalte "Verknuepft"
// ---------------------------------------------------------------------

// Seit 22.12.2026 stehen Budgetliste und Rechnungen in zwei Tabellen.
// Bei der Rechnung steht die geplante Position, der Betrag nur bei einem
// Teil (Adriana: der volle Betrag "non è necessario perché è uguale al
// totale della fattura"); bei der Position die Zahl der Rechnungen, die
// Betraege haben dort eigene Spalten. Der Hinweis nennt sie weiterhin.
test('Spalte "Verknuepft", Rechnung: geplante Position; bei einem Teil auch die Betraege', () => {
    const { App } = ladeApp();
    const ganz = App.verknuepftAnzeige({ typ: 'IST', betrag: 800, verknuepftCount: 1, verknuepftBetrag: 800, planBeschreibung: 'Transport' });
    assert.equal(ganz.text, 'Transport');
    assert.equal(ganz.teilweise, false);
    assert.match(ganz.hinweis, /800,00\s€/);

    const teil = App.verknuepftAnzeige({ typ: 'IST', betrag: 800, verknuepftCount: 1, verknuepftBetrag: 300, planBeschreibung: 'Transport' });
    assert.match(teil.text, /^Transport · 300,00\s€ von 800,00\s€$/);
    assert.equal(teil.teilweise, true);
    assert.match(teil.hinweis, /offen: 500,00\s€/);

    // geplante Position ueber Plan: gedeckt, der Mehrbetrag im Hinweis
    const geplant = App.verknuepftAnzeige({ typ: 'Geplant', betrag: 1000, verknuepftCount: 2, verknuepftBetrag: 1150 });
    assert.equal(geplant.text, '2 Rechnungen');
    assert.equal(geplant.teilweise, false);
    assert.match(geplant.hinweis, /über Plan: 150,00\s€/);
});

test('Spalte "Verknuepft", geplante Position: erst ein Teil gedeckt', () => {
    const { App } = ladeApp();
    const teil = App.verknuepftAnzeige({ typ: 'Geplant', betrag: 450, verknuepftCount: 1, verknuepftBetrag: 300 });
    assert.equal(teil.text, '1 Rechnung');
    assert.equal(teil.teilweise, true);
    assert.match(teil.hinweis, /^Durch IST-Kosten gedeckt: 300,00\s€ von 450,00\s€ – offen: 150,00\s€\./);

    const genau = App.verknuepftAnzeige({ typ: 'Geplant', betrag: 450, verknuepftCount: 2, verknuepftBetrag: 450 });
    assert.equal(genau.text, '2 Rechnungen');
    assert.equal(genau.teilweise, false);
    assert.doesNotMatch(genau.hinweis, /über Plan|offen/);
});

test('die Bewegungstabelle rechnet den Betrag aus den Verknuepfungen', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    assert.match(quelle, /verknuepftBetrag: datevLinkSums\[r\.id\] \|\| 0/);
    assert.match(quelle, /verknuepftBetrag: plannedLinkSums\[k\.id\] \|\| 0/);
    assert.match(quelle, /const anzeige = this\.verknuepftAnzeige\(k\);/);
});

// ---------------------------------------------------------------------
// Seite und Texte
// ---------------------------------------------------------------------

test('der Dialog hat die Betragsfelder und den sperrbaren Knopf', () => {
    assert.match(APP_HTML, /<div id="cost-link-zuordnung"><\/div>/);
    assert.match(APP_HTML, /<button id="cost-link-confirm" class="btn btn-success" onclick="App\.confirmCostLinks\(\)"/);
});

// ---------------------------------------------------------------------
// Der Dialog ist ganz uebersetzt
// ---------------------------------------------------------------------
//
// Ueberschrift, Einleitung, Suche, Filter und Spaltentitel standen fest
// auf Deutsch in der Seite, ebenso das Popup mit den Verknuepfungen
// einer Zeile und die Rueckfrage vor dem Loeschen. Uebersetzt war nur,
// was am 18.11.2026 neu dazugekommen war - auf Italienisch stand der
// Dialog halb deutsch da.

/** Der Dialog "Kosten verknuepfen" aus app.html, ohne Kommentare. */
function dialogHtml() {
    const start = APP_HTML.indexOf('<div id="cost-link-modal"');
    const ende = APP_HTML.indexOf('<!-- Toast Notifications Container -->', start);
    assert.ok(start !== -1 && ende > start);
    return APP_HTML.slice(start, ende).replace(/<!--[\s\S]*?-->/g, '');
}

/** Der Verknuepfen-Block aus app.js, ohne Kommentare. */
function dialogJs() {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const start = quelle.indexOf('    // State für Cost Link Modal');
    const ende = quelle.indexOf('    // PREVENTIVI (Angebote zu geplanten Kosten)', start);
    assert.ok(start !== -1 && ende > start);
    return quelle.slice(start, ende)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n').filter((z) => !z.trim().startsWith('//')).join('\n');
}

const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

test('jeder sichtbare Text des Dialogs haengt an einem Uebersetzungsschluessel', () => {
    const html = dialogHtml();
    const ohne = [];
    // Textknoten mit dem Tag, das direkt davor aufgeht
    for (const m of html.matchAll(/<([a-z0-9]+)\b([^>]*)>([^<]+)/g)) {
        const text = m[3].replace(/&[a-z]+;/g, '').trim();
        if (!/[A-Za-zÄÖÜäöü]{2,}/.test(text)) continue;
        if (!/data-i18n="/.test(m[2])) ohne.push(`<${m[1]}> ${text}`);
    }
    assert.deepEqual(ohne, []);
    assert.match(html, /<input type="text" id="cost-link-search"[^>]*data-i18n-placeholder="costLinks\.searchPlaceholder"/);
    // Die Ueberschriften der beiden Listen behalten ihren Zaehler
    assert.match(html, /<span data-i18n="costLinks\.plannedHeading">Geplante Kosten<\/span>\s*<span id="cost-link-planned-count"/);
    assert.match(html, /<span data-i18n="costLinks\.actualHeading">IST-Kosten \(DATEV\)<\/span>\s*<span id="cost-link-ist-count"/);
});

test('im Code des Dialogs steht kein fest deutscher Text und kein Emoji mehr', () => {
    const js = dialogJs();
    for (const fest of ['>Keine geplanten Kosten gefunden<', '>Keine IST-Kosten gefunden<', "'Fehler beim Laden',",
        '>Geplant:<', '>IST:<', 'title="Verknüpfung löschen"', '>Verknüpfungen (', '>Verknüpfung löschen?<',
        '>Diese Verknüpfung wird dauerhaft entfernt.<', "|| 'Geplante Kosten'", "|| 'IST-Kosten'"]) {
        assert.ok(!js.includes(fest), `steht noch fest im Code: ${fest}`);
    }
    assert.doesNotMatch(js, EMOJI);
});

test('leere Listen: der Hinweis kommt aus den Uebersetzungen', () => {
    const { elemente } = dialog([], { geplant: [], ist: [] });
    assert.match(elemente['cost-link-planned-list'].innerHTML, /Keine geplanten Kosten gefunden/);
    assert.match(elemente['cost-link-ist-list'].innerHTML, /Keine IST-Kosten gefunden/);
});

/** App, deren Popups (insertAdjacentHTML am body) mitgeschrieben werden. */
function mitPopups() {
    const umgebung = ladeApp();
    const popups = [];
    const dokument = umgebung.sandbox.document;
    // Die Popups gibt es erst, nachdem sie eingefuegt wurden - der
    // Stellvertreter wuerde sonst schon vorher ein Element erfinden
    const offen = new Set();
    dokument.body = {
        insertAdjacentHTML: (ort, html) => {
            popups.push(html);
            for (const m of html.matchAll(/<div id="(cost-link-[a-z-]+-modal)"/g)) offen.add(m[1]);
        }
    };
    const sonst = dokument.getElementById;
    dokument.getElementById = (id) => {
        if (!/^cost-link-[a-z-]+-modal$/.test(id) || id === 'cost-link-modal') return sonst(id);
        return offen.has(id) ? { addEventListener() {}, remove() { offen.delete(id); } } : null;
    };
    return { ...umgebung, popups };
}

test('Popup mit den Verknuepfungen einer Zeile: Texte aus den Uebersetzungen, kein Emoji', () => {
    const { App, popups, sandbox } = mitPopups();
    sandbox.DataManager = { hasWriteAccess: () => true };
    App.currentProjectCostLinks = [{
        id: 'l1', planned_cost_id: 'cuffie', datev_booking_id: 11, amount: '300.00', datev_amount: '800.00',
        planned_description: 'Tecnica Cuffie', planned_amount: '300.00', datev_text: 'Fattura acquisti'
    }];
    App.showCostLinkDetails('cuffie', 'planned');
    assert.equal(popups.length, 1);
    assert.match(popups[0], /Verknüpfungen \(1\) · 300,00\s€/);
    assert.match(popups[0], />Geplant:<\/span>/);
    assert.match(popups[0], />IST:<\/span>/);
    assert.match(popups[0], /title="Verknüpfung löschen"/);

    // ohne Schreibrecht kein Loeschknopf
    sandbox.DataManager.hasWriteAccess = () => false;
    App.showCostLinkDetails('cuffie', 'planned');
    assert.doesNotMatch(popups[1], /deleteCostLinkById/);
    assert.match(popups[0], /Verknüpfter Betrag: 300,00\s€/);
    assert.doesNotMatch(popups[0], EMOJI);
});

test('Rueckfrage vor dem Loeschen: Symbol statt Emoji, Texte aus den Uebersetzungen', () => {
    const { App, popups } = mitPopups();
    App.deleteCostLinkById('l1');
    assert.equal(popups.length, 1);
    assert.match(popups[0], /Verknüpfung löschen\?/);
    assert.match(popups[0], /Diese Verknüpfung wird dauerhaft entfernt\./);
    assert.match(popups[0], />\s*Abbrechen\s*<\/button>/);
    assert.match(popups[0], /App\.executeDeleteCostLink\('l1'\)"[^>]*>\s*Löschen\s*<\/button>/);
    assert.match(popups[0], /<svg width="40" height="40"/);
    assert.doesNotMatch(popups[0], EMOJI);
});

test('Spaltentitel "Verknuepft" im Projektdetail ist uebersetzt', () => {
    // In der Budgetliste heisst die Spalte seit 28.12.2026 "Rechnung"
    for (const [liste, praefix, schluessel, text] of [
        ['budget', 'fp-b-', 'projectLists\\.invoiceColumn', 'Rechnung'],
        ['rechnungen', 'fp-', 'costLinks\\.column', 'Verknüpft']]) {
        assert.match(APP_HTML, new RegExp(
            `onclick="App\\.sortProjectCosts\\('${liste}', 'verknuepft'\\)"><span data-i18n="${schluessel}">${text}</span> <span id="${praefix}sort-verknuepft"></span></th>`), liste);
    }
});

test('der Knopf "Verknuepfen" im Projektdetail ist uebersetzt', () => {
    // Er stand bis zum 18.11.2026 fest auf Deutsch in der Seite. Der
    // Hinweis im Preventivi-Popup nennt ihn beim Namen - auf
    // Italienisch muss dort stehen, was auf dem Knopf steht.
    assert.match(APP_HTML,
        /<button class="btn btn-outline btn-sm" onclick="App\.openCostLinkModal\(\)" data-i18n="costLinks\.openButton" data-i18n-title="costLinks\.openButtonTitle"/);
    const texte = (sprache) => {
        const sandbox = {};
        vm.createContext(sandbox);
        vm.runInContext(fs.readFileSync(path.join(WURZEL, 'public', 'js', 'translations', `${sprache}.js`), 'utf8')
            + `\n;globalThis.__t = translations_${sprache};`, sandbox);
        return sandbox.__t;
    };
    for (const sprache of ['de', 'it', 'en']) {
        const t = texte(sprache);
        assert.ok(t.preventivi.hint.includes(t.costLinks.openButton),
            `${sprache}: der Hinweis nennt den Knopf nicht so, wie er heisst`);
    }
    assert.equal(texte('it').costLinks.openButton, 'Collega');
});

test('alle Texte des Dialogs gibt es auf Deutsch, Italienisch und Englisch', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const schluessel = new Set([
        ...[...quelle.matchAll(/plText\(['`]costLinks\.(\w+)/g)].map((m) => m[1]),
        ...[...APP_HTML.matchAll(/data-i18n(?:-title|-placeholder)?="costLinks\.(\w+)"/g)].map((m) => m[1])
    ]);
    // text('xyz', ...) innerhalb der Verknuepfen-Funktionen: Kurzform fuer costLinks.xyz
    const start = quelle.indexOf('    // State für Cost Link Modal');
    const block = quelle.slice(start, quelle.indexOf('    // ZEITERFASSUNG', start));
    [...block.matchAll(/\btext\('(\w+)',/g)].forEach((m) => schluessel.add(m[1]));
    assert.ok(schluessel.size >= 20, `nur ${schluessel.size} Schluessel gefunden - stimmt das Muster noch?`);

    for (const sprache of ['de', 'it', 'en']) {
        const sandbox = {};
        vm.createContext(sandbox);
        vm.runInContext(fs.readFileSync(path.join(WURZEL, 'public', 'js', 'translations', `${sprache}.js`), 'utf8')
            + `\n;globalThis.__t = translations_${sprache};`, sandbox);
        const fehlen = [...schluessel].filter((s) => typeof (sandbox.__t.costLinks || {})[s] !== 'string');
        assert.deepEqual(fehlen, [], `${sprache}.js`);
    }
});

test('die Sprachdateien haben eine neue Cache-Version', () => {
    for (const datei of ['js/translations/de.js', 'js/translations/it.js', 'js/translations/en.js']) {
        const treffer = APP_HTML.match(new RegExp(`src="${datei.replace(/[./]/g, '\\$&')}\\?v=(\\w+)"`));
        assert.ok(treffer && treffer[1] >= '20261118d', `${datei}: ${treffer && treffer[1]}`);
    }
    const app = APP_HTML.match(/src="js\/app\.js\?v=(\w+)"/);
    assert.ok(app && app[1] >= '20261118e', app && app[1]);
});
