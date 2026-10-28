// =====================================================================
// Kassa-Tab: die beiden stummen Fehler
// =====================================================================
//
// Gemeldet am 28.10.2026 aus der Browser-Konsole:
//   TypeError: verkaeufe.forEach is not a function
//     at erstelleKassenBewegungsListe ... at loadShopKasse
//
// Zwei Ursachen, beide in docs/SHOP_DURCHSICHT_20261027.md, Abschnitt 2
// beschrieben und bis dahin nicht behoben:
//
//   1. loadShopKasse rief getShopVerkaeufe ohne await auf. Die Funktion
//      ist async, das Promise ging weiter, der forEach darauf warf. Der
//      catch schrieb es nur in die Konsole - die Bewegungsliste blieb
//      stumm leer.
//   2. Die Feldnamen des Kassensaldos stammten noch aus der
//      localStorage-Fassung. Vier der sieben Zeilen der Uebersicht
//      standen dauerhaft auf 0,00 EUR.
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const lies = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');

/** Der Rumpf einer Methode aus app.js. */
function methode(quelle, name) {
    const von = quelle.indexOf(`${name}: async function`);
    assert.notEqual(von, -1, `${name} nicht gefunden`);
    const rest = quelle.slice(von);
    const bis = rest.search(/\n    [a-zA-Z_][\w]*: (async )?function/);
    return rest.slice(0, bis === -1 ? undefined : bis);
}

test('loadShopKasse wartet auf die Verkaeufe', () => {
    const app = lies('public/js/app.js');
    const fn = methode(app, 'loadShopKasse');

    assert.match(fn, /await DataManager\.getShopVerkaeufe\(datum\)/,
        'ohne await bekommt erstelleKassenBewegungsListe ein Promise');
});

test('keine async-Funktion des Adapters wird in loadShopKasse ohne await gerufen', () => {
    const app = lies('public/js/app.js');
    const adapter = lies('public/js/data-adapter.js');
    const fn = methode(app, 'loadShopKasse');

    // Alle async-Methoden des Adapters einsammeln ...
    const asyncNamen = [...adapter.matchAll(/\n    async (\w+)\(/g)].map((m) => m[1]);
    assert.ok(asyncNamen.length > 20, 'kaum async-Methoden gefunden - stimmt das Muster?');

    // ... und pruefen, dass keine davon ohne await aufgerufen wird.
    const ohneAwait = asyncNamen.filter((name) =>
        new RegExp(`(?<!await )DataManager\\.${name}\\(`).test(fn));
    assert.deepEqual(ohneAwait, [],
        `ohne await aufgerufen: ${ohneAwait.join(', ')}`);
});

test('die Kassenuebersicht liest die Felder, die der Adapter liefert', () => {
    const app = lies('public/js/app.js');
    const adapter = lies('public/js/data-adapter.js');
    const fn = methode(app, 'loadShopKasse');

    // Was berechneKassensaldo wirklich zurueckgibt.
    const rumpf = adapter.slice(adapter.indexOf('async berechneKassensaldo'));
    const rueckgabe = rumpf.slice(rumpf.indexOf('return {'), rumpf.indexOf('};'));
    const geliefert = [...rueckgabe.matchAll(/^\s*(\w+)[,:]/gm)].map((m) => m[1]);

    assert.ok(geliefert.includes('saldoBar'), 'berechneKassensaldo liefert kein saldoBar mehr');

    // Jedes saldo.<feld> in der Anzeige muss es auch geben.
    const benutzt = [...new Set([...fn.matchAll(/saldo\.(\w+)/g)].map((m) => m[1]))];
    const unbekannt = benutzt.filter((f) => !geliefert.includes(f));
    assert.deepEqual(unbekannt, [],
        `die Anzeige liest Felder, die es nicht gibt: ${unbekannt.join(', ')} `
        + `(geliefert: ${geliefert.join(', ')})`);
});
