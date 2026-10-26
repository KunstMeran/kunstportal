// =====================================================================
// Budget-Protokoll und Begruendung
// =====================================================================
//
// Gewuenscht am 26.10.2026:
//   "wenn man ein budget aendert sollte man das vorher sehen praktisch
//    ein logging"
//   "man soll, wenn man das budget erhoeht, auch einen grund eingeben
//    koennen"
//
// Protokolliert wird von einem Trigger auf projects (Migration
// 20261026f). Die Begruendung reist als transaktionslokale Variable
// `app.budget_grund` mit, die der Trigger liest.
//
// Daraus folgen drei Dinge, die schiefgehen koennen und die hier
// geprueft werden:
//
//  1. set_config und das UPDATE muessen auf DERSELBEN Verbindung
//     laufen, sonst sieht der Trigger die Variable nicht. Ueber einen
//     Pool ohne Transaktion waere das Zufall.
//  2. `budget_grund` ist keine Spalte von projects. Bleibt es im Body,
//     lehnt die Spaltenpruefung den ganzen Request mit 400 ab.
//  3. is_local muss true sein, sonst wirkt die Variable bis zum Ende
//     der Verbindung weiter und landet an der naechsten Aenderung.
//
// Laeuft ohne Datenbank: der Pool wird gestubbt und schreibt alle
// Statements mit.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('fs');
const path = require('path');

const WURZEL = path.join(__dirname, '..', '..');
const MIGRATION = path.join(WURZEL, 'database', 'migrations', '20261026f_budget-historie.sql');
const APP_JS = path.join(WURZEL, 'public', 'js', 'app.js');
const APP_HTML = path.join(WURZEL, 'public', 'app.html');
const ADAPTER = path.join(WURZEL, 'public', 'js', 'data-adapter.js');

const SPALTEN_VON_PROJECTS = ['id', 'name', 'description', 'location', 'start_date',
    'end_date', 'status', 'datev_id', 'budget', 'budget_pl1', 'budget_pl2',
    'budget_pl3', 'pl1', 'pl2', 'pl3', 'dropbox_link', 'hide_in_reporting',
    'created_at', 'created_by', 'updated_at', 'updated_by'];

/**
 * App mit gestubbtem Pool. Die Statements werden pro Verbindung
 * mitgeschrieben, damit sich pruefen laesst, ob set_config und UPDATE
 * dieselbe Verbindung benutzt haben.
 */
function baueApp() {
    const verbindungen = [];
    const direkt = [];

    const antworte = (sql) => {
        if (sql.includes('SELECT role FROM users')) return { rows: [{ role: 'admin' }] };
        if (sql.includes('user_permissions')) return { rows: [{}] };
        if (sql.includes('information_schema.columns')) {
            return { rows: SPALTEN_VON_PROJECTS.map((column_name) => ({ column_name })) };
        }
        return { rows: [{ id: 'p1', budget: 1000 }], rowCount: 1 };
    };

    const pool = {
        query: async (sql, values) => {
            direkt.push({ sql, values });
            return antworte(sql);
        },
        connect: async () => {
            const eigene = [];
            verbindungen.push(eigene);
            return {
                query: async (sql, values) => {
                    eigene.push({ sql, values });
                    return antworte(sql);
                },
                release: () => {}
            };
        }
    };

    const app = express();
    app.use(express.json());
    app.locals.pool = pool;
    app.use((req, res, next) => {
        req.session = { user: { id: '00000000-0000-0000-0000-000000000001' } };
        next();
    });
    app.use('/projects', require('../routes/projects.js'));

    return { app, verbindungen, direkt };
}

function starte(app) {
    return new Promise((resolve) => {
        const server = app.listen(0, () => resolve({
            url: `http://127.0.0.1:${server.address().port}`,
            stop: () => new Promise((r) => server.close(r))
        }));
    });
}

async function sendeUpdate(koerper) {
    const { app, verbindungen, direkt } = baueApp();
    const { url, stop } = await starte(app);
    try {
        const res = await fetch(`${url}/projects/p1`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(koerper)
        });
        return { status: res.status, verbindungen, direkt };
    } finally {
        await stop();
    }
}

test('die Begruendung und das UPDATE laufen auf derselben Verbindung', async () => {
    const { status, verbindungen } = await sendeUpdate({
        budget: 2000,
        budget_grund: 'Mehrkosten Transport'
    });
    assert.equal(status, 200);
    assert.equal(verbindungen.length, 1, 'es wurde keine eigene Verbindung geholt');

    const sql = verbindungen[0].map((s) => s.sql);
    const iBegin = sql.findIndex((q) => /^\s*BEGIN/i.test(q));
    const iGrund = sql.findIndex((q) => q.includes('set_config'));
    const iUpdate = sql.findIndex((q) => /UPDATE "projects"/i.test(q));
    const iCommit = sql.findIndex((q) => /^\s*COMMIT/i.test(q));

    assert.ok(iBegin !== -1, 'keine Transaktion geoeffnet');
    assert.ok(iGrund !== -1, 'set_config wurde nicht abgesetzt');
    assert.ok(iUpdate !== -1, 'kein UPDATE auf projects');
    assert.ok(iCommit !== -1, 'kein COMMIT');
    assert.ok(iBegin < iGrund && iGrund < iUpdate && iUpdate < iCommit,
        `falsche Reihenfolge: ${sql.join(' | ')}`);
});

test('die Variable ist transaktionslokal', async () => {
    // Ohne is_local = true wuerde die Begruendung an der naechsten
    // Aenderung auf derselben Verbindung wieder auftauchen.
    const { verbindungen } = await sendeUpdate({ budget: 2000, budget_grund: 'Grund' });
    const eintrag = verbindungen[0].find((s) => s.sql.includes('set_config'));
    assert.ok(eintrag, 'set_config nicht gefunden');
    assert.match(eintrag.sql, /set_config\('app\.budget_grund',\s*\$1,\s*true\)/,
        'is_local ist nicht true: ' + eintrag.sql);
    assert.deepEqual(eintrag.values, ['Grund'],
        'die Begruendung wird nicht als Parameter uebergeben');
});

test('budget_grund landet nicht in der Spaltenliste', async () => {
    const { status, verbindungen } = await sendeUpdate({
        budget: 2000,
        budget_grund: 'Mehrkosten'
    });
    assert.equal(status, 200, 'die Spaltenpruefung hat den Request abgelehnt');

    const update = verbindungen[0].find((s) => /UPDATE "projects"/i.test(s.sql));
    assert.ok(update, 'kein UPDATE gefunden');
    assert.ok(!update.sql.includes('budget_grund'),
        'budget_grund steht im UPDATE: ' + update.sql);
    assert.ok(update.sql.includes('"budget"'), 'das Budget wird nicht gesetzt');
});

test('ohne Begruendung wird keine Variable gesetzt, die Aenderung aber protokolliert', async () => {
    // Eine fehlende Begruendung darf keine Aenderung verhindern - sonst
    // scheitert der naechste Import.
    const { status, verbindungen } = await sendeUpdate({ budget: 2000 });
    assert.equal(status, 200);
    const sql = verbindungen[0].map((s) => s.sql).join('\n');
    assert.ok(!sql.includes('set_config'), 'set_config ohne Begruendung abgesetzt');
    assert.ok(/UPDATE "projects"/i.test(sql), 'das UPDATE fehlt');
});

test('eine leere Begruendung setzt keine Variable', async () => {
    const { status, verbindungen } = await sendeUpdate({ budget: 2000, budget_grund: '   ' });
    assert.equal(status, 200);
    const sql = verbindungen[0].map((s) => s.sql).join('\n');
    assert.ok(!sql.includes('set_config'),
        'eine leere Begruendung wuerde als Grund protokolliert');
});

test('ein Request ohne aenderbare Felder ergibt 400, nicht 500', async () => {
    const { status } = await sendeUpdate({ budget_grund: 'nur ein Grund' });
    assert.equal(status, 400);
});

test('die Historie-Route liegt vor dem CRUD-Router', async () => {
    // Der CRUD-Router hat ein GET /:id. Liegt die Historie dahinter,
    // wird "budget-historie" als Projekt-ID gelesen.
    const { app } = baueApp();
    const { url, stop } = await starte(app);
    try {
        const res = await fetch(`${url}/projects/p1/budget-historie`);
        assert.equal(res.status, 200);
        const daten = await res.json();
        assert.ok(Array.isArray(daten), 'die Route liefert keine Liste');
    } finally {
        await stop();
    }
});

test('die Historie-Route liest aus project_budget_changes', async () => {
    const { app, direkt } = baueApp();
    const { url, stop } = await starte(app);
    try {
        await fetch(`${url}/projects/p1/budget-historie`);
    } finally {
        await stop();
    }
    const sql = direkt.map((s) => s.sql).join('\n');
    assert.ok(sql.includes('project_budget_changes'), 'falsche Tabelle');
    assert.ok(sql.includes('LEFT JOIN users'),
        'ohne JOIN auf users steht im Protokoll nur eine UUID');
});

// ---------------------------------------------------------------------
// Migration
// ---------------------------------------------------------------------
test('der Trigger erfasst alle vier Budget-Spalten', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    for (const spalte of ['budget', 'budget_pl1', 'budget_pl2', 'budget_pl3']) {
        assert.ok(sql.includes(`OLD.${spalte}`) && sql.includes(`NEW.${spalte}`),
            `${spalte} wird nicht protokolliert`);
    }
});

test('NULL und 0 gelten nicht als Aenderung', () => {
    // Sonst steht nach jedem Speichern eine Aenderung von "nichts" auf
    // "nichts" im Protokoll.
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    assert.ok(/coalesce\(alt_wert, 0\) <> coalesce\(neu_wert, 0\)/i.test(sql),
        'der Vergleich behandelt NULL nicht wie 0');
});

test('der Trigger laeuft AFTER UPDATE auf projects', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    assert.ok(/AFTER UPDATE ON projects/i.test(sql));
    assert.ok(/FOR EACH ROW/i.test(sql));
    assert.ok(/DROP TRIGGER IF EXISTS/i.test(sql),
        'ohne DROP IF EXISTS bricht ein zweiter Lauf ab');
});

test('das Protokoll verschwindet mit dem Projekt', () => {
    // ON DELETE CASCADE: ein geloeschtes Projekt soll keine
    // verwaisten Protokollzeilen hinterlassen.
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    assert.ok(/REFERENCES projects\(id\) ON DELETE CASCADE/i.test(sql));
});

// ---------------------------------------------------------------------
// Oberflaeche
// ---------------------------------------------------------------------
test('das Formular hat ein Grund-Feld und zeigt die Aenderung', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    assert.ok(html.includes('id="project-budget-grund"'), 'Grund-Feld fehlt');
    assert.ok(html.includes('id="budget-aenderung-info"'),
        'der Hinweis mit dem bisherigen Wert fehlt');
});

test('eine Erhoehung ohne Grund wird abgelehnt, eine Kuerzung nicht', () => {
    const appJs = fs.readFileSync(APP_JS, 'utf8');
    const save = appJs.slice(appJs.indexOf('saveProject: async function(event)'),
        appJs.indexOf('deleteProject: function'));

    assert.ok(save.includes('this.budgetVorher'),
        'saveProject vergleicht nicht mit dem vorigen Budget');
    assert.ok(/erhoehung\s*&&\s*!grund/.test(save),
        'die Pflicht haengt nicht an der Erhoehung');
    assert.ok(save.includes('budgetGrund'),
        'die Begruendung wird nicht mitgeschickt');
});

test('der Adapter schickt budget_grund mit', () => {
    const adapter = fs.readFileSync(ADAPTER, 'utf8');
    assert.ok(adapter.includes('supabaseUpdates.budget_grund = updates.budgetGrund'),
        'der Adapter laesst die Begruendung fallen');
});

test('das Protokoll wird in der Projektseite angezeigt', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const appJs = fs.readFileSync(APP_JS, 'utf8');
    assert.ok(html.includes('id="fp-budget-log-table"'), 'Tabelle fehlt');
    assert.ok(appJs.includes('this.ladeBudgetProtokoll(projectId)'),
        'das Protokoll wird beim Oeffnen des Projekts nicht geladen');
    const block = appJs.slice(appJs.indexOf('ladeBudgetProtokoll: async function'));
    assert.ok(block.slice(0, 4000).includes('ohne Angabe'),
        'eine Aenderung ohne Grund wird nicht als solche gekennzeichnet');
});

test('das Protokoll hat ueberall gleich viele Spalten', () => {
    const html = fs.readFileSync(APP_HTML, 'utf8');
    const appJs = fs.readFileSync(APP_JS, 'utf8');

    const start = html.lastIndexOf('<table', html.indexOf('id="fp-budget-log-table"'));
    const tabelle = html.slice(start, html.indexOf('id="fp-budget-log-table"'));
    const kopf = [...tabelle.matchAll(/<th[\s>]/g)].length;
    assert.ok(kopf > 0, 'kein Tabellenkopf gefunden');

    const renderer = appJs.slice(appJs.indexOf('ladeBudgetProtokoll: async function'));
    const vorlage = renderer.slice(renderer.indexOf('zeile.innerHTML = `'),
        renderer.indexOf('tbody.appendChild(zeile)'));
    const zellen = [...vorlage.matchAll(/<td[\s>]/g)].length;
    assert.equal(zellen, kopf, `Datenzeile hat ${zellen} Zellen, der Kopf ${kopf} Spalten`);

    // Auch die Leer- und Fehlerzeilen
    for (const treffer of renderer.slice(0, 4000).matchAll(/colspan="(\d+)"/g)) {
        assert.equal(Number(treffer[1]), kopf,
            `Hinweiszeile hat colspan=${treffer[1]}, der Kopf ${kopf} Spalten`);
    }
});
