// =====================================================================
// Tests fuer die Storage-Routen (api/routes/storage.js)
// =====================================================================
//
// Hintergrund: Bis zum 26.10.2026 setzten die Routen "folder" und
// "filename" ungeprueft in einen Pfad. Weil Express die Pfadsegmente vor
// dem Dekodieren trennt, blieb ein prozentkodierter Schraegstrich beim
// Routing in einem Segment:
//
//     GET /storage/invoices/..%2F..%2Fapi%2F.env  ->  api/.env
//
// Jeder angemeldete Benutzer konnte damit SESSION_SECRET und DB-Passwort
// lesen. Die Tests unten stellen genau diese Anfragen.
//
// Gearbeitet wird in einem temporaeren Ordner, nicht im echten Storage.
// Ausfuehren: cd api && npm test
// =====================================================================

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');

// STORAGE_PATH muss stehen, BEVOR das Modul geladen wird.
const WURZEL = fs.mkdtempSync(path.join(os.tmpdir(), 'storagetest-'));
const SPEICHER = path.join(WURZEL, 'storage');
fs.mkdirSync(path.join(SPEICHER, 'invoices'), { recursive: true });
fs.writeFileSync(path.join(SPEICHER, 'invoices', 'rechnung.pdf'), '%PDF-1.4 testinhalt');
fs.writeFileSync(path.join(SPEICHER, 'invoices', 'ohne-projekt.pdf'), '%PDF-1.4 vertraulich');

// Die Datei, die ein Angreifer will: liegt NEBEN dem Speicherort,
// so wie api/.env neben storage/ liegt.
fs.writeFileSync(path.join(WURZEL, 'geheim.env'), 'SESSION_SECRET=streng-geheim');

process.env.STORAGE_PATH = SPEICHER;
const storageRouter = require('../routes/storage');

let server;
let basis;

// Von den Tests veraenderbar, damit auch fehlende Berechtigungen
// geprueft werden koennen.
let rechte = { access_rechnungen: 'delete', access_projekte: 'delete', access_inventar: 'delete' };

// Dateinamen, zu denen es eine Rechnung MIT Projekt gibt. Von den Tests
// zur Einschraenkung "nur zugewiesene Rechnungen" gesetzt.
let rechnungenMitProjekt = [];

before(async () => {
    const app = express();
    app.locals.pool = {
        query: async (sql, values) => {
            if (sql.includes('SELECT role FROM users')) return { rows: [{ role: 'user' }] };
            if (sql.includes('user_permissions')) return { rows: [rechte] };

            // Einzelpruefung: ist DIESE Datei freigegeben?
            if (sql.includes('file_name = $1')) {
                return { rows: rechnungenMitProjekt.includes(values[0]) ? [{ treffer: 1 }] : [] };
            }
            // Liste aller freigegebenen Dateien
            if (sql.includes('FROM invoices')) {
                return { rows: rechnungenMitProjekt.map((n) => ({ file_name: n, file_path: `invoices/${n}` })) };
            }
            return { rows: [] };
        }
    };
    app.use((req, res, next) => {
        req.session = { user: { id: 'u1', email: 'a@b.c' } };
        next();
    });
    app.use('/storage', storageRouter);

    await new Promise((r) => { server = app.listen(0, r); });
    basis = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    await new Promise((r) => server.close(r));
    fs.rmSync(WURZEL, { recursive: true, force: true });
});

// ---------------------------------------------------------------------
// Normalbetrieb
// ---------------------------------------------------------------------
test('vorhandene Datei wird ausgeliefert', async () => {
    const res = await fetch(`${basis}/storage/invoices/rechnung.pdf`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.match(await res.text(), /testinhalt/);
});

test('Ordner wird aufgelistet', async () => {
    const res = await fetch(`${basis}/storage/invoices`);
    assert.equal(res.status, 200);
    const liste = await res.json();
    assert.deepEqual(liste.map((e) => e.name).sort(), ['ohne-projekt.pdf', 'rechnung.pdf']);
});

test('nicht vorhandene Datei: 404', async () => {
    const res = await fetch(`${basis}/storage/invoices/gibtsnicht.pdf`);
    assert.equal(res.status, 404);
});

// ---------------------------------------------------------------------
// Regressionstests Pfadausbruch
// ---------------------------------------------------------------------
test('kodierter Pfadausbruch beim Lesen wird abgewiesen', async () => {
    const angriffe = [
        '/storage/invoices/..%2Fgeheim.env',
        '/storage/invoices/..%2F..%2Fgeheim.env',
        '/storage/invoices/%2e%2e%2fgeheim.env',
        '/storage/invoices/..%5Cgeheim.env',
        '/storage/..%2Fgeheim.env/rechnung.pdf',
        '/storage/invoices/sub/..%2F..%2Fgeheim.env'
    ];

    for (const pfad of angriffe) {
        const res = await fetch(basis + pfad);
        const text = await res.text();

        assert.ok(res.status === 400 || res.status === 404,
            `${pfad} lieferte ${res.status} statt 400/404`);
        assert.ok(!text.includes('streng-geheim'),
            `${pfad} hat den Dateiinhalt ausgeliefert!`);
    }
});

test('nicht freigegebener Ordner wird abgewiesen', async () => {
    const res = await fetch(`${basis}/storage/beliebig/rechnung.pdf`);
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /Unbekannter Ordner/);
});

test('Pfadausbruch beim Loeschen wird abgewiesen', async () => {
    const res = await fetch(`${basis}/storage/invoices/..%2Fgeheim.env`, { method: 'DELETE' });
    assert.ok(res.status === 400 || res.status === 404);
    assert.ok(fs.existsSync(path.join(WURZEL, 'geheim.env')), 'die Datei darf nicht geloescht werden');
});

// ---------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------
async function ladeHoch(url, dateiname = 'neu.pdf', typ = 'application/pdf') {
    const form = new FormData();
    form.append('file', new Blob(['%PDF-1.4 hochgeladen'], { type: typ }), dateiname);
    return await fetch(url, { method: 'POST', body: form });
}

test('normaler Upload landet im Ordner', async () => {
    const res = await ladeHoch(`${basis}/storage/invoices?filename=hochgeladen.pdf`);
    assert.equal(res.status, 200);

    const koerper = await res.json();
    assert.equal(koerper.filename, 'hochgeladen.pdf');
    assert.ok(fs.existsSync(path.join(SPEICHER, 'invoices', 'hochgeladen.pdf')));
});

test('Upload mit Pfadausbruch im Dateinamen wird abgewiesen', async () => {
    const res = await ladeHoch(`${basis}/storage/invoices?filename=${encodeURIComponent('../../eingeschleust.pdf')}`);
    assert.equal(res.status, 400);
    assert.ok(!fs.existsSync(path.join(WURZEL, 'eingeschleust.pdf')),
        'es darf nichts ausserhalb des Speicherorts geschrieben werden');
});

test('Upload in einen nicht freigegebenen Ordner wird abgewiesen', async () => {
    const res = await ladeHoch(`${basis}/storage/beliebig?filename=x.pdf`);
    assert.equal(res.status, 400);
    assert.ok(!fs.existsSync(path.join(SPEICHER, 'beliebig')), 'der Ordner darf nicht angelegt werden');
});

test('Upload eines unerlaubten Dateityps wird abgewiesen', async () => {
    const res = await ladeHoch(`${basis}/storage/invoices?filename=schad.html`, 'schad.html', 'text/html');
    assert.equal(res.status, 400);
    assert.ok(!fs.existsSync(path.join(SPEICHER, 'invoices', 'schad.html')));
});

// ---------------------------------------------------------------------
// Einheitstests des Pfadbaus
// ---------------------------------------------------------------------
test('sichererPfad weist Ausbruchsversuche ab', () => {
    const { sichererPfad } = storageRouter;

    assert.match(sichererPfad('invoices', 'datei.pdf'), /storage[\/\\]invoices[\/\\]datei\.pdf$/);
    assert.match(sichererPfad('documents', 'inventar', '42', 'bild.png'),
        /storage[\/\\]documents[\/\\]inventar[\/\\]42[\/\\]bild\.png$/);

    for (const [ordner, ...rest] of [
        ['invoices', '..'],
        ['invoices', '../geheim'],
        ['invoices', 'a/b'],
        ['..', 'geheim'],
        ['beliebig', 'datei.pdf'],
        ['invoices', ''],
        ['invoices', 'datei\u0000.pdf']
    ]) {
        assert.throws(() => sichererPfad(ordner, ...rest),
            (err) => err.status === 400,
            `sichererPfad('${ordner}', '${rest.join("', '")}') haette werfen muessen`);
    }
});

// Die Haertung vom 26.10.2026 liess nur invoices, costs, inventar und
// documents zu. Die Fotodokumentation der Shop-Listen liegt aber in
// shop-fotos (api/routes/shop-listen.js) und wurde seither mit
// "Unbekannter Ordner" abgewiesen - im Portal blieben die Bilder leer.
test('shop-fotos ist ein erlaubter Ordner', () => {
    const { sichererPfad } = storageRouter;

    assert.match(sichererPfad('shop-fotos', 'kom_a1b2c3d4_1761550000000.jpg'),
        /storage[\/\\]shop-fotos[\/\\]kom_a1b2c3d4_1761550000000\.jpg$/);

    // Die Pruefung der Segmente gilt im Ordner trotzdem weiter.
    assert.throws(() => sichererPfad('shop-fotos', '../api/.env'),
        (err) => err.status === 400);
});

// ---------------------------------------------------------------------
// Berechtigungen (ergaenzt 26.10.2026)
// ---------------------------------------------------------------------
// Vorher verlangten die lesenden Routen nur requireAuth. Ein Zugang mit
// ausschliesslich Zeiterfassungsrechten konnte die Namen aller
// Rechnungs-PDFs auslesen und sie herunterladen.

test('ohne Rechnungsrecht: weder Liste noch Datei', async () => {
    const vorher = rechte;
    rechte = { access_zeiterfassung: 'delete' }; // nur Zeiterfassung
    try {
        const liste = await fetch(`${basis}/storage/invoices`);
        assert.equal(liste.status, 403, 'Dateiliste darf nicht freigegeben sein');

        const datei = await fetch(`${basis}/storage/invoices/rechnung.pdf`);
        assert.equal(datei.status, 403);
        assert.ok(!(await datei.text()).includes('testinhalt'));
    } finally {
        rechte = vorher;
    }
});

test('Leserecht genuegt zum Ansehen, nicht zum Loeschen', async () => {
    const vorher = rechte;
    rechte = { access_rechnungen: 'read' };
    try {
        assert.equal((await fetch(`${basis}/storage/invoices/rechnung.pdf`)).status, 200);
        assert.equal((await fetch(`${basis}/storage/invoices/rechnung.pdf`, { method: 'DELETE' })).status, 403);
        assert.ok(fs.existsSync(path.join(SPEICHER, 'invoices', 'rechnung.pdf')));
    } finally {
        rechte = vorher;
    }
});

test('Ordner verlangen ihr jeweiliges Modul', async () => {
    const vorher = rechte;
    // Nur Inventar: documents/inventar ja, invoices nein
    rechte = { access_inventar: 'delete' };
    try {
        assert.equal((await fetch(`${basis}/storage/invoices`)).status, 403);
        assert.equal((await fetch(`${basis}/storage/inventar`)).status, 200);
    } finally {
        rechte = vorher;
    }
});

// ---------------------------------------------------------------------
// "nur zugewiesene Rechnungen" (ergaenzt 26.10.2026)
// ---------------------------------------------------------------------
// Die Einschraenkung in der Rechnungsliste waere wirkungslos, wenn der
// Dateiordner weiterhin alle Namen listet und jedes PDF ausliefert - das
// PDF enthaelt mehr als die Listenzeile.

test('eingeschraenkter Benutzer sieht nur die PDFs mit Projekt', async () => {
    const vorherRechte = rechte;
    const vorherListe = rechnungenMitProjekt;
    rechte = { access_rechnungen: 'delete', rechnungen_nur_zugewiesene: true };
    rechnungenMitProjekt = ['rechnung.pdf'];

    try {
        // Ordnerliste zeigt nur die freigegebene Datei
        const liste = await (await fetch(`${basis}/storage/invoices`)).json();
        assert.deepEqual(liste.map((e) => e.name), ['rechnung.pdf']);

        // Freigegebene Datei kommt
        const erlaubt = await fetch(`${basis}/storage/invoices/rechnung.pdf`);
        assert.equal(erlaubt.status, 200);

        // Die andere nicht - und zwar als 404, damit die Antwort nicht
        // verraet, dass es sie gibt
        const gesperrt = await fetch(`${basis}/storage/invoices/ohne-projekt.pdf`);
        assert.equal(gesperrt.status, 404);
        assert.ok(!(await gesperrt.text()).includes('vertraulich'));
    } finally {
        rechte = vorherRechte;
        rechnungenMitProjekt = vorherListe;
    }
});

test('ohne Einschraenkung bleiben alle PDFs erreichbar', async () => {
    const vorher = rechte;
    rechte = { access_rechnungen: 'delete', rechnungen_nur_zugewiesene: false };
    try {
        assert.equal((await fetch(`${basis}/storage/invoices/ohne-projekt.pdf`)).status, 200);

        // Auf Enthaltensein pruefen, nicht auf eine feste Anzahl: der
        // Upload-Test legt in demselben Ordner eine weitere Datei ab.
        const namen = (await (await fetch(`${basis}/storage/invoices`)).json()).map((e) => e.name);
        assert.ok(namen.includes('rechnung.pdf'));
        assert.ok(namen.includes('ohne-projekt.pdf'));
    } finally {
        rechte = vorher;
    }
});
