// =====================================================================
// Kostentyp: eine Konvention, und der Filter trifft sie
// =====================================================================
//
// Gemeldet am 26.10.2026: "der Filter Kosten Typ wird nicht angewendet
// wenn man das einstellt".
//
// Der Filter war nicht kaputt - er verglich Werte, die sich nie
// treffen konnten. Derselbe Wert hatte drei Konventionen:
//
//   public/app.html   sieben feste Werte: kuration, transport, ...
//   Massen-Dropdown   die ID aus cost_types: 5101 ... 5204
//   gespeichert       der NAME des Kostentyps ("Kuenstlerhonorare")
//
// In der Datenbank standen am 26.10.2026: 8766 Buchungen ohne
// Kostentyp und eine mit "Kuenstlerhonorare". Keiner der sieben
// Filterwerte kam vor, der Filter lieferte also immer ein leeres
// Ergebnis.
//
// Ab jetzt gilt: gespeichert wird cost_types.id, angezeigt wird
// cost_types.name. Die Migration
// 20261026c_kostentyp-vereinheitlichen.sql zieht die Altdaten nach.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const WURZEL = path.join(__dirname, '..', '..');
const DATA_JS = path.join(WURZEL, 'public', 'js', 'data.js');
const APP_JS = path.join(WURZEL, 'public', 'js', 'app.js');
const APP_HTML = path.join(WURZEL, 'public', 'app.html');
const MIGRATION = path.join(WURZEL, 'database', 'migrations',
    '20261026c_kostentyp-vereinheitlichen.sql');

// Auszug aus cost_types, wie die Tabelle am 26.10.2026 aussah.
const COST_TYPES = [
    { id: '5101', name: 'Kuratorenhonorare und Reisekosten', active: true },
    { id: '5102', name: 'Künstlerhonorare', active: true },
    { id: '5106', name: 'Transport und Zoll', active: true }
];

function baueSandbox() {
    return {
        document: { addEventListener() {}, querySelectorAll: () => [], getElementById: () => null },
        window: {}, console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { language: 'de' }
    };
}

function ladeDataManager() {
    const sandbox = baueSandbox();
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(DATA_JS, 'utf8') + '\n;globalThis.__DM = DataManager;',
        sandbox, { filename: 'data.js' });
    const DM = sandbox.__DM;
    // Im Browser liefert der Adapter diese beiden aus cost_types.
    DM.getCostTypes = () => COST_TYPES;
    DM.getActiveCostTypes = () => COST_TYPES.filter((ct) => ct.active !== false);
    return DM;
}

test('getKostentypName loest die ID auf', () => {
    const DM = ladeDataManager();
    assert.equal(DM.getKostentypName('5102'), 'Künstlerhonorare');
    assert.equal(DM.getKostentypName('5106'), 'Transport und Zoll');
});

test('getKostentypName versteht auch die Altdaten', () => {
    const DM = ladeDataManager();
    // Der Name, wie applyMassKostentyp ihn vor der Korrektur schrieb
    assert.equal(DM.getKostentypName('Künstlerhonorare'), 'Künstlerhonorare');
    // Und die alte feste Liste aus data.js
    assert.equal(DM.getKostentypName('kuration'), 'Kuration');
});

test('ein unbekannter Wert verschwindet nicht', () => {
    // Sonst stuende in der Tabelle eine leere Zelle und niemand wuesste,
    // dass dort ein Kostentyp gesetzt ist.
    const DM = ladeDataManager();
    assert.equal(DM.getKostentypName('5999'), '5999');
    assert.equal(DM.getKostentypName(''), null);
    assert.equal(DM.getKostentypName(null), null);
});

test('die Filter-Optionen treffen die gespeicherten Werte', () => {
    const DM = ladeDataManager();
    // So sehen die Rohwerte in datev_bookings aus
    const inDenDaten = ['5102', '5106', null, ''];
    const optionen = DM.getKostentypOptionen(inDenDaten);
    const ids = optionen.map((o) => o.id);

    for (const wert of inDenDaten.filter(Boolean)) {
        assert.ok(ids.includes(wert),
            `Wert "${wert}" steht in den Daten, aber nicht im Filter - der Filter waere leer`);
    }
});

test('Werte ausserhalb von cost_types bleiben auswaehlbar', () => {
    // Ein geloeschter oder von Hand gesetzter Kostentyp soll ueber den
    // Filter erreichbar bleiben, sonst sind die Buchungen unauffindbar.
    const DM = ladeDataManager();
    const optionen = DM.getKostentypOptionen(['5102', 'Sonderfall']);
    assert.ok(optionen.some((o) => o.id === 'Sonderfall'));
});

test('derselbe Kostentyp steht nicht zweimal im Filter', () => {
    // "5102" und "Kuenstlerhonorare" sind derselbe Kostentyp - einmal
    // als ID, einmal als Altwert. Im Dropdown darf er nur einmal
    // erscheinen.
    const DM = ladeDataManager();
    const optionen = DM.getKostentypOptionen(['5102', 'Künstlerhonorare']);
    const namen = optionen.map((o) => o.name);
    assert.equal(new Set(namen).size, namen.length,
        'doppelter Eintrag im Kostentyp-Filter: ' + namen.join(' | '));
});

test('in den Kostentyp-Dropdowns stehen keine festen Werte mehr', () => {
    // Nur die beiden Kostentyp-Felder pruefen. "transport" & Co. sind
    // auch Inventar-Kategorien - die haben mit cost_types nichts zu tun
    // und duerfen fest im Markup stehen.
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const alteWerte = ['kuration', 'kuenstlerausgabe', 'transport',
        'produktion', 'vermittlung', 'dokumentation', 'kommunikation'];

    for (const id of ['rechnung-filter-kostentyp', 'rd-kostentyp']) {
        const start = html.indexOf(`id="${id}"`);
        assert.notEqual(start, -1, `${id} fehlt in app.html`);
        const select = html.slice(start, html.indexOf('</select>', start));

        const gefunden = alteWerte.filter((w) => select.includes(`value="${w}"`));
        assert.deepEqual(gefunden, [],
            `${id} hat noch feste Werte: ${gefunden.join(', ')} - diese kommen in den Daten nicht vor`);

        // Gegenprobe: ausser der Leer-Option darf gar keine Option
        // im Markup stehen, sonst wird nicht wirklich aus der
        // Datenbank gefuellt.
        const optionen = [...select.matchAll(/<option\s+value="([^"]*)"/g)].map((m) => m[1]);
        assert.deepEqual(optionen, [''],
            `${id} hat feste Optionen im Markup: ${optionen.join(', ')}`);
    }
});

test('die Dropdowns werden aus cost_types befuellt', () => {
    const appJs = fs.readFileSync(APP_JS, 'utf8');
    assert.ok(appJs.includes('befuelleKostentypDropdowns'),
        'befuelleKostentypDropdowns fehlt');
    assert.ok(appJs.includes('await this.befuelleKostentypDropdowns()'),
        'befuelleKostentypDropdowns wird beim Laden der Rechnungen nicht aufgerufen');
    const block = appJs.slice(appJs.indexOf('befuelleKostentypDropdowns: async function()'));
    assert.ok(block.slice(0, 3000).includes('getKostentypOptionen'),
        'die Dropdowns werden nicht aus getKostentypOptionen gefuellt');
});

test('das Massen-Zuweisen speichert an der Buchung die ID, nicht den Namen', () => {
    const appJs = fs.readFileSync(APP_JS, 'utf8');
    const start = appJs.indexOf('async applyMassKostentyp(liste)');
    assert.notEqual(start, -1, 'applyMassKostentyp nicht gefunden');
    const block = appJs.slice(start, appJs.indexOf('},', appJs.indexOf('txt.kostentypWurdeEintraegenZugewiesen', start)));

    // updateInvoiceKostentyp steht seit dem 18.11.2026 absichtlich
    // nicht mehr hier: der Kostentyp gehoert zur Buchung, auch wenn ein
    // PDF daran haengt (siehe kostentyp-an-der-buchung.test.js).
    // Geplante und manuelle Kosten (costs.category) tragen dagegen den
    // Namen, wie ihn das Kostenformular schreibt.
    assert.match(block, /DataManager\.setKostentyp\([^)]*, kostentypValue\)/);
    assert.match(block, /ApiClient\.updateCost\([^)]*\{ category: kostentypName \}\)/);
});

test('die Migration stellt beide Tabellen um', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    assert.ok(/UPDATE datev_bookings/i.test(sql), 'datev_bookings fehlt in der Migration');
    assert.ok(/UPDATE invoices/i.test(sql), 'invoices fehlt in der Migration');
    // Vergleich ueber den Namen, Ergebnis ist die ID - nicht umgekehrt.
    assert.ok(/SET kostentyp = ct\.id/i.test(sql),
        'die Migration schreibt nicht die ID');
    assert.ok(/BEGIN;/.test(sql) && /COMMIT;/.test(sql),
        'die Migration laeuft nicht in einer Transaktion');
});

// ---------------------------------------------------------------------
// Projekt-Detailseite: ein Weg zum Rendern, nicht zwei
// ---------------------------------------------------------------------
test('die Kostenfilter der Projektseite rendern alle ueber denselben Weg', () => {
    // Vorher baute filterProjectCosts() eigene Zeilen mit 8 Spalten in
    // eine Tabelle mit 14 Spalten. Jeder Dropdown-Filter verschob
    // dadurch die ganze Tabelle.
    const appJs = fs.readFileSync(APP_JS, 'utf8');

    const start = appJs.indexOf('filterProjectCosts: function(liste)');
    assert.notEqual(start, -1, 'filterProjectCosts nicht gefunden');
    const block = appJs.slice(start, start + 600);
    assert.ok(block.includes('wendeProjektKostenFilterAn'),
        'filterProjectCosts rendert nicht ueber den gemeinsamen Weg');
    assert.ok(!block.includes('row.innerHTML'),
        'filterProjectCosts baut wieder eigene Zeilen');

    // Nur zeichneFpListe schreibt in die beiden Tabellen. Kommt eine
    // zweite Stelle dazu, ist wieder ein zweiter Renderer entstanden.
    const stellen = [...appJs.matchAll(/this\.fpEl\(\w+, 'costs-table'\)/g)].length;
    assert.equal(stellen, 1, `die Tabellen werden an ${stellen} Stellen geholt - erwartet ist nur zeichneFpListe`);
    assert.doesNotMatch(appJs, /getElementById\('fp-(b-)?costs-table'\)/);
});

test('jede Zeile der beiden Listen hat so viele Spalten wie ihr Kopf', () => {
    // Genau das war am alten Renderer falsch: 8 Zellen pro Zeile in
    // einer Tabelle mit 14 Ueberschriften - die Werte standen unter
    // den falschen Spalten.
    //
    // Seit 22.12.2026 zwei Listen: Budgetliste 14 Spalten (mit Geplant,
    // IST und - seit 28.12.2026 - Offene Kosten), Rechnungen 14 (mit Quelle und Kontrolle).
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const appJs = fs.readFileSync(APP_JS, 'utf8');
    const listen = appJs.slice(appJs.indexOf('    FP_LISTEN: {'), appJs.indexOf('    fpZustand: {'));

    for (const [liste, praefix, zeile, erwartet] of [
        ['budget', 'fp-b-', 'budgetZeileHtml', 14], ['rechnungen', 'fp-', 'rechnungsZeileHtml', 14]]) {
        const start = html.indexOf(`<table id="${praefix}costs-tabelle"`);
        const kopf = html.slice(start, html.indexOf('</thead>', start));
        assert.equal([...kopf.matchAll(/<th[\s>]/g)].length, erwartet, `${liste}: Kopf`);

        const ab = appJs.indexOf(`    ${zeile}(k, nr) {`);
        const vorlage = appJs.slice(ab, appJs.indexOf('\n    },', ab));
        assert.equal([...vorlage.matchAll(/<td[\s>]/g)].length, erwartet, `${liste}: Zellen je Zeile`);

        // die Zeile "Keine ... gefunden" geht ueber alle Spalten
        const eintrag = listen.slice(listen.indexOf(`        ${liste}: {`));
        assert.equal(Number(/spaltenzahl: (\d+)/.exec(eintrag)[1]), erwartet, `${liste}: spaltenzahl`);
    }
    assert.match(appJs, /colspan="\$\{this\.FP_LISTEN\[liste\]\.spaltenzahl\}"/);
});

test('alle Filter der beiden Listen werden ausgewertet', () => {
    const appJs = fs.readFileSync(APP_JS, 'utf8');
    const funktion = (kopf) => {
        const start = appJs.indexOf(kopf);
        assert.notEqual(start, -1, `${kopf} nicht gefunden`);
        return appJs.slice(start, appJs.indexOf('\n    },', start));
    };
    const lesen = funktion('    leseFpFilter(liste) {');
    for (const feld of ['search', 'filter-category', 'filter-supplier', 'filter-pl', 'filter-kontrolle']) {
        assert.ok(lesen.includes(`wert('${feld}')`), `Filter ${feld} wird nicht gelesen`);
    }
    const block = funktion('    gefilterteProjektKosten() {');
    for (const feld of ['f.suche', 'f.kategorie', 'f.lieferant', 'f.pl', 'fr.kontrolle', 'fr.anzeige', 'fb.anzeige']) {
        assert.ok(block.includes(feld), `Filter ${feld} wird nicht ausgewertet`);
    }
    assert.ok(block.includes("this.leseFpFilter('budget')") && block.includes("this.leseFpFilter('rechnungen')"),
        'jede Liste hat ihre eigenen Filter');
    // Der Kategorie-Filter vergleicht Namen, DATEV speichert IDs.
    // Seit 16.12.2026 (B6) loest App.kostentypName() beide Seiten auf -
    // ueber cost_types und DataManager.getKostentypName.
    assert.ok(block.includes('this.kostentypName(r.kostentyp)'),
        'der Kategorie-Filter vergleicht die ID gegen einen Namen');
    const hilfe = appJs.slice(appJs.indexOf('kostentypName: function'), appJs.indexOf('kostentypAnzeige: function'));
    assert.ok(hilfe.includes('DataManager.getKostentypName'),
        'kostentypName loest IDs nicht mehr ueber getKostentypName auf');
});

test('die Auswahlfelder in app.html filtern ihre eigene Liste', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const felder = [
        ...['category', 'supplier', 'pl', 'kontrolle'].map((f) => [`fp-filter-${f}`, 'rechnungen']),
        ...['category', 'supplier', 'pl'].map((f) => [`fp-b-filter-${f}`, 'budget'])
    ];
    for (const [id, liste] of felder) {
        const stelle = html.indexOf(`id="${id}"`);
        assert.notEqual(stelle, -1, `${id} fehlt in app.html`);
        const tag = html.slice(stelle, html.indexOf('>', stelle));
        assert.ok(tag.includes(`App.filterProjectCosts('${liste}')`),
            `${id} ruft den Filter nicht auf`);
    }
});
