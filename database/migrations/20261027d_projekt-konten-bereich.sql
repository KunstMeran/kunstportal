-- =====================================================================
-- Kontenbereiche statt nur einzelner Konten
-- =====================================================================
--
-- Gewuenscht am 27.10.2026: "hier sollte man eigentlich beim projekt
-- intern eine range auswaehlen koennen konto von bis oder das konto
-- das das und das also vielleicht mit flags?".
--
-- Bisher stand in project_konten genau ein Muster pro Zeile -
-- "2211" oder "22%". Fuer "alle Konten von 600000 bis 609999" haette
-- man entweder zehn Muster eintragen oder ein zu grobes "60%" nehmen
-- muessen. Eine Zeile kann jetzt entweder ein Muster ODER einen
-- Bereich von-bis enthalten; beide Formen lassen sich beliebig
-- mischen ("das Konto, das und der Bereich dazwischen").
--
-- Verglichen wird ueber den Praefix, nicht numerisch: Kontonummern
-- sind Text und unterschiedlich lang (600151051 neben 6800). Die
-- Grenze bestimmt, wie weit verglichen wird - "600" bis "679" trifft
-- 600151051 ebenso wie 6050, "600000" bis "679999" vergleicht sechs
-- Stellen. Numerisch waere es falsch: 6800 ist als Zahl kleiner als
-- 600151051, als Konto aber ein ganz anderer Bereich.
--
-- Die Pruefung steckt in projekt_konto_trifft(), damit die drei
-- Abfragen in api/routes/projects.js nicht jede ihre eigene Variante
-- bekommen und auseinanderlaufen.
--
-- Mehrfach einspielbar.
-- =====================================================================

ALTER TABLE project_konten
    ADD COLUMN IF NOT EXISTS konto_von text,
    ADD COLUMN IF NOT EXISTS konto_bis text;

ALTER TABLE project_konten
    ALTER COLUMN konto_pattern DROP NOT NULL;

COMMENT ON COLUMN project_konten.konto_von IS
    'Untere Grenze eines Kontenbereichs (einschliesslich). Nur gesetzt, wenn konto_pattern leer ist.';
COMMENT ON COLUMN project_konten.konto_bis IS
    'Obere Grenze eines Kontenbereichs (einschliesslich). Verglichen wird ueber den Praefix, siehe projekt_konto_trifft().';

-- Entweder Muster oder Bereich - nie beides, nie nichts.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'project_konten_form'
           AND conrelid = 'project_konten'::regclass
    ) THEN
        ALTER TABLE project_konten
            ADD CONSTRAINT project_konten_form CHECK (
                (konto_pattern IS NOT NULL AND konto_von IS NULL AND konto_bis IS NULL)
                OR (konto_pattern IS NULL AND konto_von IS NOT NULL AND konto_bis IS NOT NULL)
            );
        RAISE NOTICE 'CHECK project_konten_form angelegt.';
    ELSE
        RAISE NOTICE 'CHECK project_konten_form war schon da.';
    END IF;
END $$;

-- Ein Bereich soll pro Projekt nur einmal drinstehen. Das bisherige
-- UNIQUE (project_id, konto_pattern) greift dafuer nicht: NULL ist in
-- einem UNIQUE nicht gleich NULL.
CREATE UNIQUE INDEX IF NOT EXISTS idx_project_konten_bereich
    ON project_konten (project_id, konto_von, konto_bis)
 WHERE konto_von IS NOT NULL;

-- --------------------------------------------------------------------
-- Trifft diese Zeile das Konto?
-- --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projekt_konto_trifft(
    konto text, muster text, von text, bis text
) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE
        WHEN konto IS NULL OR konto = '' THEN false
        WHEN muster IS NOT NULL THEN konto LIKE muster
        WHEN von IS NOT NULL AND bis IS NOT NULL THEN
            left(konto, length(von)) >= von AND left(konto, length(bis)) <= bis
        ELSE false
    END
$$;

COMMENT ON FUNCTION projekt_konto_trifft(text, text, text, text) IS
    'Trifft eine Zeile aus project_konten das Konto? Muster mit LIKE, Bereich ueber den Praefix. Eine Stelle, damit die Abfragen in der API nicht auseinanderlaufen.';

DO $$
DECLARE
    rolle text;
BEGIN
    FOR rolle IN
        SELECT rolname FROM pg_roles
         WHERE rolname IN ('kunstmeran_app', 'kunstmeran')
    LOOP
        EXECUTE format('GRANT EXECUTE ON FUNCTION projekt_konto_trifft(text, text, text, text) TO %I', rolle);
    END LOOP;
END $$;

-- --------------------------------------------------------------------
-- Probe
-- --------------------------------------------------------------------
DO $$
BEGIN
    IF NOT projekt_konto_trifft('600151051', NULL, '600000', '679999') THEN
        RAISE WARNING 'Bereichspruefung stimmt nicht: 600151051 sollte in 600000-679999 liegen';
    END IF;
    IF projekt_konto_trifft('680100', NULL, '600000', '679999') THEN
        RAISE WARNING 'Bereichspruefung stimmt nicht: 680100 liegt nicht in 600000-679999';
    END IF;
    IF NOT projekt_konto_trifft('2211', '22%', NULL, NULL) THEN
        RAISE WARNING 'Musterpruefung stimmt nicht: 2211 sollte auf dem Muster 22 Prozent liegen';
    END IF;
END $$;
