// =====================================================================
// Jede lokale Script-Einbindung braucht einen Versionsparameter
// =====================================================================
//
// Hintergrund (26.10.2026): app.html haengt an jede Script-Einbindung ein
// ?v=<datum>, damit Browser nach einem Deployment die neue Fassung holen
// statt der zwischengespeicherten. index.html tat das nicht.
//
// Das wurde an diesem Tag zum Problem: auth.js wurde auf die
// serverseitige Token-Pruefung umgebaut. Wer eine alte Fassung im Cache
// hatte, schickte kein ID-Token mit, bekam 401 und konnte sich nicht
// mehr anmelden - mit einer Meldung, die niemand einordnen kann, und
// ohne Moeglichkeit, es selbst zu beheben ausser Strg+F5.
//
// Dieser Test prueft nur das Vorhandensein des Parameters, nicht seinen
// Wert. Ob er nach einer Aenderung hochgezaehlt wurde, kann er nicht
// wissen - das bleibt Teil des Deployments.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const SEITEN = ['../../public/app.html', '../../public/index.html'];

test('jede lokale Script-Einbindung hat einen Versionsparameter', () => {
    const ohne = [];

    for (const rel of SEITEN) {
        const datei = path.join(__dirname, rel);
        const inhalt = fs.readFileSync(datei, 'utf8');

        for (const treffer of inhalt.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) {
            const quelle = treffer[1];

            // Fremde Quellen (CDN) haben ihre Version im Pfad
            if (/^https?:\/\//.test(quelle)) continue;

            if (!/\?v=/.test(quelle)) {
                const zeile = inhalt.slice(0, treffer.index).split('\n').length;
                ohne.push(`${path.basename(datei)}:${zeile}: ${quelle}`);
            }
        }
    }

    assert.deepEqual(ohne, [],
        'Ohne ?v= holen Browser nach einem Deployment die alte Fassung:\n' + ohne.join('\n'));
});

test('beide Seiten binden ueberhaupt Scripts ein', () => {
    // Schuetzt davor, dass der Test durchlaeuft, weil das Muster nicht
    // mehr passt und er gar nichts findet.
    for (const rel of SEITEN) {
        const inhalt = fs.readFileSync(path.join(__dirname, rel), 'utf8');
        const anzahl = [...inhalt.matchAll(/<script[^>]*\ssrc="[^"]+"/g)].length;
        assert.ok(anzahl >= 4, `${rel}: nur ${anzahl} Script-Tags gefunden`);
    }
});
