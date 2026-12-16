// =====================================================================
// Uebersetzungen: keine doppelten Schluessel
// =====================================================================
//
// In einem JavaScript-Objekt gewinnt der letzte gleichnamige Schluessel,
// ohne Fehlermeldung. In de.js standen deshalb drei Texte da, die
// nirgends ankamen - am auffaelligsten der Reiter "Kassa", der als
// "Bar" angezeigt wurde, weil weiter unten shop.cash noch einmal fuer
// die Zahlungsart vergeben war.
//
// Dieser Test findet solche Faelle, bevor jemand sie in der Oberflaeche
// sucht.
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const SPRACHEN = ['de', 'it', 'en'];
const lies = (sprache) => fs.readFileSync(
    path.join(__dirname, '../../public/js/translations', `${sprache}.js`), 'utf8');

/**
 * Sucht doppelte Schluessel je Objektebene.
 *
 * Bewusst ueber die Klammern gezaehlt statt die Datei auszufuehren: die
 * Dateien setzen eine globale Variable und laufen in node nicht ohne
 * Weiteres.
 */
function doppelte(quelltext) {
    const stapel = [{}];
    const gefunden = [];

    quelltext.split('\n').forEach((zeile, i) => {
        const auf = (zeile.match(/\{/g) || []).length;
        const zu = (zeile.match(/\}/g) || []).length;
        const schluessel = zeile.match(/^\s*([A-Za-z_][\w]*)\s*:/);

        // Nur Zeilen, die eine Ebene weder oeffnen noch schliessen -
        // sonst zaehlt man den Schluessel der Unterebene mit.
        if (schluessel && auf === zu) {
            const ebene = stapel[stapel.length - 1];
            if (ebene[schluessel[1]]) {
                gefunden.push(`${schluessel[1]} (Zeile ${ebene[schluessel[1]]} und ${i + 1})`);
            } else {
                ebene[schluessel[1]] = i + 1;
            }
        }
        for (let k = 0; k < auf; k++) stapel.push({});
        for (let k = 0; k < zu; k++) if (stapel.length > 1) stapel.pop();
    });
    return gefunden;
}

for (const sprache of SPRACHEN) {
    test(`${sprache}.js hat keine doppelten Schluessel`, () => {
        assert.deepEqual(doppelte(lies(sprache)), []);
    });
}

// Von den 784 data-i18n-Schluesseln in app.html hatten 140 keinen Text
// in de.js (Stand 28.10.2026). Verteilung damals: shop 56, courses 16,
// inventory 13, attendance 10, modals 10, forms 8, contacts 7,
// members 7, countries 5, projectDetails 4, budget 4.
//
// Diese Elemente zeigen den deutschen Text, der im HTML steht, und
// bleiben im italienischen und englischen Portal deutsch. Das stimmt
// erst seit dem 18.11.2026: bis dahin schrieb I18n.applyTranslations()
// den Namen des Schluessels in die Seite ("inventory.categoryTech") -
// siehe uebersetzung-rueckfall.test.js.
//
// Stand 18.11.2026: 128, nachgetragen wurden Inventar und
// Einnahmenplanung (inventar-texte.test.js,
// einnahme-typ-beitragsart.test.js).
//
// Die Zaehlung hier ist grob: sie sucht nur den letzten Namensteil
// irgendwo in de.js. Genau gezaehlt (ganzer Schluessel) fehlen am
// 18.11.2026 noch 224, in allen drei Sprachen dieselben: shop 75,
// placeholders 43, forms 23, courses 20, modals 14, attendance 13,
// members 9, contacts 7, countries 5, budget 5, projectDetails 4,
// status 4, actions 1, messages 1.
//
// Das ist ein Rueckstand, kein Fehler von heute - deshalb eine
// Obergrenze statt einer Null. Wer Texte nachtraegt, zaehlt die Zahl
// herunter; wer neue Schluessel ohne Text einbaut, faellt auf.
// Stand 16.12.2026: 0 - der Rueckstand ist nachgetragen (Block
// "Ergaenzungen 16.12.2026" am Ende der Sprachdateien). Genau pruefen
// alle drei Sprachen: uebersetzungen-vollstaendig.test.js.
const FEHLENDE_TEXTE_HOECHSTENS = 0;

test('es kommen keine weiteren Schluessel ohne Text dazu', () => {
    const seite = fs.readFileSync(path.join(__dirname, '../../public/app.html'), 'utf8');
    const de = lies('de');

    const schluessel = [...new Set([...seite.matchAll(/data-i18n="([\w.]+)"/g)].map((m) => m[1]))];
    assert.ok(schluessel.length > 500, 'kaum data-i18n gefunden - stimmt das Muster noch?');

    const fehlen = schluessel.filter((s) => {
        const name = s.split('.').pop();
        // seit 16.12.2026 auch "name": (Nachtrags-Block am Ende der Datei)
        return !new RegExp(`\\n\\s*"?${name}"?:`).test(de);
    });

    assert.ok(fehlen.length <= FEHLENDE_TEXTE_HOECHSTENS,
        `${fehlen.length} Schluessel ohne Text in de.js, erlaubt sind ${FEHLENDE_TEXTE_HOECHSTENS}. `
        + `Neu dazugekommen: ${fehlen.slice(FEHLENDE_TEXTE_HOECHSTENS).join(', ')}`);

    if (fehlen.length < FEHLENDE_TEXTE_HOECHSTENS) {
        console.log(`[Uebersetzungen] nur noch ${fehlen.length} Schluessel ohne Text - `
            + `FEHLENDE_TEXTE_HOECHSTENS kann auf ${fehlen.length} herunter.`);
    }
});

test('Reiter und Zahlungsart sind getrennte Schluessel', () => {
    const seite = fs.readFileSync(path.join(__dirname, '../../public/app.html'), 'utf8');

    assert.match(seite, /data-tab="shop-kasse" data-i18n="shop\.cash">Kassa</,
        'der Reiter heisst nicht Kassa oder benutzt den falschen Schluessel');
    assert.doesNotMatch(seite, /<option value="bar" data-i18n="shop\.cash">/,
        'die Zahlungsart benutzt wieder den Schluessel des Reiters');

    for (const sprache of SPRACHEN) {
        const datei = lies(sprache);
        assert.match(datei, /\n\s*paymentCash: "/, `${sprache}.js: paymentCash fehlt`);
    }
});
