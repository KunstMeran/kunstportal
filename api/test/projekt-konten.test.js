// =====================================================================
// Interne Projekte ziehen ihre Buchungen ueber Bilanzkonten
// =====================================================================
//
// Gewuenscht am 27.10.2026: "wenn es als internes projekt
// gekennzeichnet wird brauchen wir keine verantwortlichen und auch
// keinen datev-id aber hier sollte man die bilanzkonten irgendwo
// auswaehlen dann werden alle bewegungen anhand vom bilanzkonto hier
// synchronisiert und auch im anbetracht des zeitraums".
//
// Eine Ausstellung hat in DATEV eine Kostenstelle, und die Zuordnung
// einer Buchung laeuft darueber: datev_bookings.projekt_id (text)
// enthaelt diese Kostenstelle. Ein internes Projekt hat keine; was es
// ausmacht, sind seine Konten.
//
// Dabei aufgefallen und mitbehoben: getProjectCosts suchte nur ueber
// datev_id und brach ohne sie ab. Ein Projekt ohne Kostenstelle liess
// sich in der Rechnungsliste zuordnen - das Dropdown schreibt dann die
// UUID -, aber seine Kosten waren nirgends zu sehen.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const WURZEL = path.join(__dirname, '..', '..');
const APP_JS = path.join(WURZEL, 'public', 'js', 'app.js');
const ADAPTER_JS = path.join(WURZEL, 'public', 'js', 'data-adapter.js');
const APP_HTML = path.join(WURZEL, 'public', 'app.html');
const ROUTE_JS = path.join(__dirname, '..', 'routes', 'projects.js');
const MIGRATION = path.join(WURZEL, 'database', 'migrations',
    '20261027b_projekt-konten.sql');

function baueSandbox(elemente = {}) {
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [],
            getElementById: (id) => elemente[id] || null,
            createElement: () => {
                const el = { style: {}, dataset: {}, _html: '' };
                Object.defineProperty(el, 'innerHTML', {
                    get() {
                        if (this._text === undefined) return this._html;
                        return String(this._text).replace(/&/g, '&amp;')
                            .replace(/</g, '&lt;').replace(/>/g, '&gt;');
                    },
                    set(w) { this._html = String(w); }
                });
                Object.defineProperty(el, 'textContent', { set(w) { this._text = String(w); } });
                return el;
            }
        },
        window: { addEventListener() {}, removeEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { language: 'de' }
    };
    sandbox.globalThis = sandbox;
    return sandbox;
}

function ladeApp(elemente = {}) {
    const meldungen = [];
    const sandbox = baueSandbox(elemente);
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;',
        sandbox, { filename: 'app.js' });
    const App = sandbox.__App;
    App.showToast = (art, titel, text) => meldungen.push({ art, titel, text });
    sandbox.DataManager = { clearCache: async () => {} };
    return { App, sandbox, meldungen };
}

function ladeAdapter() {
    const sandbox = baueSandbox();
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(ADAPTER_JS, 'utf8') + '\n;globalThis.__A = SupabaseDataAdapter;',
        sandbox, { filename: 'data-adapter.js' });
    return { Adapter: sandbox.__A, sandbox };
}

/** Felder des Projektformulars. */
function baueFormular(art = 'intern', id = 'p1') {
    const anzeige = () => ({ style: {}, innerHTML: '', value: '' });
    return {
        'project-art': { value: art },
        'project-form-id': { value: id },
        'project-konten-block': anzeige(),
        'project-verantwortlichkeiten': anzeige(),
        'project-datev-gruppe': anzeige(),
        'project-konten-zuordnen': anzeige(),
        'project-konten-liste': anzeige(),
        'project-konto-eingabe': { value: '' },
        'project-konten-vorschlaege': anzeige()
    };
}

// ---------------------------------------------------------------------
// Formular
// ---------------------------------------------------------------------

test('ein internes Projekt zeigt Konten statt DATEV-ID und Verantwortliche', () => {
    const felder = baueFormular('intern');
    const { App } = ladeApp(felder);

    App.projektArtGewechselt();

    assert.equal(felder['project-konten-block'].style.display, '');
    assert.equal(felder['project-verantwortlichkeiten'].style.display, 'none');
    assert.equal(felder['project-datev-gruppe'].style.display, 'none');
});

test('eine Ausstellung zeigt DATEV-ID und Verantwortliche, keine Konten', () => {
    const felder = baueFormular('ausstellung');
    const { App } = ladeApp(felder);

    App.projektArtGewechselt();

    assert.equal(felder['project-konten-block'].style.display, 'none');
    assert.equal(felder['project-verantwortlichkeiten'].style.display, '');
    assert.equal(felder['project-datev-gruppe'].style.display, '');
});

test('der Knopf zum Zuordnen erscheint erst bei einem gespeicherten Projekt', () => {
    // Vorher gibt es keine Id, auf die er zeigen koennte.
    const neu = baueFormular('intern', '');
    const { App: AppNeu } = ladeApp(neu);
    AppNeu.projektArtGewechselt();
    assert.equal(neu['project-konten-zuordnen'].style.display, 'none');

    const gespeichert = baueFormular('intern', 'p1');
    const { App } = ladeApp(gespeichert);
    App.projektArtGewechselt();
    assert.equal(gespeichert['project-konten-zuordnen'].style.display, '');
});

test('Konten hinzufuegen, sortieren, entfernen', () => {
    const felder = baueFormular('intern');
    const { App } = ladeApp(felder);
    App.projektKonten = [];

    felder['project-konto-eingabe'].value = '2212';
    App.projektKontoHinzufuegen();
    felder['project-konto-eingabe'].value = '2211';
    App.projektKontoHinzufuegen();

    // Seit 27.10.2026 ist ein Eintrag ein Objekt: entweder ein Muster
    // oder ein Bereich von-bis (Migration 20261027d). Siehe
    // api/test/projekt-konten-bereich.test.js.
    assert.equal(App.projektKonten.map(k => App.kontenEintragText(k)).join(','), '2211,2212');
    assert.equal(felder['project-konto-eingabe'].value, '', 'das Feld muss leer sein fuer das naechste Konto');

    App.projektKontoEntfernen(0);
    assert.equal(App.projektKonten.map(k => App.kontenEintragText(k)).join(','), '2212');
});

test('dasselbe Konto kommt nicht zweimal in die Liste', () => {
    const felder = baueFormular('intern');
    const { App, meldungen } = ladeApp(felder);
    App.projektKonten = ['2212'];

    felder['project-konto-eingabe'].value = '2212';
    App.projektKontoHinzufuegen();

    assert.equal(App.projektKonten.length, 1);
    assert.equal(meldungen[0].art, 'warning');
});

test('das Muster "%" allein wird abgelehnt', () => {
    // Es wuerde jede Buchung treffen - das ist keine Zuordnung mehr.
    const felder = baueFormular('intern');
    const { App, meldungen } = ladeApp(felder);
    App.projektKonten = [];

    felder['project-konto-eingabe'].value = '%';
    App.projektKontoHinzufuegen();

    assert.equal(App.projektKonten.length, 0);
    assert.equal(meldungen[0].art, 'error');
});

test('ohne Konten sagt die Liste, dass nichts zugeordnet wird', () => {
    const felder = baueFormular('intern');
    const { App } = ladeApp(felder);
    App.projektKonten = [];
    App.renderProjektKonten();
    assert.match(felder['project-konten-liste'].innerHTML, /keine Konten/i);
});

test('das Formular hat Ankreuzliste, Musterfeld und Zuordnen-Knopf', () => {
    // Bis 27.10.2026 war hier ein Freitextfeld mit einer <datalist>.
    // Die blieb immer leer, weil die Route dahinter mit 500 antwortete
    // (ORDER BY auf eine Spalte, die es nicht gibt). Dann ein
    // Auswahlfeld plus Hinzufuegen-Knopf - zwei Schritte pro Konto.
    // Seit dem Abend des 27.10. kreuzt man an ("warum geht nicht ein
    // auswaehlen ... mit flag"); das Freitextfeld daneben ist nur noch
    // fuer Muster wie "22%". Siehe projekt-konten-auswahl.test.js.
    const html = fs.readFileSync(APP_HTML, 'utf8');
    assert.match(html, /id="project-konten-block"/);
    assert.match(html, /id="project-konten-auswahl"/);
    assert.match(html, /id="project-konto-eingabe"[^>]*placeholder="Muster/);
    assert.match(html, /App\.projektKontenZuordnen\(\)/);
    assert.match(html, /onchange="App\.projektArtGewechselt\(\)"/);
});

// ---------------------------------------------------------------------
// Zuordnen
// ---------------------------------------------------------------------

test('vor dem Zuordnen wird die Auswahl gespeichert', async () => {
    // Sonst ordnet die API nach dem alten Stand zu.
    const felder = baueFormular('intern', 'p1');
    const { App, sandbox, meldungen } = ladeApp(felder);
    App.projektKonten = ['22%'];
    const reihenfolge = [];
    sandbox.ApiClient = {
        setProjektKonten: async (id, konten) => {
            reihenfolge.push(`speichern:${id}:${konten.join(',')}`);
        },
        projektKontenZuordnen: async (id) => {
            reihenfolge.push(`zuordnen:${id}`);
            return { zugeordnet: 7, schonZugeordnet: 0 };
        }
    };

    await App.projektKontenZuordnen();

    assert.equal(JSON.stringify(reihenfolge), '["speichern:p1:22%","zuordnen:p1"]');
    const erfolg = meldungen.find((m) => m.art === 'success');
    assert.match(erfolg.text, /7 Buchungen/);
});

test('bereits zugeordnete Buchungen werden erwaehnt, nicht verschwiegen', async () => {
    const felder = baueFormular('intern', 'p1');
    const { App, sandbox, meldungen } = ladeApp(felder);
    App.projektKonten = ['22%'];
    sandbox.ApiClient = {
        setProjektKonten: async () => {},
        projektKontenZuordnen: async () => ({ zugeordnet: 3, schonZugeordnet: 2 })
    };

    await App.projektKontenZuordnen();

    const erfolg = meldungen.find((m) => m.art === 'success');
    assert.match(erfolg.text, /2 Buchungen gehören schon/);
});

test('ohne hinterlegte Konten kommt ein Hinweis statt einer Erfolgsmeldung', async () => {
    const felder = baueFormular('intern', 'p1');
    const { App, sandbox, meldungen } = ladeApp(felder);
    App.projektKonten = [];
    sandbox.ApiClient = {
        setProjektKonten: async () => {},
        projektKontenZuordnen: async () => ({ zugeordnet: 0, hinweis: 'Für dieses Projekt sind keine Konten hinterlegt.' })
    };

    await App.projektKontenZuordnen();
    assert.equal(meldungen[0].art, 'warning');
});

test('nach dem Import werden alle internen Projekte zugeordnet', async () => {
    const { App, sandbox } = ladeApp();
    const gefragt = [];
    sandbox.SupabaseDataAdapter = {
        getProjects: async () => [
            { id: 'p1', name: 'Ausstellung', istAusstellung: true },
            { id: 'p2', name: 'Verwaltung', istAusstellung: false },
            { id: 'p3', name: 'Strukturkosten', istAusstellung: false }
        ]
    };
    sandbox.ApiClient = {
        projektKontenZuordnen: async (id) => {
            gefragt.push(id);
            return { zugeordnet: id === 'p2' ? 5 : 0 };
        }
    };

    const ergebnis = await App.interneProjekteZuordnen();

    assert.equal(JSON.stringify(gefragt), '["p2","p3"]', 'nur interne Projekte');
    assert.equal(ergebnis.zugeordnet, 5);
    assert.equal(ergebnis.projekte, 1);
});

test('ein Fehler bei einem Projekt stoppt die anderen nicht', async () => {
    // Der Import ist an dieser Stelle schon durch; ein Fehler bei der
    // Zuordnung darf ihn nicht als gescheitert aussehen lassen.
    const { App, sandbox } = ladeApp();
    sandbox.SupabaseDataAdapter = {
        getProjects: async () => [
            { id: 'p2', name: 'Verwaltung', istAusstellung: false },
            { id: 'p3', name: 'Strukturkosten', istAusstellung: false }
        ]
    };
    sandbox.ApiClient = {
        projektKontenZuordnen: async (id) => {
            if (id === 'p2') throw new Error('permission denied');
            return { zugeordnet: 4 };
        }
    };

    const ergebnis = await App.interneProjekteZuordnen();
    assert.equal(ergebnis.zugeordnet, 4);
});

// ---------------------------------------------------------------------
// Kosten eines Projekts ohne Kostenstelle
// ---------------------------------------------------------------------

test('ohne DATEV-ID wird ueber die Projekt-UUID gesucht', async () => {
    // Das Dropdown in der Rechnungsliste schreibt genau das:
    // project.datevId || project.id
    const { Adapter, sandbox } = ladeAdapter();
    let filter = null;
    sandbox.ApiClient = {
        getProjectById: async () => ({ id: 'uuid-7', name: 'Verwaltung', datev_id: null }),
        getDatevBookings: async (f) => { filter = f; return []; },
        getKontenplan: async () => []
    };

    await Adapter.getProjectCosts('uuid-7', '2026-01-01', '2026-12-31');

    assert.equal(filter.projekt_id, 'uuid-7',
        'vorher brach die Funktion hier ab und die Kosten waren nie zu sehen');
});

test('mit DATEV-ID bleibt es bei der Kostenstelle', async () => {
    const { Adapter, sandbox } = ladeAdapter();
    let filter = null;
    sandbox.ApiClient = {
        getProjectById: async () => ({ id: 'uuid-7', name: 'Ausstellung', datev_id: '2601' }),
        getDatevBookings: async (f) => { filter = f; return []; },
        getKontenplan: async () => []
    };

    await Adapter.getProjectCosts('uuid-7', '2026-01-01', '2026-12-31');
    assert.equal(filter.projekt_id, '2601');
});

// ---------------------------------------------------------------------
// Route und Migration
// ---------------------------------------------------------------------

test('die Zuordnung laeuft in SQL, nicht in einer Schleife ueber die API', () => {
    // Es geht um tausende Zeilen; eine Schleife koennte mitten drin
    // abbrechen und die Haelfte zugeordnet hinterlassen.
    const quelle = fs.readFileSync(ROUTE_JS, 'utf8');
    assert.match(quelle, /UPDATE datev_bookings b/);
    assert.match(quelle, /COALESCE\(p\.datev_id, p\.id::text\)/);
});

test('die Zuordnung ueberschreibt keine bestehende Zuordnung', () => {
    const quelle = fs.readFileSync(ROUTE_JS, 'utf8');
    const stelle = quelle.indexOf('UPDATE datev_bookings b');
    const befehl = quelle.slice(stelle, stelle + 900);
    assert.match(befehl, /COALESCE\(b\.projekt_id, ''\) = ''/,
        'nur Buchungen ohne Zuordnung duerfen gesetzt werden');
});

test('die Zuordnung beachtet den Zeitraum des Projekts', () => {
    const quelle = fs.readFileSync(ROUTE_JS, 'utf8');
    const stelle = quelle.indexOf('UPDATE datev_bookings b');
    const befehl = quelle.slice(stelle, stelle + 900);
    assert.match(befehl, /b\.datum >= p\.start_date/);
    assert.match(befehl, /b\.datum <= p\.end_date/);
});

test('die Migration legt die Tabelle mit Rechten an', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    assert.match(sql, /CREATE TABLE IF NOT EXISTS project_konten/);
    assert.match(sql, /UNIQUE \(project_id, konto_pattern\)/);
    // Neue Tabellen brauchen ausdrueckliche GRANTs - siehe
    // scripts/server/README-migrationen.md
    assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON project_konten/);
    assert.match(sql, /GRANT USAGE, SELECT ON SEQUENCE project_konten_id_seq/);
});
