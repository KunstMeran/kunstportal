// =====================================================================
// Shop-Listen: Loeschen ist nicht mehr endgueltig
// =====================================================================
//
// Bis zum 27.10.2026 entfernte DELETE /shop-listen/<liste>/:id die
// Zeile wirklich, loeschte die Eintraege in shop_fotos und verwarf die
// Dateien im Storage. Der Papierkorb kannte nur datev_bookings und
// invoices. In den beiden Listen stehen 346 bzw. 162 aus einer Excel
// uebernommene Zeilen, an denen mehrere Leute arbeiten - ein Fehlklick
// kostete eine Zeile samt Fotos, ohne Weg zurueck.
//
// Jetzt: deleted_at setzen, Fotos stehen lassen, Papierkorb.
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const lies = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('die Migration legt Spalten und Trigger fuer beide Listen an', () => {
    const datei = path.join(__dirname, '../../database/migrations/20261027e_soft-delete-shop-listen.sql');
    assert.ok(fs.existsSync(datei), 'Migration fehlt');
    const sql = fs.readFileSync(datei, 'utf8');

    for (const tabelle of ['shop_kommission', 'shop_besitz']) {
        assert.match(sql, new RegExp(`ALTER TABLE ${tabelle}\\s+ADD COLUMN IF NOT EXISTS deleted_at`));
        assert.match(sql, new RegExp(`ALTER TABLE ${tabelle}\\s+ADD COLUMN IF NOT EXISTS deleted_by`));
        assert.match(sql, new RegExp(`CREATE TRIGGER trg_soft_delete\\s+BEFORE DELETE ON ${tabelle}`));
    }

    // Der Import spielt die Liste komplett neu ein und beginnt mit
    // DELETE. Ohne Ausnahme bliebe der alte Stand als "geloescht"
    // stehen und der Import legte die neuen Zeilen daneben.
    assert.match(sql, /current_setting\('app\.shop_import', true\) = 'an'/,
        'die Ausnahme fuer den Import fehlt');
});

test('das Import-Script schaltet den Trigger fuer seine Sitzung ab', () => {
    const script = fs.readFileSync(
        path.join(__dirname, '../../scripts/server/shop-liste-import.sh'), 'utf8');
    assert.match(script, /SET app\.shop_import = 'an'/,
        'ohne das entfernt das DELETE der Import-SQL nichts mehr');
});

test('DELETE setzt deleted_at und laesst die Fotos stehen', () => {
    const routen = lies('routes/shop-listen.js');

    for (const tabelle of ['shop_kommission', 'shop_besitz']) {
        assert.match(routen, new RegExp(`UPDATE ${tabelle} SET deleted_at = NOW\\(\\), deleted_by = `),
            `${tabelle} wird nicht weich geloescht`);
        assert.doesNotMatch(routen, new RegExp(`DELETE FROM ${tabelle}\\b`),
            `${tabelle} wird noch hart geloescht`);
    }

    // Die Fotos duerfen beim Loeschen des Eintrags nicht mitgehen -
    // sonst ist die Wiederherstellung nur die halbe Miete, und die
    // Dateien sind endgueltig weg.
    assert.doesNotMatch(routen, /DELETE FROM shop_fotos WHERE liste = '(kommission|besitz)' AND eintrag_id/,
        'die Fotos werden beim Loeschen des Eintrags mitgeloescht');

    // Genau eine Stelle darf Fotos loeschen: die Route zum Loeschen
    // eines einzelnen Fotos.
    const fotoLoeschen = routen.match(/DELETE FROM shop_fotos/g) || [];
    assert.equal(fotoLoeschen.length, 1,
        'es gibt mehr als eine Stelle, die Fotos loescht');
});

test('geloeschte Zeilen tauchen in keiner Leseabfrage mehr auf', () => {
    const routen = lies('routes/shop-listen.js');

    // Die beiden SELECT-Konstanten und die Handy-Fotoliste.
    const stellen = [
        /FROM shop_kommission k\s+LEFT JOIN shop_fotos[^`]*WHERE k\.deleted_at IS NULL/,
        /FROM shop_besitz b\s+LEFT JOIN shop_fotos[^`]*WHERE b\.deleted_at IS NULL/,
        /FROM shop_kommission k\s+WHERE k\.deleted_at IS NULL/,
        /FROM shop_besitz b\s+WHERE b\.deleted_at IS NULL/
    ];
    stellen.forEach((muster, i) => {
        assert.match(routen, muster, `Leseabfrage ${i + 1} filtert nicht auf deleted_at`);
    });

    // Und man darf eine geloeschte Zeile nicht mehr bearbeiten oder
    // ihr ein Foto anhaengen.
    assert.match(routen, /SELECT id FROM \$\{tabelle\} WHERE id = \$1 AND deleted_at IS NULL/,
        'Fotos lassen sich an geloeschte Eintraege haengen');
});

test('der Papierkorb kennt beide Shop-Listen', () => {
    const papierkorb = lies('routes/papierkorb.js');

    assert.match(papierkorb, /router\.get\('\/shop-listen'/);
    assert.match(papierkorb, /router\.post\('\/shop-listen\/:liste\/:id\/wiederherstellen'/);
    assert.match(papierkorb, /requirePermission\('einnahmen', 'read'\)/);
    assert.match(papierkorb, /requirePermission\('einnahmen', 'delete'\)/);

    // Unbekannte Listennamen duerfen nicht in den Tabellennamen wandern.
    assert.match(papierkorb, /if \(!eintrag\) \{[\s\S]*?Unbekannte Liste/,
        'der Listenname wird nicht gegen die bekannten geprueft');
});

test('die Oberflaeche zeigt den dritten Abschnitt', () => {
    const seite = lies('../public/app.html');
    const modul = lies('../public/js/papierkorb.js');
    const client = lies('../public/js/api-client.js');

    assert.match(seite, /id="papierkorb-abschnitt-shoplisten"/);
    assert.match(seite, /id="papierkorb-shoplisten"/);
    assert.match(modul, /this\.ladeBereich\('shoplisten'\)/);
    assert.match(modul, /papierkorbShopListeWiederherstellen\(zeile\.liste, zeile\.id\)/);
    assert.match(client, /async getPapierkorbShopListen/);
});

test('die neuen Texte stehen in allen drei Sprachen', () => {
    for (const sprache of ['de', 'it', 'en']) {
        const datei = lies(`../public/js/translations/${sprache}.js`);
        for (const schluessel of ['shopLists', 'listKommission', 'listBesitz',
                                  'list:', 'object:', 'maker:', 'photos:']) {
            assert.ok(datei.includes(schluessel),
                `${sprache}.js: ${schluessel} fehlt`);
        }
    }
});
