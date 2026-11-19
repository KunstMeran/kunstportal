// =====================================================================
// Hinweis "Neue Version - Aktualisieren" und Uebersicht "Was ist neu"
// =====================================================================
//
// Gemeldet am 18.11.2026: Ein Fehler war behoben und eingespielt, eine
// Benutzerin sah ihn weiter ("continua a non funzionare") - bis sie den
// Browser wechselte. Ihr gewohnter Browser zeigte noch die alte Seite
// aus dem Zwischenspeicher.
//
// Gewuenscht: "Sie muessten theoretisch alle einen Hard Refresh machen
// ... koennen wir ihnen nicht beim Update einen Knopf bereitstellen,
// sodass sie einfach nur 'Aktualisieren' klicken, dann sehen sie, was
// alles neu ist?"
//
// So geht es jetzt:
//   - public/version.json nennt die Version, die der Server ausliefert,
//     und was sich je Version geaendert hat (de/it/en).
//   - app.html traegt ihre eigene Version (<meta name="app-version">).
//   - Das Portal fragt version.json ab - beim Start, alle 10 Minuten
//     und wenn das Fenster wieder nach vorn kommt - immer am
//     Zwischenspeicher vorbei. Weicht die Version ab, erscheint ein
//     Hinweis mit dem Knopf "Aktualisieren" (laedt die Seite neu).
//   - Nach dem Aktualisieren erscheint einmal "Was ist neu" mit den
//     Eintraegen, die seit dem letzten Mal dazugekommen sind.
//
// Dazu gehoert die Regel in server/Caddyfile (html-cache.test.js): Mit
// ihr kommt die neue Seite schon beim Oeffnen. Der Hinweis hier hilft
// auch ohne sie und allen, die das Portal den ganzen Tag offen haben.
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
const APP_HTML = fs.readFileSync(path.join(WURZEL, 'public', 'app.html'), 'utf8');
const VERSION_JSON = JSON.parse(fs.readFileSync(path.join(WURZEL, 'public', 'version.json'), 'utf8'));
const SEITEN_VERSION = (APP_HTML.match(/<meta name="app-version" content="([^"]+)">/) || [])[1];

// =====================================================================
// 1. version.json und die Version der Seite
// =====================================================================

test('die Seite traegt dieselbe Version, die version.json nennt', () => {
    assert.match(String(SEITEN_VERSION), /^\d{8}[a-z]$/, 'app.html hat keine <meta name="app-version">');
    assert.equal(VERSION_JSON.version, SEITEN_VERSION,
        'app.html und version.json nennen verschiedene Versionen - der Hinweis erschiene nach jedem Laden');
});

test('die Version ist mindestens so neu wie jedes Skript der Seite', () => {
    // Wer ein Skript hochzaehlt, muss auch die Version der Seite
    // hochzaehlen - sonst merkt ein offenes Portal nichts vom Update
    const skripte = [...APP_HTML.matchAll(/<script[^>]*\ssrc="[^"]+\?v=(\d{8}[a-z]?)"/g)].map((m) => m[1]);
    assert.ok(skripte.length >= 10);
    const neuestes = skripte.sort().pop();
    assert.ok(SEITEN_VERSION >= neuestes, `Seite ${SEITEN_VERSION}, neuestes Skript ${neuestes}`);
});

test('kein Eintrag ist neuer als die aktuelle Version, die Eintraege stehen neueste zuerst', () => {
    // Ein Eintrag zu einer Version, die die Seite noch nicht traegt,
    // wuerde nie als "neu" gezeigt. Umgekehrt ist erlaubt: eine
    // Version ohne Eintrag (rein technisches Update) - dann bleibt
    // "Was ist neu" zu.
    const versionen = VERSION_JSON.neu.map((e) => e.version);
    assert.ok(versionen.length > 0);
    assert.ok(versionen[0] <= VERSION_JSON.version,
        `Eintrag ${versionen[0]} ist neuer als die Version ${VERSION_JSON.version} - Version hochzaehlen`);
    assert.deepEqual(versionen, [...versionen].sort().reverse());
    assert.equal(new Set(versionen).size, versionen.length, 'eine Version steht doppelt');
});

test('jeder Eintrag hat Datum, Gruppen und alle Texte auf Deutsch, Italienisch und Englisch', () => {
    for (const eintrag of VERSION_JSON.neu) {
        assert.match(eintrag.version, /^\d{8}[a-z]$/);
        assert.match(eintrag.datum, /^\d{4}-\d{2}-\d{2}$/);
        assert.ok(eintrag.gruppen.length > 0, `${eintrag.version}: keine Gruppen`);
        for (const gruppe of eintrag.gruppen) {
            assert.ok(gruppe.punkte.length > 0, `${eintrag.version}: Gruppe ohne Punkte`);
            for (const text of [gruppe.titel, ...gruppe.punkte]) {
                for (const sprache of ['de', 'it', 'en']) {
                    assert.ok(typeof text[sprache] === 'string' && text[sprache].trim(),
                        `${eintrag.version}: ${sprache} fehlt bei ${JSON.stringify(text).slice(0, 60)}`);
                }
            }
        }
    }
});

test('in "Was ist neu" steht kein Emoji', () => {
    assert.doesNotMatch(JSON.stringify(VERSION_JSON), /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
});

// =====================================================================
// 2. Die Seite
// =====================================================================

test('Hinweis, Popup und der Link in der Seitenleiste stehen in der Seite', () => {
    assert.match(APP_HTML, /<div id="update-hinweis" class="update-hinweis" role="status" aria-live="polite" hidden>/);
    assert.match(APP_HTML, /<span id="update-hinweis-text" data-i18n="update\.available">/);
    assert.match(APP_HTML, /<button type="button" class="btn btn-sm update-hinweis-knopf" onclick="App\.ladeNeueVersion\(\)">/);
    assert.match(APP_HTML, /<div id="neuigkeiten-modal" class="modal-overlay"/);
    assert.match(APP_HTML, /<div id="neuigkeiten-inhalt"><\/div>/);
    assert.match(APP_HTML, /<span id="neuigkeiten-version" class="neuigkeiten-version"><\/span>/);
    assert.match(APP_HTML, /<button type="button" class="neuigkeiten-link" onclick="App\.zeigeNeuigkeiten\(true\)" data-i18n="update\.whatsNew">Was ist neu<\/button>/);
    // der Hinweis ist ausgeblendet, solange hidden gesetzt ist - trotz display: flex
    assert.match(APP_HTML, /\.update-hinweis\[hidden\] \{ display: none; \}/);
});

test('die Pruefung startet gleich nach der Anmeldung, die Uebersicht am Ende des Starts', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const start = quelle.indexOf('    init: async function() {');
    const block = quelle.slice(start, quelle.indexOf('\n    },\n', start));
    const stelle = (text) => {
        const wo = block.indexOf(text);
        assert.notEqual(wo, -1, `in App.init fehlt: ${text}`);
        return wo;
    };
    // Vor dem Laden der Daten: Der Hinweis soll auch erscheinen, wenn
    // der Start danach scheitert - gerade dann hilft "Aktualisieren".
    const pruefung = stelle('this.starteVersionspruefung();');
    assert.ok(pruefung > stelle('if (!isAuthenticated) return;'));
    assert.ok(pruefung < stelle('await DataManager.loadInitialData();'));
    // Die Uebersicht erst, wenn die Sprache feststeht und das Portal steht
    const uebersicht = stelle('this.zeigeNeuigkeitenBeimStart()');
    assert.ok(uebersicht > stelle('I18n.init();'));
    assert.ok(uebersicht > stelle('this.setupClickEffects();'));
});

test('alle Texte gibt es auf Deutsch, Italienisch und Englisch', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const start = quelle.indexOf('    // NEUE VERSION / WAS IST NEU');
    assert.notEqual(start, -1);
    const block = quelle.slice(start, quelle.indexOf('    // PREVENTIVI (Angebote zu geplanten Kosten)', start));
    const schluessel = new Set([
        ...[...block.matchAll(/plText\('update\.(\w+)'/g)].map((m) => m[1]),
        ...[...APP_HTML.matchAll(/data-i18n="update\.(\w+)"/g)].map((m) => m[1])
    ]);
    assert.ok(schluessel.size >= 6, `nur ${schluessel.size} Schluessel gefunden - stimmt das Muster noch?`);
    for (const sprache of ['de', 'it', 'en']) {
        const sandbox = {};
        vm.createContext(sandbox);
        vm.runInContext(fs.readFileSync(path.join(WURZEL, 'public', 'js', 'translations', `${sprache}.js`), 'utf8')
            + `\n;globalThis.__t = translations_${sprache};`, sandbox);
        const fehlen = [...schluessel].filter((s) => typeof (sandbox.__t.update || {})[s] !== 'string');
        assert.deepEqual(fehlen, [], `${sprache}.js`);
    }
});

// =====================================================================
// 3. Verhalten im Browser (app.js in einer Sandbox)
// =====================================================================

function element(start = {}) {
    const klassen = new Set();
    const attribute = {};
    const el = {
        value: '', style: {}, dataset: {},
        classList: { add: (k) => klassen.add(k), remove: (k) => klassen.delete(k), contains: (k) => klassen.has(k) },
        setAttribute: (name, wert) => { attribute[name] = String(wert); },
        getAttribute: (name) => (name in attribute ? attribute[name] : null),
        ...start
    };
    // Wie im Browser: was ueber textContent hineinkommt, liest sich
    // ueber innerHTML escaped wieder aus (so arbeitet escapeHtml)
    let html = '';
    let roh;
    Object.defineProperty(el, 'innerHTML', {
        get: () => (roh === undefined ? html
            : String(roh).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')),
        set: (wert) => { html = String(wert); roh = undefined; }
    });
    Object.defineProperty(el, 'textContent', {
        get: () => (roh === undefined ? '' : roh),
        set: (wert) => { roh = String(wert); }
    });
    return el;
}

const eintrag = (version, datum, de, mehr = {}) => ({
    version, datum,
    gruppen: [{
        titel: { de: 'Projekte', it: 'Progetti', en: 'Projects' },
        punkte: [{ de, it: `${de} (it)`, en: `${de} (en)`, ...mehr }]
    }]
});
const stand = (version, ...eintraege) => ({ version, neu: eintraege });
const HEUTE = eintrag('20261118h', '2026-11-18', 'Preventivi im Kostenformular');
const GESTERN = eintrag('20261117a', '2026-11-17', 'Neuer Jahr-Filter');
const VORGESTERN = eintrag('20261116c', '2026-11-16', 'Inventar zeigt Namen');
const MORGEN = eintrag('20261119a', '2026-11-19', 'Neue Auswertung');

/**
 * Portal in der Sandbox.
 *   seite:   Version in <meta name="app-version"> ('' = keine Angabe)
 *   server:  was version.json liefert - ein Objekt, oder 'aus' (nicht
 *            erreichbar), 'html' (Seite statt JSON), 500 (Fehler)
 *   gesehen: Merker im localStorage (bis zu welcher Version "Was ist
 *            neu" schon gezeigt wurde)
 *   versuch: Merker im sessionStorage (fuer welche Version schon
 *            "Aktualisieren" geklickt wurde)
 */
function ladePortal({ seite = '20261118h', server = stand('20261118h', HEUTE), gesehen = null, versuch = null, sprache = 'de' } = {}) {
    const elemente = {};
    const speicher = (start) => {
        const werte = new Map(Object.entries(start).filter(([, wert]) => wert !== null));
        return {
            getItem: (k) => (werte.has(k) ? werte.get(k) : null),
            setItem: (k, wert) => { werte.set(k, String(wert)); },
            removeItem: (k) => { werte.delete(k); }
        };
    };
    const zustand = { server, abrufe: [], ablauf: [], uhren: [], lauscher: {}, sichtbar: 'visible' };
    const sandbox = {
        document: {
            addEventListener: (name, fn) => { (zustand.lauscher[name] = zustand.lauscher[name] || []).push(fn); },
            querySelectorAll: () => [],
            querySelector: (auswahl) => (auswahl === 'meta[name="app-version"]' && seite
                ? { getAttribute: () => seite } : null),
            getElementById: (id) => elemente[id] || (elemente[id] = element()),
            createElement: () => element(),
            get visibilityState() { return zustand.sichtbar; }
        },
        window: {
            addEventListener() {}, removeEventListener() {},
            location: { pathname: '/app.html', reload: () => { zustand.ablauf.push('neu laden'); } }
        },
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        setInterval: (fn, ms) => { zustand.uhren.push({ fn, ms }); return zustand.uhren.length; },
        clearInterval() {},
        localStorage: speicher({ portalVersionGesehen: gesehen }),
        sessionStorage: speicher({ portalVersionVersuch: versuch }),
        navigator: { language: 'de' },
        fetch: async (url, optionen = {}) => {
            const adresse = String(url);
            zustand.abrufe.push({ url: adresse, cache: optionen.cache });
            zustand.ablauf.push(`abruf ${adresse.replace(/\?t=\d+$/, '')}`);
            if (zustand.server === 'aus') throw new TypeError('NetworkError when attempting to fetch resource.');
            if (!adresse.startsWith('version.json')) return { ok: true, text: async () => '' };
            // Unbekannte Pfade beantwortet der Server mit der Startseite
            // und Status 200 - so sieht es aus, solange version.json
            // noch nicht eingespielt ist
            if (zustand.server === 'html') return { ok: true, json: async () => { throw new SyntaxError('Unexpected token <'); } };
            if (zustand.server === 500) return { ok: false, status: 500, json: async () => ({}) };
            return { ok: true, json: async () => JSON.parse(JSON.stringify(zustand.server)) };
        }
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(APP_JS, 'utf8') + '\n;globalThis.__App = App;',
        sandbox, { filename: 'app.js' });
    const App = sandbox.__App;
    // t() gibt den Schluessel zurueck: plText nimmt dann den deutschen
    // Rueckfall-Text aus dem Code
    sandbox.I18n = { currentLocale: sprache, t: (schluessel) => schluessel };
    const meldungen = [];
    App.showToast = (art, titel, hinweis) => meldungen.push({ art, titel, hinweis });
    elemente['update-hinweis'] = element({ hidden: true });
    return {
        App, sandbox, elemente, zustand, meldungen,
        hinweisSichtbar: () => elemente['update-hinweis'].hidden === false,
        hinweisText: () => elemente['update-hinweis-text'].getAttribute('data-i18n'),
        versionsAbrufe: () => zustand.abrufe.filter((a) => a.url.startsWith('version.json')),
        gesehen: () => sandbox.localStorage.getItem('portalVersionGesehen'),
        versuch: () => sandbox.sessionStorage.getItem('portalVersionVersuch'),
        popupOffen: () => (elemente['neuigkeiten-modal'] || element()).classList.contains('show'),
        popupInhalt: () => (elemente['neuigkeiten-inhalt'] || element()).innerHTML
    };
}

// ---------------------------------------------------------------------
// 3a. Gibt es eine neue Version?
// ---------------------------------------------------------------------

test('Seite und Server nennen dieselbe Version: kein Hinweis', async () => {
    const p = ladePortal();
    assert.equal(await p.App.pruefeVersion(), 'aktuell');
    assert.equal(p.hinweisSichtbar(), false);
});

test('der Server nennt eine andere Version: Hinweis mit dem Knopf "Aktualisieren"', async () => {
    const p = ladePortal({ server: stand('20261119a', MORGEN, HEUTE) });
    assert.equal(await p.App.pruefeVersion(), 'neu');
    assert.equal(p.hinweisSichtbar(), true);
    assert.equal(p.hinweisText(), 'update.available');
    assert.equal(p.elemente['update-hinweis-text'].textContent, 'Eine neue Version des Portals ist verfügbar.');
});

test('die Abfrage geht am Zwischenspeicher vorbei', async () => {
    // sonst kaeme die Antwort aus demselben Zwischenspeicher wie die alte Seite
    const p = ladePortal();
    await p.App.pruefeVersion();
    assert.equal(p.versionsAbrufe().length, 1);
    assert.match(p.versionsAbrufe()[0].url, /^version\.json\?t=\d+$/);
    assert.equal(p.versionsAbrufe()[0].cache, 'no-store');
});

for (const [name, server] of [
    ['Server nicht erreichbar', 'aus'],
    ['Server antwortet mit einem Fehler', 500],
    ['statt version.json kommt die Startseite (noch nicht eingespielt)', 'html'],
    ['version.json nennt keine Version', { neu: [] }],
    ['version.json ist leer', null]
]) {
    test(`${name}: kein Hinweis, keine Fehlermeldung`, async () => {
        const p = ladePortal({ server });
        assert.equal(await p.App.pruefeVersion(), null);
        assert.equal(p.hinweisSichtbar(), false);
        assert.deepEqual(p.meldungen, []);
    });
}

test('eine gescheiterte Abfrage nimmt einen sichtbaren Hinweis nicht weg', async () => {
    const p = ladePortal({ server: stand('20261119a', MORGEN) });
    await p.App.pruefeVersion();
    p.zustand.server = 'aus';
    assert.equal(await p.App.pruefeVersion(), null);
    assert.equal(p.hinweisSichtbar(), true);
});

test('nennt die Seite keine Version, wird nicht gefragt', async () => {
    const p = ladePortal({ seite: '' });
    assert.equal(await p.App.pruefeVersion(), null);
    assert.equal(p.versionsAbrufe().length, 0);
    assert.equal(p.hinweisSichtbar(), false);
});

test('stimmen die Versionen wieder ueberein, verschwindet der Hinweis', async () => {
    // z. B. wenn ein Update zurueckgenommen wurde
    const p = ladePortal({ server: stand('20261119a', MORGEN) });
    await p.App.pruefeVersion();
    assert.equal(p.hinweisSichtbar(), true);
    p.zustand.server = stand('20261118h', HEUTE);
    assert.equal(await p.App.pruefeVersion(), 'aktuell');
    assert.equal(p.hinweisSichtbar(), false);
});

test('laeuft schon eine Abfrage, startet keine zweite', async () => {
    const p = ladePortal();
    const beide = [p.App.pruefeVersion(), p.App.pruefeVersion()];
    await Promise.all(beide);
    assert.equal(p.versionsAbrufe().length, 1);
});

// ---------------------------------------------------------------------
// 3b. Der Knopf "Aktualisieren"
// ---------------------------------------------------------------------

test('Aktualisieren: merkt sich die Version, holt die Seite frisch und laedt neu', async () => {
    const p = ladePortal({ server: stand('20261119a', MORGEN, HEUTE) });
    await p.App.pruefeVersion();
    p.zustand.ablauf.length = 0;
    await p.App.ladeNeueVersion();
    assert.equal(p.versuch(), '20261119a');
    // erst die Seite am Zwischenspeicher vorbei holen, dann neu laden
    assert.deepEqual(p.zustand.ablauf, ['abruf /app.html', 'neu laden']);
    assert.equal(p.zustand.abrufe[p.zustand.abrufe.length - 1].cache, 'reload');
});

test('Aktualisieren laedt auch neu, wenn das frische Holen scheitert', async () => {
    const p = ladePortal({ server: stand('20261119a', MORGEN, HEUTE) });
    await p.App.pruefeVersion();
    p.zustand.server = 'aus';
    await p.App.ladeNeueVersion();
    assert.equal(p.zustand.ablauf[p.zustand.ablauf.length - 1], 'neu laden');
});

test('nach dem Aktualisieren immer noch die alte Seite: der Hinweis nennt Strg + F5', async () => {
    // "Aktualisieren" wurde fuer 20261119a schon geklickt, geladen ist
    // trotzdem wieder 20261118h
    const p = ladePortal({ server: stand('20261119a', MORGEN, HEUTE), versuch: '20261119a' });
    assert.equal(await p.App.pruefeVersion(), 'neu');
    assert.equal(p.hinweisSichtbar(), true);
    assert.equal(p.hinweisText(), 'update.stillOld');
    assert.match(p.elemente['update-hinweis-text'].textContent, /Strg \+ F5/);
});

test('kommt danach eine noch neuere Version, gilt wieder der normale Hinweis', async () => {
    const p = ladePortal({ server: stand('20261120a', eintrag('20261120a', '2026-11-20', 'x')), versuch: '20261119a' });
    await p.App.pruefeVersion();
    assert.equal(p.hinweisText(), 'update.available');
});

test('ist die neue Version angekommen, ist der Merker fuer den Versuch weg', async () => {
    const p = ladePortal({ seite: '20261119a', server: stand('20261119a', MORGEN, HEUTE), versuch: '20261119a' });
    assert.equal(await p.App.pruefeVersion(), 'aktuell');
    assert.equal(p.versuch(), null);
});

test('ist der Speicher des Browsers gesperrt, laeuft alles trotzdem', async () => {
    // z. B. privates Fenster mit strengen Einstellungen
    const p = ladePortal({ server: stand('20261119a', MORGEN, HEUTE) });
    const gesperrt = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); }, removeItem() { throw new Error('SecurityError'); } };
    p.sandbox.localStorage = gesperrt;
    p.sandbox.sessionStorage = gesperrt;
    assert.equal(await p.App.pruefeVersion(), 'neu');
    await p.App.ladeNeueVersion();
    assert.equal(p.zustand.ablauf[p.zustand.ablauf.length - 1], 'neu laden');
});

// ---------------------------------------------------------------------
// 3c. Wann geprueft wird
// ---------------------------------------------------------------------

test('geprueft wird sofort, alle 10 Minuten und wenn das Fenster wieder nach vorn kommt', async () => {
    const p = ladePortal();
    p.App.starteVersionspruefung();
    await p.App.ersteVersionspruefung;
    assert.equal(p.versionsAbrufe().length, 1);

    assert.equal(p.zustand.uhren.length, 1);
    assert.equal(p.zustand.uhren[0].ms, 10 * 60 * 1000);
    await p.zustand.uhren[0].fn();
    assert.equal(p.versionsAbrufe().length, 2);

    const [sichtbarkeit] = p.zustand.lauscher.visibilitychange;
    p.zustand.sichtbar = 'hidden';
    await sichtbarkeit();
    assert.equal(p.versionsAbrufe().length, 2, 'im Hintergrund wird nicht gefragt');
    p.zustand.sichtbar = 'visible';
    await sichtbarkeit();
    assert.equal(p.versionsAbrufe().length, 3);
});

test('ein zweiter Start legt keine zweite Uhr an', async () => {
    const p = ladePortal();
    p.App.starteVersionspruefung();
    p.App.starteVersionspruefung();
    await p.App.ersteVersionspruefung;
    assert.equal(p.zustand.uhren.length, 1);
    assert.equal(p.zustand.lauscher.visibilitychange.length, 1);
    assert.equal(p.versionsAbrufe().length, 1);
});

test('das Portal bleibt offen, der Server bekommt ein Update: der Hinweis erscheint von selbst', async () => {
    const p = ladePortal();
    p.App.starteVersionspruefung();
    await p.App.ersteVersionspruefung;
    assert.equal(p.hinweisSichtbar(), false);
    p.zustand.server = stand('20261119a', MORGEN, HEUTE);
    await p.zustand.uhren[0].fn();
    assert.equal(p.hinweisSichtbar(), true);
});

// ---------------------------------------------------------------------
// 3d. "Was ist neu"
// ---------------------------------------------------------------------

const startMitUebersicht = async (optionen) => {
    const p = ladePortal(optionen);
    p.App.starteVersionspruefung();
    await p.App.zeigeNeuigkeitenBeimStart();
    return p;
};

test('nach dem Aktualisieren erscheint "Was ist neu" - einmal', async () => {
    const p = await startMitUebersicht({ server: stand('20261118h', HEUTE, GESTERN), gesehen: '20261117a' });
    assert.equal(p.popupOffen(), true);
    assert.match(p.popupInhalt(), /Preventivi im Kostenformular/);
    assert.equal(p.gesehen(), '20261118h');

    const nochmal = await startMitUebersicht({ server: stand('20261118h', HEUTE, GESTERN), gesehen: p.gesehen() });
    assert.equal(nochmal.popupOffen(), false);
});

test('gezeigt wird, was seit dem letzten Mal dazugekommen ist - neueste zuerst', async () => {
    const p = await startMitUebersicht({ server: stand('20261118h', HEUTE, GESTERN, VORGESTERN), gesehen: '20261116c' });
    const inhalt = p.popupInhalt();
    assert.match(inhalt, /Preventivi im Kostenformular/);
    assert.match(inhalt, /Neuer Jahr-Filter/);
    assert.doesNotMatch(inhalt, /Inventar zeigt Namen/);
    assert.ok(inhalt.indexOf('Preventivi im Kostenformular') < inhalt.indexOf('Neuer Jahr-Filter'));
});

test('beim allerersten Mal: nur der neueste Eintrag', async () => {
    const p = await startMitUebersicht({ server: stand('20261118h', HEUTE, GESTERN, VORGESTERN) });
    assert.equal(p.popupOffen(), true);
    assert.match(p.popupInhalt(), /Preventivi im Kostenformular/);
    assert.doesNotMatch(p.popupInhalt(), /Neuer Jahr-Filter|Inventar zeigt Namen/);
    assert.equal(p.gesehen(), '20261118h');
});

test('solange die Seite veraltet ist, erscheint der Hinweis statt der Uebersicht', async () => {
    const p = await startMitUebersicht({ server: stand('20261119a', MORGEN, HEUTE), gesehen: '20261117a' });
    assert.equal(p.hinweisSichtbar(), true);
    assert.equal(p.popupOffen(), false);
    assert.equal(p.gesehen(), '20261117a', 'der Merker bleibt - die Uebersicht kommt nach dem Aktualisieren');
});

test('ohne Verbindung: keine Uebersicht, sie kommt beim naechsten Start', async () => {
    const p = await startMitUebersicht({ server: 'aus', gesehen: '20261117a' });
    assert.equal(p.popupOffen(), false);
    assert.equal(p.gesehen(), '20261117a');
    assert.deepEqual(p.meldungen, []);
});

test('gibt es nichts Neues zu zeigen, bleibt das Popup zu', async () => {
    // Version hochgezaehlt, aber ohne neuen Eintrag fuer die Benutzer
    const p = await startMitUebersicht({ seite: '20261118h', server: stand('20261118h', GESTERN), gesehen: '20261117a' });
    assert.equal(p.popupOffen(), false);
    assert.equal(p.gesehen(), '20261118h');
});

test('ueber die Seitenleiste: alle Eintraege, auch schon gesehene', async () => {
    const p = await startMitUebersicht({ server: stand('20261118h', HEUTE, GESTERN, VORGESTERN), gesehen: '20261118h' });
    assert.equal(p.popupOffen(), false);
    await p.App.zeigeNeuigkeiten(true);
    assert.equal(p.popupOffen(), true);
    for (const text of [/Preventivi im Kostenformular/, /Neuer Jahr-Filter/, /Inventar zeigt Namen/]) {
        assert.match(p.popupInhalt(), text);
    }
});

test('die Uebersicht nennt Datum (TT.MM.JJJJ), Bereich und unten die Version', async () => {
    const p = await startMitUebersicht({ gesehen: '20261117a' });
    assert.match(p.popupInhalt(), /Änderungen vom 18\.11\.2026/);
    assert.match(p.popupInhalt(), /<h3>Projekte<\/h3>/);
    assert.match(p.popupInhalt(), /<li>Preventivi im Kostenformular<\/li>/);
    assert.equal(p.elemente['neuigkeiten-version'].textContent, 'Version 20261118h');
});

test('die Uebersicht kommt in der Sprache des Portals; fehlt sie, auf Deutsch', async () => {
    const italienisch = await startMitUebersicht({ sprache: 'it', gesehen: '20261117a' });
    assert.match(italienisch.popupInhalt(), /<h3>Progetti<\/h3>/);
    assert.match(italienisch.popupInhalt(), /Preventivi im Kostenformular \(it\)/);

    const englisch = await startMitUebersicht({ sprache: 'en', gesehen: '20261117a' });
    assert.match(englisch.popupInhalt(), /<h3>Projects<\/h3>/);

    const nurDeutsch = { version: '20261118h', datum: '2026-11-18', gruppen: [{ titel: { de: 'Projekte' }, punkte: [{ de: 'Nur deutsch', it: '  ' }] }] };
    const luecke = await startMitUebersicht({ sprache: 'it', server: stand('20261118h', nurDeutsch), gesehen: '20261117a' });
    assert.match(luecke.popupInhalt(), /<h3>Projekte<\/h3>/);
    assert.match(luecke.popupInhalt(), /<li>Nur deutsch<\/li>/);
});

test('Texte aus version.json werden als Text gezeigt, nicht als HTML', async () => {
    const boese = eintrag('20261118h', '2026-11-18', '<img src=x onerror=alert(1)> <b>fett</b>');
    boese.gruppen[0].titel = { de: '<script>x</script>' };
    const p = await startMitUebersicht({ server: stand('20261118h', boese), gesehen: '20261117a' });
    assert.doesNotMatch(p.popupInhalt(), /<img src=x|<b>fett|<script>/);
    assert.match(p.popupInhalt(), /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('ein unvollstaendiger Eintrag wirft das Portal nicht um', async () => {
    const kaputt = stand('20261118h', { version: '20261118h' }, { version: '20261117b', datum: 'irgendwann', gruppen: [{ punkte: null }, null] });
    const p = await startMitUebersicht({ server: kaputt, gesehen: '20261116c' });
    assert.equal(p.popupOffen(), true);
    assert.deepEqual(p.meldungen, []);
});

test('Uebersicht von Hand ohne Verbindung: das Popup sagt, dass nichts geladen werden konnte', async () => {
    const p = await startMitUebersicht({ server: 'aus' });
    await p.App.zeigeNeuigkeiten(true);
    assert.equal(p.popupOffen(), true);
    assert.match(p.popupInhalt(), /Die Übersicht konnte nicht geladen werden\./);
});

test('Uebersicht von Hand laedt nach, wenn beim Start keine Verbindung war', async () => {
    const p = await startMitUebersicht({ server: 'aus' });
    p.zustand.server = stand('20261118h', HEUTE);
    await p.App.zeigeNeuigkeiten(true);
    assert.match(p.popupInhalt(), /Preventivi im Kostenformular/);
});

test('im Code des Hinweises steht kein Emoji', () => {
    const quelle = fs.readFileSync(APP_JS, 'utf8');
    const start = quelle.indexOf('    // NEUE VERSION / WAS IST NEU');
    assert.notEqual(start, -1);
    const block = quelle.slice(start, quelle.indexOf('    // PREVENTIVI (Angebote zu geplanten Kosten)', start));
    assert.ok(block.length > 2000);
    assert.doesNotMatch(block, /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
});
