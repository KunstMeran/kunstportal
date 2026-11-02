const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

// =====================================================================
// Die Admin-Rolle wird ohne Ruecksicht auf Gross-/Kleinschreibung erkannt
// =====================================================================
//
// Anlass (02.11.2026): in users.role steht "Admin", daneben
// "Mitarbeiter" und "user". Der Vergleich im Backend war zeichengenau
// (role === 'admin') und traf damit keinen der drei Admins. Gemerkt hat
// es niemand, weil Admins ueber ihre Workspaces ohnehin alles durften -
// bis die Projekt-Sichtbarkeit dazukam, die allein an der Rolle haengt:
// da sahen Admins ihre eigenen internen Projekte nicht mehr.
//
// Das Frontend verglich immer schon klein geschrieben. Oberflaeche und
// Server waren also unterschiedlicher Meinung darueber, wer Admin ist.

const AUTH = path.join(__dirname, '..', 'middleware', 'auth.js');
const ROUTES_AUTH = path.join(__dirname, '..', 'routes', 'auth.js');
const APP_JS = path.join(__dirname, '..', '..', 'public', 'js', 'app.js');

const { istAdminRolle } = require('../middleware/auth');

test('istAdminRolle erkennt jede Schreibweise', () => {
    for (const rolle of ['admin', 'Admin', 'ADMIN', ' Admin ']) {
        assert.equal(istAdminRolle(rolle), true, `${JSON.stringify(rolle)} sollte Admin sein`);
    }
    for (const rolle of ['Mitarbeiter', 'user', '', null, undefined, 'administrator']) {
        assert.equal(istAdminRolle(rolle), false, `${JSON.stringify(rolle)} sollte kein Admin sein`);
    }
});

test('kein zeichengenauer Rollenvergleich mehr im Backend', () => {
    for (const datei of [AUTH, ROUTES_AUTH]) {
        const quelltext = fs.readFileSync(datei, 'utf8')
            .split('\n')
            .filter((z) => !z.trim().startsWith('//'))   // Kommentare erklaeren den alten Stand
            .join('\n');
        assert.ok(!/role\s*===\s*'admin'/.test(quelltext),
            `${path.basename(datei)} vergleicht die Rolle wieder zeichengenau`);
        assert.ok(!/\(role\s*=\s*'admin'\)/.test(quelltext),
            `${path.basename(datei)} vergleicht role in SQL ohne LOWER()`);
    }
});

test('auch die Oberflaeche vergleicht die Rolle klein geschrieben', () => {
    const quelltext = fs.readFileSync(APP_JS, 'utf8');
    assert.ok(/istAdminRolle: function/.test(quelltext),
        'App.istAdminRolle fehlt');
    const treffer = [...quelltext.matchAll(/\.role\s*===\s*'[Aa]dmin'/g)];
    assert.deepEqual(treffer.map((t) => t[0]), [],
        'app.js vergleicht die Rolle wieder zeichengenau');
});
