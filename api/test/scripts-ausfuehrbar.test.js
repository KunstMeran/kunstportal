// =====================================================================
// Server-Scripts muessen im Git als ausfuehrbar stehen
// =====================================================================
//
// Das Repository wird von einem Windows-Rechner ueber OneDrive
// bearbeitet. Dort gibt es kein Ausfuehrungsrecht, git speichert die
// Datei deshalb als 100644 - und auf dem Server scheitert der Aufruf
// mit "Permission denied", obwohl die Datei da ist.
//
// Genau das ist am 27.10.2026 mit shop-liste-import.sh passiert.
// Repariert mit: git update-index --chmod=+x <datei>
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const path = require('path');

const WURZEL = path.join(__dirname, '../..');

test('alle .sh unter scripts/server stehen im Git als ausfuehrbar', () => {
    let ausgabe;
    try {
        ausgabe = execFileSync('git', ['ls-files', '-s', 'scripts/server'],
            { cwd: WURZEL, encoding: 'utf8' });
    } catch (e) {
        // Kein Git zur Hand (z.B. im Deployment-Tarball) - dann hat
        // dieser Test nichts zu pruefen.
        return;
    }

    const nichtAusfuehrbar = ausgabe.split('\n')
        .filter((z) => z.trim() && z.endsWith('.sh'))
        .filter((z) => !z.startsWith('100755'))
        .map((z) => z.split('\t')[1]);

    assert.deepEqual(nichtAusfuehrbar, [],
        `nicht ausfuehrbar im Git: ${nichtAusfuehrbar.join(', ')}\n`
        + 'Beheben mit: git update-index --chmod=+x <datei>');
});
