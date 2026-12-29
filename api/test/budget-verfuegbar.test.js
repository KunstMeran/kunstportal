// =====================================================================
// Projektseite: Verfuegbar, Offene Kosten, Kostenstellen mit PL / Person
// =====================================================================
//
// Rueckmeldung Adriana Ghimp, Mail vom 22.12.2026:
//   - "AVAILABLE BUDGET (budget - planned)", ueberall gleich
//   - Budgetliste: Spalte "OPEN COSTS" = planned - actual
//   - Budget nach Kostenstellen: Spalte und Filter PL / Person
//   - Kostenformular: "La categoria qua dovrebbe corrispondere ai centri
//     di costo"
//
// Dazu "nicht geplant": IST-Kosten, die in keinem geplanten Betrag
// stecken. Ohne den Hinweis verschwaenden sie aus dem Vergleich.
// =====================================================================

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const JS = path.join(__dirname, '..', '..', 'public', 'js');

const KOSTENTYPEN = [
    { id: '2301', name: 'Strom', gruppe: '2300 Haus', active: true },
    { id: '2302', name: 'Miete', gruppe: '2300 Haus', active: true },
    { id: '5105', name: 'Produktionskosten', gruppe: '5000 Ausstellungen', active: true },
    { id: '5101', name: 'Honorare', gruppe: '5000 Ausstellungen', active: true },
    { id: '5110', name: 'Transport', gruppe: '5000 Ausstellungen', active: true }
];

function ladeApp() {
    const elemente = {};
    const element = () => ({ value: '', innerHTML: '', textContent: '', style: {}, hidden: false });
    const sandbox = {
        document: {
            addEventListener() {}, querySelectorAll: () => [], querySelector: () => null,
            getElementById: (id) => (elemente[id] = elemente[id] || element()),
            // escapeHtml() setzt textContent und liest innerHTML
            createElement: () => ({
                style: {},
                set textContent(t) {
                    this.innerHTML = String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                }
            })
        },
        window: { addEventListener() {}, removeEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { language: 'de' }
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    for (const [datei, name] of [['data.js', 'DataManager'], ['app.js', 'App']]) {
        vm.runInContext(fs.readFileSync(path.join(JS, datei), 'utf8') + `\n;globalThis.${name} = ${name};`, sandbox, { filename: datei });
    }
    const { App, DataManager } = sandbox;
    DataManager.getCostTypes = () => KOSTENTYPEN;
    DataManager.getActiveCostTypes = () => KOSTENTYPEN;
    App.allUsers = [{ username: 'k', displayName: 'Kristina K' }, { username: 'a', displayName: 'Anna Z' }];

    App.currentProject = { id: 'p', budget: 10000, budgetPl1: 8000, budgetPl2: 2000, pl1: 'k', pl2: 'a' };
    App.currentBudgetPositionen = [
        { kostentyp_id: '5105', pl_category: 'PL1', betrag: '8000.00' },
        { kostentyp_id: '5110', pl_category: 'PL2', betrag: '2000.00' }
    ];
    App.currentProjectManuelleKosten = [
        { id: 'g1', type: 'geplant', plCategory: 'PL1', category: 'Produktionskosten', amount: 5000 },
        { id: 'g2', type: 'geplant', plCategory: 'PL2', category: 'Transport', amount: 1200 },
        { id: 'g3', type: 'geplant', plPerson: 'Paula Beispiel', category: 'Produktionskosten', amount: 300 }
    ];
    App.currentProjectRechnungen = [
        { id: 1, betrag: 3000, plCategory: 'PL1', kostentyp: '5105', kontoNr: '4100' },  // an g1
        { id: 2, betrag: 1500, plCategory: 'PL2', kostentyp: '5110', kontoNr: '4100' },  // an g2: 300 ueber Plan
        { id: 3, betrag: 120, plCategory: 'PL1', kostentyp: '5101', kontoNr: '4100' },   // ohne Position
        { id: 4, betrag: 9999, kontoNr: '6010' }                                          // Einnahme
    ];
    App.currentProjectCostLinks = [
        { planned_cost_id: 'g1', datev_booking_id: 1, amount: '3000.00' },
        { planned_cost_id: 'g2', datev_booking_id: 2, amount: '1500.00' }
    ];
    const buchungen = App.currentProjectRechnungen.slice(0, 3);
    return { App, elemente, buchungen };
}

const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
/** Tabellenzeilen als Text, Zellen mit | getrennt */
const zeilen = (html) => [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].slice(1)
    .map((m) => [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((z) => text(z[1])).join(' | '));

test('Kachel: Verfuegbar = Budget - Geplant, Ungeplantes als Hinweis', () => {
    const { App, elemente, buchungen } = ladeApp();
    App.renderBudgetUebersicht(App.currentProject, App.currentProjectManuelleKosten, buchungen);
    assert.match(elemente['fp-available'].textContent, /^3\.500,00\s€$/);            // 10.000 - 6.500
    // 120 ohne Position + 300 ueber Plan
    assert.match(text(elemente['fp-available-hinweis'].innerHTML), /^nicht geplant: 420,00\s€$/);
    assert.match(text(elemente['fp-budget-bar'].innerHTML), /Geplant 65% davon IST 42% Frei 35%/);
    // zweite Sicht: Budget - IST (alle Rechnungen)
    assert.match(elemente['fp-available-ist'].textContent, /^5\.380,00\s€$/);          // 10.000 - 4.620
    assert.match(text(elemente['fp-ist-bar'].innerHTML), /^IST 46% Frei 54%$/);
});

test('Kachel: mehr geplant als Budget ist negativ und rot; ohne Budget kein Balken', () => {
    const { App, elemente } = ladeApp();
    const geplant = [{ id: 'x', type: 'geplant', amount: 71419.98 }];
    App.currentProjectCostLinks = [];
    App.renderBudgetUebersicht({ budget: 60000 }, geplant, []);
    assert.match(elemente['fp-available'].textContent, /^-11\.419,98\s€$/);           // Beispiel aus der Mail
    assert.equal(elemente['fp-available'].style.color, '#c62828');
    App.renderBudgetUebersicht({ budget: 0 }, geplant, []);
    assert.equal(elemente['fp-available'].textContent, '-');
    assert.equal(elemente['fp-budget-bar'].innerHTML, '');
});

test('Offene Kosten einer Position: Geplant - IST, auch ohne Rechnung und ueber Plan', () => {
    const { App } = ladeApp();
    assert.equal(App.offeneKosten({ betrag: 1200, verknuepftBetrag: 980 }), 220);
    assert.equal(App.offeneKosten({ betrag: 300 }), 300);
    assert.equal(App.offeneKosten({ betrag: 1200, verknuepftBetrag: 1500 }), -300);
    assert.match(App.offenZelle({ betrag: 1200, verknuepftBetrag: 1500 }), /#c62828.*-300,00/);
});

function leiste(App, elemente, filter = {}) {
    elemente['fp-b-filter-pl'] = { value: filter.pl || '' };
    elemente['fp-b-search'] = { value: filter.suche || '' };
    const alle = [
        { betrag: 5000, verknuepftBetrag: 3000, plCategory: 'PL1' },
        { betrag: 1200, verknuepftBetrag: 1500, plCategory: 'PL2' },
        { betrag: 300, verknuepftBetrag: 0, plPerson: 'Paula Beispiel' }
    ];
    App.fpZustand.budget.zeilen = alle.filter((k) => !filter.pl || k.plCategory === filter.pl);
    App.renderProjektKostenSumme('budget');
    return text(elemente['fp-b-costs-summe'].innerHTML).replace(/\u00a0/g, ' ');
}

test('Leiste der Budgetliste: Reihenfolge und Werte wie in der Mail', () => {
    const { App, elemente } = ladeApp();
    assert.equal(leiste(App, elemente),
        'Budget: 10.000,00 € Geplant: 6.500,00 € (3 Einträge) Verfügbar (geplant): 3.500,00 € '
        + 'IST verknüpft: 4.500,00 € Offene Kosten: 2.000,00 € nicht geplant: 420,00 €');
    assert.equal(leiste(App, elemente, { pl: 'PL2' }),
        'Budget PL2: 2.000,00 € Geplant: 1.200,00 € (1 Einträge) Verfügbar (geplant): 800,00 € '
        + 'IST verknüpft: 1.500,00 € Offene Kosten: -300,00 € nicht geplant: 300,00 €');
    assert.doesNotMatch(leiste(App, elemente, { suche: 'x' }), /Verfügbar|Budget:/);
});

function kostenstellen(App, elemente, buchungen, filter = '') {
    elemente['fp-budgetpos-filter'] = { value: filter, innerHTML: '' };
    App.renderBudgetPositionen(App.currentProject, App.currentProjectManuelleKosten, buchungen);
    return zeilen(elemente['fp-budgetpos-inhalt'].innerHTML).map((z) => z.replace(/\u00a0/g, ' '));
}

test('Kostenstellen: PL in eigener Spalte, andere Beteiligte darunter, nichts geht verloren', () => {
    const { App, elemente, buchungen } = ladeApp();
    assert.deepEqual(kostenstellen(App, elemente, buchungen), [
        'Kristina K (PL1) | Summe | 8.000,00 € | 5.300,00 € | 3.000,00 € | 2.700,00 €',
        'Kristina K (PL1) auch Paula Beispiel | 5105 Produktionskosten | 8.000,00 € | 5.300,00 € | 3.000,00 € | 2.700,00 €',
        'Anna Z (PL2) | Summe | 2.000,00 € | 1.200,00 € | 1.500,00 € | 800,00 € nicht geplant: 300,00 €',
        'Anna Z (PL2) | 5110 Transport | 2.000,00 € | 1.200,00 € | 1.500,00 € | 800,00 € nicht geplant: 300,00 €',
        'Ohne Budgetposition | Summe | – | 0,00 € | 120,00 € | –',
        'Kristina K (PL1) | 5101 Honorare | – | 0,00 € | 120,00 € | –',
        'Gesamt | Summe | 10.000,00 € | 6.500,00 € | 4.620,00 € | 3.500,00 € nicht geplant: 420,00 €'
    ]);
    assert.deepEqual([...elemente['fp-budgetpos-filter'].innerHTML.matchAll(/value="([^"]*)"/g)].map((m) => m[1]),
        ['', 'PL1', 'PL2', 'person:Paula Beispiel']);
});

test('Kostenstellen: Filter nach PL und nach Person', () => {
    const { App, elemente, buchungen } = ladeApp();
    const pl2 = kostenstellen(App, elemente, buchungen, 'PL2');
    assert.equal(pl2.length, 3);
    assert.match(pl2[2], /^Gesamt \| Summe \| 2\.000,00 €/);
    assert.deepEqual(kostenstellen(App, elemente, buchungen, 'person:Paula Beispiel'), [
        'Paula Beispiel | 5105 Produktionskosten | – | 300,00 € | 0,00 € | –',
        'Gesamt | Summe | – | 300,00 € | 0,00 € | –'
    ]);
    // Auswahl aus einem anderen Projekt: gibt es hier nicht -> alle
    assert.equal(kostenstellen(App, elemente, buchungen, 'person:Unbekannt').length, 7);
});

test('Kostenstellen ohne Budgetpositionen: Budget des Projekts bzw. des PL in der Gesamtzeile', () => {
    const { App, elemente, buchungen } = ladeApp();
    App.currentBudgetPositionen = [];
    assert.match(kostenstellen(App, elemente, buchungen).pop(), /^Gesamt \| Summe \| 10\.000,00 €/);
    assert.match(kostenstellen(App, elemente, buchungen, 'PL2').pop(), /^Gesamt \| Summe \| 2\.000,00 €/);
});

function kategorien(App, elemente, projekt, gewaehlt) {
    App.fuelleKostenKategorien(projekt, gewaehlt);
    return [...elemente['cost-category'].innerHTML.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)</g)]
        .map((m) => [m[1], !!m[2], m[3]]);
}

test('Kostenformular: Kostenstelle mit Nummer, Wert bleibt der Name, Auswahl nach Projektart', () => {
    const { App, elemente } = ladeApp();
    assert.deepEqual(kategorien(App, elemente, { istAusstellung: true }, 'produktionskosten'), [
        ['', false, 'Bitte wählen...'],
        ['Honorare', false, '5101 Honorare'],
        ['Produktionskosten', true, '5105 Produktionskosten'],
        ['Transport', false, '5110 Transport']
    ]);
    assert.equal(kategorien(App, elemente, { istAusstellung: false }, '').length, 6);
    assert.equal(kategorien(App, elemente, null, '').length, 6);
});

test('Kostenformular: die gespeicherte Kostenstelle geht nie verloren', () => {
    const { App, elemente } = ladeApp();
    // passt nicht zur Ausstellung
    assert.deepEqual(kategorien(App, elemente, { istAusstellung: true }, 'Miete').filter((o) => o[1]), [['Miete', true, '2302 Miete']]);
    // gibt es nicht mehr
    assert.deepEqual(kategorien(App, elemente, null, 'Altes').filter((o) => o[1]), [['Altes', true, 'Altes (nicht mehr verfügbar)']]);
});

test('alle neuen Texte gibt es auf Deutsch, Italienisch und Englisch', () => {
    const schluessel = ['projectLists.invoiceColumn', 'projectLists.openCosts', 'projectLists.openCostsHint',
        'projectLists.unplanned', 'projectLists.unplannedHint', 'budgetPositions.allResponsible',
        'budgetPositions.groupTotal', 'budgetPositions.alsoInvolved', 'projectView.actualOfPlanned', 'fpFilter.field_offen'];
    for (const sprache of ['de', 'it', 'en']) {
        const sandbox = {};
        vm.createContext(sandbox);
        vm.runInContext(fs.readFileSync(path.join(JS, 'translations', `${sprache}.js`), 'utf8')
            + `\n;globalThis.__t = translations_${sprache};`, sandbox);
        const fehlen = schluessel.filter((s) => !s.split('.').reduce((o, teil) => (o || {})[teil], sandbox.__t));
        assert.deepEqual(fehlen, [], sprache);
    }
});
