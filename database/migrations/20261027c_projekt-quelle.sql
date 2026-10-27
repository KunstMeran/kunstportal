-- =====================================================================
-- Woher die Projektzuordnung einer Buchung stammt
-- =====================================================================
--
-- Gewuenscht am 27.10.2026: "wenn es datev- auf eine andere
-- kostenstelle d.h. auf ein anderes projekt verweist dann soll das
-- verwendet werden".
--
-- Eine Buchung kann auf drei Wegen zu ihrem Projekt kommen:
--
--   datev  Der Export hat eine Kostenstelle mitgeliefert (Spalte
--          "Centro di costo"). Das ist die Zuordnung aus der
--          Buchhaltung.
--   regel  Die Bilanzkonten eines internen Projekts haben sie
--          eingesammelt (project_konten, 20261027b).
--   hand   Jemand hat sie in der Oberflaeche zugewiesen.
--
-- Ohne diese Unterscheidung laesst sich die gewuenschte Rangfolge
-- nicht umsetzen. Bisher galt nur "projekt_id ist gesetzt oder nicht":
-- eine von der Kontenregel eingesammelte Buchung sah genauso aus wie
-- eine von Hand zugewiesene, und wenn DATEV spaeter doch eine
-- Kostenstelle liefert, wuesste niemand, ob er sie ueberschreiben
-- darf.
--
-- Mit der Spalte gilt: DATEV schlaegt die Regel, die Regel fuellt nur
-- Leeres, und von Hand Zugewiesenes bleibt unangetastet.
--
-- Bestandszeilen bekommen bewusst KEINEN Wert. NULL heisst "nicht
-- bekannt" und wird wie "hand" behandelt, also nicht ueberschrieben.
-- Alles andere waere geraten: in projekt_id steht heute beides
-- nebeneinander, aus dem Import und von Hand, und das ist im
-- Nachhinein nicht zu trennen.
--
-- Mehrfach einspielbar.
-- =====================================================================

ALTER TABLE datev_bookings
    ADD COLUMN IF NOT EXISTS projekt_quelle text;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'datev_bookings_projekt_quelle_check'
    ) THEN
        ALTER TABLE datev_bookings
            ADD CONSTRAINT datev_bookings_projekt_quelle_check
            CHECK (projekt_quelle IS NULL OR projekt_quelle IN ('datev', 'regel', 'hand'));
        RAISE NOTICE 'Pruefung datev_bookings_projekt_quelle_check angelegt.';
    ELSE
        RAISE NOTICE 'Pruefung datev_bookings_projekt_quelle_check war schon vorhanden.';
    END IF;
END $$;

COMMENT ON COLUMN datev_bookings.projekt_quelle IS
    'Woher projekt_id stammt: datev (Kostenstelle aus dem Export), regel (Bilanzkonten eines Projekts), hand (in der Oberflaeche zugewiesen). NULL = unbekannt, wird wie hand behandelt und nicht ueberschrieben.';

-- Nur Zeilen mit Zuordnung sind interessant - der Index bleibt klein.
CREATE INDEX IF NOT EXISTS idx_datev_bookings_projekt_quelle
    ON datev_bookings (projekt_quelle)
 WHERE projekt_quelle IS NOT NULL;

DO $$
DECLARE
    mit_projekt integer;
BEGIN
    SELECT count(*) INTO mit_projekt
      FROM datev_bookings
     WHERE deleted_at IS NULL AND COALESCE(projekt_id, '') <> '';
    RAISE NOTICE 'Buchungen mit Projektzuordnung: % - sie behalten projekt_quelle NULL (unbekannt) und werden nicht ueberschrieben.', mit_projekt;
END $$;
