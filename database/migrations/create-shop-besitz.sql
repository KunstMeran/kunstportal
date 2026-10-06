-- Migration: Shop-Listen Schritt 2 – "Kunsthandwerk und Objekte im Besitz"
-- Datum: 2026-10-05
--
-- Spalten 1:1 wie in der Excel (Buchstabe in Klammern). Rechenspalten F, I, K, L werden NICHT gespeichert,
-- sondern wie in der Excel gerechnet:  F = D − E,  I = D × H,  K = J × E (+ Korrektur),  L = F × H
-- Wo in der Excel ein Wert fest eingetippt ist, steht er in *_fest und gewinnt.
-- Fotos (Spalte Q) liegen in shop_fotos mit liste = 'besitz'.
--
-- Ausführen auf dem Server (einmalig, kann gefahrlos wiederholt werden):
--   sudo -u postgres psql -d DATENBANKNAME -f database/migrations/create-shop-besitz.sql

BEGIN;

CREATE TABLE IF NOT EXISTS shop_besitz (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    position            integer NOT NULL DEFAULT 0,   -- Reihenfolge wie in der Excel

    objekt              text,           -- (A) Objekt
    beschreibung        text,           -- (B) Beschreibung
    hersteller          text,           -- (C) Hersteller*in
    stueckzahl          numeric(14,4),  -- (D) Stückzahl
    stueckzahl_formel   text,           --     z.B. "=5+10"
    verkauf             numeric(14,4),  -- (E) Verkauf
    verkauf_formel      text,
    depot_fest          numeric(14,4),  -- (F) Depot = D − E (nur gesetzt, wenn fest eingetippt)
    besitz              text,           -- (G) Besitz KH/Kommission: b / k / x
    ep                  numeric(14,4),  -- (H) EP / St. (inkl. IVA)
    ep_formel           text,           --     z.B. "=58.82*0.6*1.22"
    i_fest              numeric(14,4),  -- (I) Totale EP = D × H
    vp                  numeric(14,4),  -- (J) VP/St (inkl. IVA)
    vp_formel           text,
    k_fest              numeric(14,4),  -- (K) Totale VP = J × E
    k_korrektur         numeric(14,4),  --     z.B. −100 bei "=SUM(J*E)-100"
    l_fest              numeric(14,4),  -- (L) Totale Warenwert = F × H
    datum_eingang       text,           -- (M) Datum Eingang (ein oder mehrere Daten, als Text wie eingegeben)
    datum_ausgang       text,           -- (N) Datum Ausgang
    verkaufsart         text,           -- (O) Verkauf: f / rv / av
    standort            text,           -- (P) Standort: SPS / Shop / Keller / WS …
    zusatzinfo          text,           -- (R) Zusatzinfo
    notizen_rechts      jsonb NOT NULL DEFAULT '{}'::jsonb,  -- Notizen rechts neben der Tabelle (Excel-Spalten S–X)
    markierung          jsonb NOT NULL DEFAULT '{}'::jsonb,  -- {"hintergrund": {"D": "#FFFF00"}, "schrift": {"R": "#FF0000"}}
    formate             jsonb NOT NULL DEFAULT '{}'::jsonb,  -- Zahlenformat je Zelle, wo es von der Spalte abweicht
    text_zellen         jsonb NOT NULL DEFAULT '{}'::jsonb,  -- Text in Zahlen-/Rechenspalten ('' = leer wie in der Excel)
    excel_herkunft      text,           -- z.B. "2026!12" (Zeile in der Original-Excel)

    created_at          timestamptz DEFAULT now(),
    updated_at          timestamptz DEFAULT now(),
    created_by          uuid,
    updated_by          uuid
);

CREATE INDEX IF NOT EXISTS idx_shop_besitz_position ON shop_besitz (position);

COMMENT ON TABLE shop_besitz IS 'Kunsthandwerk und Objekte im Besitz – Nachbau der Excel-Liste (Blatt 2026)';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kunstmeran_app') THEN
        GRANT ALL PRIVILEGES ON TABLE shop_besitz TO kunstmeran_app;
    END IF;
END $$;

COMMIT;

SELECT COUNT(*) AS spalten FROM information_schema.columns WHERE table_name = 'shop_besitz';
