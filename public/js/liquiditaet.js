/**
 * LIQUIDITÄTSPLAN – Berechnung (ohne DOM)
 * Projektsoftware Kunst Meran
 *
 * Rechnet aus den Rohdaten der API einen Monatsplan:
 *   Anfangsbestand + Einzahlungen − Auszahlungen = Endbestand
 *
 * Quellen:
 *   - Kontostände (Startwert, Ist-Werte vergangener Monate)
 *   - Raten der Einnahmenplanung
 *   - Sonstige Planpositionen (einmalig / wiederkehrend)
 *   - Offene Eingangsrechnungen (ohne Status "bezahlt") → "demnächst fällig" im 1. Monat
 *   - Geplante Projektkosten ("Provisorisch", nicht durch IST-Rechnungen ersetzt)
 *   - Fixkosten aus der Budgetplanung (nicht projektbezogene Kostenkonten)
 */
const Liquiditaet = {
    MONATS_SPALTEN: ['jan', 'feb', 'mar', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dez'],
    MONATS_NAMEN: ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'],
    WIEDERHOLUNG_MONATE: { monatlich: 1, quartalsweise: 3, halbjaehrlich: 6, jaehrlich: 12 },
    ZUGESAGT_STATUS: ['zugesagt', 'eingegangen'],
    // Konten, die im Budget NICHT als Auszahlung zählen:
    // Erträge (600–679, 840–849), Abschreibungen (720), Bestandsveränderungen (730) – nicht zahlungswirksam
    BUDGET_AUSSCHLUSS_REGEX: /^(6[0-7]|84|72|73)/,
    UEBERFAELLIG_RECHNUNG_TAGE: 60,

    // ---------- Datums-Helfer (arbeiten mit 'YYYY-MM-DD' / 'YYYY-MM') ----------
    iso(d) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    },
    monatVon(isoDatum) { return String(isoDatum).substring(0, 7); },
    monatPlus(monat, n) {
        const [y, m] = monat.split('-').map(Number);
        const d = new Date(y, m - 1 + n, 1);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    },
    monatsEnde(monat) {
        const [y, m] = monat.split('-').map(Number);
        return this.iso(new Date(y, m, 0));
    },
    istMonatsEnde(isoDatum) { return isoDatum === this.monatsEnde(this.monatVon(isoDatum)); },
    // Datum + n Monate (Tag wird auf Monatsende begrenzt, z.B. 31.01. + 1 = 28.02.)
    datumPlusMonate(isoDatum, n) {
        const [y, m, d] = isoDatum.split('-').map(Number);
        const letzter = new Date(y, m - 1 + n + 1, 0).getDate();
        return this.iso(new Date(y, m - 1 + n, Math.min(d, letzter)));
    },
    monatLabel(monat) {
        const [y, m] = monat.split('-').map(Number);
        return `${this.MONATS_NAMEN[m - 1]} ${String(y).substring(2)}`;
    },
    zahl(v) { const n = parseFloat(v); return isNaN(n) ? 0 : n; },
    // Anzeige-Helfer für Hinweise/Warnungen
    eur(v) { return (Math.round(v * 100) / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €'; },
    datumDe(isoDatum) {
        if (!isoDatum) return '?';
        const [y, m, d] = String(isoDatum).substring(0, 10).split('-');
        return `${d}.${m}.${y}`;
    },
    runden(v) { return Math.round(v * 100) / 100; },

    /**
     * Kontostand zu einem Datum: je Konto der letzte Saldo bis einschließlich Datum
     * @returns {{summe:number, konten:Array, stichtag:string|null}}
     */
    kontostandBis(kontostaende, bisDatum) {
        const jeKonto = new Map();
        (kontostaende || []).forEach(k => {
            if (bisDatum && k.stichtag > bisDatum) return;
            const bisher = jeKonto.get(k.konto);
            if (!bisher || k.stichtag > bisher.stichtag) jeKonto.set(k.konto, k);
        });
        const konten = [...jeKonto.values()];
        return {
            summe: this.runden(konten.reduce((s, k) => s + this.zahl(k.saldo), 0)),
            konten,
            stichtag: konten.reduce((max, k) => (!max || k.stichtag > max) ? k.stichtag : max, null)
        };
    },

    /**
     * Hauptfunktion
     * @param {object} daten - { kontostaende, raten, positionen, rechnungen, plankosten, fixkosten }
     * @param {object} optionen - { monate: 18, nurZugesagt: false, heute: 'YYYY-MM-DD', maxIstMonate: 6 }
     */
    berechne(daten, optionen = {}) {
        const monateAnzahl = optionen.monate || 18;
        const heute = optionen.heute || this.iso(new Date());
        const maxIstMonate = optionen.maxIstMonate === undefined ? 6 : optionen.maxIstMonate;
        const warnungen = [];

        // ---------- 1. Start: Kontostand ----------
        const kontostaende = (daten.kontostaende || []).filter(k => k.stichtag);
        const start = this.kontostandBis(kontostaende, null);
        const stichtag = start.stichtag; // null = kein Kontostand erfasst
        let startMonat;
        if (stichtag) {
            // Stichtag am Monatsende → Plan beginnt im Folgemonat
            startMonat = this.istMonatsEnde(stichtag) ? this.monatPlus(this.monatVon(stichtag), 1) : this.monatVon(stichtag);
            const aeltere = start.konten.filter(k => k.stichtag < stichtag);
            if (aeltere.length) {
                warnungen.push(`Älterer Kontostand bei: ${aeltere.map(k => `${k.konto} (${this.datumDe(k.stichtag)})`).join(', ')} – bitte aktualisieren`);
            }
        } else {
            startMonat = this.monatVon(heute);
            warnungen.push('Noch kein Kontostand erfasst – der Plan startet mit 0 €.');
        }
        // Grenze: alles mit Datum <= abgrenzung ist im Kontostand enthalten bzw. überfällig
        const abgrenzung = stichtag || this.iso(new Date(Number(startMonat.substring(0, 4)), Number(startMonat.substring(5, 7)) - 1, 0));

        const monate = [];
        for (let i = 0; i < monateAnzahl; i++) monate.push(this.monatPlus(startMonat, i));
        const letzterMonat = monate[monate.length - 1];
        const planEnde = this.monatsEnde(letzterMonat);

        // ---------- 2. Ist-Spalten (vergangene Monate mit Kontostand) ----------
        const istMonate = [];
        if (kontostaende.length && maxIstMonate > 0) {
            const erster = kontostaende.reduce((min, k) => k.stichtag < min ? k.stichtag : min, kontostaende[0].stichtag);
            let m = this.monatVon(erster);
            while (m < startMonat) {
                const stand = this.kontostandBis(kontostaende, this.monatsEnde(m));
                if (stand.konten.length) istMonate.push({ monat: m, endbestand: stand.summe });
                m = this.monatPlus(m, 1);
            }
        }
        const istSpalten = istMonate.slice(-maxIstMonate);

        // ---------- 3. Positionen sammeln ----------
        const posten = []; // { richtung, bereich, zeileKey, zeileLabel, datum, monat, betrag, text, hinweis }
        let ausserhalb = 0;
        const add = (p) => {
            if (!p.betrag) return;
            let monat;
            if (p.datum <= abgrenzung) {
                monat = startMonat; // überfällig → im ersten Monat
            } else {
                monat = this.monatVon(p.datum);
                if (monat < startMonat) monat = startMonat;
            }
            if (monat > letzterMonat) { ausserhalb++; return; }
            posten.push({ ...p, monat, betrag: this.runden(p.betrag) });
        };

        // 3a. Raten der Einnahmen
        let ueberfaelligeRaten = 0, ueberfaelligeRatenSumme = 0;
        (daten.raten || []).forEach(r => {
            const status = r.funding_source_status || 'offen';
            if (status === 'abgelehnt') return;
            if (optionen.nurZugesagt && !this.ZUGESAGT_STATUS.includes(status)) return;
            const betrag = this.zahl(r.betrag);
            const zeileKey = `einnahme:${r.funding_source_id}`;
            const zusatz = this.ZUGESAGT_STATUS.includes(status) ? '' : ` (${status})`;
            const zeileLabel = `${r.code ? r.code + ' ' : ''}${r.funding_source_name || 'Einnahme'}${zusatz}`;
            if (r.erhalten) {
                // Nach dem Stichtag erhalten → noch nicht im Kontostand
                if (r.erhalten_am && stichtag && r.erhalten_am > stichtag) {
                    add({ richtung: 'einzahlung', bereich: 'Einnahmen (Raten)', zeileKey, zeileLabel,
                          datum: r.erhalten_am, betrag, text: r.notiz || 'Rate', hinweis: 'erhalten nach Stichtag' });
                }
                return;
            }
            const ueberfaellig = r.faellig_am <= abgrenzung;
            if (ueberfaellig) { ueberfaelligeRaten++; ueberfaelligeRatenSumme += betrag; }
            add({ richtung: 'einzahlung', bereich: 'Einnahmen (Raten)', zeileKey, zeileLabel,
                  datum: r.faellig_am, betrag, text: r.notiz || 'Rate',
                  hinweis: ueberfaellig ? `überfällig (erwartet ${this.datumDe(r.faellig_am)})` : '' });
        });
        if (ueberfaelligeRaten) {
            warnungen.push(`${ueberfaelligeRaten} Rate(n) über ${this.eur(ueberfaelligeRatenSumme)} sind überfällig und stehen im ersten Monat – erhalten? Dann in der Einnahmenplanung abhaken.`);
        }

        // 3b. Sonstige Planpositionen (wiederkehrend aufgelöst; Zahlungen bis zum Stichtag gelten als erledigt)
        (daten.positionen || []).forEach(p => {
            const betrag = this.zahl(p.betrag);
            const zeileKey = `position:${p.id}`;
            const bereich = p.richtung === 'einzahlung' ? 'Sonstige Einzahlungen' : 'Sonstige Auszahlungen';
            const schritt = this.WIEDERHOLUNG_MONATE[p.wiederholung] || 0;
            const ende = p.end_datum && p.end_datum < planEnde ? p.end_datum : planEnde;
            let datum = p.start_datum;
            let i = 0;
            while (datum <= ende && i < 600) {
                if (datum > abgrenzung) {
                    add({ richtung: p.richtung, bereich, zeileKey, zeileLabel: p.bezeichnung,
                          datum, betrag, text: p.notiz || p.bezeichnung, hinweis: '' });
                }
                if (!schritt) break;
                i++;
                datum = this.datumPlusMonate(p.start_datum, schritt * i);
            }
        });

        // 3c. Offene Eingangsrechnungen → "demnächst fällig" im ersten Monat; nach Stichtag bezahlte im Zahlmonat
        let offeneAnzahl = 0, offeneSumme = 0, alteAnzahl = 0, aeltesteRechnung = null;
        const grenzeAlt = this.iso(new Date(new Date(heute).getTime() - this.UEBERFAELLIG_RECHNUNG_TAGE * 86400000));
        (daten.rechnungen || []).forEach(r => {
            const betrag = this.zahl(r.brutto);
            const text = `${r.fornitore_name || r.partita_iva || 'Lieferant ?'}${r.dokument_nr ? ' – Nr. ' + r.dokument_nr : ''}`;
            if (r.art === 'bezahlt_nach_stichtag') {
                add({ richtung: 'auszahlung', bereich: 'Eingangsrechnungen', zeileKey: 'rechnungen:bezahlt',
                      zeileLabel: 'Nach Stichtag bezahlte Rechnungen', datum: r.zahldatum, betrag, text,
                      hinweis: `Rechnung vom ${this.datumDe(r.datum)}` });
                return;
            }
            offeneAnzahl++;
            offeneSumme += betrag;
            if (r.datum && r.datum < grenzeAlt) alteAnzahl++;
            if (r.datum && (!aeltesteRechnung || r.datum < aeltesteRechnung)) aeltesteRechnung = r.datum;
            // Datum = Abgrenzung → landet sicher im ersten Monat
            add({ richtung: 'auszahlung', bereich: 'Eingangsrechnungen', zeileKey: 'rechnungen:offen',
                  zeileLabel: 'Offene Eingangsrechnungen (demnächst fällig)', datum: abgrenzung, betrag, text,
                  hinweis: `Rechnung vom ${this.datumDe(r.datum)}` });
        });
        if (alteAnzahl) {
            warnungen.push(`${alteAnzahl} offene Rechnung(en) sind älter als ${this.UEBERFAELLIG_RECHNUNG_TAGE} Tage – bezahlt? Dann in den EK-Rechnungen auf "bezahlt" setzen.`);
        }

        // 3d. Geplante Projektkosten
        let ueberfaelligeKosten = 0;
        (daten.plankosten || []).forEach(c => {
            const ueberfaellig = c.datum <= abgrenzung;
            if (ueberfaellig) ueberfaelligeKosten++;
            add({ richtung: 'auszahlung', bereich: 'Projekte (geplante Kosten)', zeileKey: `projekt:${c.project_id}`,
                  zeileLabel: c.projekt_name || 'Projekt', datum: c.datum, betrag: this.zahl(c.offen),
                  text: [c.description, c.supplier].filter(Boolean).join(' – ') || c.category || 'Geplante Kosten',
                  hinweis: ueberfaellig ? `Datum ${this.datumDe(c.datum)} vorbei, noch nicht mit Rechnung verknüpft` : '' });
        });
        if (ueberfaelligeKosten) {
            warnungen.push(`${ueberfaelligeKosten} geplante Projektkosten mit vergangenem Datum (nicht mit einer Rechnung verknüpft) stehen im ersten Monat.`);
        }

        // 3e. Fixkosten aus der Budgetplanung (nicht projektbezogene Kostenkonten), volle Monatswerte ab Startmonat
        const budgetAusgeschlossen = new Set();
        (daten.fixkosten || []).forEach(e => {
            const konto = String(e.konto_nr || '');
            if (this.BUDGET_AUSSCHLUSS_REGEX.test(konto) || e.ist_projektbezogen) {
                budgetAusgeschlossen.add(konto);
                return;
            }
            const label = e.kategorie || e.kontenplan_name || e.konto_name || konto || 'Fixkosten';
            this.MONATS_SPALTEN.forEach((spalte, idx) => {
                const monat = `${e.fiscal_year}-${String(idx + 1).padStart(2, '0')}`;
                if (monat < startMonat || monat > letzterMonat) return;
                const betrag = this.zahl(e[spalte]);
                if (!betrag) return;
                posten.push({ richtung: 'auszahlung', bereich: 'Fixkosten (Budget)', zeileKey: `budget:${label}`,
                              zeileLabel: label, datum: `${monat}-01`, monat, betrag: this.runden(betrag),
                              text: `${konto} ${e.description || e.konto_name || ''}`.trim(), hinweis: '' });
            });
        });

        // ---------- 4. Zeilen bilden ----------
        const BEREICHE = {
            einzahlung: ['Einnahmen (Raten)', 'Sonstige Einzahlungen'],
            auszahlung: ['Eingangsrechnungen', 'Projekte (geplante Kosten)', 'Fixkosten (Budget)', 'Sonstige Auszahlungen']
        };
        const zeilenMap = new Map();
        posten.forEach(p => {
            if (!zeilenMap.has(p.zeileKey)) {
                zeilenMap.set(p.zeileKey, { key: p.zeileKey, label: p.zeileLabel, richtung: p.richtung, bereich: p.bereich,
                                            werte: {}, summe: 0, posten: [] });
            }
            const z = zeilenMap.get(p.zeileKey);
            z.werte[p.monat] = this.runden((z.werte[p.monat] || 0) + p.betrag);
            z.summe = this.runden(z.summe + p.betrag);
            z.posten.push(p);
        });
        const zeilen = { einzahlung: [], auszahlung: [] };
        ['einzahlung', 'auszahlung'].forEach(richtung => {
            BEREICHE[richtung].forEach(bereich => {
                const inBereich = [...zeilenMap.values()]
                    .filter(z => z.richtung === richtung && z.bereich === bereich)
                    .sort((a, b) => a.label.localeCompare(b.label, 'de'));
                if (inBereich.length) zeilen[richtung].push({ bereich, zeilen: inBereich });
            });
        });

        // ---------- 5. Monatssummen ----------
        let bestand = start.summe;
        const spalten = monate.map(monat => {
            const ein = this.runden(posten.filter(p => p.monat === monat && p.richtung === 'einzahlung').reduce((s, p) => s + p.betrag, 0));
            const aus = this.runden(posten.filter(p => p.monat === monat && p.richtung === 'auszahlung').reduce((s, p) => s + p.betrag, 0));
            const anfang = bestand;
            bestand = this.runden(anfang + ein - aus);
            return { monat, label: this.monatLabel(monat), anfang, einzahlungen: ein, auszahlungen: aus, ende: bestand };
        });

        const tiefster = spalten.reduce((min, s) => (!min || s.ende < min.ende) ? s : min, null);
        if (tiefster && tiefster.ende < 0) {
            warnungen.unshift(`Liquiditätsengpass: tiefster Stand ${this.eur(tiefster.ende)} Ende ${tiefster.label}.`);
        }

        return {
            stichtag,
            startMonat,
            abgrenzung,
            anfangsbestand: start.summe,
            konten: start.konten,
            istSpalten: istSpalten.map(s => ({ ...s, label: this.monatLabel(s.monat) })),
            spalten,
            zeilen,
            posten,
            kennzahlen: {
                anfangsbestand: start.summe,
                tiefster: tiefster ? { wert: tiefster.ende, monat: tiefster.monat, label: tiefster.label } : null,
                endbestand: spalten.length ? spalten[spalten.length - 1].ende : start.summe,
                offeneRechnungen: { anzahl: offeneAnzahl, summe: this.runden(offeneSumme), aelterAls60: alteAnzahl, aelteste: aeltesteRechnung },
                summeEinzahlungen: this.runden(spalten.reduce((s, x) => s + x.einzahlungen, 0)),
                summeAuszahlungen: this.runden(spalten.reduce((s, x) => s + x.auszahlungen, 0))
            },
            budgetAusgeschlosseneKonten: [...budgetAusgeschlossen].sort(),
            ausserhalbZeitraum: ausserhalb,
            warnungen
        };
    }
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = Liquiditaet;
}
