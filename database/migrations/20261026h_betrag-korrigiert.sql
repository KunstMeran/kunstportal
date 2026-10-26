-- =====================================================================
-- Rechnungsbetrag von Hand korrigieren - ohne den DATEV-Wert zu
-- ueberschreiben
-- =====================================================================
--
-- Gemeldet von Barbara am 26.10.2026: "Euren Betrag kann ich nicht
-- aendern, gell?" Sie braucht das in zwei Faellen:
--
--   1. Honorarnoten, bei denen der importierte Betrag nicht dem
--      entspricht, was tatsaechlich an Kosten anfaellt.
--   2. Rechnungen mit teilweise nicht absetzbarer Mehrwertsteuer
--      (Telefon 50 %, Repraesentationsspesen). Beispiel aus dem
--      Gespraech: Rechnung 39,44 netto, tatsaechliche Kosten 43,78 -
--      der nicht absetzbare MwSt-Anteil wird zu Kosten. Im Portal soll
--      der volle Kostenbetrag stehen.
--
-- Warum eine neue Spalte und nicht einfach betrag ueberschreiben:
--
--   Der Duplikat-Schluessel des Excel-Imports ist
--   dokument_nr|datum|betrag|konto_nr (siehe generateBookingKey in
--   public/js/excel-import-service.js), und der UNIQUE-Index
--   idx_unique_datev_booking_v2 enthaelt betrag ebenfalls. Wer betrag
--   von Hand aendert, macht die Buchung fuer den naechsten Import
--   unkenntlich - dieselbe DATEV-Zeile kaeme als neue Buchung ein
--   zweites Mal herein. Deshalb bleibt betrag unberuehrt der Wert aus
--   DATEV, und die Korrektur steht daneben.
--
--   Zweiter Grund: der DATEV-Wert bleibt sichtbar. Barbara stimmt mit
--   dem Steuerberater ab; eine Korrektur, die das Original loescht,
--   ist bei der naechsten Rueckfrage nicht mehr nachvollziehbar.
--
-- betrag_effektiv ist eine generierte Spalte. Damit liefert jedes
-- bestehende SELECT * den zu verwendenden Wert mit, ohne dass jede
-- Abfrage ein COALESCE braucht, und es kann nicht passieren, dass eine
-- Stelle die Korrektur beruecksichtigt und eine andere nicht.
--
-- Die Spalte ist STORED (PostgreSQL kennt keine virtuellen generierten
-- Spalten) und damit indizierbar und ohne Aufschlag lesbar.
--
-- Rechte: die Anwendungsrolle hat ihre Rechte pro Tabelle, nicht pro
-- Spalte - fuer neue Spalten einer bestehenden Tabelle ist also nichts
-- nachzuziehen (siehe 20261026g_rechte-nachziehen.sql).
--
-- Mehrfach einspielbar. Ohne eigenes BEGIN/COMMIT - der
-- Migrations-Runner fasst die Datei ein, siehe
-- scripts/server/README-migrationen.md.
-- =====================================================================

ALTER TABLE datev_bookings
    ADD COLUMN IF NOT EXISTS betrag_korrigiert numeric,
    ADD COLUMN IF NOT EXISTS betrag_korrigiert_am timestamptz,
    ADD COLUMN IF NOT EXISTS betrag_korrigiert_von uuid;

COMMENT ON COLUMN datev_bookings.betrag_korrigiert IS
    'Von Hand gesetzter Netto-Betrag. NULL = es gilt der Wert aus DATEV (betrag). Niemals vom Import geschrieben.';
COMMENT ON COLUMN datev_bookings.betrag_korrigiert_am IS
    'Wann die Korrektur gesetzt wurde. Warum, gehoert in die Notiz der Buchung - dafuer gibt es kein zweites Feld.';
COMMENT ON COLUMN datev_bookings.betrag IS
    'Netto-Betrag aus DATEV. Unveraendert, weil Duplikat-Erkennung und UNIQUE-Index darauf aufbauen. Zu rechnen ist mit betrag_effektiv.';

-- --------------------------------------------------------------------
-- betrag_effektiv: der Wert, mit dem gerechnet wird
-- --------------------------------------------------------------------
-- Eine generierte Spalte laesst sich nicht per ALTER aendern, nur neu
-- anlegen. Darum erst pruefen, ob sie bereits existiert.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_name = 'datev_bookings'
           AND column_name = 'betrag_effektiv'
    ) THEN
        ALTER TABLE datev_bookings
            ADD COLUMN betrag_effektiv numeric
            GENERATED ALWAYS AS (COALESCE(betrag_korrigiert, betrag)) STORED;

        COMMENT ON COLUMN datev_bookings.betrag_effektiv IS
            'Netto-Betrag, mit dem gerechnet wird: die Korrektur, sonst der DATEV-Wert. Generiert, nicht beschreibbar.';

        RAISE NOTICE 'betrag_effektiv angelegt.';
    ELSE
        RAISE NOTICE 'betrag_effektiv war schon vorhanden - unveraendert.';
    END IF;
END $$;

-- --------------------------------------------------------------------
-- Was der Import nicht anfasst
-- --------------------------------------------------------------------
-- Der Excel-Import legt ausschliesslich neue Zeilen an (INSERT, siehe
-- api/routes/datev.js, POST /import) und schreibt betrag_korrigiert
-- nie. Eine Handkorrektur kann vom Import also nicht verloren gehen.
-- Sollte der Import spaeter auf Upsert umgebaut werden, muss
-- betrag_korrigiert ausdruecklich aus der Liste der aktualisierten
-- Spalten herausgehalten werden.
