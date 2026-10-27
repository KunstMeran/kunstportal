// =====================================================================
// Einnahmen einem Projekt zuordnen
// =====================================================================
//
// Gewuenscht am 26.10.2026: "bei der einnahmenplanung sollte man ein
// projekt verlinken dann sieht man das im projekt".
//
// funding_sources hatte keinen Bezug zu einem Projekt. Neu:
// funding_sources.project_id, ein Dropdown im Einnahme-Formular, eine
// Spalte in der Einnahmenliste und eine Karte in der Projekt-
// Detailseite.
//
// Beim Umbau der Schreibroute sind zwei alte Fehler mitgegangen, die
// hier ebenfalls festgehalten werden:
//
//   - Das Frontend sendet `year`, die Route las `fiscal_year`. Der Wert
//     aus dem Formular landete nirgends.
//   - PUT setzte alle neun Spalten auf den Wert aus dem Body. Ein
//     Aufrufer, der nur den Status aendern wollte, loeschte damit Code,
//     Name, Betrag und Notizen.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const WURZEL = path.join(__dirname, '..', '..');
const ROUTE = path.join(__dirname, '..', 'routes', 'funding-sources.js');
const APP_JS = path.join(WURZEL, 'public', 'js', 'app.js');
const APP_HTML = path.join(WURZEL, 'public', 'app.html');
const ADAPTER = path.join(WURZEL, 'public', 'js', 'data-adapter.js');
const MIGRATION = path.join(WURZEL, 'database', 'migrations',
    '20261026e_einnahme-projekt-verknuepfen.sql');

// ---------------------------------------------------------------------
// Die Feld-Logik der Route direkt pruefen
// ---------------------------------------------------------------------
// fsFelderAusBody ist nicht exportiert (die Datei ist ein Router).
// Statt die Funktion nachzubauen, wird sie aus der Quelle geladen und
// in einem eigenen Kontext ausgefuehrt - so testet der Test den
// echten Code und nicht eine Kopie davon.
function ladeFelderFunktion() {
    const quelle = fs.readFileSync(ROUTE, 'utf8');
    const start = quelle.indexOf('const FS_FELDER');
    const ende = quelle.indexOf('// POST create funding source');
    assert.ok(start !== -1 && ende > start,
        'FS_FELDER / fsFelderAusBody nicht gefunden - Test anpassen');
    // eslint-disable-next-line no-new-func
    return new Function(`${quelle.slice(start, ende)} return fsFelderAusBody;`)();
}

test('project_id wird uebernommen', () => {
    const felder = ladeFelderFunktion();
    const daten = felder({ project_id: 'abc-123', name: 'Foerderung' });
    assert.equal(daten.project_id, 'abc-123');
});

test('ein leeres Dropdown bedeutet "kein Projekt", nicht ""', () => {
    // '' wuerde als uuid einen Datenbankfehler ausloesen.
    const felder = ladeFelderFunktion();
    assert.equal(felder({ project_id: '' }).project_id, null);
});

test('year und fiscal_year werden beide gesetzt', () => {
    const felder = ladeFelderFunktion();

    // So sendet das Frontend
    const ausYear = felder({ year: 2026 });
    assert.equal(ausYear.year, 2026);
    assert.equal(ausYear.fiscal_year, 2026);

    // Und falls jemand fiscal_year sendet
    const ausFiscal = felder({ fiscal_year: '2025' });
    assert.equal(ausFiscal.year, 2025);
    assert.equal(ausFiscal.fiscal_year, 2025);
});

test('ein unsinniges Jahr wird nicht geschrieben', () => {
    const felder = ladeFelderFunktion();
    const daten = felder({ year: 'voriges Jahr' });
    assert.equal(daten.year, undefined);
    assert.equal(daten.fiscal_year, undefined);
});

test('nicht mitgesendete Felder bleiben weg - Teil-Update', () => {
    // Das ist der Kern des alten PUT-Fehlers.
    const felder = ladeFelderFunktion();
    const daten = felder({ status: 'zugesagt' });
    assert.deepEqual(Object.keys(daten), ['status'],
        'ein Teil-Update wuerde andere Spalten mit undefined ueberschreiben: ' +
        Object.keys(daten).join(', '));
});

test('nur bekannte Felder kommen durch', () => {
    // Die Spaltennamen werden ins SQL interpoliert. Sie duerfen
    // ausschliesslich aus der Whitelist stammen.
    const felder = ladeFelderFunktion();
    const daten = felder({
        name: 'ok',
        id: 'fremd',
        created_by: 'fremd',
        'amount = 0, name': 'injektion'
    });
    assert.deepEqual(Object.keys(daten), ['name'],
        'unerwartetes Feld durchgelassen: ' + Object.keys(daten).join(', '));
});

// ---------------------------------------------------------------------
// Route, Migration, Oberflaeche
// ---------------------------------------------------------------------
test('die Route kann nach Projekt filtern', () => {
    const quelle = fs.readFileSync(ROUTE, 'utf8');
    const getRoute = quelle.slice(0, quelle.indexOf("router.get('/raten'"));
    assert.ok(getRoute.includes('project_id'),
        'GET /funding-sources kann nicht nach project_id filtern');
});

test('die Schreibrouten setzen Identifier nicht roh ein', () => {
    const quelle = fs.readFileSync(ROUTE, 'utf8');
    assert.ok(quelle.includes("require('../middleware/spalten')"),
        'quoteIdent wird nicht verwendet');
    assert.ok(quelle.includes('spalten.map(quoteIdent)'),
        'INSERT setzt Spaltennamen roh ein');
    assert.ok(/quoteIdent\(spalte\)/.test(quelle),
        'UPDATE setzt Spaltennamen roh ein');
});

test('Fremdschluessel-Fehler wird als 400 beantwortet, nicht als 500', () => {
    // Ein Projekt, das es nicht gibt, ist ein Eingabefehler.
    const quelle = fs.readFileSync(ROUTE, 'utf8');
    assert.ok(/23503/.test(quelle), 'Fremdschluessel-Fehler wird nicht behandelt');
    assert.ok(/23505/.test(quelle), 'Unique-Fehler wird nicht mehr behandelt');
});

test('die Migration legt Spalte, Fremdschluessel und Index an', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    assert.ok(/ADD COLUMN IF NOT EXISTS project_id/i.test(sql));
    assert.ok(/REFERENCES projects\(id\) ON DELETE SET NULL/i.test(sql),
        'ohne ON DELETE SET NULL blockiert eine Einnahme das Loeschen des Projekts');
    assert.ok(/CREATE INDEX IF NOT EXISTS/i.test(sql));
    assert.ok(/pg_constraint/.test(sql),
        'der Fremdschluessel wird nicht auf Vorhandensein geprueft - zweiter Lauf bricht ab');
});

test('das Formular hat ein Projekt-Feld und es wird gespeichert', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const appJs = fs.readFileSync(APP_JS, 'utf8');

    assert.ok(html.includes('id="einnahme-projekt"'), 'Dropdown fehlt im Formular');

    const save = appJs.slice(appJs.indexOf('async saveEinnahme(event)'),
        appJs.indexOf('deleteEinnahme:'));
    assert.ok(save.includes("getElementById('einnahme-projekt')"),
        'saveEinnahme liest das Projekt-Feld nicht');
    assert.ok(save.includes('projectId'),
        'saveEinnahme schickt die Zuordnung nicht mit');
});

test('beim Bearbeiten wird die bestehende Zuordnung vorbelegt', () => {
    const appJs = fs.readFileSync(APP_JS, 'utf8');

    // Nicht auf die genaue Signatur schneiden: editEinnahme hat seit
    // a8c4644 ein zweites Argument. indexOf lieferte dann -1, slice(-1)
    // schnitt das Dateiende aus, und der Test schlug fehl, obwohl der
    // Aufruf drinstand.
    const von = appJs.indexOf('editEinnahme: async function(');
    const bis = appJs.indexOf('async saveEinnahme(event)');
    assert.ok(von !== -1, 'editEinnahme nicht gefunden');
    assert.ok(bis > von, 'saveEinnahme steht nicht hinter editEinnahme');

    const edit = appJs.slice(von, bis);
    assert.ok(edit.includes('befuelleEinnahmeProjektDropdown'),
        'editEinnahme belegt das Projekt-Feld nicht vor - die Zuordnung waere beim Speichern weg');
});

test('ein nicht mehr vorhandenes Projekt wird nicht stillschweigend geloescht', () => {
    // select.value = <unbekannt> ergibt still "" - beim naechsten
    // Speichern waere die Zuordnung weg.
    const appJs = fs.readFileSync(APP_JS, 'utf8');
    const block = appJs.slice(appJs.indexOf('befuelleEinnahmeProjektDropdown: async function'));
    assert.ok(block.slice(0, 3000).includes('Projekt nicht gefunden'),
        'unbekannte Projekt-ID wird nicht als Option nachgetragen');
});

test('die Projektseite zeigt die zugeordneten Einnahmen', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const appJs = fs.readFileSync(APP_JS, 'utf8');
    const adapter = fs.readFileSync(ADAPTER, 'utf8');

    assert.ok(html.includes('id="fp-einnahmen-table"'), 'Tabelle fehlt in der Projektseite');
    assert.ok(appJs.includes('ladeProjektEinnahmen'), 'Renderer fehlt');
    // Auf den Aufruf pruefen, nicht auf eine exakte Zeichenkette: der
    // Renderer hat seit "Einnahmen zaehlen nicht mehr als IST-Kosten"
    // (8e8dc06) ein zweites Argument, und der Test schlug seither fehl,
    // obwohl der Aufruf da war.
    assert.match(appJs, /this\.ladeProjektEinnahmen\(\s*projectId\b/,
        'ladeProjektEinnahmen wird beim Oeffnen des Projekts nicht aufgerufen');
    assert.ok(adapter.includes('getFundingSourcesForProject'),
        'der Adapter kann die Einnahmen eines Projekts nicht holen');
});

test('abgelehnte Einnahmen zaehlen nicht in die Summe', () => {
    const appJs = fs.readFileSync(APP_JS, 'utf8');
    const block = appJs.slice(appJs.indexOf('ladeProjektEinnahmen: async function'));
    assert.ok(block.slice(0, 4000).includes("e.status !== 'abgelehnt'"),
        'abgelehnte Einnahmen werden mitgerechnet');
});

test('die Einnahmen-Tabelle hat ueberall gleich viele Spalten', () => {
    // Die neue Projekt-Spalte muss in Kopf, Zeile und Fussnote stehen -
    // sonst verschiebt sich die ganze Tabelle.
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const appJs = fs.readFileSync(APP_JS, 'utf8');

    const start = html.indexOf('<table id="einnahmen-table">');
    assert.notEqual(start, -1);
    const tabelle = html.slice(start, html.indexOf('</table>', start));

    const kopf = [...tabelle.matchAll(/<th[\s>]/g)].length;
    assert.ok(kopf > 0, 'kein Tabellenkopf gefunden');

    // Fussnote: colspan zaehlt mit seinem Wert
    const tfoot = tabelle.slice(tabelle.indexOf('<tfoot>'));
    const fussSumme = [...tfoot.matchAll(/<td([^>]*)>/g)].reduce((summe, zelle) => {
        const treffer = /colspan="(\d+)"/.exec(zelle[1]);
        return summe + (treffer ? Number(treffer[1]) : 1);
    }, 0);
    assert.equal(fussSumme, kopf, `Fussnote belegt ${fussSumme} von ${kopf} Spalten`);

    // Datenzeile
    const renderStart = appJs.indexOf('renderEinnahmenTable: function');
    const vorlage = appJs.slice(appJs.indexOf('tr.innerHTML = `', renderStart),
        appJs.indexOf('tbody.appendChild(tr)', renderStart));
    const zellen = [...vorlage.matchAll(/<td([^>]*)>/g)].reduce((summe, zelle) => {
        const treffer = /colspan="(\d+)"/.exec(zelle[1]);
        return summe + (treffer ? Number(treffer[1]) : 1);
    }, 0);
    assert.equal(zellen, kopf, `Datenzeile belegt ${zellen} von ${kopf} Spalten`);
});
