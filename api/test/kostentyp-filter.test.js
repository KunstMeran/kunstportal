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

test('das Massen-Zuweisen speichert die ID, nicht den Namen', () => {
    const appJs = fs.readFileSync(APP_JS, 'utf8');
    const start = appJs.indexOf('async applyMassKostentyp()');
    assert.notEqual(start, -1, 'applyMassKostentyp nicht gefunden');
    const block = appJs.slice(start, appJs.indexOf('},', appJs.indexOf('txt.kostentypWurdeEintraegenZugewiesen', start)));

    // kostentypName darf nur noch fuer Meldungen verwendet werden.
    // updateInvoiceKostentyp steht seit dem 18.11.2026 absichtlich
    // nicht mehr hier: der Kostentyp gehoert zur Buchung, auch wenn ein
    // PDF daran haengt (siehe kostentyp-an-der-buchung.test.js).
    for (const aufruf of ['setKostentyp', 'costTypeName:']) {
        const zeile = block.split('\n').find((z) => z.includes(aufruf));
        assert.ok(zeile, `${aufruf} nicht mehr in applyMassKostentyp - Test anpassen?`);
        assert.ok(!zeile.includes('kostentypName'),
            `${aufruf} speichert noch den Namen statt der ID: ${zeile.trim()}`);
    }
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

    const start = appJs.indexOf('filterProjectCosts: function()');
    assert.notEqual(start, -1, 'filterProjectCosts nicht gefunden');
    const block = appJs.slice(start, start + 600);
    assert.ok(block.includes('wendeProjektKostenFilterAn'),
        'filterProjectCosts rendert nicht ueber den gemeinsamen Weg');
    assert.ok(!block.includes('row.innerHTML'),
        'filterProjectCosts baut wieder eigene Zeilen');

    // Nur noch displayProjectCosts/renderProjectCostsPage fassen die
    // Tabelle an - zwei Stellen, eine zum Vorbereiten, eine zum
    // Schreiben. Kommt eine dritte dazu, ist wieder ein zweiter
    // Renderer entstanden.
    const stellen = [...appJs.matchAll(/getElementById\('fp-costs-table'\)/g)].length;
    assert.equal(stellen, 2,
        `fp-costs-table wird an ${stellen} Stellen geholt - erwartet sind displayProjectCosts und renderProjectCostsPage`);
});

test('jede Zeile der Kostentabelle hat so viele Spalten wie ihr Kopf', () => {
    // Genau das war am alten Renderer falsch: 8 Zellen pro Zeile in
    // einer Tabelle mit 14 Ueberschriften - die Werte standen unter
    // den falschen Spalten. Derselbe Fehler steckte in den drei
    // Summenzeilen.
    //
    // Seit 02.11.2026 sind es 15 Spalten: die Rechnungskontrolle steckt
    // in dieser Tabelle (Spalten "Kontrolle" und "Notiz" statt der
    // frueheren Spalte "Bezahlt").
    //
    // Geprueft wird deshalb nicht eine einzelne Zahl, sondern die
    // Summe pro Zeile: colspan zaehlt mit seinem Wert, jede andere
    // Zelle mit 1.
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const appJs = fs.readFileSync(APP_JS, 'utf8');

    const tabelle = html.slice(html.lastIndexOf('<table', html.indexOf('id="fp-costs-table"')),
        html.indexOf('id="fp-costs-table"'));
    const spalten = [...tabelle.matchAll(/<th[\s>]/g)].length;
    assert.equal(spalten, 15, `Kopf hat ${spalten} Spalten - Test anpassen?`);

    const start = appJs.indexOf('renderProjectCostsPage() {');
    assert.notEqual(start, -1, 'renderProjectCostsPage nicht gefunden');
    const renderer = appJs.slice(start, appJs.indexOf('\n    },', start));

    // Jede Zuweisung von Zeilen-HTML einzeln betrachten.
    // Seit 16.12.2026 stehen die drei Summenzeilen nicht mehr in der
    // Tabelle, sondern in der Summenleiste darueber
    // (renderProjektKostenSumme) - deshalb 3 statt 4 Vorlagen.
    const zeilen = [...renderer.matchAll(/innerHTML\s*=\s*[`'](.*?)[`'];/gs)].map((m) => m[1]);
    assert.ok(zeilen.length >= 3,
        `nur ${zeilen.length} Zeilen-Vorlagen gefunden - Test anpassen?`);

    for (const zeile of zeilen) {
        const zellen = [...zeile.matchAll(/<td([^>]*)>/g)];
        if (zellen.length === 0) continue;
        const summe = zellen.reduce((s, z) => {
            const treffer = /colspan="(\d+)"/.exec(z[1]);
            return s + (treffer ? Number(treffer[1]) : 1);
        }, 0);
        const anfang = zeile.replace(/\s+/g, ' ').trim().slice(0, 70);
        assert.equal(summe, spalten,
            `Zeile belegt ${summe} von ${spalten} Spalten: ${anfang}`);
    }
});

test('alle Filter der Projektseite werden ausgewertet', () => {
    // Seit dem 18.11.2026 sucht gefilterteProjektKosten() die Zeilen
    // heraus, wendeProjektKostenFilterAn() zeichnet sie. Das
    // Auswahlfeld "Typ" (fp-filter-type) ist durch die Schalter
    // "Anzeigen" ersetzt - siehe projekt-kosten-anzeige.test.js.
    const appJs = fs.readFileSync(APP_JS, 'utf8');
    const start = appJs.indexOf('gefilterteProjektKosten() {');
    assert.notEqual(start, -1, 'gefilterteProjektKosten nicht gefunden');
    const block = appJs.slice(start, appJs.indexOf('filterProjectCostsWithSearch()', start));
    assert.ok(block.includes('wendeProjektKostenFilterAn() {'), 'wendeProjektKostenFilterAn nicht gefunden');

    for (const feld of ['fp-search', 'fp-filter-category', 'fp-filter-supplier', 'fp-filter-kontrolle', 'fp-filter-pl', 'projektKostenAnzeige']) {
        assert.ok(block.includes(feld), `Filter ${feld} wird nicht ausgewertet`);
    }
    assert.ok(!block.includes('fp-filter-type'), 'das Auswahlfeld "Typ" gibt es nicht mehr');
    // Der Kategorie-Filter vergleicht Namen, DATEV speichert IDs.
    // Seit 16.12.2026 (B6) loest App.kostentypName() beide Seiten auf -
    // ueber cost_types und DataManager.getKostentypName.
    assert.ok(block.includes('this.kostentypName(r.kostentyp)'),
        'der Kategorie-Filter vergleicht die ID gegen einen Namen');
    const hilfe = appJs.slice(appJs.indexOf('kostentypName: function'), appJs.indexOf('kostentypAnzeige: function'));
    assert.ok(hilfe.includes('DataManager.getKostentypName'),
        'kostentypName loest IDs nicht mehr ueber getKostentypName auf');
    // Der alte, nie funktionierende Lieferanten-Vergleich ist weg.
    assert.ok(!block.includes('parseInt(supplierFilter)'),
        'der Lieferanten-Filter vergleicht wieder mit parseInt auf eine Partita IVA');
});

test('die drei Dropdowns in app.html rufen den Filter auf', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    for (const id of ['fp-filter-category', 'fp-filter-supplier', 'fp-filter-kontrolle']) {
        const stelle = html.indexOf(`id="${id}"`);
        assert.notEqual(stelle, -1, `${id} fehlt in app.html`);
        const tag = html.slice(stelle, html.indexOf('>', stelle));
        assert.ok(tag.includes('App.filterProjectCosts()'),
            `${id} ruft den Filter nicht auf`);
    }
});
