// =====================================================================
// Einnahmeplanung: speichern, und wenn nicht, dann mit Begruendung
// =====================================================================
//
// Gemeldet im Gespraech vom 26.10.2026. Barbara wollte eine Einnahme
// anlegen und bekam "Konnte nicht gespeichert werden". Auf die Frage,
// woran es liegt: "Wieso kann ich das nicht tun? Weil ich da Zeichen
// drinnen habe: Fiskaliere, Relation, Founding and Sources." Kurz
// darauf, beim Umbenennen: "Anna kann es nicht umbenennen. OK."
//
// Es waren keine Zeichen. Es war der Code: funding_sources hat
// UNIQUE(code, fiscal_year), und was sie gelesen hat, war die rohe
// PostgreSQL-Meldung "duplicate key value violates unique constraint
// funding_sources_code_fiscal_year_key" - daher "Fiskaliere, Relation,
// Founding and Sources".
//
// Zweitens standen im Jahr-Dropdown 2026, 2025 und 2024 fest im HTML.
// Eine Einnahme fuer 2027 liess sich gar nicht anlegen, obwohl die
// Beitraege fuer das naechste Jahr schon anstehen ("da kommen jetzt da
// 6 2027").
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
const FUNDING_ROUTE = path.join(__dirname, '..', 'routes', 'funding-sources.js');

/** Nachbau der Formularfelder. */
function baueFelder(werte = {}) {
    const feld = (wert = '') => ({
        value: wert, options: [], innerHTML: '',
        focus() { this.fokussiert = true; }
    });
    return {
        'einnahme-id': feld(werte.id || ''),
        'einnahme-code': feld(werte.code || ''),
        'einnahme-name': feld(werte.name || ''),
        'einnahme-quelle': feld(''),
        'einnahme-jahr': feld(String(werte.jahr || 2026)),
        'einnahme-betrag': feld('1000'),
        'einnahme-status': feld('offen'),
        'einnahme-abgabestelle': { checked: false },
        'einnahme-notizen': feld(''),
        'einnahme-projekt': feld(''),
        'einnahme-dokument': { files: [], value: '' }
    };
}

function ladeApp(felder) {
    const meldungen = [];
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            getElementById: (id) => felder[id] || null,
            createElement: () => ({ set textContent(w) { this._t = w; }, get innerHTML() { return String(this._t || ''); } })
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
    App.showToast = (art, titel, text) => meldungen.push({ art, titel, text });
    App.hideModal = () => {};
    App.loadEinnahmen = async () => {};
    return { App, sandbox, meldungen };
}

const BESTAND = [
    { id: 'a', code: '2026-01', name: 'Foerderung Webseite', year: 2026 },
    { id: 'b', code: '2026-02', name: 'Beitrag Provinz', year: 2026 },
    { id: 'c', code: '2025-01', name: 'Altes Jahr', year: 2025 }
];

// ---------------------------------------------------------------------
// Doppelter Code
// ---------------------------------------------------------------------

test('ein Code, den es im Jahr schon gibt, wird vor dem Speichern erkannt', async () => {
    const felder = baueFelder({ code: '2026-02', name: 'Neue Einnahme', jahr: 2026 });
    const { App, sandbox, meldungen } = ladeApp(felder);
    App.allEinnahmen = BESTAND;
    sandbox.DataManager = {
        addFundingSource: async () => { throw new Error('darf nicht gespeichert werden'); },
        updateFundingSource: async () => { throw new Error('darf nicht gespeichert werden'); }
    };

    await App.saveEinnahme({ preventDefault() {} });

    assert.equal(meldungen.length, 1);
    assert.equal(meldungen[0].art, 'error');
    // Die Meldung muss sagen, WER den Code hat - sonst sucht man ihn
    assert.match(meldungen[0].text, /2026-02/);
    assert.match(meldungen[0].text, /Beitrag Provinz/);
});

test('derselbe Code in einem anderen Jahr ist keine Kollision', async () => {
    const felder = baueFelder({ code: '2025-01', name: 'Gleiche Nummer, neues Jahr', jahr: 2026 });
    const { App, sandbox, meldungen } = ladeApp(felder);
    App.allEinnahmen = BESTAND;
    let gespeichert = false;
    sandbox.DataManager = { addFundingSource: async () => { gespeichert = true; return { id: 'neu' }; } };

    await App.saveEinnahme({ preventDefault() {} });

    assert.ok(gespeichert, 'UNIQUE gilt pro Jahr, das muss durchgehen');
    assert.equal(meldungen[0].art, 'success');
});

test('beim Bearbeiten gilt der eigene Code nicht als Kollision', async () => {
    // Sonst liesse sich ein Eintrag nicht speichern, ohne ihn
    // umzubenennen - und genau das war "kann es nicht umbenennen".
    const felder = baueFelder({ id: 'b', code: '2026-02', name: 'Beitrag Provinz, neuer Name', jahr: 2026 });
    const { App, sandbox, meldungen } = ladeApp(felder);
    App.allEinnahmen = BESTAND;
    let aktualisiert = null;
    sandbox.DataManager = {
        updateFundingSource: async (id, daten) => { aktualisiert = { id, daten }; return { id }; }
    };

    await App.saveEinnahme({ preventDefault() {} });

    assert.equal(aktualisiert.id, 'b');
    assert.equal(meldungen[0].art, 'success');
});

test('Gross- und Kleinschreibung macht keinen neuen Code', async () => {
    const felder = baueFelder({ code: '2026-02 ', name: 'x', jahr: 2026 });
    const { App, sandbox, meldungen } = ladeApp(felder);
    App.allEinnahmen = BESTAND;
    sandbox.DataManager = { addFundingSource: async () => { throw new Error('darf nicht'); } };

    await App.saveEinnahme({ preventDefault() {} });
    assert.equal(meldungen[0].art, 'error');
});

test('findeEinnahmeMitCode ohne Code findet nichts', () => {
    const { App } = ladeApp(baueFelder());
    App.allEinnahmen = BESTAND;
    assert.equal(App.findeEinnahmeMitCode('', 2026), null);
    assert.equal(App.findeEinnahmeMitCode(null, 2026), null);
});

// ---------------------------------------------------------------------
// Fehlertexte
// ---------------------------------------------------------------------

test('aus der rohen Datenbankmeldung wird ein Satz', () => {
    const { App } = ladeApp(baueFelder());
    const roh = new Error('duplicate key value violates unique constraint '
        + '"funding_sources_code_fiscal_year_key"');
    const text = App.einnahmeFehlertext(roh);

    assert.match(text, /Code/);
    assert.doesNotMatch(text, /constraint|duplicate key/,
        'die rohe Meldung darf nicht mehr vor dem Benutzer landen');
});

test('die Meldung der API wird uebernommen und ergaenzt', () => {
    const { App } = ladeApp(baueFelder());
    assert.match(App.einnahmeFehlertext(new Error('Code existiert bereits fuer dieses Jahr')),
        /anderen Code/);
    assert.match(App.einnahmeFehlertext(new Error('Das angegebene Projekt existiert nicht')),
        /neu laden/);
    assert.match(App.einnahmeFehlertext(new Error('Pflichtfeld fehlt: name')), /name/);
});

test('ein unbekannter Fehler bleibt lesbar statt leer', () => {
    const { App } = ladeApp(baueFelder());
    assert.match(App.einnahmeFehlertext(new Error('Netzwerk weg')), /Netzwerk weg/);
    assert.match(App.einnahmeFehlertext(new Error('')), /Unbekannter Fehler/);
    assert.match(App.einnahmeFehlertext(null), /Unbekannter Fehler/);
});

test('scheitert das Speichern, bleibt die Maske offen', async () => {
    // Sonst sind die Eingaben weg und alles ist nochmal zu tippen.
    const felder = baueFelder({ code: '2026-09', name: 'Neu', jahr: 2026 });
    const { App, sandbox, meldungen } = ladeApp(felder);
    App.allEinnahmen = BESTAND;
    let zugemacht = false;
    App.hideModal = () => { zugemacht = true; };
    sandbox.DataManager = {
        addFundingSource: async () => { throw new Error('Code existiert bereits fuer dieses Jahr'); }
    };

    await App.saveEinnahme({ preventDefault() {} });

    assert.equal(zugemacht, false);
    assert.equal(meldungen[0].art, 'error');
});

test('die API bildet die Unique-Verletzung auf 409 ab', () => {
    // Gegenstueck im Backend - ohne das kommt die rohe Meldung wieder
    const quelle = fs.readFileSync(FUNDING_ROUTE, 'utf8');
    assert.match(quelle, /err\.code === '23505'/);
    assert.match(quelle, /status\(409\)/);
});

// ---------------------------------------------------------------------
// Jahr
// ---------------------------------------------------------------------

test('das kommende Jahr ist waehlbar', () => {
    const felder = baueFelder();
    const { App } = ladeApp(felder);
    const jetzt = new Date().getFullYear();

    App.befuelleEinnahmeJahrDropdown(jetzt);

    const html = felder['einnahme-jahr'].innerHTML;
    assert.ok(html.includes(`value="${jetzt + 1}"`),
        `${jetzt + 1} muss waehlbar sein - die Beitraege fuer naechstes Jahr stehen schon an`);
    assert.ok(html.includes(`value="${jetzt}"`));
    assert.ok(html.includes(`value="${jetzt - 3}"`));
    assert.equal(felder['einnahme-jahr'].value, String(jetzt));
});

test('ein Eintrag aus einem alten Jahr behaelt sein Jahr', () => {
    // Sonst faellt das Feld beim Bearbeiten auf ein anderes Jahr und
    // das Speichern datiert den Eintrag stillschweigend um.
    const felder = baueFelder();
    const { App } = ladeApp(felder);

    App.befuelleEinnahmeJahrDropdown(2019);

    assert.ok(felder['einnahme-jahr'].innerHTML.includes('value="2019"'));
    assert.equal(felder['einnahme-jahr'].value, '2019');
});

test('im HTML stehen keine festen Jahre mehr', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const abschnitt = html.slice(html.indexOf('id="einnahme-jahr"'));
    const dropdown = abschnitt.slice(0, abschnitt.indexOf('</select>'));
    assert.doesNotMatch(dropdown, /<option value="202[0-9]"/,
        'feste Jahre im HTML veralten - das Dropdown wird aufgebaut');
});
