// =====================================================================
// Kommission: "Totale Künstler" (J) und "VK TOTALE" (N) im Bestand
// =====================================================================
//
// Hinweis Helga (14.12.2026): Bei Former Angelika zeigte die Summe
// "Totale Künstler (Einkauf)" 1.269,00 € statt 372,00 € - also den
// Wert aller gelieferten Stück statt nur der verkauften.
//
// Ursache: In der Excel standen bei den Keum-Boo-Stücken (Lieferung
// 01.11.2026) die Preise fest in J und N, obwohl nichts verkauft war.
// Fest eingetippte Werte hatten Vorrang vor der Rechnung, auch dann
// noch, als im Portal ein Verkauf erfasst wurde.
//
// Seitdem: Im Blatt "Bestand" werden G, J und N immer aus den
// verkauften Stück gerechnet. Rückgabe und Archiv bleiben wie in der
// Excel (feste Werte = abgeschlossene Abrechnung; im Archiv steht in
// Spalte N das Datum "Abrechnung verschickt").
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const S = require(path.join(__dirname, '..', '..', 'public', 'js', 'shop-listen.js'));

// Zeilen wie aus dem Excel-Import (kommission_import.sql, Former Angelika)
const verkauft = (objekt, h, m) => ({
    blatt: 'bestand', objekt, lief_stk: 1, verkauf_stk: 1, kuenstlerpreis: h,
    j_basis: 'H', k_basis: 'H', k_faktor: 1.35, l_faktor: 1.22, vk_vereinbart: m, n_basis: 'M'
});
const keumBoo = (objekt, h, jFest, m, verkaufStk = 0) => ({
    blatt: 'bestand', objekt, lief_stk: 1, verkauf_stk: verkaufStk, depot_fest: 1, kuenstlerpreis: h,
    j_basis: null, j_fest: jFest, k_basis: 'H', k_faktor: 1.35, l_fest: m, vk_vereinbart: m,
    n_basis: null, n_fest: m
});

const formerAngelika = [
    verkauft('POP UP - Ohrringe', 40, 75),
    verkauft('PATINA - Ohrringe', 80, 140),
    verkauft('SHAPES- Ohrringe', 90, 150),
    verkauft('ORGANIC- Ringe', 75, 130),
    keumBoo('Keum Boo Steckohrringe', 116, 116, 199),
    keumBoo('Keum Boo Steckohrringe', 102, 96, 175),
    keumBoo('Keum Boo Ring', 87, 87, 149, 1), // im Portal als verkauft erfasst
    keumBoo('Keum Boo Ring', 96, 87, 165),
    keumBoo('Keum Boo Donat Stecker', 90, 90, 148),
    keumBoo('Keum Boo Anhänger', 132, 132, 225),
    keumBoo('Keum Boo Ohrringe', 158, 158, 269),
    keumBoo('Keum Boo Ohrringe', 116, 116, 199),
    keumBoo('Keum Boo Ohrringe', 102, 102, 175)
];

const summe = (zeilen, col) => zeilen.reduce((s, z) => s + (S.berechneKommission(z)[col] || 0), 0);

test('Former Angelika: Totale Künstler = nur verkaufte Ware (372 €)', () => {
    assert.equal(summe(formerAngelika, 'J'), 372);
    assert.equal(summe(formerAngelika, 'F'), 5);
});

test('Former Angelika: Verkauf und Depot zählen ebenfalls nur verkaufte Stück', () => {
    assert.equal(summe(formerAngelika, 'N'), 495 + 149);
    assert.equal(summe(formerAngelika, 'G'), 8);
});

test('Bestand: fester Wert in J/N zählt nicht, nicht verkauft = 0', () => {
    const b = S.berechneKommission(keumBoo('Keum Boo Anhänger', 132, 132, 225));
    assert.equal(b.J, 0);
    assert.equal(b.N, 0);
    assert.ok(!b.fest.J && !b.fest.N && !b.fest.G);
});

test('Bestand: leere Regel heißt J = H × F, N = M × F (M leer: L × F)', () => {
    const z = { blatt: 'bestand', lief_stk: 3, verkauf_stk: 2, kuenstlerpreis: 10,
        k_basis: 'H', k_faktor: 1.4, l_faktor: 1.22, vk_vereinbart: 20 };
    assert.equal(S.berechneKommission(z).J, 20);
    assert.equal(S.berechneKommission(z).N, 40);
    const ohneM = { ...z, vk_vereinbart: null };
    assert.equal(Math.round(S.berechneKommission(ohneM).N * 100) / 100, Math.round(10 * 1.4 * 1.22 * 2 * 100) / 100);
    assert.equal(S.regelText(z, 'J'), '= H × F');
    assert.equal(S.regelText(z, 'N'), '= M × F');
});

test('Neue Zeile ohne Blatt rechnet wie Bestand', () => {
    const z = { lief_stk: 2, verkauf_stk: 1, kuenstlerpreis: 50, j_fest: 100 };
    assert.equal(S.berechneKommission(z).J, 50);
});

test('Rückgabe und Archiv bleiben wie in der Excel: fester Wert gewinnt, leere Regel bleibt leer', () => {
    const rueckgabe = { blatt: 'rueckgabe', lief_stk: 3, verkauf_stk: 3, kuenstlerpreis: 55, j_fest: 275 };
    assert.equal(S.berechneKommission(rueckgabe).J, 275);
    assert.ok(S.berechneKommission(rueckgabe).fest.J);
    const archiv = { blatt: 'archiv', lief_stk: 1, verkauf_stk: 1, kuenstlerpreis: 21.6, j_basis: 'H', vk_vereinbart: 42 };
    assert.equal(S.berechneKommission(archiv).N, null); // N = Datum "Abrechnung verschickt"
});
