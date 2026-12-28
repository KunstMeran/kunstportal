// =====================================================================
// Preventivi direkt im Popup "Kosten erfassen" (Reiter Geplant)
// =====================================================================
//
// Gemeldet am 18.11.2026 mit einem Bild des Popups "Kosten erfassen":
// "hier kann man noch immer nicht mehrere Angebote eintragen".
//
// Die Preventivi gab es bis dahin nur hinter einem Knopf in der Zeile
// der geplanten Position - also erst, nachdem die Position gespeichert
// war. Gesucht wurden sie aber dort, wo man geplante Kosten anlegt: Im
// Reiter "Geplant" heisst es "Angebotsbetrag", "Angebotsnummer",
// "Angebot (PDF)" - das Formular kannte genau ein Angebot.
//
// Jetzt hat der Reiter "Geplant" einen Abschnitt "Preventivi": beliebig
// viele Zeilen mit Bezeichnung, Betrag, Beschreibung und Anhang, eine
// davon waehlbar. Gespeichert wird mit "Speichern" - erst die Position,
// dann ihre Preventivi. Der Knopf in der Zeile bleibt.
//
// Der Betrag der Position kommt aus dem Formular (Feld
// "Angebotsbetrag" mit der MwSt-Behandlung). Die API bekommt deshalb
// betrag_uebernehmen: false und ueberschreibt ihn nicht mit dem Betrag
// des gewaehlten Preventivo.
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
const CLIENT_JS = fs.readFileSync(path.join(WURZEL, 'public', 'js', 'api-client.js'), 'utf8');
const router = require('../routes/cost-preventivi');

function element(start = {}) {
    const klassen = new Set();
    const el = {
        value: '', style: {}, dataset: {}, files: [],
        classList: { add: (k) => klassen.add(k), remove: (k) => klassen.delete(k), toggle: (k, an) => (an ? klassen.add(k) : klassen.delete(k)), contains: (k) => klassen.has(k) },
        focus() {}, reset() {},
        ...start
    };
    // Wie im Browser: was ueber textContent hineinkommt, liest sich
    // ueber innerHTML escaped wieder aus (so arbeitet escapeHtml)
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

/** App mit dem Kostenformular; serverPreventivi: was die API zur Position 'cuffie' kennt. */
function ladeApp(serverPreventivi = []) {
    const elemente = {};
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

    const db = serverPreventivi.map((p) => ({ ...p }));
    const aufrufe = [];
    let naechste = 1;
    sandbox.ApiClient = {
        getPreventivi: async (costId) => db.filter((p) => p.cost_id === costId).map((p) => ({ ...p })),
        createPreventivo: async (costId, daten) => {
            aufrufe.push(['anlegen', costId, { ...daten }]);
            if (/abgelehnt/.test(daten.bezeichnung)) throw new Error('Bezeichnung nicht erlaubt');
            const neu = { id: `neu-${naechste++}`, cost_id: costId, gewaehlt: false, file_path: null, ...daten };
            db.push(neu);
            return { ...neu };
        },
        updatePreventivo: async (id, daten) => {
            aufrufe.push(['aendern', id, { ...daten }]);
            Object.assign(db.find((p) => p.id === id), daten);
            return { preventivo: { ...db.find((p) => p.id === id) }, geplanter_betrag: null };
        },
        setPreventivoGewaehlt: async (id, gewaehlt, optionen) => {
            aufrufe.push(['waehlen', id, gewaehlt, { ...optionen }]);
            return { preventivo: { id, gewaehlt }, geplanter_betrag: null };
        },
        deletePreventivo: async (id) => { aufrufe.push(['loeschen', id]); return { success: true }; }
    };
    sandbox.StorageService = {
        uploadFile: async (datei, ordner, name) => { aufrufe.push(['hochladen', ordner, name]); return { path: `${ordner}/${name}` }; },
        deleteFile: async (pfad) => { aufrufe.push(['datei-loeschen', pfad]); }
    };
    sandbox.DataManager = { hasWriteAccess: () => true, hasDeleteAccess: () => true };
    const meldungen = [];
    App.showToast = (art, titel, hinweis) => meldungen.push({ art, titel, hinweis });
    App.updateMwstPreview = () => { aufrufe.push(['mwst-vorschau']); };
    elemente['cost-amount'] = element();
    elemente['cost-type'] = element({ value: 'geplant' });

    const zeilen = () => Array.from(App.kostenFormPreventivi.filter((p) => !p.geloescht));
    /** Eine Zeile hinzufuegen und ausfuellen; gibt ihren Schluessel zurueck. */
    const neu = (bezeichnung, betrag, mehr = {}) => {
        App.kostenFormPreventivoNeu();
        const p = App.kostenFormPreventivi[App.kostenFormPreventivi.length - 1];
        App.kostenFormPreventivoGeaendert(p.schluessel, 'bezeichnung', bezeichnung);
        App.kostenFormPreventivoGeaendert(p.schluessel, 'betrag', betrag);
        if (mehr.beschreibung) App.kostenFormPreventivoGeaendert(p.schluessel, 'beschreibung', mehr.beschreibung);
        if (mehr.datei) App.kostenFormPreventivoDatei(p.schluessel, { files: [mehr.datei] });
        return p.schluessel;
    };
    const schritte = (...namen) => aufrufe.filter((a) => namen.includes(a[0])).map((a) => a[0]);
    // nur die Aufrufe an die API und den Speicher, ohne die Vorschau
    const gesendet = () => aufrufe.filter((a) => a[0] !== 'mwst-vorschau');
    return { App, sandbox, elemente, aufrufe, meldungen, db, zeilen, neu, schritte, gesendet };
}

const zeile = (id, bezeichnung, betrag, mehr = {}) =>
    ({ id, cost_id: 'cuffie', bezeichnung, betrag: String(betrag), beschreibung: null, file_path: null, gewaehlt: false, ...mehr });
const klar = (wert) => JSON.parse(JSON.stringify(wert));

// =====================================================================
// 1. Der Abschnitt im Formular
// =====================================================================

test('der Abschnitt steht im Formular und ist nur im Reiter "Geplant" zu sehen', () => {
    const start = APP_HTML.indexOf('<form id="cost-form"');
    const formular = APP_HTML.slice(start, APP_HTML.indexOf('</form>', start));
    assert.match(formular, /<div class="form-group" id="cost-preventivi-group" style="display: none;">/);
    assert.match(formular, /<div id="cost-preventivi-list"><\/div>/);
    assert.match(formular, /<button type="button" class="btn btn-outline btn-sm" id="cost-preventivi-add" onclick="App\.kostenFormPreventivoNeu\(\)">/);
    // nach der Beschreibung der Position, vor Angebotsnummer und Angebot (PDF)
    assert.ok(formular.indexOf('id="cost-description"') < formular.indexOf('id="cost-preventivi-group"'));
    assert.ok(formular.indexOf('id="cost-preventivi-group"') < formular.indexOf('id="cost-invoice-label"'));

    // Die Symbole sind weiss gezeichnet - in den Umriss-Knoepfen des
    // Abschnitts muessen sie dunkel sein, sonst sind die Knoepfe leer
    assert.match(APP_HTML, /#cost-preventivi-group \.btn-outline \.icon \{ filter: brightness\(0\); \}/);
    assert.match(APP_HTML, /#cost-preventivi-group \.btn-outline:hover:not\(:disabled\) \.icon \{ filter: none; \}/);

    const { App, elemente } = ladeApp();
    App.setCostMode('geplant');
    assert.equal(elemente['cost-preventivi-group'].style.display, 'block');
    App.setCostMode('ist');
    assert.equal(elemente['cost-preventivi-group'].style.display, 'none');
});

test('neue Kosten: der Abschnitt beginnt leer, mit einem Hinweis', async () => {
    const { App, elemente, zeilen } = ladeApp([zeile('a', 'von einer anderen Position', 5)]);
    await App.kostenFormPreventiviLaden('');
    assert.equal(zeilen().length, 0);
    assert.match(elemente['cost-preventivi-list'].innerHTML, /Noch kein Preventivo erfasst/);
});

test('beliebig viele Zeilen, jede mit Bezeichnung, Betrag, Beschreibung und Anhang', () => {
    const { App, elemente, neu, zeilen } = ladeApp();
    for (let i = 1; i <= 12; i++) neu(`Preventivo ${i}`, String(100 * i));
    assert.equal(zeilen().length, 12);
    App.renderKostenFormPreventivi();
    const html = elemente['cost-preventivi-list'].innerHTML;
    assert.equal([...html.matchAll(/class="cost-preventivo"/g)].length, 12);
    const erste = html.slice(0, html.indexOf('class="cost-preventivo"', 100));
    assert.match(erste, /<input type="text"[^>]*value="Preventivo 1"[^>]*oninput="App\.kostenFormPreventivoGeaendert\('\w+', 'bezeichnung', this\.value\)"/);
    assert.match(erste, /<input type="number"[^>]*min="0"[^>]*value="100"[^>]*'betrag', this\.value\)"/);
    assert.match(erste, /'beschreibung', this\.value\)"/);
    assert.match(erste, /<input type="file"[^>]*accept="\.pdf,application\/pdf,image\/jpeg,image\/png,image\/gif"[^>]*onchange="App\.kostenFormPreventivoDatei\('\w+', this\)"/);
});

test('Eingaben werden escaped', () => {
    const { App, elemente, neu } = ladeApp();
    neu('"><img src=x onerror=alert(1)>', '1', { beschreibung: '<b>fett</b>' });
    App.renderKostenFormPreventivi();
    const html = elemente['cost-preventivi-list'].innerHTML;
    assert.doesNotMatch(html, /<img src=x|<b>fett/);
});

test('tippen baut die Zeilen nicht neu auf - das Feld behaelt den Fokus', () => {
    const { App, elemente, neu } = ladeApp();
    const k = neu('Audio Service', '340');
    elemente['cost-preventivi-list'].innerHTML = 'MARKE';
    App.kostenFormPreventivoGeaendert(k, 'bezeichnung', 'Audio Service Bozen');
    App.kostenFormPreventivoGeaendert(k, 'betrag', '350');
    assert.equal(elemente['cost-preventivi-list'].innerHTML, 'MARKE');
});

// =====================================================================
// 2. Waehlen
// =====================================================================

test('waehlen: eines oder mehrere, die Summe steht im Feld "Angebotsbetrag"', () => {
    const { App, elemente, neu, zeilen, aufrufe } = ladeApp();
    const a = neu('Audio Service', '340');
    const b = neu('Tecnica Sud', '295.50');

    App.kostenFormPreventivoWaehlen(b);
    assert.deepEqual(zeilen().map((p) => p.gewaehlt), [false, true]);
    assert.equal(elemente['cost-amount'].value, '295.50');
    assert.ok(aufrufe.some((x) => x[0] === 'mwst-vorschau'), 'Netto, MwSt und Gesamt daneben stimmen nicht mehr');

    App.kostenFormPreventivoWaehlen(a);
    assert.deepEqual(zeilen().map((p) => p.gewaehlt), [true, true]);
    assert.equal(elemente['cost-amount'].value, '635.50');
    assert.match(elemente['cost-preventivi-list'].innerHTML, /aria-pressed="true"/);

    App.kostenFormPreventivoEntfernen(a);
    assert.equal(elemente['cost-amount'].value, '295.50', 'das entfernte zaehlt noch mit');
});

test('der von Hand eingegebene Betrag bleibt als erstes Preventivo erhalten', async () => {
    const { App, elemente, neu, zeilen, gesendet } = ladeApp();
    elemente['cost-amount'].value = '244';
    const a = neu('Tecnica Sud', '300');
    App.kostenFormPreventivoWaehlen(a);
    assert.deepEqual(zeilen().map((p) => [p.bezeichnung, p.betrag, p.gewaehlt]),
        [['Erster Betrag (geplant)', '244', false], ['Tecnica Sud', '300', true]]);
    assert.equal(elemente['cost-amount'].value, '300');

    // beide zusammen, dann alles aufheben und neu waehlen: kein zweiter "erster Betrag"
    App.kostenFormPreventivoWaehlen(zeilen()[0].schluessel);
    assert.equal(elemente['cost-amount'].value, '544.00');
    App.kostenFormPreventivoWaehlen(zeilen()[0].schluessel);
    App.kostenFormPreventivoWaehlen(a);
    App.kostenFormPreventivoWaehlen(a);
    assert.equal(zeilen().length, 2);

    await App.kostenFormPreventiviSpeichern('cuffie');
    assert.deepEqual(klar(gesendet()), [
        ['anlegen', 'cuffie', { bezeichnung: 'Erster Betrag (geplant)', betrag: 244, beschreibung: '', erster_betrag: true }],
        ['anlegen', 'cuffie', { bezeichnung: 'Tecnica Sud', betrag: 300, beschreibung: '' }],
        ['waehlen', 'neu-2', true, { betragUebernehmen: false }]
    ]);
});

test('ein zweiter Klick hebt die Wahl auf, der Betrag bleibt stehen', () => {
    const { App, elemente, neu, zeilen } = ladeApp();
    const a = neu('Audio Service', '340');
    App.kostenFormPreventivoWaehlen(a);
    App.kostenFormPreventivoWaehlen(a);
    assert.deepEqual(zeilen().map((p) => p.gewaehlt), [false]);
    assert.equal(elemente['cost-amount'].value, '340');
});

test('aendert sich der Betrag des gewaehlten, aendert sich der Angebotsbetrag mit', () => {
    const { App, elemente, neu } = ladeApp();
    const a = neu('Audio Service', '340');
    const b = neu('Tecnica Sud', '295.50');
    App.kostenFormPreventivoWaehlen(a);
    App.kostenFormPreventivoGeaendert(a, 'betrag', '360');
    assert.equal(elemente['cost-amount'].value, '360');
    App.kostenFormPreventivoGeaendert(b, 'betrag', '100');
    assert.equal(elemente['cost-amount'].value, '360', 'der Betrag eines nicht gewaehlten hat das Feld ueberschrieben');
});

test('ein Preventivo ohne Betrag laesst den Angebotsbetrag stehen', () => {
    const { App, elemente, neu } = ladeApp();
    elemente['cost-amount'].value = '500';
    const a = neu('noch ohne Preis', '');
    App.kostenFormPreventivoWaehlen(a);
    assert.equal(elemente['cost-amount'].value, '500');
});

// =====================================================================
// 3. Pruefen vor dem Speichern
// =====================================================================

test('eine angefangene Zeile ohne Bezeichnung oder Betrag haelt das Speichern an', () => {
    const { App, neu } = ladeApp();
    neu('Audio Service', '340');
    assert.equal(App.kostenFormPreventiviFehler(), '');
    neu('', '100');
    assert.match(App.kostenFormPreventiviFehler(), /Preventivo 2: Bezeichnung und Betrag/);
});

test('negativer Betrag oder Text statt Zahl haelt das Speichern an', () => {
    for (const betrag of ['-5', 'viel']) {
        const { App, neu } = ladeApp();
        neu('Audio Service', betrag);
        assert.match(App.kostenFormPreventiviFehler(), /Preventivo 1/, betrag);
    }
});

test('eine ganz leere Zeile stoert nicht und wird nicht gespeichert', async () => {
    const { App, neu, aufrufe } = ladeApp();
    App.kostenFormPreventivoNeu();
    neu('Audio Service', '340');
    assert.equal(App.kostenFormPreventiviFehler(), '');
    await App.kostenFormPreventiviSpeichern('cuffie');
    assert.deepEqual(aufrufe.filter((a) => a[0] === 'anlegen').map((a) => a[2].bezeichnung), ['Audio Service']);
});

// =====================================================================
// 4. Speichern zusammen mit der Position
// =====================================================================

test('neue Position: drei Preventivi werden an ihr angelegt, das gewaehlte markiert', async () => {
    const { App, neu, aufrufe, gesendet } = ladeApp();
    neu('  Audio Service ', '340', { beschreibung: ' 10 Kopfhörer, 3 Tage ' });
    const b = neu('Tecnica Sud', '295,50');
    neu('Eventtechnik', '410');
    App.kostenFormPreventivoWaehlen(b);

    const fehler = await App.kostenFormPreventiviSpeichern('neue-position');

    assert.deepEqual(Array.from(fehler), []);
    assert.deepEqual(klar(aufrufe.filter((a) => a[0] === 'anlegen')), [
        ['anlegen', 'neue-position', { bezeichnung: 'Audio Service', betrag: 340, beschreibung: '10 Kopfhörer, 3 Tage' }],
        ['anlegen', 'neue-position', { bezeichnung: 'Tecnica Sud', betrag: 295.5, beschreibung: '' }],
        ['anlegen', 'neue-position', { bezeichnung: 'Eventtechnik', betrag: 410, beschreibung: '' }]
    ]);
    // gewaehlt wird erst, wenn es das Preventivo gibt - und ohne den
    // Betrag der Position zu ueberschreiben
    const alle = gesendet();
    assert.deepEqual(klar(alle[alle.length - 1]), ['waehlen', 'neu-2', true, { betragUebernehmen: false }]);
});

test('mit Anhang: nach dem Anlegen hochladen nach costs/preventivo-<id>, dann den Pfad eintragen', async () => {
    const { App, neu, aufrufe, schritte } = ladeApp();
    neu('Audio Service', '340', { datei: { name: 'Angebot Müller.PDF' } });

    await App.kostenFormPreventiviSpeichern('neue-position');

    assert.deepEqual(schritte('anlegen', 'hochladen', 'aendern'), ['anlegen', 'hochladen', 'aendern']);
    assert.deepEqual(aufrufe.find((a) => a[0] === 'hochladen'), ['hochladen', 'costs', 'preventivo-neu-1.pdf']);
    assert.deepEqual(klar(aufrufe.find((a) => a[0] === 'aendern')), ['aendern', 'neu-1', { file_path: 'costs/preventivo-neu-1.pdf' }]);
});

test('im Reiter "IST" wird an den Preventivi nichts angefasst', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const start = quelle.indexOf('    saveCost: async function(event) {');
    const block = quelle.slice(start, quelle.indexOf('\n    deleteCost: function', start));
    // geprueft wird vor dem Speichern der Position, gespeichert danach - beides nur bei "geplant"
    const pruefen = block.indexOf('this.kostenFormPreventiviFehler()');
    const position = block.indexOf('savedCost = await DataManager.addCost(costData);');
    const speichern = block.indexOf('await this.kostenFormPreventiviSpeichern(savedCost.id)');
    assert.ok(pruefen !== -1 && position > pruefen && speichern > position);
    assert.match(block, /const mitPreventivi = costData\.type === 'geplant';/);
    assert.match(block, /if \(mitPreventivi\) \{\s*const preventiviFehler = this\.kostenFormPreventiviFehler\(\);/);
    assert.match(block, /if \(mitPreventivi\) \{\s*const fehler = await this\.kostenFormPreventiviSpeichern\(savedCost\.id\);/);
});

// =====================================================================
// 5. Bearbeiten einer bestehenden Position
// =====================================================================

const BESTEHEND = () => [
    zeile('a', 'Audio Service', '340.00', { beschreibung: '10 Kopfhörer' }),
    zeile('b', 'Tecnica Sud', '295.50', { gewaehlt: true, file_path: 'costs/preventivo-b.pdf' }),
    zeile('c', 'Eventtechnik', '410.00')
];

test('bearbeiten: die vorhandenen Preventivi stehen im Formular', async () => {
    const { App, elemente, zeilen } = ladeApp(BESTEHEND());
    await App.kostenFormPreventiviLaden('cuffie');
    assert.deepEqual(zeilen().map((p) => [p.id, p.bezeichnung, p.betrag, p.gewaehlt]),
        [['a', 'Audio Service', '340', false], ['b', 'Tecnica Sud', '295.5', true], ['c', 'Eventtechnik', '410', false]]);
    const html = elemente['cost-preventivi-list'].innerHTML;
    assert.match(html, /value="Tecnica Sud"/);
    assert.match(html, /onclick="App\.openKostenFormPreventivoAnhang\('\w+'\)"/, 'der vorhandene Anhang laesst sich nicht oeffnen');
});

test('bearbeiten ohne Aenderung: nichts wird an die API geschickt', async () => {
    const { App, gesendet } = ladeApp(BESTEHEND());
    await App.kostenFormPreventiviLaden('cuffie');
    const fehler = await App.kostenFormPreventiviSpeichern('cuffie');
    assert.deepEqual(Array.from(fehler), []);
    assert.deepEqual(gesendet(), []);
});

test('bearbeiten: nur was sich geaendert hat, wird geschickt', async () => {
    const { App, gesendet, zeilen } = ladeApp(BESTEHEND());
    await App.kostenFormPreventiviLaden('cuffie');
    const [a, , c] = zeilen();
    App.kostenFormPreventivoGeaendert(a.schluessel, 'betrag', '350');
    App.kostenFormPreventivoGeaendert(c.schluessel, 'beschreibung', 'inkl. Aufbau');

    await App.kostenFormPreventiviSpeichern('cuffie');

    assert.deepEqual(klar(gesendet()), [
        ['aendern', 'a', { betrag: 350, betrag_uebernehmen: false }],
        ['aendern', 'c', { beschreibung: 'inkl. Aufbau', betrag_uebernehmen: false }]
    ]);
});

test('bearbeiten: ein weiteres waehlen', async () => {
    const { App, gesendet, zeilen } = ladeApp(BESTEHEND());
    await App.kostenFormPreventiviLaden('cuffie');
    App.kostenFormPreventivoWaehlen(zeilen()[2].schluessel);
    await App.kostenFormPreventiviSpeichern('cuffie');
    assert.deepEqual(klar(gesendet()), [['waehlen', 'c', true, { betragUebernehmen: false }]]);
});

test('bearbeiten: die Wahl aufheben', async () => {
    const { App, gesendet, zeilen } = ladeApp(BESTEHEND());
    await App.kostenFormPreventiviLaden('cuffie');
    App.kostenFormPreventivoWaehlen(zeilen()[1].schluessel);
    await App.kostenFormPreventiviSpeichern('cuffie');
    assert.deepEqual(klar(gesendet()), [['waehlen', 'b', false, { betragUebernehmen: false }]]);
});

test('entfernen: aus der Liste sofort, bei der API erst mit "Speichern"', async () => {
    const { App, gesendet, zeilen, elemente } = ladeApp(BESTEHEND());
    await App.kostenFormPreventiviLaden('cuffie');
    App.kostenFormPreventivoEntfernen(zeilen()[0].schluessel);
    assert.equal(zeilen().length, 2);
    assert.doesNotMatch(elemente['cost-preventivi-list'].innerHTML, /Audio Service/);
    assert.deepEqual(gesendet(), [], 'geloescht, bevor gespeichert wurde - Abbrechen braechte es nicht zurueck');

    await App.kostenFormPreventiviSpeichern('cuffie');
    assert.deepEqual(klar(gesendet()), [['loeschen', 'a']]);
});

test('das gewaehlte entfernen: geloescht wird es, eine Wahl bleibt nicht zurueck', async () => {
    const { App, gesendet, zeilen } = ladeApp(BESTEHEND());
    await App.kostenFormPreventiviLaden('cuffie');
    App.kostenFormPreventivoEntfernen(zeilen()[1].schluessel);
    await App.kostenFormPreventiviSpeichern('cuffie');
    // die API nimmt beim Loeschen die Wahl mit - ein eigener Aufruf ist nicht noetig
    assert.deepEqual(klar(gesendet()), [['loeschen', 'b']]);
});

test('eine neue, noch nicht gespeicherte Zeile entfernen: die API erfaehrt nichts davon', async () => {
    const { App, gesendet, neu, zeilen } = ladeApp();
    const k = neu('doch nicht', '5');
    App.kostenFormPreventivoEntfernen(k);
    assert.equal(zeilen().length, 0);
    await App.kostenFormPreventiviSpeichern('cuffie');
    assert.deepEqual(gesendet(), []);
});

test('ohne Schreibrecht fehlt der Entfernen-Knopf bei gespeicherten Preventivi', async () => {
    const { App, sandbox, elemente, neu } = ladeApp(BESTEHEND());
    sandbox.DataManager.hasWriteAccess = () => false;
    await App.kostenFormPreventiviLaden('cuffie');
    neu('neu dazu', '10');
    App.renderKostenFormPreventivi();
    const html = elemente['cost-preventivi-list'].innerHTML;
    // drei gespeicherte ohne, die neue Zeile mit Knopf
    assert.equal([...html.matchAll(/App\.kostenFormPreventivoEntfernen\(/g)].length, 1);
});

test('neuer Anhang mit anderer Endung: die alte Datei wird entfernt', async () => {
    const { App, aufrufe, zeilen } = ladeApp(BESTEHEND());
    await App.kostenFormPreventiviLaden('cuffie');
    App.kostenFormPreventivoDatei(zeilen()[1].schluessel, { files: [{ name: 'foto.png' }] });
    await App.kostenFormPreventiviSpeichern('cuffie');
    assert.deepEqual(aufrufe.find((a) => a[0] === 'hochladen'), ['hochladen', 'costs', 'preventivo-b.png']);
    assert.deepEqual(aufrufe.find((a) => a[0] === 'datei-loeschen'), ['datei-loeschen', 'costs/preventivo-b.pdf']);
});

test('laedt die Liste noch, waehrend schon eine Zeile getippt wird, bleibt die getippte', async () => {
    const { App, zeilen, neu } = ladeApp(BESTEHEND());
    const laden = App.kostenFormPreventiviLaden('cuffie');
    neu('schon getippt', '99');
    await laden;
    assert.deepEqual(zeilen().map((p) => p.bezeichnung), ['Audio Service', 'Tecnica Sud', 'Eventtechnik', 'schon getippt']);
});

test('wird ein anderes Formular geoeffnet, kommt die alte Liste nicht mehr hinein', async () => {
    const { App, zeilen } = ladeApp(BESTEHEND());
    const alt = App.kostenFormPreventiviLaden('cuffie');
    await App.kostenFormPreventiviLaden('');
    await alt;
    assert.equal(zeilen().length, 0);
});

// =====================================================================
// 6. Fehler
// =====================================================================

test('lehnt die API ein Preventivo ab, werden die anderen trotzdem gespeichert und der Fehler genannt', async () => {
    const { App, neu, aufrufe } = ladeApp();
    neu('Audio Service', '340');
    neu('abgelehnt', '1');
    neu('Eventtechnik', '410');

    const fehler = await App.kostenFormPreventiviSpeichern('neue-position');

    assert.equal(aufrufe.filter((a) => a[0] === 'anlegen').length, 3);
    assert.equal(fehler.length, 1);
    assert.match(fehler[0], /abgelehnt: Bezeichnung nicht erlaubt/);
});

test('scheitert der Upload, bleibt das Preventivo gespeichert und der Fehler wird genannt', async () => {
    const { App, sandbox, neu, db } = ladeApp();
    sandbox.StorageService.uploadFile = async () => { throw new Error('Datei zu gross'); };
    neu('Audio Service', '340', { datei: { name: 'a.pdf' } });
    const fehler = await App.kostenFormPreventiviSpeichern('neue-position');
    assert.equal(db.length, 1);
    assert.match(fehler[0], /Audio Service.*Datei zu gross/);
});

test('ist die Liste nicht ladbar, steht ein Hinweis im Abschnitt', async () => {
    const { App, sandbox, elemente } = ladeApp();
    sandbox.ApiClient.getPreventivi = async () => { throw new Error('500'); };
    await App.kostenFormPreventiviLaden('cuffie');
    assert.match(elemente['cost-preventivi-list'].innerHTML, /Preventivi konnten nicht geladen werden/);
});

// =====================================================================
// 7. API: der Betrag der Position bleibt, wenn das Formular ihn gespeichert hat
// =====================================================================

const POSITION = '11111111-1111-1111-1111-111111111111';
const P1 = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

async function ruf(pfad, body, preventivo) {
    const layer = router.stack.find((l) => l.route && l.route.path === pfad && l.route.methods.put);
    const handler = layer.route.stack[layer.route.stack.length - 1].handle;
    const sqls = [];
    const query = async (sql) => {
        const kurz = sql.trim().replace(/\s+/g, ' ');
        sqls.push(kurz);
        if (/^SELECT cost_id FROM cost_preventivi WHERE id = \$1/.test(kurz)) return { rows: [{ cost_id: POSITION }] };
        if (/^SELECT id, project_id, cost_type, amount FROM costs WHERE id = \$1/.test(kurz)) return { rows: [{ id: POSITION, cost_type: 'Provisorisch', amount: '366.00' }] };
        if (/FROM cost_preventivi WHERE id = \$1 AND deleted_at IS NULL FOR UPDATE/.test(kurz)) return { rows: [preventivo] };
        if (/^SELECT count\(\*\)::int AS anzahl/.test(kurz)) return { rows: [{ anzahl: 1, summe: '300.00' }] };
        if (/^UPDATE cost_preventivi/.test(kurz)) return { rows: [{ id: P1 }] };
        return { rows: [] };
    };
    const pool = { query, connect: async () => ({ query, release() {} }) };
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await handler({ app: { locals: { pool } }, user: { id: 'u-1' }, permissions: { is_admin: true }, params: { id: P1 }, body }, res);
    return { res, schreibtPosition: sqls.some((s) => /^UPDATE costs SET amount/.test(s)) };
}
const offen = { id: P1, cost_id: POSITION, bezeichnung: 'Tecnica Sud', betrag: '300.00', gewaehlt: false };

test('API waehlen mit betrag_uebernehmen: false laesst den Betrag der Position stehen', async () => {
    const ohne = await ruf('/:id/gewaehlt', { gewaehlt: true, betrag_uebernehmen: false }, offen);
    assert.equal(ohne.res.statusCode, 200);
    assert.equal(ohne.schreibtPosition, false);
    assert.equal(ohne.res.body.geplanter_betrag, null);

    // ohne die Angabe wie bisher: der Betrag wird uebernommen
    const mit = await ruf('/:id/gewaehlt', { gewaehlt: true }, offen);
    assert.equal(mit.schreibtPosition, true);
    assert.equal(mit.res.body.geplanter_betrag, 300);
});

test('API aendern mit betrag_uebernehmen: false laesst den Betrag der Position stehen', async () => {
    const gewaehlt = { ...offen, gewaehlt: true };
    const ohne = await ruf('/:id', { betrag: 350, betrag_uebernehmen: false }, gewaehlt);
    assert.equal(ohne.res.statusCode, 200);
    assert.equal(ohne.schreibtPosition, false);

    const mit = await ruf('/:id', { betrag: 350 }, gewaehlt);
    assert.equal(mit.schreibtPosition, true);
});

test('betrag_uebernehmen ist kein Feld des Preventivo - allein geschickt ist es ein 400', async () => {
    const { res } = await ruf('/:id', { betrag_uebernehmen: false }, offen);
    assert.equal(res.statusCode, 400);
});

test('der Client schickt die Angabe nur mit, wenn der Betrag stehen bleiben soll', () => {
    const start = CLIENT_JS.indexOf('async setPreventivoGewaehlt(');
    const block = CLIENT_JS.slice(start, CLIENT_JS.indexOf('async deletePreventivo', start));
    assert.match(block, /async setPreventivoGewaehlt\(id, gewaehlt, \{ betragUebernehmen = true, ersterBetragName \} = \{\}\)/);
    assert.match(block, /if \(!betragUebernehmen\) daten\.betrag_uebernehmen = false;/);
});

// =====================================================================
// 8. Texte und Cache
// =====================================================================

test('alle Texte des Abschnitts gibt es auf Deutsch, Italienisch und Englisch', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const start = quelle.indexOf('    // PREVENTIVI IM POPUP "KOSTEN ERFASSEN"');
    assert.notEqual(start, -1);
    const block = quelle.slice(start, quelle.indexOf('    // ZEITERFASSUNG', start));
    const htmlStart = APP_HTML.indexOf('id="cost-preventivi-group"');
    const html = APP_HTML.slice(htmlStart, APP_HTML.indexOf('id="cost-invoice-label"', htmlStart));
    const schluessel = new Set([
        ...[...block.matchAll(/preventiviText\('(\w+)'/g)].map((m) => m[1]),
        // t(...) fuer Text, ta(...) fuer Attribute
        ...[...block.matchAll(/\bta?\('(\w+)',/g)].map((m) => m[1]),
        ...[...html.matchAll(/data-i18n="preventivi\.(\w+)"/g)].map((m) => m[1])
    ]);
    assert.ok(schluessel.size >= 12, `nur ${schluessel.size} Schluessel gefunden - stimmt das Muster noch?`);
    for (const sprache of ['de', 'it', 'en']) {
        const sandbox = {};
        vm.createContext(sandbox);
        vm.runInContext(fs.readFileSync(path.join(WURZEL, 'public', 'js', 'translations', `${sprache}.js`), 'utf8')
            + `\n;globalThis.__t = translations_${sprache};`, sandbox);
        const fehlen = [...schluessel].filter((s) => typeof (sandbox.__t.preventivi || {})[s] !== 'string');
        assert.deepEqual(fehlen, [], `${sprache}.js`);
    }
});

test('im Abschnitt steht kein Emoji', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const start = quelle.indexOf('    // PREVENTIVI IM POPUP "KOSTEN ERFASSEN"');
    const block = quelle.slice(start, quelle.indexOf('    // ZEITERFASSUNG', start));
    assert.doesNotMatch(block, /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
});

test('app.js, api-client.js und die Sprachdateien haben eine neue Cache-Version', () => {
    const version = (datei) => (APP_HTML.match(new RegExp(`src="${datei.replace(/[./]/g, '\\$&')}\\?v=(\\w+)"`)) || [])[1];
    assert.ok(version('js/app.js') >= '20261118g', version('js/app.js'));
    assert.ok(version('js/api-client.js') >= '20261118b', version('js/api-client.js'));
    for (const sprache of ['de', 'it', 'en']) {
        assert.ok(version(`js/translations/${sprache}.js`) >= '20261118f', `${sprache}: ${version(`js/translations/${sprache}.js`)}`);
    }
});
