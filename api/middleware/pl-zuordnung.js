// Zuordnung einer Kostenzeile: PL oder Person (22.12.2026)
//
// Wunsch Adriana Ghimp: eine Ausgabe auch einer bestimmten Person
// zuordnen, deren Name von Hand eingetragen wird - auch wenn sie im
// Projekt kein PL ist.
//
// costs und datev_bookings haben dafuer zwei Spalten:
//   pl_category  'PL1' | 'PL2' | 'PL3'
//   pl_person    Name einer anderen Person
//
// Eine Zeile gehoert hoechstens zu einem von beiden. Die Oberflaeche
// schickt nur, was gewaehlt wurde; das jeweils andere Feld leert diese
// Funktion. So stimmt es auch, wenn ein Browser noch die Seite von vor
// dem Update zeigt und pl_person gar nicht kennt.
//
// Spalten: database/migrations/20261222_kosten-person.sql

const { spaltenDerTabelle } = require('./spalten');

const MAX_LAENGE = 120;

/**
 * Bereinigt pl_category/pl_person in einem Request-Body.
 *
 *   pl_person mit Namen   -> pl_category wird geleert
 *   pl_category gesetzt   -> pl_person wird geleert
 *   beides leer           -> beides leer (keine Zuordnung)
 *   keines im Body        -> nichts aendern
 *
 * @param {object} db - Pool oder Client
 * @param {string} tabelle - 'costs' oder 'datev_bookings'
 * @param {object} daten - Request-Body, wird veraendert und zurueckgegeben
 * @throws {Error} mit status 400, wenn der Name zu lang ist
 */
async function ordnePlZuordnung(db, tabelle, daten) {
    const hatPl = daten.pl_category !== undefined;
    const hatPerson = daten.pl_person !== undefined;
    if (!hatPl && !hatPerson) return daten;

    // Vor der Migration gibt es die Spalte noch nicht - dann bleibt es
    // beim bisherigen Verhalten statt "Unbekannte Spalte"
    const schema = await spaltenDerTabelle(db, tabelle);
    if (!schema.map.has('pl_person')) return daten;

    const person = String(daten.pl_person ?? '').replace(/\s+/g, ' ').trim();
    if (person.length > MAX_LAENGE) {
        const err = new Error(`Name der Person ist zu lang (hoechstens ${MAX_LAENGE} Zeichen)`);
        err.status = 400;
        throw err;
    }

    if (person) {
        daten.pl_person = person;
        daten.pl_category = null;
    } else {
        daten.pl_person = null;
        // Nur pl_person geleert: ein gesetzter PL bleibt unberuehrt
        if (hatPl) daten.pl_category = daten.pl_category || null;
    }
    return daten;
}

module.exports = { ordnePlZuordnung, MAX_LAENGE };
