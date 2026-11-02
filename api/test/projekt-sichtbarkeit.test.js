// =====================================================================
// Sichtbarkeit von Projekten je Workspace
// =====================================================================
//
// Pro Projekt einstellbar, welche Workspaces es sehen
// (database/migrations/20261102c_projekt-sichtbarkeit.sql):
//
//   projects.sichtbarkeit        'alle' | 'workspaces' | 'admin'
//   projects.sichtbar_workspaces uuid[] - nur bei 'workspaces' ausgewertet
//
// Was dieser Test festhaelt:
//
//   1. Die Migration legt beide Spalten mit genau diesen drei Werten an,
//      zieht die internen Projekte (ist_ausstellung IS NOT TRUE) auf
//      'admin' nach und bleibt wiederholbar.
//   2. Die Hilfsfunktion projektSichtbarkeit() gibt es, sie laesst
//      Admins ohne Einschraenkung durch und formuliert fuer alle anderen
//      die Bedingung "alle ODER passender Workspace".
//   3. Die Projektrouten verwenden sie - Liste, Einzelprojekt, UPDATE,
//      DELETE und die Unterrouten unter /:id.
//   4. Ein nicht sichtbares Projekt antwortet mit 404 und nicht mit 403:
//      ein 403 wuerde bestaetigen, dass es das Projekt gibt.
//   5. sichtbarkeit und sichtbar_workspaces darf nur ein Admin
//      schreiben. Bei allen anderen werden die Felder aus dem Body
//      entfernt - und nicht mit 403 abgewiesen, sonst liesse sich ein
//      Projekt aus der Oberflaeche nicht mehr speichern.
//
// Laeuft ohne Datenbank: der Pool ist ein Stub.
//
// Ausfuehren: cd api && npm test
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const express = require('express');

const WURZEL = path.join(__dirname, '..', '..');
const MIGRATION = fs.readFileSync(
    path.join(WURZEL, 'database', 'migrations', '20261102c_projekt-sichtbarkeit.sql'), 'utf8');
const CRUD_JS = fs.readFileSync(path.join(__dirname, '..', 'middleware', 'crud.js'), 'utf8');
const AUTH_JS = fs.readFileSync(path.join(__dirname, '..', 'middleware', 'auth.js'), 'utf8');
const PROJECTS_JS = fs.readFileSync(path.join(__dirname, '..', 'routes', 'projects.js'), 'utf8');

const {
    PROJEKT_SICHTBARKEIT,
    normalisiereSichtbarkeit,
    projektSichtbarkeit,
    projektZeileSichtbarSql,
    projektSichtbar,
    requireProjektSichtbar
} = require('../middleware/auth');

// ---------------------------------------------------------------------
// 1. Migration
// ---------------------------------------------------------------------
test('die Migration kennt genau die drei Sichtbarkeitsstufen', () => {
    assert.deepEqual(PROJEKT_SICHTBARKEIT, ['alle', 'workspaces', 'admin']);

    assert.match(MIGRATION,
        /ARRAY\['alle',\s*'workspaces',\s*'admin'\]/,
        'die drei Stufen fehlen in der Migration');

    for (const stufe of PROJEKT_SICHTBARKEIT) {
        assert.ok(MIGRATION.includes(`'${stufe}'`), `${stufe} fehlt in der Migration`);
    }
});

test('die Migration legt beide Spalten an - mit Default und CHECK', () => {
    assert.match(MIGRATION,
        /ALTER TABLE projects\s+ADD COLUMN IF NOT EXISTS sichtbarkeit text NOT NULL DEFAULT 'alle'/,
        'sichtbarkeit fehlt oder hat nicht den Default alle');
    assert.match(MIGRATION,
        /CHECK \(sichtbarkeit IN \('alle', 'workspaces', 'admin'\)\)/,
        'der CHECK auf die drei Werte fehlt');
    assert.match(MIGRATION,
        /ALTER TABLE projects\s+ADD COLUMN IF NOT EXISTS sichtbar_workspaces uuid\[\] NOT NULL DEFAULT '\{\}'/,
        'sichtbar_workspaces fehlt oder ist nicht NOT NULL DEFAULT {}');

    // Ein zweiter Lauf darf nicht an einem schon vorhandenen CHECK
    // scheitern - ADD CONSTRAINT kennt kein IF NOT EXISTS.
    assert.match(MIGRATION, /DROP CONSTRAINT IF EXISTS projects_sichtbarkeit_check/);
});

test('die Migration zieht die internen Projekte auf admin nach - nur beim ersten Lauf', () => {
    const nachziehen = MIGRATION.match(/UPDATE projects[\s\S]*?;/);
    assert.ok(nachziehen, 'das Nachziehen der Bestandsdaten fehlt');
    const sql = nachziehen[0];

    assert.match(sql, /SET sichtbarkeit = 'admin'/);
    // IS NOT TRUE und nicht "= false": ist_ausstellung kann NULL sein.
    assert.match(sql, /ist_ausstellung IS NOT TRUE/);
    // Nur wo noch der Default steht - sonst ueberschreibt ein erneutes
    // Einspielen eine von Hand gesetzte Sichtbarkeit.
    assert.match(sql, /sichtbarkeit = 'alle'/,
        'ohne diese Bedingung ueberschreibt ein zweiter Lauf bestehende Einstellungen');

    // Ausstellungen bleiben unberuehrt - es gibt kein UPDATE auf 'alle'.
    assert.ok(!/SET sichtbarkeit = 'alle'/.test(MIGRATION),
        'Ausstellungsprojekte duerfen nicht angefasst werden');
});

test('die Migration bringt einen Index fuer die Filterung und die Rechte mit', () => {
    assert.match(MIGRATION,
        /CREATE INDEX IF NOT EXISTS idx_projects_sichtbar_workspaces[\s\S]*?gin \(sichtbar_workspaces\)/,
        'ohne GIN-Index laeuft die Ueberschneidung sichtbar_workspaces && ... ohne Unterstuetzung');
    assert.match(MIGRATION, /CREATE INDEX IF NOT EXISTS idx_projects_sichtbarkeit/);
    assert.match(MIGRATION, /pg_roles WHERE rolname = 'kunstmeran_app'/);
    assert.match(MIGRATION, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE projects TO kunstmeran_app/);
});

// ---------------------------------------------------------------------
// 2. Die Hilfsfunktion
// ---------------------------------------------------------------------
const SPALTEN_PROJECTS = ['id', 'name', 'description', 'status', 'datev_id', 'budget',
    'ist_ausstellung', 'hide_in_reporting', 'sichtbarkeit', 'sichtbar_workspaces',
    'created_at', 'updated_at', 'created_by', 'updated_by', 'deleted_at', 'deleted_by'];

const WS_A = '11111111-1111-1111-1111-111111111111';
const WS_B = '22222222-2222-2222-2222-222222222222';

/** Minimaler Request mit Pool-Stub. */
function baueReq({ admin = false, workspaces = [WS_A], spalten = SPALTEN_PROJECTS,
                   treffer = true } = {}) {
    const statements = [];
    const pool = {
        query: async (sql, werte) => {
            statements.push({ sql, werte });
            if (sql.includes('information_schema.columns')) {
                return { rows: spalten.map((c) => ({ column_name: c, is_generated: 'NEVER' })) };
            }
            if (sql.includes('FROM user_workspaces')) {
                return { rows: workspaces.map((id) => ({ workspace_id: id })) };
            }
            return { rows: treffer ? [{ id: 'p1' }] : [], rowCount: treffer ? 1 : 0 };
        }
    };
    return {
        req: {
            app: { locals: { pool } },
            user: { id: 'u1' },
            params: {},
            permissions: admin
                ? { is_admin: true, workspace_ids: [] }
                : { access_projekte: 'delete', workspace_ids: workspaces }
        },
        statements
    };
}

test('die Hilfsfunktion projektSichtbarkeit gibt es und ist exportiert', () => {
    assert.equal(typeof projektSichtbarkeit, 'function');
    assert.equal(typeof projektSichtbar, 'function');
    assert.equal(typeof requireProjektSichtbar, 'function');
    assert.match(AUTH_JS, /projektSichtbarkeit,/, 'die Funktion wird nicht exportiert');
});

test('Admins werden nicht eingeschraenkt', async () => {
    const { req } = baueReq({ admin: true });
    const { sql, werte } = await projektSichtbarkeit(req);
    assert.equal(sql, null, 'Admins sehen immer alles');
    assert.deepEqual(werte, []);

    // Auch die Zeilen-Variante laesst Admins durch
    const zeile = await projektZeileSichtbarSql(req, { spalte: 'project_id' });
    assert.equal(zeile.sql, null);
});

test('alle anderen: sichtbar bei "alle" oder passendem Workspace', async () => {
    const { req } = baueReq({ workspaces: [WS_A, WS_B] });
    const { sql, werte } = await projektSichtbarkeit(req);

    assert.match(sql, /sichtbarkeit = 'alle'/);
    assert.match(sql, /sichtbarkeit = 'workspaces'/);
    assert.match(sql, /sichtbar_workspaces && \$1::uuid\[\]/,
        'die Ueberschneidung mit den Workspaces des Benutzers fehlt');
    // 'admin' kommt in der Bedingung nicht vor - die Stufe ist fuer
    // Nicht-Admins einfach nicht erfuellbar.
    assert.ok(!sql.includes("'admin'"));
    assert.deepEqual(werte, [[WS_A, WS_B]]);
});

test('die Platzhalter lassen sich in eine bestehende Parameterliste einfuegen', async () => {
    const { req } = baueReq();
    const { sql } = await projektSichtbarkeit(req, { ab: 4, prefix: 'p.' });
    assert.match(sql, /p\.sichtbarkeit = 'alle'/);
    assert.match(sql, /p\.sichtbar_workspaces && \$4::uuid\[\]/);
});

test('ohne Workspace bleibt nur "alle" uebrig', async () => {
    const { req } = baueReq({ workspaces: [] });
    const { werte } = await projektSichtbarkeit(req);
    assert.deepEqual(werte, [[]], 'ein leeres Array trifft auf kein sichtbar_workspaces zu');
});

test('normalisiereSichtbarkeit nimmt nur die drei Stufen', () => {
    assert.equal(normalisiereSichtbarkeit('alle'), 'alle');
    assert.equal(normalisiereSichtbarkeit('  Workspaces '), 'workspaces');
    assert.equal(normalisiereSichtbarkeit('ADMIN'), 'admin');
    assert.equal(normalisiereSichtbarkeit('niemand'), null);
    assert.equal(normalisiereSichtbarkeit(null), null);
    assert.equal(normalisiereSichtbarkeit(undefined), null);
});

test('projektZeileSichtbarSql schliesst aus statt einzuschliessen', async () => {
    const { req } = baueReq();
    const uuid = await projektZeileSichtbarSql(req, { spalte: 'project_id', ab: 1 });
    assert.match(uuid.sql, /^NOT EXISTS \(SELECT 1 FROM projects p WHERE p\.id = project_id AND NOT /,
        'Zeilen ohne Projekt muessen sichtbar bleiben');

    // DATEV: die Kostenstelle steht als Text in der Buchung
    const text = await projektZeileSichtbarSql(req, { spalte: 'b.projekt_id', ab: 1, text: true });
    assert.match(text.sql, /COALESCE\(p\.datev_id, p\.id::text\) = b\.projekt_id/);
});

test('projektSichtbar: 404-Grundlage fuer die Unterrouten', async () => {
    const sichtbar = baueReq({ treffer: true });
    assert.equal(await projektSichtbar(sichtbar.req, 'p1'), true);

    const unsichtbar = baueReq({ treffer: false });
    assert.equal(await projektSichtbar(unsichtbar.req, 'p1'), false);

    // Die Abfrage prueft auch das Soft-Delete und haengt die Bedingung an
    const sql = sichtbar.statements.map((s) => s.sql).find((s) => s.includes('FROM projects WHERE id'));
    assert.match(sql, /deleted_at IS NULL/);
    assert.match(sql, /sichtbar_workspaces && \$2::uuid\[\]/);
});

// ---------------------------------------------------------------------
// 3. Der Haken im CRUD-Router
// ---------------------------------------------------------------------
test('crud.js hat einen Haken fuer eine zusaetzliche WHERE-Bedingung', () => {
    assert.match(CRUD_JS, /zusatzFilter/, 'die Option zusatzFilter fehlt');
    // Im Kopfkommentar dokumentiert, wie die uebrigen Punkte dort
    const kopf = CRUD_JS.split('const express = require')[0];
    assert.match(kopf, /zusatzFilter/, 'der Haken ist im Kopfkommentar nicht dokumentiert');
    assert.match(kopf, /\(req, ab\)/, 'die Signatur steht nicht im Kopfkommentar');

    // Angewendet auf alle vier Routen - auch auf Schreiben und Loeschen.
    const treffer = CRUD_JS.match(/zusatzBedingung\(req/g) || [];
    assert.ok(treffer.length >= 4,
        `die Bedingung wird nur ${treffer.length}x angewendet, erwartet mindestens 4 `
        + '(GET /, GET /:id, UPDATE, DELETE)');
});

test('routes/projects.js verwendet die Hilfsfunktion und sichert die Unterrouten', () => {
    assert.match(PROJECTS_JS, /zusatzFilter: \(req, ab\) => projektSichtbarkeit\(req, \{ ab \}\)/,
        'der CRUD-Router bekommt die Sichtbarkeit nicht mitgegeben');

    // Jede Unterroute unter /:id prueft die Sichtbarkeit.
    const unterrouten = PROJECTS_JS.match(/router\.(get|put|post)\('\/:id\/[^']+'/g) || [];
    assert.ok(unterrouten.length >= 6, `nur ${unterrouten.length} Unterrouten gefunden`);
    for (const zeile of PROJECTS_JS.split('\n')) {
        if (/router\.(get|put|post)\('\/:id\//.test(zeile)) {
            assert.match(zeile, /requireProjektSichtbar\(\)/,
                `Unterroute ohne Sichtbarkeitspruefung: ${zeile.trim()}`);
        }
    }
});

// ---------------------------------------------------------------------
// Hilfsmittel fuer die Routen-Tests
// ---------------------------------------------------------------------
/**
 * @param {object} opts
 *   admin      - Benutzerrolle admin?
 *   workspaces - Workspaces des Benutzers
 *   treffer    - findet die Abfrage auf projects eine Zeile?
 *   bekannteWs - Workspace-IDs, die es wirklich gibt
 */
function baueApp({ admin = false, workspaces = [WS_A], treffer = true,
                   bekannteWs = [WS_A, WS_B] } = {}) {
    const statements = [];

    const antwort = (sql, werte) => {
        if (sql.includes('SELECT role FROM users')) {
            return { rows: [{ role: admin ? 'admin' : 'user' }] };
        }
        if (sql.includes('user_permissions')) {
            return { rows: [{ access_projekte: 'delete', rechnungen_nur_zugewiesene: false }] };
        }
        if (sql.includes('FROM user_workspaces')) {
            return { rows: workspaces.map((id) => ({ workspace_id: id })) };
        }
        if (sql.includes('information_schema.columns')) {
            return { rows: SPALTEN_PROJECTS.map((c) => ({ column_name: c, is_generated: 'NEVER' })) };
        }
        if (sql.includes('FROM workspaces WHERE id = ANY')) {
            // Nur die wirklich vorhandenen der angefragten IDs
            const gefragt = (werte && werte[0]) || [];
            return { rows: gefragt.filter((id) => bekannteWs.includes(id)).map((id) => ({ id })) };
        }
        return treffer
            ? { rows: [{ id: 'p1', name: 'Projekt', sichtbarkeit: 'alle', sichtbar_workspaces: [] }], rowCount: 1 }
            : { rows: [], rowCount: 0 };
    };

    const query = async (sql, werte) => {
        statements.push({ sql, werte });
        return antwort(sql, werte);
    };

    const pool = {
        query,
        connect: async () => ({ query, release() {} })
    };

    const app = express();
    app.use(express.json());
    app.locals.pool = pool;
    app.use((req, res, next) => {
        req.session = { user: { id: 'u1', email: 'a@b.c' } };
        next();
    });
    app.use('/projects', require('../routes/projects'));

    return { app, statements };
}

function starte(app) {
    return new Promise((r) => {
        const s = app.listen(0, () => r({
            url: `http://127.0.0.1:${s.address().port}`,
            stop: () => new Promise((x) => s.close(x))
        }));
    });
}

async function rufe(pfad, optionen = {}, appOptionen = {}) {
    const { app, statements } = baueApp(appOptionen);
    const { url, stop } = await starte(app);
    try {
        const res = await fetch(`${url}${pfad}`, {
            method: optionen.method || 'GET',
            headers: optionen.body ? { 'Content-Type': 'application/json' } : undefined,
            body: optionen.body ? JSON.stringify(optionen.body) : undefined
        });
        let koerper = null;
        try { koerper = await res.json(); } catch (e) { /* leer */ }
        return { status: res.status, koerper, statements };
    } finally { await stop(); }
}

// ---------------------------------------------------------------------
// 4. Die Routen wenden die Bedingung an
// ---------------------------------------------------------------------
test('die Projektliste filtert nach Sichtbarkeit', async () => {
    const { status, statements } = await rufe('/projects');
    assert.equal(status, 200);

    const liste = statements.map((s) => s.sql).find((s) => /SELECT .* FROM "projects"/.test(s));
    assert.ok(liste, 'keine Abfrage auf projects');
    assert.match(liste, /sichtbarkeit = 'alle'/);
    assert.match(liste, /sichtbar_workspaces && \$/);
});

test('fuer Admins steht keine Einschraenkung im SQL', async () => {
    const { statements } = await rufe('/projects', {}, { admin: true });
    const liste = statements.map((s) => s.sql).find((s) => /SELECT .* FROM "projects"/.test(s));
    assert.ok(!liste.includes('sichtbarkeit'), 'Admins bekommen eine Einschraenkung');
});

test('ein nicht sichtbares Projekt antwortet mit 404, nicht 403', async () => {
    const einzeln = await rufe('/projects/p1', {}, { treffer: false });
    assert.equal(einzeln.status, 404, 'ein 403 wuerde die Existenz des Projekts verraten');

    const geaendert = await rufe('/projects/p1',
        { method: 'PUT', body: { name: 'Neu' } }, { treffer: false });
    assert.equal(geaendert.status, 404, 'ein unsichtbares Projekt darf nicht aenderbar sein');

    const geloescht = await rufe('/projects/p1', { method: 'DELETE' }, { treffer: false });
    assert.equal(geloescht.status, 404);

    const historie = await rufe('/projects/p1/budget-historie', {}, { treffer: false });
    assert.equal(historie.status, 404);

    const konten = await rufe('/projects/p1/konten', {}, { treffer: false });
    assert.equal(konten.status, 404);
});

test('ein sichtbares Projekt bleibt erreichbar', async () => {
    assert.equal((await rufe('/projects/p1')).status, 200);
    assert.equal((await rufe('/projects/p1/konten')).status, 200);
    assert.equal((await rufe('/projects/p1/budget-historie')).status, 200);
});

test('UPDATE und DELETE haengen die Bedingung an das WHERE', async () => {
    const geaendert = await rufe('/projects/p1', { method: 'PUT', body: { name: 'Neu' } });
    assert.equal(geaendert.status, 200);
    const update = geaendert.statements.map((s) => s.sql).find((s) => /UPDATE "projects"/.test(s));
    assert.match(update, /sichtbar_workspaces && \$/);

    const geloescht = await rufe('/projects/p1', { method: 'DELETE' });
    assert.equal(geloescht.status, 200);
    const del = geloescht.statements.map((s) => s.sql)
        .find((s) => /UPDATE "projects" SET "deleted_at"/.test(s));
    assert.match(del, /sichtbar_workspaces && \$/);
});

// ---------------------------------------------------------------------
// 5. Schreiben darf nur ein Admin
// ---------------------------------------------------------------------
test('ein Nicht-Admin kann die Sichtbarkeit nicht setzen - speichert aber weiter', async () => {
    const { status, statements } = await rufe('/projects/p1', {
        method: 'PUT',
        body: { name: 'Neu', sichtbarkeit: 'alle', sichtbar_workspaces: [WS_A] }
    });
    assert.equal(status, 200, 'normales Speichern muss weiter gehen - kein 403');

    const update = statements.map((s) => s.sql).find((s) => /UPDATE "projects"/.test(s));
    assert.match(update, /"name" = \$/);
    assert.ok(!/SET[\s\S]*"sichtbarkeit"/.test(update),
        'ein Nicht-Admin hat die Sichtbarkeit geschrieben');
    assert.ok(!/"sichtbar_workspaces" = /.test(update));
});

test('ein Admin darf beide Felder setzen', async () => {
    const { status, statements } = await rufe('/projects/p1', {
        method: 'PUT',
        body: { sichtbarkeit: 'workspaces', sichtbar_workspaces: [WS_A] }
    }, { admin: true });
    assert.equal(status, 200);

    const update = statements.find((s) => /UPDATE "projects"/.test(s.sql));
    assert.match(update.sql, /"sichtbarkeit" = \$/);
    assert.match(update.sql, /"sichtbar_workspaces" = \$/);
    assert.deepEqual(update.werte.slice(0, 2), ['workspaces', [WS_A]]);
});

test('unbekannte Workspace-IDs werden verworfen', async () => {
    const fremd = '33333333-3333-3333-3333-333333333333';
    const { status, statements } = await rufe('/projects/p1', {
        method: 'PUT',
        body: { sichtbarkeit: 'workspaces', sichtbar_workspaces: [WS_A, fremd, 'kein-uuid'] }
    }, { admin: true, bekannteWs: [WS_A] });
    assert.equal(status, 200);

    const update = statements.find((s) => /UPDATE "projects"/.test(s.sql));
    assert.deepEqual(update.werte[1], [WS_A],
        'eine erfundene Workspace-ID landet in der Tabelle - ein uuid[] hat keinen Fremdschluessel');
});

test('eine unbekannte Stufe ist eine schlechte Anfrage (400)', async () => {
    const { status, koerper } = await rufe('/projects/p1', {
        method: 'PUT', body: { sichtbarkeit: 'niemand' }
    }, { admin: true });
    assert.equal(status, 400);
    assert.match(koerper.error, /niemand/);
});

test('beim Anlegen gilt: internes Projekt nur fuer Admins, sonst alle', async () => {
    const intern = await rufe('/projects', {
        method: 'POST', body: { name: 'Verwaltung', ist_ausstellung: false }
    }, { admin: true });
    assert.equal(intern.status, 201);
    let insert = intern.statements.find((s) => /INSERT INTO "projects"/.test(s.sql));
    assert.match(insert.sql, /"sichtbarkeit"/);
    assert.ok(insert.werte.includes('admin'),
        'ein internes Projekt muss standardmaessig nur fuer Admins sichtbar sein');

    const ausstellung = await rufe('/projects', {
        method: 'POST', body: { name: 'Ausstellung', ist_ausstellung: true }
    }, { admin: true });
    assert.equal(ausstellung.status, 201);
    insert = ausstellung.statements.find((s) => /INSERT INTO "projects"/.test(s.sql));
    assert.ok(insert.werte.includes('alle'));

    // Ohne Angabe gilt der Default der Spalte (ist_ausstellung = true)
    const ohne = await rufe('/projects', {
        method: 'POST', body: { name: 'Ohne Angabe' }
    }, { admin: true });
    insert = ohne.statements.find((s) => /INSERT INTO "projects"/.test(s.sql));
    assert.ok(insert.werte.includes('alle'));
});

test('beim Anlegen entscheidet nicht der Client ueber die Sichtbarkeit', async () => {
    const { status, statements } = await rufe('/projects', {
        method: 'POST', body: { name: 'Geschmuggelt', ist_ausstellung: false, sichtbarkeit: 'alle' }
    });
    assert.equal(status, 201, 'das Anlegen selbst muss weiter gehen');

    const insert = statements.find((s) => /INSERT INTO "projects"/.test(s.sql));
    // Das Feld wurde entfernt, der Standardwert greift: internes Projekt
    // -> admin.
    assert.ok(insert.werte.includes('admin'),
        'ein Nicht-Admin hat die Sichtbarkeit beim Anlegen gesetzt');
});
