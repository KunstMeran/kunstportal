// =====================================================================
// Projektdetail: keine Loecher zwischen den Karten
// =====================================================================
//
// Gemeldet am 18.11.2026 mit zwei Bildschirmfotos: "hier sind komische
// Loecher" - unter "Projektinformationen" (neben der hoeheren
// Budget-Uebersicht) und unter "Zeiterfassung" (neben "Nach
// Kostentyp").
//
// Die Karten stehen in einem Raster mit festen Zeilen. Zwei Ursachen:
//
//   1. align-items: start - jede Karte war so hoch wie ihr Inhalt.
//      Neben der hoeheren Karte blieb unter der niedrigeren ein Loch.
//   2. "Budget pro PL" hatte eine eigene Zeile neben der Karte
//      "Rechnungskontrolle" (.fp-rechnung). Die gibt es seit dem
//      02.11.2026 nicht mehr - links von "Budget pro PL" war nichts.
//
// Jetzt sind die Karten einer Zeile gleich hoch, und "Budget pro PL"
// steht zusammen mit "Nach Kostentyp" rechts neben der Zeiterfassung.
//
// Ausgemessen wurde das im Browser (Abstaende und Kanten der Karten in
// drei Breiten, mit und ohne "Budget pro PL"), siehe
// docs/AENDERUNGEN_KOSTEN_20261118.md. Hier wird das Raster selbst
// geprueft: dass jede Zeile voll ist und keine Regel eine Karte
// platziert, die es nicht gibt.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const HTML = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'app.html'), 'utf8');

/** Die Stil-Regeln des Rasters, ohne Kommentare und ohne die Regeln fuer schmale Fenster. */
function rasterStil() {
    const start = HTML.indexOf('.fullpage-grid {');
    const ende = HTML.indexOf('@media', start);
    assert.ok(start !== -1 && ende > start);
    return HTML.slice(start, ende).replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Klasse -> { spalte, zeile } aus den Regeln ".fullpage-grid .fp-x { grid-column: ..; grid-row: ..; }". */
function plaetze() {
    const ergebnis = {};
    for (const m of rasterStil().matchAll(/\.fullpage-grid \.(fp-[a-z-]+) \{([^}]*)\}/g)) {
        const spalte = /grid-column:\s*([^;]+);/.exec(m[2]);
        const zeile = /grid-row:\s*([^;]+);/.exec(m[2]);
        if (spalte && zeile) ergebnis[m[1]] = { spalte: spalte[1].trim(), zeile: Number(zeile[1].trim()) };
    }
    return ergebnis;
}

/** Der Inhalt von <div class="fullpage-grid"> ohne Kommentare. */
function rasterHtml() {
    const start = HTML.indexOf('<div class="fullpage-grid">');
    const ende = HTML.indexOf('<!-- ==================== MODALS ==================== -->', start);
    assert.ok(start !== -1 && ende > start);
    return HTML.slice(start, ende).replace(/<!--[\s\S]*?-->/g, '');
}

test('die Karten einer Zeile sind gleich hoch', () => {
    const stil = rasterStil();
    assert.match(stil, /\.fullpage-grid \{[^}]*align-items: stretch;/);
    assert.doesNotMatch(stil, /align-items: start/);
});

test('jede Zeile des Rasters ist voll: eine Karte ueber die ganze Breite oder zwei nebeneinander', () => {
    const jeZeile = {};
    for (const [klasse, platz] of Object.entries(plaetze())) {
        (jeZeile[platz.zeile] = jeZeile[platz.zeile] || []).push(`${platz.spalte}:${klasse}`);
    }
    const zeilen = Object.keys(jeZeile).map(Number).sort((a, b) => a - b);
    assert.deepEqual(zeilen, zeilen.map((_, i) => i + 1), 'eine Zeile ist uebersprungen');

    for (const zeile of zeilen) {
        const spalten = jeZeile[zeile].map((e) => e.split(':')[0]).sort();
        const voll = spalten.join('|');
        assert.ok(voll === '1 / -1' || voll === '1|2',
            `Zeile ${zeile} hat ein Loch: ${jeZeile[zeile].join(', ')}`);
    }
});

test('das Raster platziert nur Karten, die es in der Seite gibt', () => {
    const html = rasterHtml();
    for (const klasse of Object.keys(plaetze())) {
        assert.match(html, new RegExp(`class="(card )?${klasse}"`), `.${klasse} hat einen Platz, steht aber nicht in der Seite`);
    }
    // (fp-rechnungen-...-badge sind die Zaehler im Kopf der Kostenkarte, die bleiben)
    assert.doesNotMatch(HTML, /\.fp-rechnung\b(?!en)/, 'die Zeile fuer die Rechnungskontrolle ist wieder da');
});

test('jede Karte der Seite hat einen Platz im Raster', () => {
    const html = rasterHtml();
    const vergeben = plaetze();
    // Die beiden Karten der rechten Spalte stehen in .fp-seite und
    // brauchen keinen eigenen Platz
    const inSeite = ['fp-pl', 'fp-kostentyp'];
    const karten = [...html.matchAll(/<div class="card (fp-[a-z-]+)"/g)].map((m) => m[1]);
    assert.ok(karten.length >= 7, `nur ${karten.length} Karten gefunden - stimmt das Muster noch?`);
    for (const karte of karten) {
        if (inSeite.includes(karte)) continue;
        assert.ok(vergeben[karte], `.${karte} hat keinen Platz - sie landet irgendwo im Raster`);
    }
    assert.ok(vergeben['fp-seite']);
});

test('"Budget pro PL" und "Nach Kostentyp" stehen zusammen rechts neben der Zeiterfassung', () => {
    const html = rasterHtml();
    const start = html.indexOf('<div class="fp-seite">');
    assert.notEqual(start, -1);
    const pl = html.indexOf('<div class="card fp-pl"', start);
    const kostentyp = html.indexOf('<div class="card fp-kostentyp"', start);
    const naechste = html.indexOf('<div class="card fp-einnahmen"', start);
    assert.ok(pl > start && kostentyp > pl && naechste > kostentyp);

    const p = plaetze();
    assert.equal(p['fp-seite'].zeile, p['fp-zeit'].zeile);
    assert.deepEqual([p['fp-zeit'].spalte, p['fp-seite'].spalte], ['1', '2']);
    const stil = rasterStil();
    assert.match(stil, /\.fullpage-grid \.fp-seite \{[^}]*display: flex;[^}]*flex-direction: column;[^}]*gap: 1\.5rem;/);
    // Ist "Budget pro PL" ausgeblendet, fuellt "Nach Kostentyp" die Spalte
    assert.match(stil, /\.fullpage-grid \.fp-seite > \.card:last-child \{ flex: 1; \}/);
});

test('schmales Fenster: alles untereinander, auch die rechte Spalte', () => {
    const start = HTML.indexOf('@media (max-width: 1024px)', HTML.indexOf('.fullpage-grid {'));
    const regel = HTML.slice(start, HTML.indexOf('/* Time entry card */', start));
    assert.match(regel, /\.fullpage-grid \.card,\s*\.fullpage-grid \.fp-seite \{ grid-column: 1 !important; grid-row: auto !important; \}/);
});
