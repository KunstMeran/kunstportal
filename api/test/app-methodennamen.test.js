const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

// =====================================================================
// Aufrufe this.<name>() in public/js/app.js muessen es auch geben
// =====================================================================
//
// Anlass (02.11.2026): App.setzeKontrollstand rief this.loadProjectData
// auf - die Funktion heisst loadProjectDetails. Das faellt nicht beim
// Laden auf, sondern erst, wenn jemand den Knopf drueckt: dann bricht
// die Aktion mit "is not a function" ab, nachdem sie serverseitig schon
// gespeichert hat. Derselbe Tippfehler stand seit laengerem in
// updateBezahltDatumProjekt und in markAsBezahltFromProject - niemand
// hat es gemerkt, weil nur die Ansicht danach nicht neu lud.
//
// Der Test ist absichtlich einfach gehalten: er sammelt die
// Eigenschaften, die app.js auf oberster Ebene definiert, und prueft
// jeden this.<name>(-Aufruf dagegen.

const APP_JS = path.join(__dirname, '..', '..', 'public', 'js', 'app.js');

// Aufrufe auf einem anderen "this" als App - DOM-Elemente in
// Callbacks. Kommt ein neuer Name dazu, gehoert er geprueft und erst
// dann hierher.
const FREMDE = new Set(['remove', 'blur', 'closest', 'focus', 'click']);

test('jeder this.<name>()-Aufruf in app.js hat eine Entsprechung', () => {
    const quelltext = fs.readFileSync(APP_JS, 'utf8');

    const definiert = new Set();
    for (const treffer of quelltext.matchAll(/^ {4}(?:async\s+)?([a-zA-Z_][\w]*)\s*[:(]/gm)) {
        definiert.add(treffer[1]);
    }
    assert.ok(definiert.size > 500,
        `nur ${definiert.size} Eigenschaften gefunden - Aufbau der Datei geaendert?`);

    const fehlend = new Set();
    for (const treffer of quelltext.matchAll(/this\.([a-zA-Z_][\w]*)\s*\(/g)) {
        if (!definiert.has(treffer[1]) && !FREMDE.has(treffer[1])) fehlend.add(treffer[1]);
    }

    assert.deepEqual([...fehlend], [],
        `app.js ruft Funktionen auf, die es nicht gibt: ${[...fehlend].join(', ')}`);
});
