// =====================================================================
// Das Modul heisst Bewegungen, nicht Rechnungen
// =====================================================================
//
// Gemeldet von Barbara am 26.10.2026: "das heisst jetzt eigentlich
// Rechnungen, das stimmt gar nicht, das sind die ganzen Bewegungen
// eigentlich." Am 27.10. dann: "und bitte statt Rechnungen
// bewegungen".
//
// In der Liste stehen nicht nur Eingangsrechnungen: auch Loehne,
// Bankspesen, Steuern und Zahlungen aus DATEV, also alles, was
// gebucht wurde.
//
// Umbenannt wird, was das MODUL benennt - Menuepunkt, Seitentitel,
// die Meldungen der Liste und ihrer Massenaktionen. Nicht umbenannt
// wird, wo tatsaechlich einzelne Rechnungen gemeint sind: der
// Papierkorb trennt Buchungen und Rechnungen, der Shop hat eigene
// Rechnungen, und "Keine Rechnungen mit PDF" meint genau die.
//
// Die internen Schluessel bleiben, wie sie sind: die Berechtigung
// heisst in der Datenbank 'rechnungen' (workspaces.access_rechnungen),
// die Element-Ids heissen rechnung-filter-*, und der i18n-Schluessel
// ist nav.invoices. Eine Umbenennung quer durch Datenbank, API und
// Oberflaeche waere ein eigener Umbau mit echtem Risiko - und
// niemand sieht diese Namen.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const WURZEL = path.join(__dirname, '..', '..');
const APP_HTML = path.join(WURZEL, 'public', 'app.html');
const APP_JS = path.join(WURZEL, 'public', 'js', 'app.js');
const SPRACHEN = ['de', 'en', 'it'];

function uebersetzung(sprache) {
    return fs.readFileSync(
        path.join(WURZEL, 'public', 'js', 'translations', `${sprache}.js`), 'utf8');
}

/** Der Abschnitt eines Schluessels in einer Uebersetzungsdatei. */
function abschnitt(quelle, name) {
    const start = quelle.indexOf(`    ${name}: {`);
    if (start === -1) return '';
    const ende = quelle.indexOf('\n    },', start);
    return quelle.slice(start, ende === -1 ? quelle.length : ende);
}

// ---------------------------------------------------------------------

test('der Menuepunkt heisst in allen drei Sprachen Bewegungen', () => {
    const erwartet = { de: 'Bewegungen', it: 'Movimenti', en: 'Movements' };
    for (const sprache of SPRACHEN) {
        const nav = abschnitt(uebersetzung(sprache), 'nav');
        assert.match(nav, new RegExp(`invoices: "${erwartet[sprache]}"`),
            `nav.invoices in ${sprache}.js`);
    }
});

test('der Seitentitel heisst Bewegungen', () => {
    const erwartet = { de: 'Bewegungen', it: 'Movimenti', en: 'Movements' };
    for (const sprache of SPRACHEN) {
        const invoices = abschnitt(uebersetzung(sprache), 'invoices');
        assert.match(invoices, new RegExp(`title: "${erwartet[sprache]}"`),
            `invoices.title in ${sprache}.js`);
    }
    // Und der Text im HTML, der vor dem ersten i18n-Durchlauf steht
    const html = fs.readFileSync(APP_HTML, 'utf8');
    assert.match(html, /data-i18n="invoices\.title">Bewegungen</);
    assert.doesNotMatch(html, /EK-Rechnungen</);
});

test('die leere Liste spricht von Bewegungen', () => {
    const js = fs.readFileSync(APP_JS, 'utf8');
    assert.match(js, /Keine Bewegungen gefunden/);
    assert.doesNotMatch(js, /Keine Rechnungen gefunden\. Bitte Import/);
});

test('die Massenaktionen sprechen von Bewegungen', () => {
    const js = fs.readFileSync(APP_JS, 'utf8');
    for (const text of [
        'Bewegung(en) als kontrolliert markieren?',
        'Bewegung(en) als bezahlt markieren?',
        'Bewegung(en) archivieren?'
    ]) {
        assert.ok(js.includes(text), `fehlt: ${text}`);
    }
    assert.doesNotMatch(js, /Rechnung\(en\) archivieren/);
});

// ---------------------------------------------------------------------
// Was NICHT umbenannt wurde
// ---------------------------------------------------------------------

test('der Papierkorb trennt weiter Buchungen und Rechnungen', () => {
    // Dort ist der Unterschied der Punkt: eine geloeschte DATEV-Buchung
    // ist etwas anderes als ein geloeschtes PDF.
    const trash = abschnitt(uebersetzung('de'), 'trash');
    assert.match(trash, /invoices: "Rechnungen"/);
});

test('die Shop-Rechnungen heissen weiter so', () => {
    const shop = abschnitt(uebersetzung('de'), 'shop');
    assert.match(shop, /invoices: "Rechnungen"/);
});

test('"Keine Rechnungen mit PDF" bleibt - dort sind Rechnungen gemeint', () => {
    const invoices = abschnitt(uebersetzung('de'), 'invoices');
    assert.match(invoices, /noInvoicesWithPdf: "Keine Rechnungen mit PDF/);
});

test('die internen Schluessel sind unveraendert', () => {
    // Die Berechtigung heisst in der Datenbank 'rechnungen', die
    // Element-Ids heissen rechnung-*. Wer die umbenennt, muss
    // Datenbank, API und Oberflaeche in einem Zug mitnehmen.
    const html = fs.readFileSync(APP_HTML, 'utf8');
    assert.match(html, /id="view-rechnungen"/);
    assert.match(html, /id="rechnung-filter-jahr"/);
    assert.match(html, /data-view="rechnungen"/);

    const js = fs.readFileSync(APP_JS, 'utf8');
    assert.match(js, /access_rechnungen/);
});

test('die Uebersetzungsdateien bleiben ladbar', () => {
    // Ein Komma zu viel oder zu wenig beim Umbenennen, und die Datei
    // laedt nicht mehr - dann steht in der ganzen Oberflaeche der
    // Schluesselname statt des Textes.
    for (const sprache of SPRACHEN) {
        const quelle = uebersetzung(sprache);
        assert.doesNotThrow(() => new Function(quelle + '\n;return true;'),
            `${sprache}.js ist nicht mehr ladbar`);
    }
});
