// =====================================================================
// Querschnitt: leert jeder Schreibweg den Cache, den er veraltet macht?
// =====================================================================
//
// Gemeldet am 26.10.2026: "wenn man was aendert muss man die seite immer
// neu laden das sollte es alleine machen".
//
// public/js/data-adapter.js haelt einen Cache mit CACHE_DURATION_MS =
// 30000. Wird eine Rechnung oder ein Lieferant geaendert und der Cache
// nicht geleert, zeigt die Liste bis zu 30 Sekunden den alten Stand -
// und bis dahin hilft nur Strg+F5. Genau so fuehlt sich der gemeldete
// Fehler an.
//
// Betroffen waren sechs Schreibwege: addInvoice, updateInvoiceStatus,
// updateInvoiceKostentyp, updateInvoiceFundingSource, updateSupplier und
// addSupplier.
//
// Dieser Test geht alle Methoden des Adapters durch, statt sie
// aufzuzaehlen - sonst faellt eine neue Methode durch das Raster.
//
// Er prueft nur die Schreibwege auf Tabellen MIT Cache. Projekte,
// Kosten, Mitglieder, Kurse und der Shop haben keinen Cache; dort gibt
// es nichts zu leeren.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ADAPTER = path.join(__dirname, '..', '..', 'public', 'js', 'data-adapter.js');

// ApiClient-Aufrufe, die Daten veraendern, auf die ein Cache liegt,
// mit dem Cache, der danach ungueltig ist.
const SCHREIBWEGE = [
    { aufruf: 'ApiClient.createInvoice', cache: 'Rechnungen' },
    { aufruf: 'ApiClient.updateInvoice', cache: 'Rechnungen' },
    { aufruf: 'ApiClient.deleteInvoice', cache: 'Rechnungen' },
    { aufruf: 'ApiClient.updateInvoiceFundingSource', cache: 'Rechnungen' },
    { aufruf: 'ApiClient.updateDatevBooking', cache: 'Rechnungen' },
    { aufruf: 'ApiClient.createSupplier', cache: 'Lieferanten' },
    { aufruf: 'ApiClient.updateSupplier', cache: 'Lieferanten' }
];

// Funktionen, die den jeweiligen Cache leeren.
const LEERT = {
    Rechnungen: ['invalidateRechnungenCache', 'clearCache', 'invalidateLieferantenCache'],
    Lieferanten: ['invalidateLieferantenCache', 'clearCache']
};

/** Zerlegt den Adapter in seine Methoden. */
function methoden() {
    const quelle = fs.readFileSync(ADAPTER, 'utf8');
    const treffer = [
        ...quelle.matchAll(/^    (?:async )?(\w+)(?::\s*(?:async )?function)?\s*\(/gm)
    ];
    return treffer.map((m, i) => ({
        name: m[1],
        quelltext: quelle.slice(m.index, i + 1 < treffer.length ? treffer[i + 1].index : quelle.length)
    }));
}

test('der Adapter laesst sich ueberhaupt in Methoden zerlegen', () => {
    const alle = methoden();
    assert.ok(alle.length > 50,
        `nur ${alle.length} Methoden gefunden - das Muster passt nicht mehr`);
    assert.ok(alle.some((m) => m.name === 'invalidateRechnungenCache'),
        'invalidateRechnungenCache nicht gefunden');
});

test('jeder Schreibweg leert den Cache, den er veraltet macht', () => {
    const fehlend = [];
    let geprueft = 0;

    for (const m of methoden()) {
        for (const weg of SCHREIBWEGE) {
            if (!m.quelltext.includes(weg.aufruf + '(')) continue;
            // Eine Methode, die den Cache selbst leert, ist eine
            // Cache-Funktion und kein Schreibweg.
            if (LEERT[weg.cache].includes(m.name)) continue;

            geprueft++;
            const geleert = LEERT[weg.cache].some((f) => m.quelltext.includes(f + '('));
            if (!geleert) {
                fehlend.push(`${m.name}: ruft ${weg.aufruf} auf, leert aber den ${weg.cache}-Cache nicht`);
            }
        }
    }

    // Wichtig: ohne diese Zusicherung wuerde der Test auch durchlaufen,
    // wenn das Muster nicht mehr passt und er gar nichts findet.
    // Stand 26.10.2026 sind es acht Schreibwege.
    assert.ok(geprueft >= 8,
        `nur ${geprueft} Schreibwege gefunden - erwartet mindestens 8. Passt das Muster noch?`);

    assert.deepEqual(fehlend, [],
        'Ohne Cache-Leerung zeigt die Liste bis zu 30 Sekunden den alten Stand:\n' +
        fehlend.join('\n'));
});

test('Gegenprobe: der Test wuerde eine fehlende Leerung finden', () => {
    // Ohne das koennte der Test durchlaufen, weil das Muster nicht mehr
    // passt und er gar nichts prueft.
    const erfunden = {
        name: 'updateIrgendwas',
        quelltext: 'async updateIrgendwas() { await ApiClient.updateInvoice(1, {}); }'
    };
    const geleert = LEERT.Rechnungen.some((f) => erfunden.quelltext.includes(f + '('));
    assert.equal(geleert, false,
        'die Pruefung erkennt eine fehlende Cache-Leerung nicht');
});

test('es gibt eine eigene Funktion fuer den Lieferanten-Cache', () => {
    const quelle = fs.readFileSync(ADAPTER, 'utf8');
    assert.ok(quelle.includes('invalidateLieferantenCache: function'),
        'invalidateLieferantenCache fehlt');
    // Die Rechnungsliste zeigt Lieferantennamen und Ansprechpersonen -
    // der Rechnungs-Cache muss mit.
    const block = quelle.slice(quelle.indexOf('invalidateLieferantenCache: function'));
    assert.ok(block.slice(0, 800).includes('invalidateRechnungenCache'),
        'der Lieferanten-Cache wird geleert, der Rechnungs-Cache nicht - die Liste zeigt weiter den alten Namen');
});
