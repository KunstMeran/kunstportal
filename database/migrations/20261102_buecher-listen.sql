-- Migration: Bücher-Listen (Nachbau der zwei Excel-Listen im Portal)
-- Datum: 2026-11-02
--
--   "2026_Bücher auf KOMMISSION.xlsx"  -> shop_buecher_kommission (Blätter 2026 / Archiv)
--   "2026_Bücher im BESITZ.xlsx"       -> shop_buecher_besitz     (ein Blatt)
--
-- Aufbau wie bei den bestehenden Shop-Listen (create-shop-listen.sql,
-- create-shop-besitz.sql): Eingabespalten 1:1 wie in der Excel,
-- Rechenspalten werden NICHT gespeichert, sondern je Zeile nach der
-- Regel der Excel gerechnet. Wo in der Excel statt einer Formel eine
-- Zahl von Hand steht, liegt sie in *_fest und gewinnt.
--
-- Spalten der Excel in Klammern. Die Rechenregeln:
--   Kommission  H = F − G          (Depot)
--               J = I × G          (Totale EP)
--               M = L × G          (Totale VP)
--   Besitz      I = G − H − J      (Depot; in 15 Zeilen ohne J, siehe i_basis)
--               O = M × G  oder  M × H   (Totale EP, siehe o_basis)
--               P = H × N  oder  H × Q   (Totale VP, siehe p_basis)
--
-- Ausführen (einmalig, wiederholbar):
--   cd api && npm run migrate

BEGIN;

-- ==========================================================
-- Bücher auf Kommission (Blätter "2026" = bestand, "Archiv")
-- ==========================================================
CREATE TABLE IF NOT EXISTS shop_buecher_kommission (
    id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    blatt                   text NOT NULL DEFAULT 'bestand' CHECK (blatt IN ('bestand', 'archiv')),
    position                integer NOT NULL DEFAULT 0,   -- Reihenfolge wie in der Excel

    titel                   text,           -- (A) Titel
    autor                   text,           -- (B) Autor
    verlag                  text,           -- (C) Verlag
    isbn                    text,           -- (D) ISBN-Nr. (als Text: führende Nullen, Leerzeichen, mehrere Nummern)
    lieferdatum             text,           -- (E) Lief.datum (ein oder mehrere Daten, als Text wie eingegeben)
    lief_stk                numeric(14,4),  -- (F) Lief. Stk.
    lief_stk_formel         text,           --     z.B. "=3+2"
    verkauf_stk             numeric(14,4),  -- (G) Verkauf Stk.
    verkauf_stk_formel      text,
    depot_fest              numeric(14,4),  -- (H) Depot Stk. = F − G (nur gesetzt, wenn fest eingetippt)
    ep                      numeric(14,4),  -- (I) Einkaufspreis
    ep_formel               text,           --     z.B. "=L/1,3"
    j_fest                  numeric(14,4),  -- (J) Totale EP = I × G
    prozent                 numeric(10,4),  -- (K) % (Marge/Rabatt, wie in der Excel eingetragen)
    vp                      numeric(14,4),  -- (L) Verkaufspreis
    vp_formel               text,
    m_fest                  numeric(14,4),  -- (M) Totale VP = L × G
    fornitore               text,           -- (N) Fornitore
    kontakt                 text,           -- (O) Kontakt
    ausstellung             text,           -- (P) Ausstellung oder fix
    datum_verkauf_rueckgabe text,           -- (Q) Datum Verkauf/Rückgabe
    datum_letzte_rechnung   text,           -- (R) Datum letzte Rechnung
    info                    text,           -- (S) INFO
    notizen_rechts          jsonb NOT NULL DEFAULT '{}'::jsonb,  -- Notizen rechts neben der Tabelle
    markierung              jsonb NOT NULL DEFAULT '{}'::jsonb,  -- {"hintergrund": {...}, "schrift": {...}} wie in der Excel
    text_zellen             jsonb NOT NULL DEFAULT '{}'::jsonb,  -- Text in Zahlen-/Rechenspalten, z.B. {"I": "unbekannt"}
    excel_herkunft          text,           -- z.B. "2026!12" (Zeile in der Original-Excel)

    created_at              timestamptz DEFAULT now(),
    updated_at              timestamptz DEFAULT now(),
    created_by              uuid,
    updated_by              uuid,
    deleted_at              timestamptz,
    deleted_by              uuid
);

CREATE INDEX IF NOT EXISTS idx_shop_buecher_kommission_blatt
    ON shop_buecher_kommission (blatt, position);
CREATE INDEX IF NOT EXISTS idx_shop_buecher_kommission_aktiv
    ON shop_buecher_kommission (deleted_at) WHERE deleted_at IS NULL;

COMMENT ON TABLE shop_buecher_kommission IS 'Bücher auf Kommission – Nachbau der Excel-Liste (Blätter 2026 / Archiv)';

-- ==========================================================
-- Bücher im Besitz (ein Blatt "2026", Gruppen in Spalte A)
-- ==========================================================
CREATE TABLE IF NOT EXISTS shop_buecher_besitz (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    position            integer NOT NULL DEFAULT 0,

    gruppe              text,           -- (A) Gruppenzeile, nur dort gesetzt: "Eigenproduktionen Kunsthaus", "Andere", "Turris Babel"
    gruppe_zu           text,           -- (A) nach unten aufgefüllt, für Filter und Gruppierung
    titel               text,           -- (A) Titel
    autor               text,           -- (B) Autor
    verlag              text,           -- (C) Verlag
    jahr                text,           -- (D) Jahr (als Text: auch "?" kommt vor)
    isbn                text,           -- (E) ISBN-Nr.
    lieferdatum         text,           -- (F) Lieferdatum
    lief_stk            numeric(14,4),  -- (G) Lief. Stk.
    lief_stk_formel     text,           --     z.B. "=152-8+38"
    verkauf_stk         numeric(14,4),  -- (H) Verkauf Stk.
    verkauf_stk_formel  text,
    depot_fest          numeric(14,4),  -- (I) Depot Stk. = G − H − J (nur gesetzt, wenn fest eingetippt)
    i_basis             text NOT NULL DEFAULT 'GHJ' CHECK (i_basis IN ('GHJ', 'GH')),  -- (I) mit oder ohne Ausgeschieden
    ausgeschieden       numeric(14,4),  -- (J) Ausgeschieden
    ausgeschieden_formel text,
    auf_kommission      numeric(14,4),  -- (K) Auf Kommission
    archiv_shop         numeric(14,4),  -- (L) Archiv Shop
    ep                  numeric(14,4),  -- (M) Einkaufspreis
    ep_formel           text,
    vp                  numeric(14,4),  -- (N) Verkaufspreis
    vp_formel           text,
    o_basis             text NOT NULL DEFAULT 'G' CHECK (o_basis IN ('G', 'H')),  -- (O) Totale EP = M × (G oder H)
    o_fest              numeric(14,4),
    p_basis             text NOT NULL DEFAULT 'N' CHECK (p_basis IN ('N', 'Q')),  -- (P) Totale VP = H × (N oder Q)
    p_fest              numeric(14,4),
    reduzierter_preis   numeric(14,4),  -- (Q) Reduzierter Preis 2025-26
    info                text,           -- (R) INFO
    notizen_rechts      jsonb NOT NULL DEFAULT '{}'::jsonb,  -- Notizen rechts neben der Tabelle (Spalten S–W)
    markierung          jsonb NOT NULL DEFAULT '{}'::jsonb,
    text_zellen         jsonb NOT NULL DEFAULT '{}'::jsonb,
    excel_herkunft      text,

    created_at          timestamptz DEFAULT now(),
    updated_at          timestamptz DEFAULT now(),
    created_by          uuid,
    updated_by          uuid,
    deleted_at          timestamptz,
    deleted_by          uuid
);

CREATE INDEX IF NOT EXISTS idx_shop_buecher_besitz_position
    ON shop_buecher_besitz (position);
CREATE INDEX IF NOT EXISTS idx_shop_buecher_besitz_aktiv
    ON shop_buecher_besitz (deleted_at) WHERE deleted_at IS NULL;

COMMENT ON TABLE shop_buecher_besitz IS 'Bücher im Besitz – Nachbau der Excel-Liste (Blatt 2026)';

-- ==========================================================
-- Fotos: dieselbe Tabelle, zwei Listen mehr
-- ==========================================================
-- Die Buecher-Excels haben keine Spalte Fotodokumentation. Die Listen
-- starten also ohne Fotos; nachgetragen wird am Handy ueber foto.html
-- wie bei den anderen beiden Listen.
ALTER TABLE shop_fotos DROP CONSTRAINT IF EXISTS shop_fotos_liste_check;
ALTER TABLE shop_fotos ADD CONSTRAINT shop_fotos_liste_check
    CHECK (liste IN ('kommission', 'besitz', 'buecher_kommission', 'buecher_besitz'));

-- ==========================================================
-- Verwaiste Fotos: Auffangbecken beim Neu-Einspielen einer Liste
-- ==========================================================
-- Ein Import ersetzt die ganze Liste. Fotos, die im Portal dazugekommen
-- sind, werden ueber Titel/Objekt wieder zugeordnet; was sich nicht
-- zuordnen laesst, landet hier statt im Nichts - die Datei im Storage
-- bleibt, und die Zuordnung kann von Hand nachgezogen werden.
CREATE TABLE IF NOT EXISTS shop_fotos_verwaist (
    id          uuid PRIMARY KEY,
    liste       text NOT NULL,
    pfad        text NOT NULL,
    dateiname   text,
    herkunft    text,          -- wie die Zeile hiess, an der das Foto hing
    created_at  timestamptz,
    created_by  uuid,
    verwaist_am timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE shop_fotos_verwaist IS 'Fotos, deren Zeile beim Neu-Einspielen einer Shop-Liste nicht wiedergefunden wurde';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kunstmeran_app') THEN
        GRANT ALL PRIVILEGES ON TABLE shop_buecher_kommission TO kunstmeran_app;
        GRANT ALL PRIVILEGES ON TABLE shop_buecher_besitz TO kunstmeran_app;
        GRANT ALL PRIVILEGES ON TABLE shop_fotos_verwaist TO kunstmeran_app;
    END IF;
END $$;

COMMIT;

SELECT table_name, COUNT(*) AS spalten
  FROM information_schema.columns
 WHERE table_name IN ('shop_buecher_kommission', 'shop_buecher_besitz', 'shop_fotos_verwaist')
 GROUP BY table_name ORDER BY table_name;
