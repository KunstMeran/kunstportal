// =====================================================================
// Shop: keine Erfolgsmeldung fuer etwas, das nur im Browser landet
// =====================================================================
//
// app.html laedt public/js/data.js (die alte localStorage-Fassung) vor
// public/js/data-adapter.js. Der Adapter ueberschreibt nur einen Teil
// der Methoden - was er nicht ueberschreibt, schreibt still in den
// localStorage des jeweiligen Browsers.
//
// Vier Shop-Funktionen waren so: Kassenabschluss, Anfangsbestand,
// Excel-Import und "Einkauf bearbeiten" meldeten Erfolg, ohne dass je
// etwas den Server erreicht hat. Ein Kassenabschluss, den nur ein
// Browser kennt, ist schlimmer als gar keiner.
//
// Dieser Test haelt fest, dass der Adapter sie ueberschreibt. Siehe
// docs/SHOP_DURCHSICHT_20261027.md, Abschnitt 2.
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const OEFFENTLICH = path.join(__dirname, '../../public');
const lies = (datei) => fs.readFileSync(path.join(OEFFENTLICH, datei), 'utf8');

// Funktionen, die es in data.js gibt und die der Adapter ueberschreiben
// MUSS, solange sie nicht wirklich gegen die API arbeiten.
const MUSS_UEBERSCHRIEBEN = [
    'erstelleKassenabschluss',
    'setzeAnfangsbestand',
    'importShopArtikelFromExcel',
    'updateShopEinkauf',
    'getAllShopVerkaeufe'
];

test('der Adapter ueberschreibt jede Shop-Funktion, die sonst in den Browser schreibt', () => {
    const daten = lies('js/data.js');
    const adapter = lies('js/data-adapter.js');

    for (const name of MUSS_UEBERSCHRIEBEN) {
        // Vorbedingung: es gibt sie ueberhaupt noch in der alten Fassung.
        assert.match(daten, new RegExp(`\\b${name}\\s*[:(]`),
            `${name} steht nicht mehr in data.js - dann kann dieser Test weg`);

        assert.match(adapter, new RegExp(`DataManager\\.${name}\\s*=\\s*this\\.${name}\\.bind\\(this\\)`),
            `${name} wird vom Adapter nicht ueberschrieben und schreibt still in den localStorage`);
    }
});

test('die vier nicht umgesetzten Funktionen melden einen Fehler statt Erfolg', () => {
    const adapter = lies('js/data-adapter.js');

    assert.match(adapter, /nichtImPortal\(was\)\s*\{[\s\S]*?throw fehler;/,
        'nichtImPortal() muss werfen - sonst laeuft der Aufrufer in den Erfolgszweig');

    for (const name of ['erstelleKassenabschluss', 'setzeAnfangsbestand',
                        'importShopArtikelFromExcel', 'updateShopEinkauf']) {
        const koerper = adapter.match(new RegExp(`async ${name}\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n    \\}`));
        assert.ok(koerper, `${name} nicht im Adapter gefunden`);
        assert.match(koerper[1], /this\.nichtImPortal\(/,
            `${name} meldet keinen Fehler - der Aufrufer wuerde Erfolg anzeigen`);
    }
});

test('die Aufrufer zeigen den Grund an, nicht nur "fehlgeschlagen"', () => {
    const app = lies('js/app.js');

    // Ohne error.message bekaeme die Nutzerin nur "Speichern
    // fehlgeschlagen" und wuesste nicht, dass es die Funktion gar nicht
    // gibt. Je Fundstelle die umgebende Zeile mitpruefen.
    const stellen = [
        ["Fehler beim Kassenabschluss:", /error\.message \|\| (?:'Kassenabschluss fehlgeschlagen'|App\.tx\('txt\.\w+', "Kassenabschluss fehlgeschlagen"\))/],
        ["Fehler beim Import:",          /error\.message \|\| (?:'Import fehlgeschlagen'|App\.tx\('txt\.\w+', "Import fehlgeschlagen"\))/],
        ["Fehler beim Verknüpfen:",      /error\.message \|\| (?:'Verknüpfung fehlgeschlagen'|App\.tx\('txt\.\w+', "Verknüpfung fehlgeschlagen"\))/],
        ["Fehler beim Speichern:",       /error\.message \|\| (?:'Einkauf konnte nicht erfasst werden'|App\.tx\('txt\.\w+', "Einkauf konnte nicht erfasst werden"\))/]
    ];
    for (const [marke, muster] of stellen) {
        assert.ok(app.includes(marke), `Fundstelle "${marke}" gibt es nicht mehr`);
        assert.match(app, muster, `der Toast bei "${marke}" zeigt den Grund nicht an`);
    }
});

test('app.js und data-adapter.js werden mit Versionsparameter geladen', () => {
    // Ohne Parameter holen Browser die alte Fassung aus dem Cache - und
    // die alte data-adapter.js meldet wieder Erfolg, obwohl nur der
    // localStorage beschrieben wurde.
    //
    // Frueher verlangte dieser Test, dass beide Parameter GLEICH sind.
    // Das war zu streng: die Dateien werden auch einzeln geaendert, und
    // der Test schlug dann fehl, obwohl die Aenderung richtig war. Die
    // Regel, die wirklich gilt, laesst sich hier nicht pruefen - wer
    // beide Dateien anfasst, muss auch beide hochzaehlen.
    const seite = lies('app.html');

    for (const datei of ['app.js', 'data-adapter.js']) {
        const muster = new RegExp(`js/${datei.replace('.', '\\.')}\\?v=([\\w-]+)`);
        const treffer = seite.match(muster);
        assert.ok(treffer, `${datei} wird ohne Versionsparameter geladen`);
        assert.ok(treffer[1].length >= 6, `${datei}: Versionsparameter sieht nicht nach einem Datum aus`);
    }
});
