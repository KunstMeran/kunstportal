const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { requireAuth, requirePermission } = require('../middleware/auth');

// ==========================================
// SHOP-LISTEN (Nachbau der Excel-Listen)
// Schritt 1: Kunsthandwerk und Objekte auf Kommission + Fotodokumentation
// Schritt 2: Kunsthandwerk und Objekte im Besitz
// Schritt 3: Bücher auf Kommission und Bücher im Besitz
// Rechte wie der übrige Shop: Modul "einnahmen"
// ==========================================

const STORAGE_PATH = process.env.STORAGE_PATH || '/var/www/kunstmeran/storage';
const FOTO_ORDNER = 'shop-fotos';
const BLAETTER = ['bestand', 'rueckgabe', 'archiv'];
// Die Buecher-Kommission hat nur zwei Blaetter ("2026" und Archiv) -
// eine Ruecknahme gibt es dort nicht, deshalb eine eigene Liste.
const BUECHER_BLAETTER = ['bestand', 'archiv'];
const LISTEN = ['kommission', 'besitz', 'buecher_kommission', 'buecher_besitz'];

// Änderbare Felder (Spalten A–T und die Rechenregeln je Zeile)
const KOMMISSION_FELDER = {
    kuenstler: 'text', objekt: 'text', beschreibung: 'text', lieferdatum: 'text',
    lief_stk: 'zahl', lief_stk_formel: 'text', verkauf_stk: 'zahl', verkauf_stk_formel: 'text',
    depot_fest: 'zahl', kuenstlerpreis: 'zahl', kuenstlerpreis_formel: 'text',
    i_faktor: 'zahl', i_fest: 'zahl', j_basis: 'basisHI', j_fest: 'zahl',
    k_basis: 'basisHI', k_faktor: 'zahl', k_fest: 'zahl', l_faktor: 'zahl', l_fest: 'zahl',
    vk_vereinbart: 'zahl', vk_vereinbart_formel: 'text', n_basis: 'basisML', n_fest: 'zahl',
    abrechnung: 'text', kontakt: 'text', datum_letzte_rechnung: 'text', datum_rueckgabe_verkauf: 'text',
    info: 'text', markierung: 'json', text_zellen: 'json'
};

// Änderbare Felder der Besitz-Liste (Spalten A–R, Rechenspalten F, I, K, L nur als fester Wert/Korrektur)
const BESITZ_FELDER = {
    objekt: 'text', beschreibung: 'text', hersteller: 'text',
    stueckzahl: 'zahl', stueckzahl_formel: 'text', verkauf: 'zahl', verkauf_formel: 'text',
    depot_fest: 'zahl', besitz: 'text', ep: 'zahl', ep_formel: 'text', i_fest: 'zahl',
    vp: 'zahl', vp_formel: 'text', k_fest: 'zahl', k_korrektur: 'zahl', l_fest: 'zahl',
    datum_eingang: 'text', datum_ausgang: 'text', verkaufsart: 'text', standort: 'text', zusatzinfo: 'text',
    notizen_rechts: 'json', markierung: 'json', formate: 'json', text_zellen: 'json'
};

// Änderbare Felder der Bücher-Kommission (Spalten A–S; H, J, M sind Rechenspalten)
const BUECHER_KOMMISSION_FELDER = {
    titel: 'text', autor: 'text', verlag: 'text', isbn: 'text', lieferdatum: 'text',
    lief_stk: 'zahl', lief_stk_formel: 'text', verkauf_stk: 'zahl', verkauf_stk_formel: 'text',
    depot_fest: 'zahl', ep: 'zahl', ep_formel: 'text', j_fest: 'zahl',
    prozent: 'zahl', vp: 'zahl', vp_formel: 'text', m_fest: 'zahl',
    fornitore: 'text', kontakt: 'text', ausstellung: 'text',
    datum_verkauf_rueckgabe: 'text', datum_letzte_rechnung: 'text', info: 'text',
    notizen_rechts: 'json', markierung: 'json', text_zellen: 'json'
};

// Änderbare Felder der Bücher im Besitz (Spalten A–R; I, O, P sind Rechenspalten).
// gruppe_zu wird nicht übergeben, sondern aus den Gruppenzeilen aufgefüllt.
const BUECHER_BESITZ_FELDER = {
    gruppe: 'text', titel: 'text', autor: 'text', verlag: 'text', jahr: 'text',
    isbn: 'text', lieferdatum: 'text',
    lief_stk: 'zahl', lief_stk_formel: 'text', verkauf_stk: 'zahl', verkauf_stk_formel: 'text',
    depot_fest: 'zahl', i_basis: 'basisGHJ',
    ausgeschieden: 'zahl', ausgeschieden_formel: 'text',
    auf_kommission: 'zahl', archiv_shop: 'zahl',
    ep: 'zahl', ep_formel: 'text', vp: 'zahl', vp_formel: 'text',
    o_basis: 'basisGH', o_fest: 'zahl', p_basis: 'basisNQ', p_fest: 'zahl',
    reduzierter_preis: 'zahl', info: 'text',
    notizen_rechts: 'json', markierung: 'json', text_zellen: 'json'
};

/** Prüft und bereinigt die übergebenen Felder. Nur vorhandene Felder werden übernommen. */
function bereinige(body, felderDef = KOMMISSION_FELDER) {
    const werte = {};
    const fehler = [];
    for (const [feld, typ] of Object.entries(felderDef)) {
        if (!(feld in (body || {}))) continue;
        let v = body[feld];
        switch (typ) {
            case 'text':
                v = (v === null || v === undefined) ? null : String(v).replace(/\r\n/g, '\n').trim();
                werte[feld] = v === '' ? null : v;
                break;
            case 'zahl':
                if (v === null || v === undefined || v === '') { werte[feld] = null; break; }
                v = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
                if (!isFinite(v)) fehler.push(`${feld}: keine gültige Zahl`);
                else werte[feld] = v;
                break;
            case 'basisHI':
                if (v === null || v === '' || v === undefined) werte[feld] = null;
                else if (['H', 'I'].includes(v)) werte[feld] = v;
                else fehler.push(`${feld}: nur H oder I`);
                break;
            case 'basisML':
                if (v === null || v === '' || v === undefined) werte[feld] = null;
                else if (['M', 'L'].includes(v)) werte[feld] = v;
                else fehler.push(`${feld}: nur M oder L`);
                break;
            // Die drei Basis-Spalten der Bücher im Besitz sind NOT NULL mit
            // Vorgabewert. Ein leerer Wert wird daher nicht als NULL
            // geschrieben, sondern gar nicht - dann gilt die Vorgabe.
            case 'basisGHJ':
                if (v === null || v === '' || v === undefined) break;
                if (['GHJ', 'GH'].includes(v)) werte[feld] = v;
                else fehler.push(`${feld}: nur GHJ oder GH`);
                break;
            case 'basisGH':
                if (v === null || v === '' || v === undefined) break;
                if (['G', 'H'].includes(v)) werte[feld] = v;
                else fehler.push(`${feld}: nur G oder H`);
                break;
            case 'basisNQ':
                if (v === null || v === '' || v === undefined) break;
                if (['N', 'Q'].includes(v)) werte[feld] = v;
                else fehler.push(`${feld}: nur N oder Q`);
                break;
            case 'json':
                if (v === null || v === undefined) werte[feld] = {};
                else if (typeof v === 'object' && !Array.isArray(v)) werte[feld] = v;
                else fehler.push(`${feld}: ungültig`);
                break;
        }
    }
    return { werte, fehler };
}

const KOMMISSION_SELECT = `
    SELECT k.*,
           COALESCE(json_agg(json_build_object('id', f.id, 'pfad', f.pfad, 'dateiname', f.dateiname)
                             ORDER BY f.sortierung, f.created_at)
                    FILTER (WHERE f.id IS NOT NULL), '[]'::json) AS fotos
    FROM shop_kommission k
    LEFT JOIN shop_fotos f ON f.liste = 'kommission' AND f.eintrag_id = k.id
   WHERE k.deleted_at IS NULL`;

async function ladeEintrag(db, id) {
    const r = await db.query(`${KOMMISSION_SELECT} AND k.id = $1 GROUP BY k.id`, [id]);
    return r.rows[0] || null;
}

/** Spalte A ist wie in Excel nur in der ersten Zeile einer Gruppe befüllt – Gruppe nach unten auffüllen */
async function aktualisiereGruppen(db, blatt) {
    await db.query(`
        UPDATE shop_kommission k
        SET kuenstler_gruppe = g.gruppe
        FROM (
            SELECT k1.id,
                   (SELECT k2.kuenstler FROM shop_kommission k2
                    WHERE k2.blatt = k1.blatt AND k2.position <= k1.position
                      AND k2.deleted_at IS NULL
                      AND k2.kuenstler IS NOT NULL AND k2.kuenstler <> ''
                    ORDER BY k2.position DESC LIMIT 1) AS gruppe
            FROM shop_kommission k1
            WHERE k1.blatt = $1 AND k1.deleted_at IS NULL
        ) g
        WHERE k.id = g.id AND k.kuenstler_gruppe IS DISTINCT FROM g.gruppe
    `, [blatt]);
}

/**
 * Bevor eine Zeile ihr Blatt verlässt: Ist sie die erste Zeile einer Gruppe,
 * bekommt die nächste Zeile derselben Gruppe den Namen (sonst rutscht die Gruppe zum Vorgänger).
 */
async function vererbeKuenstler(db, eintrag) {
    if (!eintrag.kuenstler) return;
    await db.query(`
        UPDATE shop_kommission SET kuenstler = $1
        WHERE id = (
            SELECT id FROM shop_kommission
            WHERE blatt = $2 AND position > $3 AND deleted_at IS NULL
            ORDER BY position LIMIT 1
        ) AND (kuenstler IS NULL OR kuenstler = '') AND kuenstler_gruppe = $1
    `, [eintrag.kuenstler, eintrag.blatt, eintrag.position]);
}

function datumHeute() {
    const d = new Date();
    return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
}

// ---------- Kommission: lesen ----------
router.get('/kommission', requireAuth, requirePermission('einnahmen', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const r = await pool.query(`${KOMMISSION_SELECT} GROUP BY k.id ORDER BY k.blatt, k.position`);
        res.json(r.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ---------- Kommission: neue Zeile (optional direkt nach einer bestehenden Zeile) ----------
router.post('/kommission', requireAuth, requirePermission('einnahmen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const blatt = req.body.blatt || 'bestand';
    if (!BLAETTER.includes(blatt)) return res.status(400).json({ error: 'Ungültiges Blatt' });
    const { werte, fehler } = bereinige(req.body);
    if (fehler.length) return res.status(400).json({ error: fehler.join(', ') });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        let position;
        if (req.body.nach_id) {
            const n = await client.query('SELECT position FROM shop_kommission WHERE id = $1 AND blatt = $2 AND deleted_at IS NULL', [req.body.nach_id, blatt]);
            if (!n.rows.length) throw Object.assign(new Error('Zeile für die Einfügeposition nicht gefunden'), { status: 404 });
            position = n.rows[0].position + 1;
            await client.query('UPDATE shop_kommission SET position = position + 1 WHERE blatt = $1 AND position >= $2', [blatt, position]);
        } else {
            const m = await client.query('SELECT COALESCE(MAX(position), 1) + 1 AS p FROM shop_kommission WHERE blatt = $1', [blatt]);
            position = m.rows[0].p;
        }
        const felder = Object.keys(werte);
        const r = await client.query(`
            INSERT INTO shop_kommission (blatt, position, created_by, updated_by${felder.map(f => ', ' + f).join('')})
            VALUES ($1, $2, $3, $3${felder.map((_, i) => `, $${i + 4}`).join('')})
            RETURNING id
        `, [blatt, position, req.user.id, ...felder.map(f => werte[f])]);
        await aktualisiereGruppen(client, blatt);
        await client.query('COMMIT');
        res.status(201).json(await ladeEintrag(pool, r.rows[0].id));
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(err.status || 500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// ---------- Kommission: Felder ändern (nur übergebene Felder) ----------
router.put('/kommission/:id', requireAuth, requirePermission('einnahmen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { werte, fehler } = bereinige(req.body);
    if (fehler.length) return res.status(400).json({ error: fehler.join(', ') });
    const felder = Object.keys(werte);
    if (!felder.length) return res.status(400).json({ error: 'Keine Änderungen' });
    try {
        const r = await pool.query(`
            UPDATE shop_kommission
            SET ${felder.map((f, i) => `${f} = $${i + 1}`).join(', ')}, updated_at = NOW(), updated_by = $${felder.length + 1}
            WHERE id = $${felder.length + 2} AND deleted_at IS NULL
            RETURNING blatt
        `, [...felder.map(f => werte[f]), req.user.id, req.params.id]);
        if (!r.rows.length) return res.status(404).json({ error: 'Eintrag nicht gefunden' });
        if ('kuenstler' in werte) await aktualisiereGruppen(pool, r.rows[0].blatt);
        res.json(await ladeEintrag(pool, req.params.id));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ---------- Kommission: Verkauf erfassen (F + Menge, Vermerk in S wie bisher) ----------
router.post('/kommission/:id/verkauf', requireAuth, requirePermission('einnahmen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const menge = parseFloat(req.body.menge);
    const datum = (req.body.datum && /^\d{2}\.\d{2}\.\d{4}$/.test(req.body.datum)) ? req.body.datum : datumHeute();
    if (!isFinite(menge) || menge <= 0) return res.status(400).json({ error: 'Menge muss größer als 0 sein' });
    try {
        const r = await pool.query(`
            UPDATE shop_kommission
            SET verkauf_stk = COALESCE(verkauf_stk, 0) + $1,
                verkauf_stk_formel = NULL,
                datum_rueckgabe_verkauf = CASE
                    WHEN datum_rueckgabe_verkauf IS NULL OR datum_rueckgabe_verkauf = '' THEN $2
                    ELSE datum_rueckgabe_verkauf || E'\\n' || $2 END,
                updated_at = NOW(), updated_by = $3
            WHERE id = $4 AND deleted_at IS NULL
            RETURNING id
        `, [menge, `${String(menge).replace('.', ',')} verkauft am ${datum}`, req.user.id, req.params.id]);
        if (!r.rows.length) return res.status(404).json({ error: 'Eintrag nicht gefunden' });
        res.json(await ladeEintrag(pool, req.params.id));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ---------- Kommission: in anderes Blatt verschieben (Bestand / Rückgabe / Archiv Verkauf) ----------
router.post('/kommission/:id/verschieben', requireAuth, requirePermission('einnahmen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const ziel = req.body.blatt;
    if (!BLAETTER.includes(ziel)) return res.status(400).json({ error: 'Ungültiges Blatt' });
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const e = await client.query(
            'SELECT * FROM shop_kommission WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
            [req.params.id]);
        if (!e.rows.length) throw Object.assign(new Error('Eintrag nicht gefunden'), { status: 404 });
        const eintrag = e.rows[0];
        if (eintrag.blatt === ziel) throw Object.assign(new Error('Eintrag ist schon in diesem Blatt'), { status: 400 });
        await vererbeKuenstler(client, eintrag);
        // Im Ziel hinter die letzte Zeile derselben Kunsthandwerker*in, sonst ans Ende
        const g = await client.query(
            'SELECT MAX(position) AS p FROM shop_kommission WHERE blatt = $1 AND kuenstler_gruppe = $2',
            [ziel, eintrag.kuenstler_gruppe]);
        let position;
        if (g.rows[0].p !== null) {
            position = g.rows[0].p + 1;
            await client.query('UPDATE shop_kommission SET position = position + 1 WHERE blatt = $1 AND position >= $2', [ziel, position]);
        } else {
            const m = await client.query('SELECT COALESCE(MAX(position), 1) + 1 AS p FROM shop_kommission WHERE blatt = $1', [ziel]);
            position = m.rows[0].p;
        }
        await client.query(`
            UPDATE shop_kommission
            SET blatt = $1, position = $2, kuenstler = COALESCE(NULLIF(kuenstler, ''), kuenstler_gruppe),
                updated_at = NOW(), updated_by = $3
            WHERE id = $4
        `, [ziel, position, req.user.id, eintrag.id]);
        await aktualisiereGruppen(client, eintrag.blatt);
        await aktualisiereGruppen(client, ziel);
        await client.query('COMMIT');
        res.json(await ladeEintrag(pool, eintrag.id));
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(err.status || 500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// ---------- Kommission: löschen (inkl. Fotos) ----------
router.delete('/kommission/:id', requireAuth, requirePermission('einnahmen', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const e = await client.query(
            'SELECT * FROM shop_kommission WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
            [req.params.id]);
        if (!e.rows.length) throw Object.assign(new Error('Eintrag nicht gefunden'), { status: 404 });
        await vererbeKuenstler(client, e.rows[0]);
        // Soft-Delete: die Zeile bleibt mit deleted_at stehen, die Fotos
        // bleiben unangetastet. Ein wiederhergestellter Eintrag ohne
        // seine Fotos waere nur die halbe Wiederherstellung - und die
        // Dateien sind weg, sobald sie einmal geloescht sind.
        await client.query(
            'UPDATE shop_kommission SET deleted_at = NOW(), deleted_by = $2 WHERE id = $1',
            [req.params.id, req.user.id]);
        await aktualisiereGruppen(client, e.rows[0].blatt);
        await client.query('COMMIT');
        res.json({ message: 'Eintrag gelöscht', papierkorb: true });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(err.status || 500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// ==========================================
// BESITZ (Kunsthandwerk und Objekte im Besitz) – ein Blatt, Spalten A–R
// ==========================================

const BESITZ_SELECT = `
    SELECT b.*,
           COALESCE(json_agg(json_build_object('id', f.id, 'pfad', f.pfad, 'dateiname', f.dateiname)
                             ORDER BY f.sortierung, f.created_at)
                    FILTER (WHERE f.id IS NOT NULL), '[]'::json) AS fotos
    FROM shop_besitz b
    LEFT JOIN shop_fotos f ON f.liste = 'besitz' AND f.eintrag_id = b.id
   WHERE b.deleted_at IS NULL`;

async function ladeBesitz(db, id) {
    const r = await db.query(`${BESITZ_SELECT} AND b.id = $1 GROUP BY b.id`, [id]);
    return r.rows[0] || null;
}

router.get('/besitz', requireAuth, requirePermission('einnahmen', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const r = await pool.query(`${BESITZ_SELECT} GROUP BY b.id ORDER BY b.position`);
        res.json(r.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Neue Zeile – am Ende oder direkt nach einer bestehenden Zeile
router.post('/besitz', requireAuth, requirePermission('einnahmen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { werte, fehler } = bereinige(req.body, BESITZ_FELDER);
    if (fehler.length) return res.status(400).json({ error: fehler.join(', ') });
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        let position;
        if (req.body.nach_id) {
            const n = await client.query('SELECT position FROM shop_besitz WHERE id = $1 AND deleted_at IS NULL', [req.body.nach_id]);
            if (!n.rows.length) throw Object.assign(new Error('Zeile für die Einfügeposition nicht gefunden'), { status: 404 });
            position = n.rows[0].position + 1;
            await client.query('UPDATE shop_besitz SET position = position + 1 WHERE position >= $1', [position]);
        } else {
            const m = await client.query('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM shop_besitz');
            position = m.rows[0].p;
        }
        const felder = Object.keys(werte);
        const r = await client.query(`
            INSERT INTO shop_besitz (position, created_by, updated_by${felder.map(f => ', ' + f).join('')})
            VALUES ($1, $2, $2${felder.map((_, i) => `, $${i + 3}`).join('')})
            RETURNING id
        `, [position, req.user.id, ...felder.map(f => werte[f])]);
        await client.query('COMMIT');
        res.status(201).json(await ladeBesitz(pool, r.rows[0].id));
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(err.status || 500).json({ error: err.message });
    } finally {
        client.release();
    }
});

router.put('/besitz/:id', requireAuth, requirePermission('einnahmen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { werte, fehler } = bereinige(req.body, BESITZ_FELDER);
    if (fehler.length) return res.status(400).json({ error: fehler.join(', ') });
    const felder = Object.keys(werte);
    if (!felder.length) return res.status(400).json({ error: 'Keine Änderungen' });
    try {
        const r = await pool.query(`
            UPDATE shop_besitz
            SET ${felder.map((f, i) => `${f} = $${i + 1}`).join(', ')}, updated_at = NOW(), updated_by = $${felder.length + 1}
            WHERE id = $${felder.length + 2} AND deleted_at IS NULL
            RETURNING id
        `, [...felder.map(f => werte[f]), req.user.id, req.params.id]);
        if (!r.rows.length) return res.status(404).json({ error: 'Eintrag nicht gefunden' });
        res.json(await ladeBesitz(pool, req.params.id));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Verkauf erfassen: E (Verkauf) + Menge, Vermerk "1 x 05.10.2026" in N (Datum Ausgang) wie bisher in der Excel
router.post('/besitz/:id/verkauf', requireAuth, requirePermission('einnahmen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const menge = parseFloat(req.body.menge);
    const datum = (req.body.datum && /^\d{2}\.\d{2}\.\d{4}$/.test(req.body.datum)) ? req.body.datum : datumHeute();
    if (!isFinite(menge) || menge <= 0) return res.status(400).json({ error: 'Menge muss größer als 0 sein' });
    try {
        const r = await pool.query(`
            UPDATE shop_besitz
            SET verkauf = COALESCE(verkauf, 0) + $1,
                verkauf_formel = NULL,
                datum_ausgang = CASE
                    WHEN datum_ausgang IS NULL OR datum_ausgang = '' THEN $2
                    ELSE datum_ausgang || E'\\n' || $2 END,
                updated_at = NOW(), updated_by = $3
            WHERE id = $4 AND deleted_at IS NULL
            RETURNING id
        `, [menge, `${String(menge).replace('.', ',')} x ${datum}`, req.user.id, req.params.id]);
        if (!r.rows.length) return res.status(404).json({ error: 'Eintrag nicht gefunden' });
        res.json(await ladeBesitz(pool, req.params.id));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.delete('/besitz/:id', requireAuth, requirePermission('einnahmen', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        // Soft-Delete, Fotos bleiben - siehe die Begruendung bei
        // DELETE /kommission/:id.
        const r = await client.query(
            'UPDATE shop_besitz SET deleted_at = NOW(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id',
            [req.params.id, req.user.id]);
        if (!r.rows.length) throw Object.assign(new Error('Eintrag nicht gefunden'), { status: 404 });
        await client.query('COMMIT');
        res.json({ message: 'Eintrag gelöscht', papierkorb: true });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(err.status || 500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// ==========================================
// BÜCHER AUF KOMMISSION – zwei Blätter (Bestand "2026" / Archiv)
// Rechenspalten H, J, M werden nicht gespeichert, sondern je Zeile
// gerechnet; ein fester Wert in *_fest gewinnt (wie bei den anderen Listen).
// ==========================================

const BUECHER_KOMMISSION_SELECT = `
    SELECT bk.*,
           COALESCE(json_agg(json_build_object('id', f.id, 'pfad', f.pfad, 'dateiname', f.dateiname)
                             ORDER BY f.sortierung, f.created_at)
                    FILTER (WHERE f.id IS NOT NULL), '[]'::json) AS fotos
    FROM shop_buecher_kommission bk
    LEFT JOIN shop_fotos f ON f.liste = 'buecher_kommission' AND f.eintrag_id = bk.id
   WHERE bk.deleted_at IS NULL`;

async function ladeBuecherKommission(db, id) {
    const r = await db.query(`${BUECHER_KOMMISSION_SELECT} AND bk.id = $1 GROUP BY bk.id`, [id]);
    return r.rows[0] || null;
}

router.get('/buecher-kommission', requireAuth, requirePermission('einnahmen', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const r = await pool.query(`${BUECHER_KOMMISSION_SELECT} GROUP BY bk.id ORDER BY bk.blatt, bk.position`);
        res.json(r.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Neue Zeile – am Ende des Blattes oder direkt nach einer bestehenden Zeile
router.post('/buecher-kommission', requireAuth, requirePermission('einnahmen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const blatt = req.body.blatt || 'bestand';
    if (!BUECHER_BLAETTER.includes(blatt)) return res.status(400).json({ error: 'Ungültiges Blatt' });
    const { werte, fehler } = bereinige(req.body, BUECHER_KOMMISSION_FELDER);
    if (fehler.length) return res.status(400).json({ error: fehler.join(', ') });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        let position;
        if (req.body.nach_id) {
            const n = await client.query('SELECT position FROM shop_buecher_kommission WHERE id = $1 AND blatt = $2 AND deleted_at IS NULL', [req.body.nach_id, blatt]);
            if (!n.rows.length) throw Object.assign(new Error('Zeile für die Einfügeposition nicht gefunden'), { status: 404 });
            position = n.rows[0].position + 1;
            await client.query('UPDATE shop_buecher_kommission SET position = position + 1 WHERE blatt = $1 AND position >= $2', [blatt, position]);
        } else {
            const m = await client.query('SELECT COALESCE(MAX(position), 1) + 1 AS p FROM shop_buecher_kommission WHERE blatt = $1', [blatt]);
            position = m.rows[0].p;
        }
        const felder = Object.keys(werte);
        const r = await client.query(`
            INSERT INTO shop_buecher_kommission (blatt, position, created_by, updated_by${felder.map(f => ', ' + f).join('')})
            VALUES ($1, $2, $3, $3${felder.map((_, i) => `, $${i + 4}`).join('')})
            RETURNING id
        `, [blatt, position, req.user.id, ...felder.map(f => werte[f])]);
        await client.query('COMMIT');
        res.status(201).json(await ladeBuecherKommission(pool, r.rows[0].id));
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(err.status || 500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// Felder ändern (nur übergebene Felder)
router.put('/buecher-kommission/:id', requireAuth, requirePermission('einnahmen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { werte, fehler } = bereinige(req.body, BUECHER_KOMMISSION_FELDER);
    if (fehler.length) return res.status(400).json({ error: fehler.join(', ') });
    const felder = Object.keys(werte);
    if (!felder.length) return res.status(400).json({ error: 'Keine Änderungen' });
    try {
        const r = await pool.query(`
            UPDATE shop_buecher_kommission
            SET ${felder.map((f, i) => `${f} = $${i + 1}`).join(', ')}, updated_at = NOW(), updated_by = $${felder.length + 1}
            WHERE id = $${felder.length + 2} AND deleted_at IS NULL
            RETURNING id
        `, [...felder.map(f => werte[f]), req.user.id, req.params.id]);
        if (!r.rows.length) return res.status(404).json({ error: 'Eintrag nicht gefunden' });
        res.json(await ladeBuecherKommission(pool, req.params.id));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Verkauf erfassen: G (Verkauf Stk.) + Menge, Vermerk in Q (Datum Verkauf/Rückgabe)
router.post('/buecher-kommission/:id/verkauf', requireAuth, requirePermission('einnahmen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const menge = parseFloat(req.body.menge);
    const datum = (req.body.datum && /^\d{2}\.\d{2}\.\d{4}$/.test(req.body.datum)) ? req.body.datum : datumHeute();
    if (!isFinite(menge) || menge <= 0) return res.status(400).json({ error: 'Menge muss größer als 0 sein' });
    try {
        const r = await pool.query(`
            UPDATE shop_buecher_kommission
            SET verkauf_stk = COALESCE(verkauf_stk, 0) + $1,
                verkauf_stk_formel = NULL,
                datum_verkauf_rueckgabe = CASE
                    WHEN datum_verkauf_rueckgabe IS NULL OR datum_verkauf_rueckgabe = '' THEN $2
                    ELSE datum_verkauf_rueckgabe || E'\\n' || $2 END,
                updated_at = NOW(), updated_by = $3
            WHERE id = $4 AND deleted_at IS NULL
            RETURNING id
        `, [menge, `${String(menge).replace('.', ',')} verkauft am ${datum}`, req.user.id, req.params.id]);
        if (!r.rows.length) return res.status(404).json({ error: 'Eintrag nicht gefunden' });
        res.json(await ladeBuecherKommission(pool, req.params.id));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// In das andere Blatt verschieben (Bestand / Archiv).
// Ohne Künstler-Vererbung wie bei /kommission/:id/verschieben: diese
// Liste hat keine Gruppenspalte, die Zeile wandert einfach ans Ende.
router.post('/buecher-kommission/:id/verschieben', requireAuth, requirePermission('einnahmen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const ziel = req.body.blatt;
    if (!BUECHER_BLAETTER.includes(ziel)) return res.status(400).json({ error: 'Ungültiges Blatt' });
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const e = await client.query(
            'SELECT * FROM shop_buecher_kommission WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
            [req.params.id]);
        if (!e.rows.length) throw Object.assign(new Error('Eintrag nicht gefunden'), { status: 404 });
        const eintrag = e.rows[0];
        if (eintrag.blatt === ziel) throw Object.assign(new Error('Eintrag ist schon in diesem Blatt'), { status: 400 });
        const m = await client.query('SELECT COALESCE(MAX(position), 1) + 1 AS p FROM shop_buecher_kommission WHERE blatt = $1', [ziel]);
        await client.query(`
            UPDATE shop_buecher_kommission
            SET blatt = $1, position = $2, updated_at = NOW(), updated_by = $3
            WHERE id = $4
        `, [ziel, m.rows[0].p, req.user.id, eintrag.id]);
        await client.query('COMMIT');
        res.json(await ladeBuecherKommission(pool, eintrag.id));
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(err.status || 500).json({ error: err.message });
    } finally {
        client.release();
    }
});

router.delete('/buecher-kommission/:id', requireAuth, requirePermission('einnahmen', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        // Soft-Delete, Fotos bleiben - siehe die Begruendung bei
        // DELETE /kommission/:id.
        const r = await client.query(
            'UPDATE shop_buecher_kommission SET deleted_at = NOW(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id',
            [req.params.id, req.user.id]);
        if (!r.rows.length) throw Object.assign(new Error('Eintrag nicht gefunden'), { status: 404 });
        await client.query('COMMIT');
        res.json({ message: 'Eintrag gelöscht', papierkorb: true });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(err.status || 500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// ==========================================
// BÜCHER IM BESITZ – ein Blatt, Gruppen in Spalte A
// ==========================================

const BUECHER_BESITZ_SELECT = `
    SELECT bb.*,
           COALESCE(json_agg(json_build_object('id', f.id, 'pfad', f.pfad, 'dateiname', f.dateiname)
                             ORDER BY f.sortierung, f.created_at)
                    FILTER (WHERE f.id IS NOT NULL), '[]'::json) AS fotos
    FROM shop_buecher_besitz bb
    LEFT JOIN shop_fotos f ON f.liste = 'buecher_besitz' AND f.eintrag_id = bb.id
   WHERE bb.deleted_at IS NULL`;

async function ladeBuecherBesitz(db, id) {
    const r = await db.query(`${BUECHER_BESITZ_SELECT} AND bb.id = $1 GROUP BY bb.id`, [id]);
    return r.rows[0] || null;
}

/** Spalte A ist wie in Excel nur in der Gruppenzeile befüllt – Gruppe nach unten auffüllen */
async function aktualisiereBuecherGruppen(db) {
    await db.query(`
        UPDATE shop_buecher_besitz bb
        SET gruppe_zu = g.gruppe
        FROM (
            SELECT b1.id,
                   (SELECT b2.gruppe FROM shop_buecher_besitz b2
                    WHERE b2.position <= b1.position
                      AND b2.deleted_at IS NULL
                      AND b2.gruppe IS NOT NULL AND b2.gruppe <> ''
                    ORDER BY b2.position DESC LIMIT 1) AS gruppe
            FROM shop_buecher_besitz b1
            WHERE b1.deleted_at IS NULL
        ) g
        WHERE bb.id = g.id AND bb.gruppe_zu IS DISTINCT FROM g.gruppe
    `);
}

router.get('/buecher-besitz', requireAuth, requirePermission('einnahmen', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const r = await pool.query(`${BUECHER_BESITZ_SELECT} GROUP BY bb.id ORDER BY bb.position`);
        res.json(r.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Neue Zeile – am Ende oder direkt nach einer bestehenden Zeile
router.post('/buecher-besitz', requireAuth, requirePermission('einnahmen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { werte, fehler } = bereinige(req.body, BUECHER_BESITZ_FELDER);
    if (fehler.length) return res.status(400).json({ error: fehler.join(', ') });
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        let position;
        if (req.body.nach_id) {
            const n = await client.query('SELECT position FROM shop_buecher_besitz WHERE id = $1 AND deleted_at IS NULL', [req.body.nach_id]);
            if (!n.rows.length) throw Object.assign(new Error('Zeile für die Einfügeposition nicht gefunden'), { status: 404 });
            position = n.rows[0].position + 1;
            await client.query('UPDATE shop_buecher_besitz SET position = position + 1 WHERE position >= $1', [position]);
        } else {
            const m = await client.query('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM shop_buecher_besitz');
            position = m.rows[0].p;
        }
        const felder = Object.keys(werte);
        const r = await client.query(`
            INSERT INTO shop_buecher_besitz (position, created_by, updated_by${felder.map(f => ', ' + f).join('')})
            VALUES ($1, $2, $2${felder.map((_, i) => `, $${i + 3}`).join('')})
            RETURNING id
        `, [position, req.user.id, ...felder.map(f => werte[f])]);
        await aktualisiereBuecherGruppen(client);
        await client.query('COMMIT');
        res.status(201).json(await ladeBuecherBesitz(pool, r.rows[0].id));
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(err.status || 500).json({ error: err.message });
    } finally {
        client.release();
    }
});

router.put('/buecher-besitz/:id', requireAuth, requirePermission('einnahmen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const { werte, fehler } = bereinige(req.body, BUECHER_BESITZ_FELDER);
    if (fehler.length) return res.status(400).json({ error: fehler.join(', ') });
    const felder = Object.keys(werte);
    if (!felder.length) return res.status(400).json({ error: 'Keine Änderungen' });
    try {
        const r = await pool.query(`
            UPDATE shop_buecher_besitz
            SET ${felder.map((f, i) => `${f} = $${i + 1}`).join(', ')}, updated_at = NOW(), updated_by = $${felder.length + 1}
            WHERE id = $${felder.length + 2} AND deleted_at IS NULL
            RETURNING id
        `, [...felder.map(f => werte[f]), req.user.id, req.params.id]);
        if (!r.rows.length) return res.status(404).json({ error: 'Eintrag nicht gefunden' });
        if ('gruppe' in werte) await aktualisiereBuecherGruppen(pool);
        res.json(await ladeBuecherBesitz(pool, req.params.id));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Verkauf erfassen: H (Verkauf Stk.) + Menge, Vermerk "1 x 05.10.2026" in R (INFO)
router.post('/buecher-besitz/:id/verkauf', requireAuth, requirePermission('einnahmen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    const menge = parseFloat(req.body.menge);
    const datum = (req.body.datum && /^\d{2}\.\d{2}\.\d{4}$/.test(req.body.datum)) ? req.body.datum : datumHeute();
    if (!isFinite(menge) || menge <= 0) return res.status(400).json({ error: 'Menge muss größer als 0 sein' });
    try {
        const r = await pool.query(`
            UPDATE shop_buecher_besitz
            SET verkauf_stk = COALESCE(verkauf_stk, 0) + $1,
                verkauf_stk_formel = NULL,
                info = CASE
                    WHEN info IS NULL OR info = '' THEN $2
                    ELSE info || E'\\n' || $2 END,
                updated_at = NOW(), updated_by = $3
            WHERE id = $4 AND deleted_at IS NULL
            RETURNING id
        `, [menge, `${String(menge).replace('.', ',')} x ${datum}`, req.user.id, req.params.id]);
        if (!r.rows.length) return res.status(404).json({ error: 'Eintrag nicht gefunden' });
        res.json(await ladeBuecherBesitz(pool, req.params.id));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.delete('/buecher-besitz/:id', requireAuth, requirePermission('einnahmen', 'delete'), async (req, res) => {
    const pool = req.app.locals.pool;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        // Soft-Delete, Fotos bleiben - siehe die Begruendung bei
        // DELETE /kommission/:id.
        const r = await client.query(
            'UPDATE shop_buecher_besitz SET deleted_at = NOW(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id',
            [req.params.id, req.user.id]);
        if (!r.rows.length) throw Object.assign(new Error('Eintrag nicht gefunden'), { status: 404 });
        await aktualisiereBuecherGruppen(client);
        await client.query('COMMIT');
        res.json({ message: 'Eintrag gelöscht', papierkorb: true });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(err.status || 500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// ==========================================
// FOTOLISTE – schlanke Liste aller vier Listen für die Handy-Ansicht
// ==========================================
//
// public/foto.html laedt das: Objekt suchen, antippen, Foto aufnehmen.
// Bewusst eine eigene Route statt GET je Liste - die liefern jede Spalte
// samt Rechenregeln und jsonb-Markierungen, rund das Zwanzigfache. Im
// Shop steht man mit dem Handy im Mobilfunknetz.
//
// Felder: id, liste, objekt (Objekt bzw. Titel), person (Kuenstler*in,
// Hersteller*in bzw. Autor), zusatz (Blatt, Standort bzw. Gruppe) und
// die Fotos.

router.get('/fotoliste', requireAuth, requirePermission('einnahmen', 'read'), async (req, res) => {
    const pool = req.app.locals.pool;
    const nurListe = req.query.liste;
    if (nurListe && !LISTEN.includes(nurListe)) {
        return res.status(400).json({ error: 'Ungültige Liste' });
    }
    // Die Fotos haengen in EINER Tabelle an allen Listen, deshalb ein
    // Aggregat je Eintrag statt einer Unterabfrage je Liste.
    const fotoAggregat = (liste, alias) => `
        COALESCE((SELECT json_agg(json_build_object('id', f.id, 'pfad', f.pfad)
                                  ORDER BY f.sortierung, f.created_at)
                    FROM shop_fotos f
                   WHERE f.liste = '${liste}' AND f.eintrag_id = ${alias}.id), '[]'::json) AS fotos`;
    const teile = [];
    if (!nurListe || nurListe === 'kommission') {
        teile.push(`
            SELECT 'kommission' AS liste, k.id, k.objekt,
                   COALESCE(NULLIF(k.kuenstler, ''), k.kuenstler_gruppe) AS person,
                   k.blatt AS zusatz, k.position, ${fotoAggregat('kommission', 'k')}
              FROM shop_kommission k
             WHERE k.deleted_at IS NULL`);
    }
    if (!nurListe || nurListe === 'besitz') {
        teile.push(`
            SELECT 'besitz' AS liste, b.id, b.objekt, b.hersteller AS person,
                   b.standort AS zusatz, b.position, ${fotoAggregat('besitz', 'b')}
              FROM shop_besitz b
             WHERE b.deleted_at IS NULL`);
    }
    if (!nurListe || nurListe === 'buecher_kommission') {
        teile.push(`
            SELECT 'buecher_kommission' AS liste, bk.id, bk.titel AS objekt,
                   bk.autor AS person,
                   bk.blatt AS zusatz, bk.position, ${fotoAggregat('buecher_kommission', 'bk')}
              FROM shop_buecher_kommission bk
             WHERE bk.deleted_at IS NULL`);
    }
    if (!nurListe || nurListe === 'buecher_besitz') {
        teile.push(`
            SELECT 'buecher_besitz' AS liste, bb.id, bb.titel AS objekt,
                   bb.autor AS person,
                   bb.gruppe_zu AS zusatz, bb.position, ${fotoAggregat('buecher_besitz', 'bb')}
              FROM shop_buecher_besitz bb
             WHERE bb.deleted_at IS NULL`);
    }
    try {
        const r = await pool.query(`${teile.join(' UNION ALL ')} ORDER BY liste, zusatz NULLS FIRST, position`);
        res.json(r.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==========================================
// FOTOS (Fotodokumentation) – Dateien liegen in STORAGE_PATH/shop-fotos,
// angezeigt werden sie über /api/v1/storage/shop-fotos/<datei>
// ==========================================

const fotoUpload = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => {
            const ziel = path.join(STORAGE_PATH, FOTO_ORDNER);
            fs.mkdirSync(ziel, { recursive: true });
            cb(null, ziel);
        },
        filename: (req, file, cb) => {
            const ext = file.mimetype === 'image/png' ? '.png' : (file.mimetype === 'image/webp' ? '.webp' : '.jpg');
            const kurz = String(req.params.eintragId || '').replace(/[^a-f0-9]/gi, '').substring(0, 8);
            const praefix = {
                kommission: 'kom', besitz: 'bes',
                buecher_kommission: 'bkom', buecher_besitz: 'bbes'
            }[req.params.liste] || 'kom';
            cb(null, `${praefix}_${kurz}_${Date.now()}${ext}`);
        }
    }),
    limits: { fileSize: 15 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) cb(null, true);
        else cb(new Error('Nur Fotos (JPG, PNG, WebP) erlaubt'));
    }
});

router.post('/fotos/:liste/:eintragId', requireAuth, requirePermission('einnahmen', 'write'), (req, res) => {
    const pool = req.app.locals.pool;
    const { liste, eintragId } = req.params;
    if (!LISTEN.includes(liste)) return res.status(400).json({ error: 'Ungültige Liste' });
    fotoUpload.single('foto')(req, res, async (uploadFehler) => {
        if (uploadFehler) return res.status(400).json({ error: uploadFehler.message });
        if (!req.file) return res.status(400).json({ error: 'Kein Foto übertragen' });
        try {
            const tabelle = {
                kommission: 'shop_kommission', besitz: 'shop_besitz',
                buecher_kommission: 'shop_buecher_kommission',
                buecher_besitz: 'shop_buecher_besitz'
            }[liste];
            if (tabelle) {
                const e = await pool.query(`SELECT id FROM ${tabelle} WHERE id = $1 AND deleted_at IS NULL`, [eintragId]);
                if (!e.rows.length) {
                    fs.unlink(req.file.path, () => {});
                    return res.status(404).json({ error: 'Eintrag nicht gefunden' });
                }
            }
            const r = await pool.query(`
                INSERT INTO shop_fotos (liste, eintrag_id, pfad, dateiname, sortierung, created_by)
                VALUES ($1, $2, $3, $4,
                        (SELECT COALESCE(MAX(sortierung), -1) + 1 FROM shop_fotos WHERE liste = $1 AND eintrag_id = $2), $5)
                RETURNING id, pfad, dateiname
            `, [liste, eintragId, `${FOTO_ORDNER}/${req.file.filename}`, req.file.filename, req.user.id]);
            res.status(201).json(r.rows[0]);
        } catch (err) {
            fs.unlink(req.file.path, () => {});
            res.status(500).json({ error: err.message });
        }
    });
});

router.delete('/fotos/:id', requireAuth, requirePermission('einnahmen', 'write'), async (req, res) => {
    const pool = req.app.locals.pool;
    try {
        const r = await pool.query('DELETE FROM shop_fotos WHERE id = $1 RETURNING pfad', [req.params.id]);
        if (!r.rows.length) return res.status(404).json({ error: 'Foto nicht gefunden' });
        fs.unlink(path.join(STORAGE_PATH, r.rows[0].pfad), () => {});
        res.json({ message: 'Foto gelöscht' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
