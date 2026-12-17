// =====================================================================
// Kommission: Marge Kunsthaus in der Summenzeile (Wunsch Helga 17.12.2026)
//   brutto = Totale VK (N) − Totale Künstler (J)
//   netto  = Totale VK (N) / 1,22 − Totale Künstler (J)
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const S = require(path.join(__dirname, '..', '..', 'public', 'js', 'shop-listen.js'));

const r2 = (v) => Math.round(v * 100) / 100;

test('Former Angelika: Verkauf 644 €, Künstler 372 € → brutto 272,00 €, netto 155,87 €', () => {
    const m = S.margeKunsthaus(644, 372);
    assert.equal(r2(m.brutto), 272);
    assert.equal(r2(m.netto), 155.87);
});

test('Nichts verkauft: Marge 0', () => {
    const m = S.margeKunsthaus(0, 0);
    assert.equal(m.brutto, 0);
    assert.equal(m.netto, 0);
});

test('Leere Werte zählen als 0', () => {
    const m = S.margeKunsthaus(null, undefined);
    assert.equal(m.brutto, 0);
    assert.equal(m.netto, 0);
});
