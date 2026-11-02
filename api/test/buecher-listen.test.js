// =====================================================================
// Buecher-Listen: zwei weitere Shop-Listen im Portal
// =====================================================================
//
//   "2026_Buecher auf KOMMISSION.xlsx" -> shop_buecher_kommission
//   "2026_Buecher im BESITZ.xlsx"      -> shop_buecher_besitz
//
// Die zwei Listen sind nach demselben Muster gebaut wie Kommission und
// Besitz. Dieser Test haelt fest, was dabei leicht verloren geht:
//
//   1. Die Buecher-Kommission hat NUR zwei Blaetter. Wuerde sie die
//      BLAETTER-Konstante der Kunsthandwerk-Liste mitbenutzen, liesse
//      sich eine Zeile nach "rueckgabe" verschieben - ein Blatt, das es
//      in dieser Liste nicht gibt.
//   2. Spalte A der Buecher im Besitz ist eine Gruppenzeile. Ohne das
//      Auffuellen von gruppe_zu haengen alle Zeilen ausser der ersten
//      je Gruppe in der Luft.
//   3. Foto-Upload, Foto-Loeschen und die Handy-Fotoliste kennen die
//      Listen nur, wenn sie in LISTEN und in der Tabellen-Zuordnung
//      stehen.
//
// Alles statisch pruefbar, deshalb hier ohne Datenbank.
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const lies = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const ROUTEN = lies('routes/shop-listen.js');
const MIGRATION = fs.readFileSync(
    path.join(__dirname, '../../database/migrations/20261102_buecher-listen.sql'), 'utf8');

/** Spaltennamen einer Tabelle aus der Migration */
function spalten(tabelle) {
    const koerper = MIGRATION.split(`CREATE TABLE IF NOT EXISTS ${tabelle} (`)[1].split('\n);')[0];
    return [...koerper.matchAll(/^ {4}(\w+)\s/gm)].map((m) => m[1]);
}

/** Feldnamen einer Felder-Definition aus der Route */
function felder(konstante) {
    const koerper = ROUTEN.split(`const ${konstante} = {`)[1].split('};')[0];
    return [...koerper.matchAll(/(\w+):\s*'/g)].map((m) => m[1]);
}

test('die Migration legt beide Tabellen an', () => {
    for (const tabelle of ['shop_buecher_kommission', 'shop_buecher_besitz']) {
        assert.ok(spalten(tabelle).length > 20, `${tabelle} fehlt oder ist zu schmal`);
        assert.match(MIGRATION, new RegExp(`${tabelle}\\s+ADD COLUMN|${tabelle} \\(`));
    }
    // Ohne die erweiterte Pruefregel nimmt shop_fotos die neuen Listen nicht an.
    assert.match(MIGRATION,
        /CHECK \(liste IN \('kommission', 'besitz', 'buecher_kommission', 'buecher_besitz'\)\)/,
        'shop_fotos kennt die neuen Listen nicht');
});

test('jede Route gibt es in beiden Listen', () => {
    const erwartet = [
        ["get", '/buecher-kommission'],
        ["post", '/buecher-kommission'],
        ["put", '/buecher-kommission/:id'],
        ["post", '/buecher-kommission/:id/verkauf'],
        ["post", '/buecher-kommission/:id/verschieben'],
        ["delete", '/buecher-kommission/:id'],
        ["get", '/buecher-besitz'],
        ["post", '/buecher-besitz'],
        ["put", '/buecher-besitz/:id'],
        ["post", '/buecher-besitz/:id/verkauf'],
        ["delete", '/buecher-besitz/:id']
    ];
    for (const [methode, pfad] of erwartet) {
        assert.match(ROUTEN, new RegExp(`router\\.${methode}\\('${pfad}'`),
            `${methode.toUpperCase()} ${pfad} fehlt`);
    }
    // Die Buecher im Besitz haben nur ein Blatt - kein Verschieben.
    assert.doesNotMatch(ROUTEN, /router\.post\('\/buecher-besitz\/:id\/verschieben'/,
        'die Besitz-Liste hat kein zweites Blatt, in das verschoben werden koennte');
});

test('alle neuen Routen verlangen Anmeldung und Einnahmen-Recht', () => {
    // routen-absicherung.test.js prueft das ueber alle Dateien; hier noch
    // einmal fuer die vier Pfade, damit der Grund dokumentiert ist.
    const zeilen = ROUTEN.split('\n').filter((z) => /router\.\w+\('\/buecher-/.test(z));
    assert.equal(zeilen.length, 11, `${zeilen.length} Buecher-Routen gefunden, erwartet 11`);
    for (const zeile of zeilen) {
        assert.match(zeile, /requireAuth/, `ohne Anmeldung: ${zeile.trim()}`);
        assert.match(zeile, /requirePermission\('einnahmen', '(read|write|delete)'\)/,
            `ohne Modulberechtigung: ${zeile.trim()}`);
    }
    // Schreibende Routen duerfen nicht mit Leserecht auskommen.
    for (const zeile of zeilen.filter((z) => /router\.(post|put|delete)/.test(z))) {
        assert.doesNotMatch(zeile, /requirePermission\('einnahmen', 'read'\)/,
            `schreibende Route mit Leserecht: ${zeile.trim()}`);
    }
});

test('die Buecher-Kommission hat ihre eigenen zwei Blaetter', () => {
    assert.match(ROUTEN, /const BUECHER_BLAETTER = \['bestand', 'archiv'\];/,
        'BUECHER_BLAETTER fehlt');
    // Die bestehende Konstante bleibt unangetastet.
    assert.match(ROUTEN, /const BLAETTER = \['bestand', 'rueckgabe', 'archiv'\];/,
        'BLAETTER der Kunsthandwerk-Liste wurde veraendert');

    // Beide Buecher-Routen mit Blatt pruefen gegen BUECHER_BLAETTER.
    const mitBlatt = ROUTEN.match(/BUECHER_BLAETTER\.includes\(/g) || [];
    assert.equal(mitBlatt.length, 2,
        'POST /buecher-kommission und /verschieben muessen beide gegen BUECHER_BLAETTER pruefen');
});

test('das Verschieben kennt keine Kuenstler-Vererbung', () => {
    const fn = ROUTEN.slice(ROUTEN.indexOf("router.post('/buecher-kommission/:id/verschieben'"),
                            ROUTEN.indexOf("router.delete('/buecher-kommission/:id'"));
    assert.ok(fn.length > 100, 'die Verschieben-Route wurde nicht gefunden');
    assert.doesNotMatch(fn, /vererbeKuenstler|kuenstler_gruppe/,
        'die Buecher-Kommission hat keine Gruppenspalte - die Vererbung gehoert hier nicht hin');
    assert.match(fn, /FOR UPDATE/, 'die Zeile wird beim Verschieben nicht gesperrt');
    assert.match(fn, /Eintrag ist schon in diesem Blatt/,
        'das Verschieben ins eigene Blatt wird nicht abgefangen');
});

test('die Gruppen der Buecher im Besitz werden nach unten aufgefuellt', () => {
    assert.match(ROUTEN, /async function aktualisiereBuecherGruppen\(db\)/,
        'die Funktion zum Auffuellen von gruppe_zu fehlt');
    const fn = ROUTEN.slice(ROUTEN.indexOf('async function aktualisiereBuecherGruppen'),
                            ROUTEN.indexOf("router.get('/buecher-besitz'"));
    assert.match(fn, /SET gruppe_zu = g\.gruppe/);
    assert.match(fn, /ORDER BY b2\.position DESC LIMIT 1/,
        'die Gruppe wird nicht aus der naechstgelegenen Gruppenzeile oberhalb gelesen');
    assert.match(fn, /b2\.deleted_at IS NULL/,
        'eine geloeschte Gruppenzeile wuerde weiter gelten');

    // Und sie wird tatsaechlich aufgerufen: nach dem Anlegen, nach dem
    // Aendern der Gruppe und nach dem Loeschen.
    const aufrufe = ROUTEN.match(/aktualisiereBuecherGruppen\((client|pool)\)/g) || [];
    assert.equal(aufrufe.length, 3,
        'gruppe_zu muss nach Anlegen, Aendern und Loeschen neu gesetzt werden');
    assert.match(ROUTEN, /if \('gruppe' in werte\) await aktualisiereBuecherGruppen\(pool\)/,
        'nach dem Aendern der Gruppenzeile wird gruppe_zu nicht neu gesetzt');
});

test('der Verkauf erhoeht die Stueckzahl und schreibt den Vermerk in die richtige Spalte', () => {
    const kom = ROUTEN.slice(ROUTEN.indexOf("router.post('/buecher-kommission/:id/verkauf'"),
                             ROUTEN.indexOf("router.post('/buecher-kommission/:id/verschieben'"));
    assert.match(kom, /verkauf_stk = COALESCE\(verkauf_stk, 0\) \+ \$1/);
    assert.match(kom, /verkauf_stk_formel = NULL/,
        'eine stehengebliebene Formel wuerde die gezaehlte Menge wieder ueberschreiben');
    assert.match(kom, /datum_verkauf_rueckgabe = CASE/, 'der Vermerk landet nicht in Spalte Q');
    assert.match(kom, /verkauft am \$\{datum\}/, 'das Textmuster weicht von /kommission ab');

    const bes = ROUTEN.slice(ROUTEN.indexOf("router.post('/buecher-besitz/:id/verkauf'"),
                             ROUTEN.indexOf("router.delete('/buecher-besitz/:id'"));
    assert.match(bes, /verkauf_stk = COALESCE\(verkauf_stk, 0\) \+ \$1/);
    assert.match(bes, /info = CASE/, 'der Vermerk landet nicht in Spalte R (INFO)');
    assert.match(bes, /\$\{String\(menge\)\.replace\('\.', ','\)\} x \$\{datum\}/,
        'das Textmuster weicht von /besitz ab');

    // Beide verlangen eine Menge groesser 0 und nehmen nur ein Datum im
    // deutschen Format an.
    for (const [name, fn] of [['buecher-kommission', kom], ['buecher-besitz', bes]]) {
        assert.match(fn, /Menge muss größer als 0 sein/, `${name}: Mengenpruefung fehlt`);
        assert.match(fn, /\^\\d\{2\}\\\.\\d\{2\}\\\.\\d\{4\}\$/, `${name}: Datumspruefung fehlt`);
    }
});

test('die Felder-Definitionen decken die Spalten der Migration ab', () => {
    const paare = [
        ['shop_buecher_kommission', 'BUECHER_KOMMISSION_FELDER', []],
        ['shop_buecher_besitz', 'BUECHER_BESITZ_FELDER', ['gruppe_zu']]
    ];
    // Spalten, die die Route selbst setzt und die nicht von aussen kommen.
    const INTERN = ['id', 'position', 'blatt', 'excel_herkunft',
                    'created_at', 'updated_at', 'created_by', 'updated_by',
                    'deleted_at', 'deleted_by'];

    for (const [tabelle, konstante, zusaetzlichIntern] of paare) {
        const vorhanden = spalten(tabelle);
        const def = felder(konstante);

        // Kein erfundener Feldname - der wuerde erst in der Datenbank auffallen.
        const unbekannt = def.filter((f) => !vorhanden.includes(f));
        assert.deepEqual(unbekannt, [],
            `${konstante}: diese Felder gibt es in ${tabelle} nicht: ${unbekannt.join(', ')}`);

        // Und keine Eingabespalte vergessen.
        const fehlend = vorhanden.filter((s) => !def.includes(s)
            && !INTERN.includes(s) && !zusaetzlichIntern.includes(s));
        assert.deepEqual(fehlend, [],
            `${konstante}: diese Spalten lassen sich nicht bearbeiten: ${fehlend.join(', ')}`);
    }

    // gruppe_zu ist eine Rechenspalte - von aussen setzbar waere sie ein Fehler.
    assert.ok(!felder('BUECHER_BESITZ_FELDER').includes('gruppe_zu'),
        'gruppe_zu darf nicht von aussen gesetzt werden, sonst laeuft es dem Auffuellen zuwider');
});

test('die drei Basis-Spalten nehmen nur die Werte der Pruefregel an', () => {
    const vorgaben = [
        ['basisGHJ', ['GHJ', 'GH'], 'i_basis'],
        ['basisGH', ['G', 'H'], 'o_basis'],
        ['basisNQ', ['N', 'Q'], 'p_basis']
    ];
    for (const [typ, werte, feld] of vorgaben) {
        assert.match(ROUTEN, new RegExp(`case '${typ}':`), `Typ ${typ} fehlt in bereinige()`);
        assert.match(ROUTEN, new RegExp(`\\['${werte.join("', '")}'\\]\\.includes\\(v\\)`),
            `${typ} prueft nicht auf ${werte.join('/')}`);
        assert.match(ROUTEN, new RegExp(`${feld}: '${typ}'`),
            `${feld} benutzt den Typ ${typ} nicht`);
        // Dieselbe Regel steht in der Migration - beide muessen zusammenpassen.
        assert.match(MIGRATION, new RegExp(`CHECK \\(${feld} IN \\('${werte.join("', '")}'\\)\\)`),
            `${feld}: Pruefregel in Route und Migration weichen voneinander ab`);
    }

    // Die bestehenden Typen sind unveraendert geblieben.
    assert.match(ROUTEN, /case 'basisHI':[\s\S]*?\['H', 'I'\]\.includes\(v\)/);
    assert.match(ROUTEN, /case 'basisML':[\s\S]*?\['M', 'L'\]\.includes\(v\)/);
});

test('Fotos lassen sich an alle vier Listen haengen', () => {
    assert.match(ROUTEN,
        /const LISTEN = \['kommission', 'besitz', 'buecher_kommission', 'buecher_besitz'\];/,
        'ohne Eintrag in LISTEN weist der Upload die neuen Listen ab');

    // Tabellen-Zuordnung im Upload: ohne sie wird nicht geprueft, ob es
    // die Zeile ueberhaupt gibt - das Foto haengt dann ins Leere.
    const upload = ROUTEN.slice(ROUTEN.indexOf("router.post('/fotos/:liste/:eintragId'"));
    for (const [liste, tabelle] of [
        ['buecher_kommission', 'shop_buecher_kommission'],
        ['buecher_besitz', 'shop_buecher_besitz']
    ]) {
        assert.match(upload, new RegExp(`${liste}: '${tabelle}'`),
            `${liste} ist im Upload keiner Tabelle zugeordnet`);
    }

    // Eigenes Dateinamen-Praefix je Liste, sonst sind die Dateien im
    // Storage nicht mehr auseinanderzuhalten.
    const praefixe = ROUTEN.match(/kommission: 'kom', besitz: 'bes',[\s\S]{0,120}?buecher_besitz: 'bbes'/);
    assert.ok(praefixe, 'die Dateinamen-Praefixe der neuen Listen fehlen');
});

test('die Handy-Fotoliste zeigt alle vier Listen', () => {
    const fn = ROUTEN.slice(ROUTEN.indexOf("router.get('/fotoliste'"),
                            ROUTEN.indexOf('const fotoUpload = multer('));

    // Titel als Objekt, Autor als Person, Blatt bzw. Gruppe als Zusatz.
    assert.match(fn, /SELECT 'buecher_kommission' AS liste, bk\.id, bk\.titel AS objekt,\s*\n\s*bk\.autor AS person,\s*\n\s*bk\.blatt AS zusatz/);
    assert.match(fn, /SELECT 'buecher_besitz' AS liste, bb\.id, bb\.titel AS objekt,\s*\n\s*bb\.autor AS person,\s*\n\s*bb\.gruppe_zu AS zusatz/);

    // Der Filter ?liste= muss alle vier einzeln liefern koennen. Die
    // frueheren Negativ-Bedingungen (!== 'besitz') hielten nur fuer zwei.
    for (const liste of ['kommission', 'besitz', 'buecher_kommission', 'buecher_besitz']) {
        assert.match(fn, new RegExp(`if \\(!nurListe \\|\\| nurListe === '${liste}'\\)`),
            `?liste=${liste} liefert nicht genau diese Liste`);
    }
    assert.doesNotMatch(fn, /nurListe !== /,
        'eine Negativ-Bedingung liefert bei vier Listen zu viel');

    // Geloeschte Zeilen bleiben draussen.
    assert.match(fn, /FROM shop_buecher_kommission bk\s+WHERE bk\.deleted_at IS NULL/);
    assert.match(fn, /FROM shop_buecher_besitz bb\s+WHERE bb\.deleted_at IS NULL/);
});

test('die neuen Listen werden weich geloescht und die Fotos bleiben', () => {
    for (const tabelle of ['shop_buecher_kommission', 'shop_buecher_besitz']) {
        assert.match(ROUTEN,
            new RegExp(`UPDATE ${tabelle} SET deleted_at = NOW\\(\\), deleted_by = `),
            `${tabelle} wird nicht weich geloescht`);
        assert.doesNotMatch(ROUTEN, new RegExp(`DELETE FROM ${tabelle}\\b`),
            `${tabelle} wird hart geloescht`);
    }
    // Weiterhin genau eine Stelle, die Fotos loescht.
    const fotoLoeschen = ROUTEN.match(/DELETE FROM shop_fotos/g) || [];
    assert.equal(fotoLoeschen.length, 1, 'es gibt mehr als eine Stelle, die Fotos loescht');
});

test('geloeschte Zeilen tauchen in keiner Leseabfrage der neuen Listen auf', () => {
    const stellen = [
        /FROM shop_buecher_kommission bk\s+LEFT JOIN shop_fotos[^`]*WHERE bk\.deleted_at IS NULL/,
        /FROM shop_buecher_besitz bb\s+LEFT JOIN shop_fotos[^`]*WHERE bb\.deleted_at IS NULL/
    ];
    stellen.forEach((muster, i) => {
        assert.match(ROUTEN, muster, `Leseabfrage ${i + 1} filtert nicht auf deleted_at`);
    });

    // Auch Aendern, Verkauf und Verschieben gehen nur auf lebende Zeilen.
    const einzeln = ROUTEN.match(/WHERE id = \$\d+ AND deleted_at IS NULL/g) || [];
    assert.ok(einzeln.length >= 8,
        `nur ${einzeln.length} Einzelzugriffe filtern auf deleted_at - zu wenige`);
});
