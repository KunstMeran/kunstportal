-- Migration: PL-Kategorie zu DATEV-Buchungen hinzufügen
-- Datum: 2026-09-27
-- Beschreibung: Ermöglicht die Zuordnung von DATEV-Buchungen zu einem Projektleiter (PL1, PL2, PL3)

-- PL-Kategorie zur datev_bookings Tabelle hinzufügen
ALTER TABLE datev_bookings ADD COLUMN IF NOT EXISTS pl_category VARCHAR(10);

-- Kommentar hinzufügen
COMMENT ON COLUMN datev_bookings.pl_category IS 'Projektleiter-Kategorie: PL1, PL2 oder PL3';

-- Index für schnellere Filterung nach PL
CREATE INDEX IF NOT EXISTS idx_datev_bookings_pl_category ON datev_bookings(pl_category);
