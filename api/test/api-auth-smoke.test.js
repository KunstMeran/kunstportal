// =====================================================================
// Smoke-Test: keine Antwort ohne Session
// =====================================================================
//
// Prueft gegen eine LAUFENDE API, dass jeder Endpunkt ohne Session mit
// 401 antwortet - fuer alle Methoden, nicht nur GET. Genau diese Luecke
// gab es am 26.10.2026 bei PATCH.
//
// Ausfuehren:
//   # auf dem Server (gegen die lokale Instanz, nicht ueber Caddy)
//   API_BASE_URL=http://localhost:3000/api/v1 npm run test:smoke
//
//   # oder gegen eine Testinstanz
//   API_BASE_URL=https://staging.example.org/api/v1 npm run test:smoke
//
// Ohne API_BASE_URL wird der Test uebersprungen, damit "npm test" auch
// ohne laufenden Server durchlaeuft.
//
// Der Test ist lesend und schreibt nichts: alle Anfragen werden ohne
// Session gestellt und muessen vor der Business-Logik abgewiesen werden.
// Sollte ein Endpunkt NICHT 401 liefern, ist der Test rot und die
// Anfrage ist moeglicherweise durchgelaufen - dann zuerst pruefen, ob
// Daten veraendert wurden.
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');

const BASE = process.env.API_BASE_URL;

// Alle in server.js gemounteten Ressourcen
const RESSOURCEN = [
    'users', 'projects', 'invoices', 'datev', 'suppliers', 'members',
    'budget', 'shop', 'workspaces', 'storage', 'zeiterfassung', 'kurse',
    'anwesenheit', 'funding-sources', 'costs', 'cost-links', 'liquiditaet',
    'shop-listen'
];

const METHODEN = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

// Eine ID, die es nicht geben soll - falls ein Endpunkt doch durchlaeuft,
// trifft er damit keinen echten Datensatz.
const TEST_ID = '0';

test('alle Endpunkte antworten ohne Session mit 401', { skip: BASE ? false : 'API_BASE_URL nicht gesetzt' }, async () => {
    const fehler = [];

    for (const ressource of RESSOURCEN) {
        for (const methode of METHODEN) {
            // Sammelpfad fuer GET/POST, Einzelpfad fuer die uebrigen
            const pfad = ['GET', 'POST'].includes(methode)
                ? `/${ressource}`
                : `/${ressource}/${TEST_ID}`;

            let res;
            try {
                res = await fetch(BASE + pfad, {
                    method: methode,
                    headers: { 'Content-Type': 'application/json' },
                    body: ['POST', 'PUT', 'PATCH'].includes(methode) ? '{}' : undefined
                });
            } catch (err) {
                fehler.push(`${methode} ${pfad}: nicht erreichbar (${err.message})`);
                continue;
            }

            // 401 ist das Ziel. 404 ist ebenfalls unkritisch (Route gibt es
            // in dieser Form nicht). Alles andere ist ein Befund.
            if (res.status !== 401 && res.status !== 404) {
                fehler.push(`${methode} ${pfad}: ${res.status} statt 401`);
            }
        }
    }

    assert.deepEqual(fehler, [], 'Endpunkte ohne Autorisierung:\n' + fehler.join('\n'));
});

// Die Shop-Listen haengen unter EINER Ressource, aber an vier
// Unterpfaden mit eigenen Routen (Verkauf, Verschieben). Die Schleife
// oben trifft nur /shop-listen und /shop-listen/0 - eine neue Liste
// koennte also offen stehen, ohne dass es auffaellt.
const SHOP_LISTEN_PFADE = [
    ['GET', '/shop-listen/kommission'],
    ['POST', '/shop-listen/kommission'],
    ['PUT', `/shop-listen/kommission/${TEST_ID}`],
    ['POST', `/shop-listen/kommission/${TEST_ID}/verkauf`],
    ['POST', `/shop-listen/kommission/${TEST_ID}/verschieben`],
    ['DELETE', `/shop-listen/kommission/${TEST_ID}`],
    ['GET', '/shop-listen/besitz'],
    ['POST', '/shop-listen/besitz'],
    ['PUT', `/shop-listen/besitz/${TEST_ID}`],
    ['POST', `/shop-listen/besitz/${TEST_ID}/verkauf`],
    ['DELETE', `/shop-listen/besitz/${TEST_ID}`],
    ['GET', '/shop-listen/buecher-kommission'],
    ['POST', '/shop-listen/buecher-kommission'],
    ['PUT', `/shop-listen/buecher-kommission/${TEST_ID}`],
    ['POST', `/shop-listen/buecher-kommission/${TEST_ID}/verkauf`],
    ['POST', `/shop-listen/buecher-kommission/${TEST_ID}/verschieben`],
    ['DELETE', `/shop-listen/buecher-kommission/${TEST_ID}`],
    ['GET', '/shop-listen/buecher-besitz'],
    ['POST', '/shop-listen/buecher-besitz'],
    ['PUT', `/shop-listen/buecher-besitz/${TEST_ID}`],
    ['POST', `/shop-listen/buecher-besitz/${TEST_ID}/verkauf`],
    ['DELETE', `/shop-listen/buecher-besitz/${TEST_ID}`],
    ['GET', '/shop-listen/fotoliste'],
    ['POST', `/shop-listen/fotos/buecher_kommission/${TEST_ID}`],
    ['POST', `/shop-listen/fotos/buecher_besitz/${TEST_ID}`],
    ['DELETE', `/shop-listen/fotos/${TEST_ID}`]
];

test('jeder Unterpfad der Shop-Listen antwortet ohne Session mit 401', { skip: BASE ? false : 'API_BASE_URL nicht gesetzt' }, async () => {
    const fehler = [];

    for (const [methode, pfad] of SHOP_LISTEN_PFADE) {
        let res;
        try {
            res = await fetch(BASE + pfad, {
                method: methode,
                headers: { 'Content-Type': 'application/json' },
                body: ['POST', 'PUT'].includes(methode) ? '{}' : undefined
            });
        } catch (err) {
            fehler.push(`${methode} ${pfad}: nicht erreichbar (${err.message})`);
            continue;
        }
        // Hier ist 404 KEIN Freibrief: jeden dieser Pfade gibt es.
        if (res.status !== 401) {
            fehler.push(`${methode} ${pfad}: ${res.status} statt 401`);
        }
    }

    assert.deepEqual(fehler, [], 'Shop-Listen-Pfade ohne Autorisierung:\n' + fehler.join('\n'));
});

test('Login ohne gueltiges Token wird abgewiesen', { skip: BASE ? false : 'API_BASE_URL nicht gesetzt' }, async () => {
    // Vor dem Fix vom 26.10.2026 genuegte eine E-Mail im Body fuer eine Session.
    const res = await fetch(`${BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@example.org', name: 'Test', microsoft_id: 'x' })
    });

    assert.equal(res.status, 401, 'Login ohne ID-Token muss 401 liefern');

    const cookies = res.headers.getSetCookie?.() || [];
    const sessionCookie = cookies.find((c) => c.startsWith('connect.sid'));
    assert.equal(sessionCookie, undefined, 'es darf kein Session-Cookie gesetzt werden');
});

test('Login mit erfundenem Token wird abgewiesen', { skip: BASE ? false : 'API_BASE_URL nicht gesetzt' }, async () => {
    const res = await fetch(`${BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id_token: 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.' })
    });

    assert.equal(res.status, 401, 'ungueltig signiertes Token muss 401 liefern');
});
