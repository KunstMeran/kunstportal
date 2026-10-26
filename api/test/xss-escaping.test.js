// =====================================================================
// Querschnitt: werden fremde Texte vor dem Einsetzen escaped?
// =====================================================================
//
// Hintergrund: Das Frontend baut seine Oberflaeche ueberwiegend mit
// Template-Literalen und innerHTML. Eingesetzte Werte muessen durch
// escapeHtml(), sonst wird ein Lieferantenname wie
//
//     <img src=x onerror=...>
//
// als HTML ausgefuehrt. Diese Namen kommen aus dem Excel-Import, also
// aus einer Quelle ausserhalb der Anwendung.
//
// Stand vor dem 26.10.2026: von 56 Vorlagen mit Fremdtext-Feldern waren
// 30 escaped und 26 nicht. Die 26 sind nachgezogen; zwei Faelle, in
// denen Werte in einem onclick-Attribut landeten, wurden auf
// data-Attribute mit einem Handler fuer die ganze Liste umgestellt -
// Escaping allein haette dort nicht genuegt.
//
// Dieser Test haelt den Stand. Er laeuft gegen public/js/app.js und
// public/js/papierkorb.js.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const DATEIEN = [
    '../../public/js/app.js',
    '../../public/js/papierkorb.js',
    '../../public/js/liquiditaet.js',
    '../../public/js/shop-listen.js'
];

// Felder, die Text aus dem Import oder aus Benutzereingaben enthalten.
const FREMDTEXT = /\b(fornitore_name|beschreibung|description|name|bezeichnung|username|email|notizen|notes|dokument_nr|invoice_number|file_name|titel|title|kommentar|lieferant|buchungstext|partita_iva)\b/;

// Aufrufe, die den Wert bereits unschaedlich machen oder gar keinen
// Text liefern.
const UNBEDENKLICH = /escapeHtml|escapeObject|encodeURI|toLocaleString|JSON\.stringify|\.length|formatDate|formatCurrency/;

/**
 * Entfernt Zeichenketten-Literale aus einem Ausdruck.
 *
 * Ohne das meldet der Test Stellen wie
 *     ${r.istNur ? 'disabled title="..."' : ''}
 * nur deshalb, weil im Literal das Wort "title" vorkommt. Der Wert
 * selbst ist konstant und damit harmlos.
 */
function ohneLiterale(ausdruck) {
    return ausdruck
        .replace(/'(?:[^'\\]|\\.)*'/g, "''")
        .replace(/"(?:[^"\\]|\\.)*"/g, '""');
}

/** Alle ungeschuetzten Einsetzungen einer Datei. */
function ungeschuetzteStellen(dateipfad) {
    const quelle = fs.readFileSync(dateipfad, 'utf8');
    const re = /innerHTML\s*\+?=\s*`([\s\S]*?)`/g;
    const treffer = [];
    let m;

    while ((m = re.exec(quelle)) !== null) {
        const vorlage = m[1];
        const basisZeile = quelle.slice(0, m.index).split('\n').length;

        for (const stelle of vorlage.matchAll(/\$\{([^{}]*)\}/g)) {
            const ausdruck = ohneLiterale(stelle[1]);

            if (!FREMDTEXT.test(ausdruck)) continue;
            if (UNBEDENKLICH.test(ausdruck)) continue;

            const zeile = basisZeile + vorlage.slice(0, stelle.index).split('\n').length - 1;
            treffer.push(`${path.basename(dateipfad)}:${zeile}: \${${stelle[1].trim().slice(0, 70)}}`);
        }
    }

    return treffer;
}

test('die untersuchten Dateien existieren und enthalten Vorlagen', () => {
    let gefunden = 0;
    for (const rel of DATEIEN) {
        const p = path.join(__dirname, rel);
        assert.ok(fs.existsSync(p), `${rel} nicht gefunden`);
        gefunden += (fs.readFileSync(p, 'utf8').match(/innerHTML\s*\+?=\s*`/g) || []).length;
    }
    assert.ok(gefunden > 50, `nur ${gefunden} Vorlagen gefunden - stimmt das Muster noch?`);
});

test('kein Fremdtext landet ungeschuetzt in innerHTML', () => {
    const alle = [];
    for (const rel of DATEIEN) {
        alle.push(...ungeschuetzteStellen(path.join(__dirname, rel)));
    }

    assert.deepEqual(alle, [],
        'Diese Werte gehoeren durch escapeHtml():\n' + alle.join('\n'));
});

test('keine Benutzerdaten mehr in onclick-Attributen', () => {
    // In einem onclick-Attribut genuegt escapeHtml nicht: der Wert landet
    // dort in einem JavaScript-String innerhalb von HTML, und ein
    // Anfuehrungszeichen bricht aus beiden aus. Solche Stellen gehoeren
    // auf data-Attribute plus einen Handler umgestellt.
    const verdaechtig = [];

    for (const rel of DATEIEN) {
        const p = path.join(__dirname, rel);
        const zeilen = fs.readFileSync(p, 'utf8').split('\n');

        zeilen.forEach((zeile, i) => {
            if (!/onclick="[^"]*\$\{/.test(zeile)) return;

            // Nur Fremdtext ist kritisch; IDs und Zahlen sind es nicht.
            const handler = zeile.match(/onclick="([^"]*)"/);
            if (!handler) return;
            if (!FREMDTEXT.test(ohneLiterale(handler[1]))) return;

            verdaechtig.push(`${path.basename(p)}:${i + 1}: ${zeile.trim().slice(0, 100)}`);
        });
    }

    assert.deepEqual(verdaechtig, [],
        'Benutzerdaten in onclick - auf data-Attribute umstellen:\n' + verdaechtig.join('\n'));
});
