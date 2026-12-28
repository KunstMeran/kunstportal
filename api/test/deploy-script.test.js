// =====================================================================
// scripts/server/deploy.sh: Reihenfolge und Verhalten bei Fehlern
// =====================================================================
//
// Anlass (28.12.2026): API neu gestartet, Migration vergessen - neue
// Kosten liessen sich nicht speichern. Wichtigste Zusage des Scripts:
// ohne fehlerfreie Migration kein Neustart.
//
// Das Script laeuft hier gegen ein Wegwerf-Repository. sudo, node, npm,
// pm2 und curl sind Attrappen, die ihren Aufruf mitschreiben.
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPT = path.join(__dirname, '../../scripts/server/deploy.sh');
const hatWerkzeuge = process.platform !== 'win32'
    && spawnSync('bash', ['-c', 'command -v git && command -v flock']).status === 0;
const optionen = { skip: hatWerkzeuge ? false : 'braucht Linux mit bash, git und flock' };

function git(ordner, ...args) {
    return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
        { cwd: ordner, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function schreibe(basis, dateien) {
    for (const [name, inhalt] of Object.entries(dateien)) {
        const ziel = path.join(basis, name);
        fs.mkdirSync(path.dirname(ziel), { recursive: true });
        fs.writeFileSync(ziel, inhalt, { mode: 0o755 });
    }
}

/** Repository "github", daraus geklont "server", dazu die Attrappen. */
function aufbau(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const github = path.join(tmp, 'github');
    const server = path.join(tmp, 'server');
    fs.mkdirSync(github);
    git(github, 'init', '-q');
    git(github, 'checkout', '-q', '-b', 'main');
    schreibe(github, {
        '.gitignore': '.env\n',
        'api/package.json': '{}',
        'database/migrations/001.sql': 'SELECT 1;',
        'scripts/server/backup.sh': '#!/bin/bash\n'
    });
    git(github, 'add', '.');
    git(github, 'commit', '-qm', 'Anfang');
    git(tmp, 'clone', '-q', github, server);
    schreibe(server, { 'api/.env': 'PORT=3999\n' });

    // offen: Zahl offener Migrationen; fehlt.*: Schritt schlaegt fehl
    fs.writeFileSync(path.join(tmp, 'offen'), '0');
    schreibe(path.join(tmp, 'bin'), {
        sudo: `#!/bin/bash
case "$*" in
  *backup.sh*) echo backup >> "$T/ablauf"; [ ! -e "$T/fehlt.backup" ] ;;
  *migrate.js*) echo "migration $*" >> "$T/ablauf"; [ ! -e "$T/fehlt.migration" ] && echo 0 > "$T/offen" ;;
esac
`,
        node: '#!/bin/bash\necho "Eingespielt:  1"; echo "Offen:        $(cat "$T/offen")"\n',
        npm: '#!/bin/bash\necho "npm $*" >> "$T/ablauf"\n',
        pm2: '#!/bin/bash\necho "pm2 $*" >> "$T/ablauf"\n',
        curl: '#!/bin/bash\n[ ! -e "$T/fehlt.api" ] && echo \'{"status":"ok"}\'\n'
    });

    return {
        tmp, github, server,
        setze: (name, wert = '') => fs.writeFileSync(path.join(tmp, name), wert),
        loesche: (name) => fs.rmSync(path.join(tmp, name)),
        commit(dateien) {
            schreibe(github, dateien);
            git(github, 'add', '.');
            git(github, 'commit', '-qm', 'Update');
        },
        starte(args = ['--ja'], input = '') {
            fs.rmSync(path.join(tmp, 'ablauf'), { force: true });
            const r = spawnSync('bash', [SCRIPT, ...args], {
                encoding: 'utf8', input,
                env: {
                    ...process.env, T: tmp, APP_DIR: server, WARTEZEIT: '1', DEPLOY_ALS_ROOT: '1',
                    PATH: `${path.join(tmp, 'bin')}:${process.env.PATH}`
                }
            });
            const datei = path.join(tmp, 'ablauf');
            const ablauf = fs.existsSync(datei)
                ? fs.readFileSync(datei, 'utf8').trim().split('\n').map((z) => z.split(' ')[0]) : [];
            return { code: r.status, text: r.stdout + r.stderr, ablauf };
        },
        aktuell: () => git(server, 'rev-parse', 'HEAD') === git(github, 'rev-parse', 'HEAD')
    };
}

test('Normalfall: Backup, Migration, Neustart in dieser Reihenfolge', optionen, (t) => {
    const s = aufbau(t);
    s.commit({ 'database/migrations/002.sql': 'SELECT 2;' });
    s.setze('offen', '1');
    const r = s.starte();
    assert.equal(r.code, 0, r.text);
    assert.deepEqual(r.ablauf, ['backup', 'migration', 'pm2']);
    assert.match(r.text, /neu\s+database\/migrations\/002\.sql/);
    assert.ok(s.aktuell());

    const nochmal = s.starte();
    assert.match(nochmal.text, /nichts zu tun/);
    assert.deepEqual(nochmal.ablauf, []);
});

test('Code schon geholt, Migration vergessen: wird nachgeholt', optionen, (t) => {
    const s = aufbau(t);
    s.setze('offen', '1');
    assert.deepEqual(s.starte().ablauf, ['backup', 'migration', 'pm2']);
});

test('Migration scheitert: kein Neustart, naechster Lauf holt ihn nach', optionen, (t) => {
    const s = aufbau(t);
    assert.equal(s.starte().code, 0);
    s.commit({ 'api/package.json': '{"a":1}', 'database/migrations/002.sql': 'x' });
    s.setze('offen', '1');
    s.setze('fehlt.migration');
    const r = s.starte();
    assert.notEqual(r.code, 0);
    assert.deepEqual(r.ablauf, ['backup', 'npm', 'migration']);
    assert.match(r.text, /NICHT neu gestartet/);

    // Migration inzwischen von Hand eingespielt: der Neustart fehlt noch
    s.loesche('fehlt.migration');
    s.setze('offen', '0');
    assert.deepEqual(s.starte().ablauf, ['backup', 'npm', 'pm2']);
});

test('Backup scheitert: Code bleibt auf dem alten Stand', optionen, (t) => {
    const s = aufbau(t);
    s.commit({ 'public/a.js': '1' });
    s.setze('fehlt.backup');
    const r = s.starte();
    assert.notEqual(r.code, 0);
    assert.deepEqual(r.ablauf, ['backup']);
    assert.match(r.text, /nichts geaendert/);
    assert.ok(!s.aktuell());
});

test('API antwortet nach dem Neustart nicht: Fehler statt "Fertig"', optionen, (t) => {
    const s = aufbau(t);
    s.setze('fehlt.api');
    const r = s.starte();
    assert.notEqual(r.code, 0);
    assert.match(r.text, /pm2 logs/);
    assert.doesNotMatch(r.text, /Fertig/);
});

test('--pruefen und "nein" aendern nichts, auch nicht bei eigenen Dateien', optionen, (t) => {
    const s = aufbau(t);
    s.commit({ 'public/a.js': '1' });
    for (const r of [s.starte(['--pruefen']), s.starte([], 'n\n'), s.starte([], '')]) {
        assert.equal(r.code, 0, r.text);
        assert.deepEqual(r.ablauf, []);
    }
    fs.writeFileSync(path.join(s.server, 'api/package.json'), 'geaendert');
    const r = s.starte();
    assert.notEqual(r.code, 0);
    assert.match(r.text, /api\/package\.json/);
    assert.deepEqual(r.ablauf, []);
    assert.ok(!s.aktuell());
});
