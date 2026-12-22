/**
 * SHOP-LISTEN – Spalten, Rechenregeln und Zahlenformate wie in den Excel-Listen
 * Projektsoftware Kunst Meran
 *
 * Ohne DOM, damit es auch im Import/Test (Node) läuft.
 */
const ShopListen = {

    // ---------- Zahleneingabe wie in Excel ("12,5", "1.234,50", "=5+5", "=58,82*0,6*1,22") ----------
    parseZahl(eingabe) {
        if (eingabe === null || eingabe === undefined) return { wert: null, formel: null };
        if (typeof eingabe === 'number') return { wert: isFinite(eingabe) ? eingabe : null, formel: null };
        const text = String(eingabe).trim();
        if (text === '') return { wert: null, formel: null };
        if (text.startsWith('=')) {
            const ausdruck = text.substring(1).replace(/\s+/g, '').replace(/,/g, '.');
            if (!/^[0-9+\-*/().]+$/.test(ausdruck)) {
                return { wert: null, formel: null, fehler: 'Nur Zahlen und + − × ÷ ( ) erlaubt' };
            }
            let wert;
            try {
                // eslint-disable-next-line no-new-func
                wert = Function(`"use strict"; return (${ausdruck});`)();
            } catch (e) {
                return { wert: null, formel: null, fehler: 'Rechnung ungültig' };
            }
            if (typeof wert !== 'number' || !isFinite(wert)) return { wert: null, formel: null, fehler: 'Rechnung ungültig' };
            return { wert, formel: text };
        }
        // Deutsche Schreibweise: Tausenderpunkte entfernen, Komma = Dezimaltrenner
        let t = text.replace(/\s|€/g, '');
        if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
        if (!/^-?\d*\.?\d+$/.test(t)) return { wert: null, formel: null, fehler: 'Keine gültige Zahl' };
        return { wert: parseFloat(t), formel: null };
    },

    zahl(v) {
        if (v === null || v === undefined || v === '') return null;
        const n = typeof v === 'number' ? v : parseFloat(v);
        return isNaN(n) ? null : n;
    },

    // ---------- Zahlenformate der Excel-Spalten ----------
    // allgemein  = Excel "Standard"            (E, F, G)
    // eur2       = #,##0.00 €                  (H, J)
    // buchhaltung= Buchhaltungsformat, 0 = "-" (I, K)
    // eur0       = #,##0 €, negativ rot        (L)
    // eur1       = #,##0.0 €, negativ rot      (M, N)
    format(wert, art) {
        if (wert === null || wert === undefined || wert === '') return '';
        const n = Number(wert);
        if (isNaN(n)) return String(wert);
        const de = (d) => Math.abs(n).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
        const vz = n < 0 ? '-' : '';
        switch (art) {
            case 'eur2': return `${vz}${de(2)} €`;
            case 'buchhaltung': return Math.abs(n) < 0.005 ? '- €' : `${vz}${de(2)} €`;
            case 'eur0': return `${vz}${de(0)} €`;
            case 'eur1': return `${vz}${de(1)} €`;
            case 'allgemein':
            default:
                return n.toLocaleString('de-DE', { maximumFractionDigits: 4 });
        }
    },

    // ---------- Kommission: Spalten A–T wie in der Excel ----------
    KOMMISSION_SPALTEN: [
        { col: 'A', feld: 'kuenstler', titel: 'Kunsthandwerker*in', typ: 'text', breite: 160 },
        { col: 'B', feld: 'objekt', titel: 'Objekt', typ: 'text', breite: 170 },
        { col: 'C', feld: 'beschreibung', titel: 'Material / Beschreibung', typ: 'text', breite: 260 },
        { col: 'D', feld: 'lieferdatum', titel: 'Lieferdatum', typ: 'text', breite: 105 },
        { col: 'E', feld: 'lief_stk', titel: 'Lief.Stk.', typ: 'zahl', format: 'allgemein', breite: 65 },
        { col: 'F', feld: 'verkauf_stk', titel: 'Verkauf Stk.', typ: 'zahl', format: 'allgemein', breite: 65 },
        { col: 'G', titel: 'Depot Stk.', typ: 'rechnung', format: 'allgemein', breite: 60 },
        { col: 'H', feld: 'kuenstlerpreis', titel: 'Künstlerpreis/Stück', typ: 'zahl', format: 'eur2', breite: 90 },
        { col: 'I', titel: 'Künstlerpreis/St. (inkl. 22% IVA)', typ: 'rechnung', format: 'buchhaltung', breite: 95,
          hinweis: 'nur bei Re+IVA relevant' },
        { col: 'J', titel: 'Totale Künstler', typ: 'rechnung', format: 'eur2', breite: 95 },
        { col: 'K', titel: 'Preis+ 40% Marge', typ: 'rechnung', format: 'buchhaltung', breite: 95,
          hinweis: 'Künstlerpreis + 40% Gewinnmarge – Standard sind 40% ABER je nach Abmachung 30%, 35% oder anderes' },
        { col: 'L', titel: 'VERKAUFS-PREIS (inkl.22% IVA) lt Berechnung', typ: 'rechnung', format: 'eur0', breite: 95,
          hinweis: 'Berechnung Verkaufspreis: Preis inkl. Marge *1,22 (IVA auf Verkauf)' },
        { col: 'M', feld: 'vk_vereinbart', titel: 'VERKAUFSPREIS vereinbart', typ: 'zahl', format: 'eur1', breite: 90,
          hinweis: 'Effektiver Verkaufspreis – mit Kunsthandwerker*in vereinbart', hintergrund: '#e3f4d3' },
        { col: 'N', titel: 'Verkaufspreis TOTALE', typ: 'rechnung', format: 'eur1', breite: 90 },
        { col: 'O', titel: 'FOTODOKUMENTATION', typ: 'fotos', breite: 150 },
        { col: 'P', feld: 'abrechnung', titel: 'Abrechnung', typ: 'text', breite: 80,
          hinweis: 'Abrechnung über: H=Honorarnote, Re+IVA=Rechnung mit IVA, Re-IVA=Rechnung ohne IVA, Q=Quittung, a=anderes' },
        { col: 'Q', feld: 'kontakt', titel: 'Kontakt', typ: 'text', breite: 180 },
        { col: 'R', feld: 'datum_letzte_rechnung', titel: 'Datum letzte Rechnungs-stellung', typ: 'text', breite: 100 },
        { col: 'S', feld: 'datum_rueckgabe_verkauf', titel: 'Datum Rückgabe/Verkauf', typ: 'text', breite: 220,
          hinweis: 'Datum eingeben – bei Rückgabe (VERKAUFSTK. 0) bitte Datensatz ins Archiv; bei Rückgabe (VERKAUFSTK. 1 oder mehr) in Tabelle belassen; bei Verkauf: in Tabelle belassen' },
        { col: 'T', feld: 'info', titel: 'Website / Geschichte / Projekt / Info', typ: 'text', breite: 220 }
    ],

    KOMMISSION_BLAETTER: [
        { key: 'bestand', titel: '2026 Bestand auf Kommission' },
        { key: 'rueckgabe', titel: 'Rückgabe' },
        { key: 'archiv', titel: 'Archiv Verkauf', titelAbweichend: { N: 'Abrechnung verschickt am 15.08.2026' }, summen: ['F', 'J'] }
    ],

    /**
     * Rechenspalten einer Kommission-Zeile – wie die Formeln in der Excel
     *   G = E − F
     *   I = H × i_faktor            (1,22 bei Re+IVA, 1,04 bei 4 % INPS, sonst leer)
     *   J = (H oder I) × F
     *   K = (H oder I) × k_faktor   (Marge 1,4 / 1,35 / 1,3 …)
     *   L = K × l_faktor            (1,22 IVA auf Verkauf)
     *   N = (M oder L) × F
     * Fest eingetippte Werte (*_fest) haben Vorrang. Leere Regel = leere Zelle.
     * Leere Zellen zählen in Rechnungen als 0 (wie Excel).
     *
     * Ausnahme Blatt "Bestand" (laufende Kommission, 14.12.2026):
     * G, J und N hängen an der verkauften Stückzahl und werden dort
     * IMMER gerechnet – ein fester Wert zählt nicht, leere Regel heißt
     * J = H × F bzw. N = M × F (ist M leer: L × F).
     * Grund: In der Excel standen z. B. bei Former Angelika (Keum Boo,
     * Lieferung 01.11.2026) die Preise fest in J und N, obwohl nichts
     * verkauft war. "Totale Künstler" zeigte so den Wert aller
     * gelieferten statt der verkauften Stück (Hinweis Helga), und ein
     * später erfasster Verkauf änderte nichts daran.
     * Rückgabe und Archiv bleiben wie in der Excel: dort sind feste Werte
     * abgeschlossene Abrechnungen, und Spalte N trägt im Archiv das
     * Datum "Abrechnung verschickt".
     */
    // Blatt "Bestand" (oder neue Zeile ohne Blatt): G, J, N immer gerechnet
    istLaufendeKommission(z) {
        return !z.blatt || z.blatt === 'bestand';
    },

    berechneKommission(z) {
        const n = (v) => this.zahl(v);
        const o = (v) => this.zahl(v) || 0;
        const E = n(z.lief_stk), F = n(z.verkauf_stk), H = n(z.kuenstlerpreis), M = n(z.vk_vereinbart);
        const fest = {};
        const wert = (key, festWert, rechne) => {
            if (n(festWert) !== null) { fest[key] = true; return n(festWert); }
            return rechne();
        };
        const I = wert('I', z.i_fest, () => (n(z.i_faktor) !== null ? o(H) * n(z.i_faktor) : null));
        const K = wert('K', z.k_fest, () => (z.k_basis && n(z.k_faktor) !== null ? (z.k_basis === 'I' ? o(I) : o(H)) * n(z.k_faktor) : null));
        const L = wert('L', z.l_fest, () => (n(z.l_faktor) !== null ? o(K) * n(z.l_faktor) : null));
        let G, J, N;
        if (this.istLaufendeKommission(z)) {
            G = o(E) - o(F);
            J = (z.j_basis === 'I' ? o(I) : o(H)) * o(F);
            N = o(z.n_basis === 'L' ? L : (M !== null ? M : L)) * o(F);
        } else {
            G = wert('G', z.depot_fest, () => (o(E) - o(F)));
            J = wert('J', z.j_fest, () => (z.j_basis ? (z.j_basis === 'I' ? o(I) : o(H)) * o(F) : null));
            N = wert('N', z.n_fest, () => (z.n_basis ? (z.n_basis === 'L' ? o(L) : o(M)) * o(F) : null));
        }
        return { E, F, G, H, I, J, K, L, M, N, fest };
    },

    /**
     * Marge Kunsthaus aus den Summen einer Kommissionsliste
     * (Wunsch Helga, 17.12.2026):
     *   brutto = Totale VK (N) − Totale Künstler (J)
     *   netto  = Totale VK (N) / 1,22 − Totale Künstler (J)
     * Der Verkaufspreis ist inkl. 22 % IVA; netto zieht nur diese IVA
     * heraus. Der Künstlerbetrag J bleibt, wie er ist (das ist der
     * Betrag, den das Kunsthaus dem Künstler auszahlt).
     */
    IVA_FAKTOR_VERKAUF: 1.22,

    margeKunsthaus(summeN, summeJ) {
        const n = this.zahl(summeN) || 0;
        const j = this.zahl(summeJ) || 0;
        return {
            brutto: n - j,
            netto: n / this.IVA_FAKTOR_VERKAUF - j
        };
    },

    // ---------- Besitz: Spalten A–R wie in der Excel (Blatt "2026") ----------
    // Kopfzeile in der Excel: gold (#FFC000), Spalte J grün (#92D050) – auch die Zellen in J sind grün
    BESITZ_SPALTEN: [
        { col: 'A', feld: 'objekt', titel: 'Objekt', typ: 'text', breite: 190 },
        { col: 'B', feld: 'beschreibung', titel: 'Beschreibung', typ: 'text', breite: 250 },
        { col: 'C', feld: 'hersteller', titel: 'Hersteller*in', typ: 'text', breite: 165,
          hinweis: 'hergestellt von... Firma, Kunsthandwerker*in, Werkstatt...' },
        { col: 'D', feld: 'stueckzahl', titel: 'Stückzahl', typ: 'zahl', format: 'allgemein', breite: 60 },
        { col: 'E', feld: 'verkauf', titel: 'Verkauf', typ: 'zahl', format: 'allgemein', breite: 60 },
        { col: 'F', titel: 'Depot', typ: 'rechnung', format: 'allgemein', breite: 58 },
        { col: 'G', feld: 'besitz', titel: 'Besitz KH/Kommission', typ: 'text', breite: 62,
          hinweis: 'im Besitz oder zu klären: b=Besitz, k=Kommission, x=keine Angabe, noch zu klären' },
        { col: 'H', feld: 'ep', titel: 'EP / St.', typ: 'zahl', format: 'eur2', breite: 80,
          hinweis: 'Einkaufspreis inkl.IVA sofern bekannt – bei Ware aus EU-Ausland IMMER *1,22 für IVA (Auslandrechnungen sind ohne ausgestellt, muss aber trotzdem eingerechnet werden)' },
        { col: 'I', titel: 'Totale EP', typ: 'rechnung', format: 'eur2', breite: 82 },
        { col: 'J', feld: 'vp', titel: 'VP/St', typ: 'zahl', format: 'buchhaltung', breite: 85,
          hinweis: 'Verkaufspreis inkl.IVA sofern festgelegt', hintergrund: '#92D050', kopfFarbe: '#92D050' },
        { col: 'K', titel: 'Totale VP', typ: 'rechnung', format: 'eur2', breite: 88 },
        { col: 'L', titel: 'Totale Warenwert', typ: 'rechnung', format: 'eur2', breite: 92,
          hinweis: 'Warenwert aktuell im Depot' },
        { col: 'M', feld: 'datum_eingang', titel: 'Datum Eingang', typ: 'text', breite: 95 },
        { col: 'N', feld: 'datum_ausgang', titel: 'Datum Ausgang', typ: 'text', breite: 170,
          hinweis: 'nicht mehr in Inventar – von Kunsthandwerker*in abgeholt, letztes Stück verkauft, bitte mit Datum vermerken' },
        { col: 'O', feld: 'verkaufsart', titel: 'Verkauf', typ: 'text', breite: 48,
          hinweis: 'Art des Verkaufs: f=Flohmarkt, rv=regulärer Verkauf, av=Ausverkauf' },
        { col: 'P', feld: 'standort', titel: 'Standort', typ: 'text', breite: 62,
          hinweis: 'SPS=Sparkassensaal, Shop, Keller, WS=Wandschrank' },
        { col: 'Q', titel: 'Fotodokumentation', typ: 'fotos', breite: 165 },
        { col: 'R', feld: 'zusatzinfo', titel: 'Zusatzinfo', typ: 'text', breite: 300 }
    ],
    BESITZ_KOPFFARBE: '#FFC000',

    /**
     * Rechenspalten einer Besitz-Zeile – wie die Formeln in der Excel
     *   F = D − E      (Depot)
     *   I = D × H      (Totale EP)
     *   K = J × E      (Totale VP, ggf. + Korrektur, z.B. "=SUM(J*E)-100")
     *   L = F × H      (Totale Warenwert)
     * Fest eingetippte Werte (*_fest) haben Vorrang. Leere Zellen zählen als 0 (wie Excel).
     *
     * Ausnahme Depot F (22.12.2026): wird IMMER gerechnet, ein fester Wert
     * zählt nicht. In der Excel war das Depot z. B. bei den Loqi Taschen
     * von Hand eingetippt - jeder Verkauf im Portal erhöhte E, das Depot
     * blieb stehen (Hinweis Helga). Gleicher Fehler wie am 14.12.2026 bei
     * der Kommission. I, K und L bleiben, wie sie sind.
     */
    berechneBesitz(z) {
        const n = (v) => this.zahl(v);
        const o = (v) => this.zahl(v) || 0;
        const D = n(z.stueckzahl), E = n(z.verkauf), H = n(z.ep), J = n(z.vp);
        const fest = {};
        const wert = (key, festWert, rechne) => {
            if (n(festWert) !== null) { fest[key] = true; return n(festWert); }
            return rechne();
        };
        const F = o(D) - o(E);
        const I = wert('I', z.i_fest, () => o(D) * o(H));
        const K = wert('K', z.k_fest, () => o(J) * o(E) + o(z.k_korrektur));
        const L = wert('L', z.l_fest, () => o(F) * o(H));
        return { D, E, F, H, I, J, K, L, fest };
    },

    // ---------- Buecher auf Kommission: Spalten A-S wie in der Excel ----------
    // Blaetter "2026" (bestand) und "Archiv". Keine Fotospalte in der
    // Excel - Fotos werden im Portal nachgetragen, darum steht die
    // Spalte trotzdem da (wie bei den anderen beiden Listen).
    BUECHER_KOMMISSION_SPALTEN: [
        { col: 'A', feld: 'titel', titel: 'Titel', typ: 'text', breite: 230 },
        { col: 'B', feld: 'autor', titel: 'Autor', typ: 'text', breite: 160 },
        { col: 'C', feld: 'verlag', titel: 'Verlag', typ: 'text', breite: 130 },
        { col: 'D', feld: 'isbn', titel: 'ISBN-Nr.', typ: 'text', breite: 120 },
        { col: 'E', feld: 'lieferdatum', titel: 'Lief.datum', typ: 'text', breite: 100 },
        { col: 'F', feld: 'lief_stk', titel: 'Lief. Stk.', typ: 'zahl', format: 'allgemein', breite: 60 },
        { col: 'G', feld: 'verkauf_stk', titel: 'Verkauf Stk.', typ: 'zahl', format: 'allgemein', breite: 60 },
        { col: 'H', titel: 'Depot Stk.', typ: 'rechnung', format: 'allgemein', breite: 60 },
        { col: 'I', feld: 'ep', titel: 'Einkaufspreis', typ: 'zahl', format: 'eur2', breite: 85 },
        { col: 'J', titel: 'Totale EP', typ: 'rechnung', format: 'eur2', breite: 85 },
        { col: 'K', feld: 'prozent', titel: '%', typ: 'zahl', format: 'allgemein', breite: 50,
          hinweis: 'Marge/Rabatt wie in der Excel eingetragen (0,2 = 20 %)' },
        { col: 'L', feld: 'vp', titel: 'Verkaufspreis', typ: 'zahl', format: 'eur2', breite: 85 },
        { col: 'M', titel: 'Totale VP', typ: 'rechnung', format: 'eur2', breite: 85 },
        { col: 'N', feld: 'fornitore', titel: 'Fornitore', typ: 'text', breite: 130 },
        { col: 'O', feld: 'kontakt', titel: 'Kontakt', typ: 'text', breite: 180, mehrzeilig: true },
        { col: 'P', feld: 'ausstellung', titel: 'Ausstellung oder fix', typ: 'text', breite: 120 },
        { col: 'Q', feld: 'datum_verkauf_rueckgabe', titel: 'Datum Verkauf/R\u00fcckgabe', typ: 'text', breite: 150, mehrzeilig: true },
        { col: 'R', feld: 'datum_letzte_rechnung', titel: 'Datum letzte Rechnung', typ: 'text', breite: 120 },
        { col: 'S', feld: 'info', titel: 'INFO', typ: 'text', breite: 240, mehrzeilig: true },
        { col: 'F0', titel: 'Fotodokumentation', typ: 'fotos', breite: 150, nichtInExcel: true }
    ],

    BUECHER_KOMMISSION_BLAETTER: [
        { key: 'bestand', titel: '2026 B\u00fccher auf Kommission' },
        { key: 'archiv', titel: 'Archiv' }
    ],

    /**
     * Rechenspalten einer Buecher-Kommission-Zeile - wie in der Excel
     *   H = F - G        (Depot Stk.)
     *   J = I x G        (Totale EP)
     *   M = L x G        (Totale VP)
     * Fest eingetippte Werte (*_fest) haben Vorrang. Leere Zellen
     * zaehlen in Rechnungen als 0 (wie Excel).
     * Ausnahme Depot H im Blatt "2026" (22.12.2026): immer gerechnet,
     * sonst reduziert ein Verkauf das Depot nicht. Im Archiv bleiben
     * feste Werte stehen (abgeschlossen) - wie bei der Kommission.
     */
    berechneBuecherKommission(z) {
        const n = (v) => this.zahl(v);
        const o = (v) => this.zahl(v) || 0;
        const F = n(z.lief_stk), G = n(z.verkauf_stk), I = n(z.ep), K = n(z.prozent), L = n(z.vp);
        const fest = {};
        const wert = (key, festWert, rechne) => {
            if (n(festWert) !== null) { fest[key] = true; return n(festWert); }
            return rechne();
        };
        const H = this.istLaufendeKommission(z) ? o(F) - o(G) : wert('H', z.depot_fest, () => o(F) - o(G));
        const J = wert('J', z.j_fest, () => o(I) * o(G));
        const M = wert('M', z.m_fest, () => o(L) * o(G));
        return { F, G, H, I, J, K, L, M, fest };
    },

    regelTextBuecherKommission(z, col) {
        switch (col) {
            case 'H': return (z.depot_fest != null && !this.istLaufendeKommission(z)) ? 'fest eingetippt' : '= F \u2212 G';
            case 'J': return z.j_fest != null ? 'fest eingetippt' : '= I \u00d7 G';
            case 'M': return z.m_fest != null ? 'fest eingetippt' : '= L \u00d7 G';
            default: return '';
        }
    },

    // ---------- Buecher im Besitz: Spalten A-R wie in der Excel (Blatt "2026") ----------
    BUECHER_BESITZ_SPALTEN: [
        { col: 'A', feld: 'titel', titel: 'Titel', typ: 'text', breite: 230 },
        { col: 'B', feld: 'autor', titel: 'Autor', typ: 'text', breite: 160 },
        { col: 'C', feld: 'verlag', titel: 'Verlag', typ: 'text', breite: 130 },
        { col: 'D', feld: 'jahr', titel: 'Jahr', typ: 'text', breite: 55 },
        { col: 'E', feld: 'isbn', titel: 'ISBN-Nr.', typ: 'text', breite: 120 },
        { col: 'F', feld: 'lieferdatum', titel: 'Lieferdatum', typ: 'text', breite: 95 },
        { col: 'G', feld: 'lief_stk', titel: 'Lief. Stk.', typ: 'zahl', format: 'allgemein', breite: 60 },
        { col: 'H', feld: 'verkauf_stk', titel: 'Verkauf Stk.', typ: 'zahl', format: 'allgemein', breite: 60 },
        { col: 'I', titel: 'Depot Stk.', typ: 'rechnung', format: 'allgemein', breite: 60 },
        { col: 'J', feld: 'ausgeschieden', titel: 'Ausgeschieden', typ: 'zahl', format: 'allgemein', breite: 70 },
        { col: 'K', feld: 'auf_kommission', titel: 'Auf Kommission', typ: 'zahl', format: 'allgemein', breite: 70 },
        { col: 'L', feld: 'archiv_shop', titel: 'Archiv Shop', typ: 'zahl', format: 'allgemein', breite: 65 },
        { col: 'M', feld: 'ep', titel: 'Einkaufspreis', typ: 'zahl', format: 'eur2', breite: 85 },
        { col: 'N', feld: 'vp', titel: 'Verkaufspreis', typ: 'zahl', format: 'eur2', breite: 85 },
        { col: 'O', titel: 'Totale EP', typ: 'rechnung', format: 'eur2', breite: 85 },
        { col: 'P', titel: 'Totale VP', typ: 'rechnung', format: 'eur2', breite: 85 },
        { col: 'Q', feld: 'reduzierter_preis', titel: 'Reduzierter Preis 2025-26', typ: 'zahl', format: 'eur2', breite: 95 },
        { col: 'R', feld: 'info', titel: 'INFO', typ: 'text', breite: 260, mehrzeilig: true },
        { col: 'F0', titel: 'Fotodokumentation', typ: 'fotos', breite: 150, nichtInExcel: true }
    ],

    /**
     * Rechenspalten einer Buecher-Besitz-Zeile - wie in der Excel
     *   I = G - H - J    (Depot; in einigen Zeilen ohne J, siehe i_basis)
     *   O = M x G  oder  M x H     (Totale EP, siehe o_basis)
     *   P = H x N  oder  H x Q     (Totale VP, siehe p_basis)
     * Fest eingetippte Werte (*_fest) haben Vorrang - ausser beim Depot I,
     * das immer gerechnet wird (22.12.2026, siehe berechneBesitz).
     */
    berechneBuecherBesitz(z) {
        const n = (v) => this.zahl(v);
        const o = (v) => this.zahl(v) || 0;
        const G = n(z.lief_stk), H = n(z.verkauf_stk), J = n(z.ausgeschieden),
              K = n(z.auf_kommission), L = n(z.archiv_shop), M = n(z.ep), N = n(z.vp), Q = n(z.reduzierter_preis);
        const fest = {};
        const wert = (key, festWert, rechne) => {
            if (n(festWert) !== null) { fest[key] = true; return n(festWert); }
            return rechne();
        };
        const I = z.i_basis === 'GH' ? o(G) - o(H) : o(G) - o(H) - o(J);
        const O = wert('O', z.o_fest, () => o(M) * (z.o_basis === 'H' ? o(H) : o(G)));
        const P = wert('P', z.p_fest, () => o(H) * (z.p_basis === 'Q' ? o(Q) : o(N)));
        return { G, H, I, J, K, L, M, N, O, P, Q, fest };
    },

    regelTextBuecherBesitz(z, col) {
        switch (col) {
            case 'I': return z.i_basis === 'GH' ? '= G \u2212 H' : '= G \u2212 H \u2212 J';
            case 'O': return z.o_fest != null ? 'fest eingetippt' : (z.o_basis === 'H' ? '= M \u00d7 H' : '= M \u00d7 G');
            case 'P': return z.p_fest != null ? 'fest eingetippt' : (z.p_basis === 'Q' ? '= H \u00d7 Q' : '= H \u00d7 N');
            default: return '';
        }
    },

    regelTextBesitz(z, col) {
        const f = (v) => String(this.zahl(v)).replace('.', ',');
        switch (col) {
            case 'F': return '= D − E';
            case 'I': return z.i_fest != null ? 'fest eingetippt' : '= D × H';
            case 'K': return z.k_fest != null ? 'fest eingetippt'
                : (this.zahl(z.k_korrektur) ? `= J × E ${this.zahl(z.k_korrektur) < 0 ? '−' : '+'} ${f(Math.abs(this.zahl(z.k_korrektur)))}` : '= J × E');
            case 'L': return z.l_fest != null ? 'fest eingetippt' : '= F × H';
            default: return '';
        }
    },

    // Text der Rechenregel für Tooltips ("= H × 1,4")
    regelText(z, col) {
        const f = (v) => String(v).replace('.', ',');
        switch (col) {
            case 'G': return (z.depot_fest != null && !this.istLaufendeKommission(z)) ? 'fest eingetippt' : '= E − F';
            case 'I': return z.i_fest != null ? 'fest eingetippt' : (z.i_faktor != null ? `= H × ${f(z.i_faktor)}` : 'leer');
            case 'J': return this.istLaufendeKommission(z) ? `= ${z.j_basis === 'I' ? 'I' : 'H'} × F`
                : (z.j_fest != null ? 'fest eingetippt' : (z.j_basis ? `= ${z.j_basis} × F` : 'leer'));
            case 'K': return z.k_fest != null ? 'fest eingetippt' : (z.k_basis && z.k_faktor != null ? `= ${z.k_basis} × ${f(z.k_faktor)}` : 'leer');
            case 'L': return z.l_fest != null ? 'fest eingetippt' : (z.l_faktor != null ? `= K × ${f(z.l_faktor)}` : 'leer');
            case 'N': return this.istLaufendeKommission(z)
                ? (z.n_basis === 'L' || this.zahl(z.vk_vereinbart) === null ? '= L × F' : '= M × F')
                : (z.n_fest != null ? 'fest eingetippt' : (z.n_basis ? `= ${z.n_basis} × F` : 'leer'));
            default: return '';
        }
    }
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = ShopListen;
}
