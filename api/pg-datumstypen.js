/**
 * Datums-Spalten als reinen Text ausliefern.
 *
 * node-postgres wandelt eine `date`-Spalte standardmaessig in ein
 * JavaScript-Date um. Das Date hat lokale Mitternacht als Zeit, und
 * JSON.stringify schreibt es als UTC-Zeitstempel:
 *
 *   DB:  2026-01-01          (Typ date, keine Uhrzeit, keine Zeitzone)
 *   API: "2025-12-31T23:00:00.000Z"
 *
 * Daraus folgen zwei Fehler, die beide schon aufgetreten sind:
 *
 *  1. <input type="date"> akzeptiert ausschliesslich "YYYY-MM-DD" und
 *     verwirft jeden anderen Wert still. Das Feld bleibt leer, obwohl
 *     ein Datum gespeichert ist - der Benutzer muss es neu eingeben.
 *  2. Wer den String abschneidet (substring(0, 10)) landet einen Tag
 *     zu frueh, weil der UTC-Zeitstempel noch im Vortag liegt.
 *
 * In api/routes/funding-sources.js wurde das bisher pro Abfrage mit
 * `faellig_am::text` umgangen. Dieser Parser loest es ein einziges Mal
 * fuer alle Tabellen: date-Spalten kommen als "YYYY-MM-DD" an, genau so
 * wie sie in der Datenbank stehen.
 *
 * `timestamp` und `timestamptz` bleiben unberuehrt - dort ist die
 * Uhrzeit fachlich gewollt (created_at, updated_at, deleted_at).
 *
 * Muss vor der ersten Abfrage geladen werden; setTypeParser wirkt
 * global auf das pg-Modul, nicht auf einen einzelnen Pool.
 */
const { types } = require('pg');

const OID_DATE = 1082;

types.setTypeParser(OID_DATE, (wert) => wert);

module.exports = { OID_DATE };
