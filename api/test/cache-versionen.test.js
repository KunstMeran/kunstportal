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

// ---------------------------------------------------------------------
// Keine fremden Skripte
// ---------------------------------------------------------------------
test('es wird kein JavaScript von fremden Servern geladen', () => {
    // Seit 26.10.2026 liegen MSAL und SheetJS unter public/vendor/.
    // Vorher kamen sie von alcdn.msauth.net und cdn.sheetjs.com, ohne
    // Integritaetspruefung - bei einer Kompromittierung dort waere
    // deren Code mit allen Rechten der angemeldeten Person gelaufen.
    //
    // Schriften von Google sind davon nicht betroffen: ein Stylesheet
    // kann keinen Code ausfuehren.
    const fremde = [];

    for (const rel of SEITEN) {
        const datei = path.join(__dirname, rel);
        const inhalt = fs.readFileSync(datei, 'utf8');

        for (const treffer of inhalt.matchAll(/<script[^>]*\ssrc="(https?:\/\/[^"]+)"/g)) {
            const zeile = inhalt.slice(0, treffer.index).split('\n').length;
            fremde.push(`${path.basename(datei)}:${zeile}: ${treffer[1]}`);
        }
    }

    assert.deepEqual(fremde, [],
        'Fremder JavaScript-Code - stattdessen unter public/vendor/ ablegen:\n' + fremde.join('\n'));
});

test('die selbst ausgelieferten Bibliotheken sind vorhanden und vollstaendig', () => {
    // Eine abgebrochene Datei wuerde den Login lahmlegen - MSAL haengt
    // daran. Geprueft wird die Mindestgroesse und der Versionsstempel im
    // Dateikopf.
    const erwartet = [
        { datei: 'msal-browser.min.js', mindestens: 300 * 1024, kennung: '@azure/msal-browser v2.38.0' },
        { datei: 'xlsx.full.min.js',    mindestens: 800 * 1024, kennung: 'SheetJS' }
    ];

    for (const e of erwartet) {
        const p = path.join(__dirname, '../../public/vendor/', e.datei);
        assert.ok(fs.existsSync(p), `${e.datei} fehlt unter public/vendor/`);

        const groesse = fs.statSync(p).size;
        assert.ok(groesse >= e.mindestens,
            `${e.datei} ist nur ${Math.round(groesse / 1024)} KB gross - unvollstaendig?`);

        const kopf = fs.readFileSync(p, 'utf8').slice(0, 200);
        assert.ok(kopf.includes(e.kennung),
            `${e.datei}: "${e.kennung}" nicht im Dateikopf gefunden`);
    }
});
