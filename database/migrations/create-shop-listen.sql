-- Migration: Shop-Listen (Nachbau der Excel-Listen im Portal)
-- Datum: 2026-10-05
-- Schritt 1: "Kunsthandwerk und Objekte auf Kommission" (Blätter Bestand / Rückgabe / Archiv Verkauf)
--            + Fotodokumentation (für Kommission und später Besitz)
--
-- Spalten 1:1 wie in der Excel (Buchstabe in Klammern). Rechenspalten (G, I, J, K, L, N) werden NICHT
-- gespeichert, sondern wie in der Excel gerechnet – je Zeile mit eigener Regel (z. B. Marge 30/35/40 %).
-- Wo in der Excel ein Wert fest eingetippt statt gerechnet ist, steht er in *_fest und gewinnt.
-- Ist eine Rechenspalte in der Excel leer, ist die Regel leer (NULL) – dann bleibt die Zelle auch im Portal leer.
--
-- Ausführen auf dem Server (einmalig, kann gefahrlos wiederholt werden):
--   sudo -u postgres psql -d DATENBANKNAME -f database/migrations/create-shop-listen.sql

BEGIN;

CREATE TABLE IF NOT EXISTS shop_kommission (
    id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    blatt                    text NOT NULL DEFAULT 'bestand' CHECK (blatt IN ('bestand', 'rueckgabe', 'archiv')),
    position                 integer NOT NULL DEFAULT 0,   -- Reihenfolge wie in der Excel

    kuenstler                text,          -- (A) Kunsthandwerker*in – wie in der Excel nur in der ersten Zeile einer Gruppe
    kuenstler_gruppe         text,          -- (A) nach unten aufgefüllt, für Filter und Gruppierung
    objekt                   text,          -- (B) Objekt
    beschreibung             text,          -- (C) Material / Beschreibung
    lieferdatum              text,          -- (D) Lieferdatum (ein oder mehrere Daten, als Text wie eingegeben)
    lief_stk                 numeric(14,4), -- (E) Lief.Stk.
    lief_stk_formel          text,          --     z.B. "=5+5"
    verkauf_stk              numeric(14,4), -- (F) Verkauf Stk.
    verkauf_stk_formel       text,
    depot_fest               numeric(14,4), -- (G) Depot Stk. = E − F (nur gesetzt, wenn fest eingetippt)
    kuenstlerpreis           numeric(14,4), -- (H) Künstlerpreis/Stück
    kuenstlerpreis_formel    text,
    i_faktor                 numeric(10,4), -- (I) Künstlerpreis inkl. IVA = H × i_faktor (1,22 / 1,04 INPS / leer)
    i_fest                   numeric(14,4),
    j_basis                  text DEFAULT 'H' CHECK (j_basis IN ('H', 'I')),  -- (J) Totale Künstler = Basis × F
    j_fest                   numeric(14,4),
    k_basis                  text DEFAULT 'H' CHECK (k_basis IN ('H', 'I')),  -- (K) Preis + Marge = Basis × k_faktor
    k_faktor                 numeric(10,4) DEFAULT 1.4,
    k_fest                   numeric(14,4),
    l_faktor                 numeric(10,4) DEFAULT 1.22,  -- (L) VK lt. Berechnung = K × l_faktor
    l_fest                   numeric(14,4),
    vk_vereinbart            numeric(14,4), -- (M) VERKAUFSPREIS vereinbart
    vk_vereinbart_formel     text,
    n_basis                  text DEFAULT 'M' CHECK (n_basis IN ('M', 'L')),  -- (N) VK TOTALE = Basis × F
    n_fest                   numeric(14,4),
    abrechnung               text,          -- (P) Abrechnung (H, Re+IVA, Re-IVA, Q, a …)
    kontakt                  text,          -- (Q) Kontakt
    datum_letzte_rechnung    text,          -- (R) Datum letzte Rechnungsstellung
    datum_rueckgabe_verkauf  text,          -- (S) Datum Rückgabe/Verkauf
    info                     text,          -- (T) Website / Geschichte / Projekt / Info
    markierung               jsonb NOT NULL DEFAULT '{}'::jsonb,  -- z.B. {"rot": ["B","C"]} = rote Schrift wie in der Excel
    text_zellen              jsonb NOT NULL DEFAULT '{}'::jsonb,  -- Text in Zahlen-/Rechenspalten, z.B. {"N": "f"} – wird 1:1 angezeigt
    excel_herkunft           text,          -- z.B. "Bestand!12" (Zeile in der Original-Excel)

    created_at               timestamptz DEFAULT now(),
    updated_at               timestamptz DEFAULT now(),
    created_by               uuid,
    updated_by               uuid
);

CREATE INDEX IF NOT EXISTS idx_shop_kommission_blatt ON shop_kommission (blatt, position);

COMMENT ON TABLE shop_kommission IS 'Kunsthandwerk und Objekte auf Kommission – Nachbau der Excel-Liste (Blätter Bestand/Rückgabe/Archiv Verkauf)';

-- Fotodokumentation (Spalte O der Kommission-Liste, später auch Besitz-Liste)
CREATE TABLE IF NOT EXISTS shop_fotos (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    liste       text NOT NULL CHECK (liste IN ('kommission', 'besitz')),
    eintrag_id  uuid NOT NULL,
    pfad        text NOT NULL,             -- relativer Pfad im Storage, z.B. "shop-fotos/abc.jpg"
    dateiname   text,
    sortierung  integer NOT NULL DEFAULT 0,
    created_at  timestamptz DEFAULT now(),
    created_by  uuid
);

CREATE INDEX IF NOT EXISTS idx_shop_fotos_eintrag ON shop_fotos (liste, eintrag_id, sortierung);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kunstmeran_app') THEN
        GRANT ALL PRIVILEGES ON TABLE shop_kommission, shop_fotos TO kunstmeran_app;
    END IF;
END $$;

COMMIT;

SELECT table_name, COUNT(*) AS spalten
FROM information_schema.columns
WHERE table_name IN ('shop_kommission', 'shop_fotos')
GROUP BY table_name;
