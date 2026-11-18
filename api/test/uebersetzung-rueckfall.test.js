// =====================================================================
// Fehlt eine Uebersetzung, bleibt der Text aus dem HTML stehen
// =====================================================================
//
// Gemeldet am 18.11.2026: im Inventar standen in den Auswahlfeldern
// Kategorie, Zustand und Standort "komisch englische" Texte. Es waren
// die Namen der Uebersetzungsschluessel ("inventory.categoryTech").
//
// I18n.t() gibt fuer einen Schluessel ohne Text den Schluessel selbst
// zurueck. applyTranslations() schrieb das Ergebnis ungeprueft in die
// Seite und ersetzte damit den deutschen Text, der im HTML steht. Das
// betraf jeden Schluessel, den app.html verwendet und den es in den
// Sprachdateien nicht gibt - am 18.11.2026 waren das 247.
//
// Jetzt: gibt es fuer einen Schluessel in keiner Sprache einen Text,
// bleibt der Text aus dem HTML stehen. Das gilt fuer Texte,
// Platzhalter und Tooltips.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const WURZEL = path.join(__dirname, '..', '..');
const I18N_JS = path.join(WURZEL, 'public', 'js', 'i18n.js');
const APP_HTML = path.join(WURZEL, 'public', 'app.html');

/** Stellvertreter fuer ein Element mit Attributen. */
function element(attribute, inhalt = {}) {
    const attr = { ...attribute };
    return {
        textContent: inhalt.text || '',
        placeholder: inhalt.placeholder || '',
        title: inhalt.title || '',
        dataset: {},
        classList: { toggle() {} },
        getAttribute: (name) => (name in attr ? attr[name] : null),
        setAttribute: (name, wert) => { attr[name] = String(wert); },
        hasAttribute: (name) => name in attr
    };
}

/**
 * Laedt i18n.js mit einer kleinen Seite.
 * texte: { de: {...}, it: {...}, en: {...} }
 */
function ladeI18n(elemente, texte, sprache = 'de') {
    const warnungen = [];
    const sandbox = {
        document: {
            documentElement: {},
            querySelectorAll: (selektor) => {
                const name = selektor.replace(/^\[|\]$/g, '');
                if (name === '.lang-btn') return [];
                return elemente.filter((el) => el.hasAttribute(name));
            }
        },
        console: { log() {}, warn: (text) => warnungen.push(text), error() {} },
        localStorage: { getItem: () => sprache, setItem() {} },
        navigator: { language: 'de-DE' },
        translations_de: texte.de || {},
        translations_it: texte.it || {},
        translations_en: texte.en || {}
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(I18N_JS, 'utf8') + '\n;globalThis.__I18n = I18n;',
        sandbox, { filename: 'i18n.js' });
    sandbox.__I18n.init();
    return { I18n: sandbox.__I18n, warnungen };
}

test('fehlender Schluessel: der Text aus dem HTML bleibt, nicht der Schluesselname', () => {
    const option = element({ 'data-i18n': 'inventory.categoryTech' }, { text: 'Technik (Beamer, Audio, etc.)' });
    ladeI18n([option], { de: { inventory: { title: 'Inventar' } } });
    assert.equal(option.textContent, 'Technik (Beamer, Audio, etc.)');
});

test('vorhandener Schluessel: wird uebersetzt wie bisher', () => {
    const titel = element({ 'data-i18n': 'inventory.title' }, { text: 'Inventar' });
    ladeI18n([titel], { de: { inventory: { title: 'Inventar' } }, it: { inventory: { title: 'Inventario' } } }, 'it');
    assert.equal(titel.textContent, 'Inventario');
});

test('fehlt der Text nur in der gewaehlten Sprache, gilt weiter der deutsche', () => {
    const titel = element({ 'data-i18n': 'inventory.title' }, { text: 'steht im HTML' });
    ladeI18n([titel], { de: { inventory: { title: 'Inventar' } }, it: {} }, 'it');
    assert.equal(titel.textContent, 'Inventar');
});

test('Platzhalter und Tooltip bleiben ebenfalls stehen', () => {
    const feld = element(
        { 'data-i18n-placeholder': 'placeholders.gibtEsNicht', 'data-i18n-title': 'tooltips.gibtEsNicht' },
        { placeholder: 'wird automatisch vergeben', title: 'Hinweis aus dem HTML' });
    ladeI18n([feld], { de: {} });
    assert.equal(feld.placeholder, 'wird automatisch vergeben');
    assert.equal(feld.title, 'Hinweis aus dem HTML');
});

test('Sprachwechsel: der HTML-Text kommt zurueck, wenn die neue Sprache keinen Text hat', () => {
    // Schluessel nur auf Italienisch vorhanden. Nach it -> de darf
    // nicht der italienische Text stehen bleiben.
    const el = element({ 'data-i18n': 'nur.italienisch' }, { text: 'Deutsch aus dem HTML' });
    const { I18n } = ladeI18n([el], { de: {}, it: { nur: { italienisch: 'Solo italiano' } } }, 'it');
    assert.equal(el.textContent, 'Solo italiano');
    I18n.setLocale('de');
    assert.equal(el.textContent, 'Deutsch aus dem HTML');
    I18n.setLocale('it');
    assert.equal(el.textContent, 'Solo italiano');
});

test('mehrfaches Anwenden veraendert den gemerkten HTML-Text nicht', () => {
    const el = element({ 'data-i18n': 'gibt.es.nicht' }, { text: 'Original' });
    const { I18n } = ladeI18n([el], { de: {} });
    I18n.applyTranslations();
    I18n.setLocale('en');
    I18n.setLocale('de');
    assert.equal(el.textContent, 'Original');
});

test('ein fehlender Schluessel wird einmal gemeldet, nicht bei jedem Durchlauf', () => {
    const el = element({ 'data-i18n': 'gibt.es.nicht' }, { text: 'Original' });
    const { I18n, warnungen } = ladeI18n([el], { de: {} });
    I18n.applyTranslations();
    I18n.applyTranslations();
    assert.equal(warnungen.filter((w) => /gibt\.es\.nicht/.test(w)).length, 1);
});

test('I18n.t() fuer Aufrufe aus dem Code bleibt unveraendert', () => {
    // app.js prueft an mehreren Stellen "text !== schluessel", um einen
    // eigenen Rueckfall zu nehmen (plText).
    const { I18n } = ladeI18n([], { de: { a: { b: 'Text' } } });
    assert.equal(I18n.t('a.b'), 'Text');
    assert.equal(I18n.t('a.fehlt'), 'a.fehlt');
});

test('i18n.js hat eine Cache-Version ab dem 18.11.2026', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const treffer = html.match(/src="js\/i18n\.js\?v=(\d{8})/);
    assert.ok(treffer, 'Einbindung von js/i18n.js nicht gefunden');
    assert.ok(treffer[1] >= '20261118',
        `Cache-Version ${treffer[1]} ist aelter als die Korrektur - Browser behalten die alte i18n.js`);
});
