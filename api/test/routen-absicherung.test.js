// =====================================================================
// Querschnitt: ist jede Route abgesichert?
// =====================================================================
//
// Am 26.10.2026 fiel bei einer Durchsicht auf, dass vier Routen nur
// requireAuth verlangten, aber keine Modulberechtigung - darunter die
// Dateiauslieferung. Ein Zugang mit ausschliesslich Zeiterfassungsrechten
// konnte damit die Namen aller Rechnungs-PDFs auslesen und sie
// herunterladen.
//
// Dieser Test durchsucht alle Dateien in api/routes und meldet jede
// Route, die nicht abgesichert ist. Neue Routen ohne Berechtigung fallen
// damit sofort auf, statt erst bei der naechsten Durchsicht.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROUTEN_ORDNER = path.join(__dirname, '../routes');

// Routen, die bewusst ohne Anmeldung erreichbar sind.
// Jede Ausnahme braucht eine Begruendung - wer hier etwas eintraegt,
// soll begruenden muessen, warum.
const OHNE_ANMELDUNG = {
    'auth.js POST /login':   'Anmeldung selbst - prueft stattdessen das SSO-Token',
    'auth.js GET /session':  'liefert nur, OB eine Session besteht; ohne Session null',
    'auth.js POST /logout':  'Abmelden muss auch mit abgelaufener Session gehen'
};

// Routen, die angemeldet, aber ohne Modulberechtigung erreichbar sein
// duerfen. Derzeit keine.
const OHNE_MODUL = {};

/** Liest alle Routendefinitionen aus den Dateien. */
function sammleRouten() {
    const routen = [];

    for (const datei of fs.readdirSync(ROUTEN_ORDNER).filter((f) => f.endsWith('.js'))) {
        const zeilen = fs.readFileSync(path.join(ROUTEN_ORDNER, datei), 'utf8').split('\n');

        zeilen.forEach((zeile, i) => {
            const m = zeile.match(/router\.(get|post|put|patch|delete)\(\s*["'`]([^"'`]*)/);
            if (!m) return;

            // Die Middleware steht in derselben oder den naechsten Zeilen,
            // bis die Handler-Funktion beginnt.
            const kopf = zeilen.slice(i, i + 3).join(' ');

            routen.push({
                datei,
                zeile: i + 1,
                methode: m[1].toUpperCase(),
                pfad: m[2] || '/',
                hatAuth: /requireAuth/.test(kopf),
                hatModul: /requirePermission\(|requirePermissionFuerOrdner\(/.test(kopf),
                schluessel: `${datei} ${m[1].toUpperCase()} ${m[2] || '/'}`
            });
        });
    }

    return routen;
}

test('es gibt ueberhaupt Routen zu pruefen', () => {
    const routen = sammleRouten();
    assert.ok(routen.length > 100, `nur ${routen.length} Routen gefunden - stimmt das Muster noch?`);
});

test('jede Route verlangt eine Anmeldung', () => {
    const fehlend = sammleRouten()
        .filter((r) => !r.hatAuth && !(r.schluessel in OHNE_ANMELDUNG))
        .map((r) => `${r.datei}:${r.zeile}  ${r.methode} ${r.pfad}`);

    assert.deepEqual(fehlend, [],
        'Diese Routen sind ohne Anmeldung erreichbar:\n' + fehlend.join('\n'));
});

test('jede angemeldete Route verlangt eine Modulberechtigung', () => {
    const fehlend = sammleRouten()
        .filter((r) => r.hatAuth && !r.hatModul
                    && !(r.schluessel in OHNE_MODUL)
                    && !(r.schluessel in OHNE_ANMELDUNG))
        .map((r) => `${r.datei}:${r.zeile}  ${r.methode} ${r.pfad}`);

    assert.deepEqual(fehlend, [],
        'Diese Routen pruefen nur die Anmeldung, nicht die Berechtigung:\n' + fehlend.join('\n'));
});

test('schreibende Routen verlangen mehr als Leserecht', () => {
    const zuSchwach = [];

    for (const datei of fs.readdirSync(ROUTEN_ORDNER).filter((f) => f.endsWith('.js'))) {
        const zeilen = fs.readFileSync(path.join(ROUTEN_ORDNER, datei), 'utf8').split('\n');

        zeilen.forEach((zeile, i) => {
            const m = zeile.match(/router\.(post|put|patch|delete)\(\s*["'`]([^"'`]*)/);
            if (!m) return;

            const kopf = zeilen.slice(i, i + 3).join(' ');
            const perm = /requirePermission(?:FuerOrdner)?\(\s*(?:["']([a-z]+)["']\s*,\s*)?["']([a-z]+)["']/.exec(kopf);

            if (perm && perm[2] === 'read') {
                zuSchwach.push(`${datei}:${i + 1}  ${m[1].toUpperCase()} ${m[2] || '/'} -> nur read`);
            }
        });
    }

    assert.deepEqual(zuSchwach, [],
        'Diese schreibenden Routen verlangen nur Leserecht:\n' + zuSchwach.join('\n'));
});

test('die Ausnahmeliste enthaelt nur noch existierende Routen', () => {
    // Verhindert, dass Ausnahmen stehen bleiben, nachdem die Route
    // umbenannt oder entfernt wurde - sonst deckt die Liste irgendwann
    // etwas ab, das gar nicht mehr gemeint war.
    const vorhanden = new Set(sammleRouten().map((r) => r.schluessel));
    const verwaist = [...Object.keys(OHNE_ANMELDUNG), ...Object.keys(OHNE_MODUL)]
        .filter((s) => !vorhanden.has(s));

    assert.deepEqual(verwaist, [],
        'Diese Ausnahmen betreffen keine existierende Route mehr:\n' + verwaist.join('\n'));
});
