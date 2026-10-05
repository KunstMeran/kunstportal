-- Migration: Liquiditätsplanung – Kontostände und Raten für Einnahmen
-- Datum: 2026-10-05
-- Beschreibung:
--   1. liquiditaet_kontostaende: echter Saldo je Bankkonto/Kassa zu einem Stichtag
--      (Startwert der Liquiditätsplanung, regelmäßig nachtragen)
--   2. einnahmen_raten: erwartete Zahlungseingänge je Einnahme (funding_sources),
--      z.B. "Gemeinde Meran ordentl. Beitrag" in 2 Raten
--   3. liquiditaet_positionen: sonstige Planpositionen (Pacht Bar, Shop, Kredit, Tilgung …),
--      einmalig oder wiederkehrend
--
-- Ausführen auf dem Server (einmalig):
--   sudo -u postgres psql -d kunstmeran -f database/migrations/create-liquiditaet-tabellen.sql
--   (DB-Name prüfen mit: sudo -u postgres psql -l)
-- Die Migration kann gefahrlos mehrfach ausgeführt werden (IF NOT EXISTS).

BEGIN;

-- ============================================
-- 1. Kontostände
-- ============================================
CREATE TABLE IF NOT EXISTS liquiditaet_kontostaende (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    stichtag    date NOT NULL,                 -- Datum des Kontoauszugs
    konto       text NOT NULL,                 -- z.B. "Raiffeisen Hauptkonto", "Kassa"
    saldo       numeric(12,2) NOT NULL,        -- Kontostand in EUR (negativ = Überziehung)
    notiz       text,
    created_at  timestamptz DEFAULT now(),
    updated_at  timestamptz DEFAULT now(),
    created_by  uuid,
    updated_by  uuid,
    UNIQUE (stichtag, konto)                   -- pro Konto ein Saldo je Stichtag
);

CREATE INDEX IF NOT EXISTS idx_liquiditaet_kontostaende_stichtag
    ON liquiditaet_kontostaende (stichtag DESC);

COMMENT ON TABLE liquiditaet_kontostaende IS 'Kontostände je Bankkonto/Kassa zu einem Stichtag – Startwert der Liquiditätsplanung';

-- ============================================
-- 2. Raten je Einnahme
-- ============================================
CREATE TABLE IF NOT EXISTS einnahmen_raten (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    funding_source_id  uuid NOT NULL REFERENCES funding_sources(id) ON DELETE CASCADE,
    faellig_am         date NOT NULL,          -- erwarteter Zahlungseingang
    betrag             numeric(12,2) NOT NULL, -- Betrag der Rate in EUR
    erhalten           boolean NOT NULL DEFAULT false,
    erhalten_am        date,                   -- tatsächlicher Eingang
    notiz              text,
    created_at         timestamptz DEFAULT now(),
    updated_at         timestamptz DEFAULT now(),
    created_by         uuid,
    updated_by         uuid
);

CREATE INDEX IF NOT EXISTS idx_einnahmen_raten_funding_source
    ON einnahmen_raten (funding_source_id);
CREATE INDEX IF NOT EXISTS idx_einnahmen_raten_faellig
    ON einnahmen_raten (faellig_am);

COMMENT ON TABLE einnahmen_raten IS 'Erwartete Zahlungseingänge (Raten) je Einnahme – für die Liquiditätsplanung';

-- ============================================
-- 3. Sonstige Planpositionen
-- ============================================
CREATE TABLE IF NOT EXISTS liquiditaet_positionen (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bezeichnung   text NOT NULL,                 -- z.B. "Pacht Bar", "Kredit Tilgung"
    richtung      text NOT NULL CHECK (richtung IN ('einzahlung', 'auszahlung')),
    betrag        numeric(12,2) NOT NULL CHECK (betrag >= 0),  -- Betrag je Zahlung in EUR
    start_datum   date NOT NULL,                 -- erste (oder einzige) Zahlung
    wiederholung  text NOT NULL DEFAULT 'einmalig'
                  CHECK (wiederholung IN ('einmalig', 'monatlich', 'quartalsweise', 'halbjaehrlich', 'jaehrlich')),
    end_datum     date,                          -- letzte Zahlung (leer = unbefristet)
    notiz         text,
    created_at    timestamptz DEFAULT now(),
    updated_at    timestamptz DEFAULT now(),
    created_by    uuid,
    updated_by    uuid
);

COMMENT ON TABLE liquiditaet_positionen IS 'Sonstige Ein-/Auszahlungen für die Liquiditätsplanung (einmalig oder wiederkehrend)';

-- ============================================
-- 4. Rechte für den App-User (falls vorhanden)
-- ============================================
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kunstmeran_app') THEN
        GRANT ALL PRIVILEGES ON TABLE liquiditaet_kontostaende, einnahmen_raten, liquiditaet_positionen TO kunstmeran_app;
    END IF;
END $$;

COMMIT;

-- Kontrolle
SELECT table_name, COUNT(*) AS spalten
FROM information_schema.columns
WHERE table_name IN ('liquiditaet_kontostaende', 'einnahmen_raten', 'liquiditaet_positionen')
GROUP BY table_name;
