// =====================================================================
// Shop-Listen: schlanke Ansicht statt Excel-Nachbau
// =====================================================================
//
// "Wie das Excel" war auf das Aussehen bezogen worden: goldene
// Kopfzeile, 18 bzw. 20 Spalten nebeneinander, Zellfarben aus der
// Datei, Bearbeiten per Doppelklick in die Zelle. Gemeint war der
// Inhalt - dieselben Felder und Rechenregeln.
//
// Diese Tests halten fest, was daraus geworden ist, damit es nicht
// unbemerkt zurueckfaellt.
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const lies = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('beide Listen benutzen die schlanke Tabelle, nicht die Excel-Optik', () => {
    const seite = lies('../public/app.html');

    assert.match(seite, /<table id="kom-tabelle" class="shop-liste">/);
    assert.match(seite, /<table id="bes-tabelle" class="shop-liste">/);

    // Die Excel-Hinweise unter den Tabellen sind weg.
    assert.doesNotMatch(seite, /Doppelklick<\/strong> auf eine Zelle/,
        'der Hinweis auf die Zellbearbeitung steht noch da');
});

test('die Zellbearbeitung per Doppelklick ist entfernt', () => {
    const app = lies('../public/js/app.js');

    for (const name of ['bearbeiteKommissionZelle', 'bearbeiteBesitzZelle']) {
        assert.ok(!app.includes(name), `${name} ist noch da - toter Code aus der Excel-Ansicht`);
    }
    // Und es haengt kein dblclick mehr an den Tabellen.
    assert.doesNotMatch(app, /tabelle\.ondblclick = \(ev\)/,
        'an einer der Tabellen haengt noch ein Doppelklick-Handler');
});

test('keine Excel-Farben und keine Spaltenbuchstaben in den Masken', () => {
    const seite = lies('../public/app.html');

    // Die beiden Zellfarben aus der Excel.
    assert.doesNotMatch(seite, /background: #92D050/, 'gruene Excel-Zelle (VP) ist noch da');
    assert.doesNotMatch(seite, /background: #e3f4d3/, 'gruene Excel-Zelle (VK vereinbart) ist noch da');

    // Beschriftungen wie "A · Objekt" oder "H · EP / St.".
    const buchstaben = seite.match(/<label class="form-label"[^>]*>[A-T] · /g) || [];
    assert.deepEqual(buchstaben, [],
        `Spaltenbuchstaben in Beschriftungen: ${buchstaben.join(', ')}`);
});

test('die Codes sind Auswahlfelder mit Klartext', () => {
    const seite = lies('../public/app.html');

    for (const id of ['bes-besitz', 'bes-verkaufsart', 'bes-standort', 'kom-abrechnung']) {
        assert.match(seite, new RegExp(`<select id="${id}"`),
            `${id} ist kein Auswahlfeld`);
    }

    // Klartext, nicht der nackte Code.
    assert.match(seite, /<option value="b"(?: data-i18n="[^"]+")?>im eigenen Besitz<\/option>/);
    assert.match(seite, /<option value="H"(?: data-i18n="[^"]+")?>Honorarnote<\/option>/);

    // Standort und Abrechnung brauchen einen Freitext-Ausweg: in den
    // Daten stehen "Shop und SKS" und "RE?".
    for (const id of ['bes-standort', 'kom-abrechnung']) {
        assert.match(seite, new RegExp(`id="${id}-frei"`), `${id}: Freitextfeld fehlt`);
    }
});

test('unsaubere Werte aus der Excel gehen beim Speichern nicht verloren', () => {
    const app = lies('../public/js/app.js');

    const fn = app.match(/shopSetzeAuswahl: function\(auswahlId, wert, freiId = null\) \{([\s\S]*?)\n    \},/);
    assert.ok(fn, 'shopSetzeAuswahl nicht gefunden');

    // Die vier Stufen: genau, ohne Gross-/Kleinschreibung, Freitext,
    // eigene Option.
    assert.match(fn[1], /toLowerCase\(\) === roh\.toLowerCase\(\)/,
        'ohne Vergleich ohne Gross-/Kleinschreibung faellt "rV" durch');
    assert.match(fn[1], /auswahl\.value = '__frei'/, 'der Freitext-Ausweg fehlt');
    assert.match(fn[1], /createElement\('option'\)/,
        'ein unbekannter Wert ohne Freitextfeld wird nicht als Option gerettet');

    // Beide Masken lesen ueber den Helfer zurueck.
    assert.match(app, /daten\.standort = this\.shopLiesAuswahl\('bes-standort', 'bes-standort-frei'\)/);
    assert.match(app, /daten\.abrechnung = this\.shopLiesAuswahl\('kom-abrechnung', 'kom-abrechnung-frei'\)/);
});

test('die Kommissionsliste gruppiert nach Kunsthandwerker*in', () => {
    const app = lies('../public/js/app.js');
    const fn = app.slice(app.indexOf('renderShopKommission: function()'),
                         app.indexOf('komAbrechnungText: function'));

    assert.match(fn, /class="shop-gruppe"/, 'es gibt keine Gruppenzeile');
    assert.match(fn, /kuenstler_gruppe \|\| (?:'\(ohne Namen\)'|App\.tx\('txt\.\w+', "\(ohne Namen\)"\))/,
        'gruppiert wird nicht nach der Kunsthandwerker*in');
    assert.match(fn, /Totale Künstler/,
        'die Gruppenueberschrift nennt die Summe nicht - danach wird abgerechnet');

    // Besitz gruppiert bewusst nicht: dort stehen 162 Zeilen auf viele
    // Hersteller verteilt, die Person steht als Spalte.
    const bes = app.slice(app.indexOf('renderShopBesitz: function()'),
                          app.indexOf('showBesitzForm: function'));
    assert.doesNotMatch(bes, /class="shop-gruppe"/,
        'die Besitzliste gruppiert - dort ist die Person eine Spalte');
});
