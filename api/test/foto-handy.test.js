// =====================================================================
// Handy-Ansicht fuer die Fotodokumentation (public/foto.html)
// =====================================================================
//
// Die Seite laeuft ausserhalb von app.js und bringt zwei Dinge mit, die
// man leicht falsch macht:
//
//   1. Sie schickt nicht angemeldete Benutzer auf die Anmeldeseite und
//      gibt dabei mit ?weiter= an, wohin es danach gehen soll. Wuerde
//      auth.js diesen Wert ungeprueft als Ziel nehmen, waere das ein
//      offener Redirect - genau die Luecke, mit der ein Link in einer
//      Mail nach der echten Anmeldung auf eine nachgebaute Seite fuehrt.
//
//   2. Sie baut ihre Liste mit innerHTML aus Objekt- und
//      Herstellernamen, die aus der Excel kommen. Ohne Escaping stuende
//      dort das naechste XSS.
//
// Beides laesst sich ohne Browser pruefen, deshalb hier statisch.
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const OEFFENTLICH = path.join(__dirname, '../../public');
const lies = (datei) => fs.readFileSync(path.join(OEFFENTLICH, datei), 'utf8');

test('auth.js leitet nur auf bekannte Seiten weiter', () => {
    const auth = lies('js/auth.js');

    assert.match(auth, /ERLAUBTE_ZIELE:\s*\[([^\]]*)\]/,
        'ERLAUBTE_ZIELE fehlt - ohne Liste ist jedes Ziel erlaubt');

    const ziele = auth.match(/ERLAUBTE_ZIELE:\s*\[([^\]]*)\]/)[1];
    assert.ok(ziele.includes("'foto.html'"), 'foto.html muss als Ziel erlaubt sein');
    assert.ok(ziele.includes("'app.html'"), 'app.html muss als Ziel erlaubt sein');

    // Der Parameter darf nirgends direkt ins Ziel wandern.
    assert.doesNotMatch(auth, /location\.href\s*=\s*[^;\n]*get\(['"]weiter['"]\)/,
        'weiter-Parameter wird ungeprueft als Weiterleitungsziel benutzt');

    // Und die Pruefung muss tatsaechlich benutzt werden.
    const treffer = auth.match(/window\.location\.href\s*=\s*this\.zielSeite\(\)/g) || [];
    assert.equal(treffer.length, 2,
        'beide Weiterleitungen nach dem Anmelden muessen ueber zielSeite() laufen');
});

test('foto.html escaped, was aus der Datenbank kommt', () => {
    const seite = lies('foto.html');

    assert.match(seite, /function\s*\(t\)\s*\{[\s\S]*?replace\(\/&\/g/,
        'Escape-Funktion fehlt');

    // Jede Stelle, die Daten in innerHTML steckt, muss escape() benutzen.
    // Die Liste baut drei Werte ein: Objekt, Person/Zusatz und die
    // Foto-URL; die Vorschau der vorhandenen Fotos noch einmal die URL.
    for (const feld of ['e.objekt', 'unter', 'f.pfad', 'erstes']) {
        const muster = new RegExp(`escape\\([^)]*${feld.replace(/\./g, '\\.')}`);
        assert.match(seite, muster, `${feld} wird ohne escape() eingebaut`);
    }

    // Kein Umweg ueber die Hauptanwendung: die Seite muss allein laufen.
    assert.doesNotMatch(seite, /src="js\/app\.js/, 'foto.html darf app.js nicht laden');
    assert.match(seite, /index\.html\?weiter=foto\.html/,
        'nicht angemeldet muss auf die Anmeldeseite mit Rueckweg fuehren');
});

test('foto.html benutzt die schlanke Route, nicht die vollen Listen', () => {
    const seite = lies('foto.html');

    assert.match(seite, /\/shop-listen\/fotoliste/);
    assert.doesNotMatch(seite, /hole\(['"]\/shop-listen\/kommission['"]\)/,
        'die volle Kommissionsliste ist fuers Handy zu gross');
    assert.doesNotMatch(seite, /hole\(['"]\/shop-listen\/besitz['"]\)/,
        'die volle Besitzliste ist fuers Handy zu gross');
});

test('index.html laedt auth.js mit aktuellem Versionsparameter', () => {
    // Ohne Hochzaehlen holen Handys die alte auth.js aus dem Cache - und
    // die kennt zielSeite() nicht, landet also immer in app.html.
    const index = lies('index.html');
    const auth = index.match(/js\/auth\.js\?v=([\w-]+)/);

    assert.ok(auth, 'auth.js wird ohne Versionsparameter geladen');
    assert.notEqual(auth[1], '20261026c',
        'Versionsparameter muss nach der Aenderung an auth.js hochgezaehlt werden');
});

test('die Seite fuehrt durch drei Schritte und laedt erst nach dem Bestaetigen hoch', () => {
    const seite = lies('foto.html');

    // Rueckmeldung vom 27.10.2026 abends: "ist leider nicht so
    // angenehm ich dachte da an einfach nur a produkt auswaehlen und
    // b foto raufladen und bestaetigen". Vorher lud die Seite sofort
    // hoch, ohne das Bild zu zeigen.
    for (const schritt of ['schritt-produkt', 'schritt-foto', 'schritt-pruefen']) {
        assert.ok(seite.includes(`id="${schritt}"`), `${schritt} fehlt`);
    }

    assert.match(seite, /id="knopf-hochladen"/, 'der Bestaetigen-Knopf fehlt');
    assert.match(seite, /id="knopf-nochmal"/, 'das Verwerfen fehlt');
    assert.match(seite, /id="pruef-bild"/, 'das Bild wird vor dem Hochladen nicht gezeigt');

    // Hochgeladen wird nur im Klick-Handler des Bestaetigen-Knopfs.
    const uploads = seite.match(/\/shop-listen\/fotos\//g) || [];
    assert.equal(uploads.length, 1, 'es gibt mehr als eine Stelle, die hochlaedt');
    const handler = seite.slice(seite.indexOf("el('knopf-hochladen').addEventListener"));
    assert.ok(handler.includes('/shop-listen/fotos/'),
        'das Hochladen haengt nicht am Bestaetigen-Knopf');

    // Kein zweiter gleichwertiger Hauptknopf mehr - die Galerie ist ein
    // Link darunter.
    assert.match(seite, /class="galerie-link"/, 'die Galerie ist kein Nebenweg');
});
