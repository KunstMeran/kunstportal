/**
 * PAPIERKORB - geloeschte Buchungen und Rechnungen ansehen und zurueckholen
 * Projektsoftware Kunst Meran
 *
 * Seit 26.10.2026 wird auf datev_bookings und invoices nichts mehr wirklich
 * geloescht, sondern nur deleted_at gesetzt. Dieses Modul macht das sichtbar
 * und erlaubt das Wiederherstellen ohne SQL.
 *
 * ---------------------------------------------------------------------------
 * Hinweis zum Stil - bewusst anders als der Rest von app.js:
 *
 * Hier wird kein innerHTML mit eingesetzten Daten verwendet und es gibt keine
 * onclick-Attribute im Markup. Stattdessen werden Elemente mit
 * document.createElement erzeugt und Texte ueber textContent gesetzt; Klicks
 * haengen an addEventListener.
 *
 * Grund: so kann ein Lieferantenname wie <img src=x onerror=...> gar nicht
 * erst als HTML interpretiert werden - Escaping kann man vergessen,
 * textContent nicht. Und ohne Inline-Handler laesst sich die CSP spaeter ohne
 * 'unsafe-inline' scharf schalten.
 *
 * Dieses Modul ist die Vorlage fuer den Umbau der uebrigen Module.
 * ---------------------------------------------------------------------------
 */

const Papierkorb = {

    /** Merker, damit beim erneuten Oeffnen nicht doppelt geladen wird */
    laedt: false,

    // -----------------------------------------------------------------
    // Hilfsfunktionen
    // -----------------------------------------------------------------

    /**
     * Erzeugt ein Element mit Text. Text kommt IMMER ueber textContent,
     * nie ueber innerHTML.
     */
    el(tag, text, klasse) {
        const element = document.createElement(tag);
        if (text !== undefined && text !== null && text !== '') {
            element.textContent = String(text);
        }
        if (klasse) element.className = klasse;
        return element;
    },

    /** Datum und Uhrzeit in deutscher Schreibweise, leer bleibt leer */
    datumZeit(wert) {
        if (!wert) return '';
        const d = new Date(wert);
        if (isNaN(d.getTime())) return String(wert);
        return d.toLocaleString('de-DE', {
            day: '2-digit', month: '2-digit', year: 'numeric',
            hour: '2-digit', minute: '2-digit'
        });
    },

    /** Nur Datum */
    datum(wert) {
        if (!wert) return '';
        const d = new Date(wert);
        if (isNaN(d.getTime())) return String(wert);
        return d.toLocaleDateString('de-DE');
    },

    /** Betrag als Euro-Zahl */
    betrag(wert) {
        if (wert === null || wert === undefined || wert === '') return '';
        const n = typeof wert === 'number' ? wert : parseFloat(wert);
        if (isNaN(n)) return '';
        return n.toLocaleString('de-DE', {
            style: 'currency', currency: 'EUR'
        });
    },

    /**
     * Kurze Rueckmeldung ueber den Toast der App.
     * Signatur dort ist showToast(type, title, message) - in dieser
     * Reihenfolge, nicht (text, type).
     */
    melden(art, titel, text) {
        if (typeof App !== 'undefined' && typeof App.showToast === 'function') {
            App.showToast(art, titel, text);
        } else {
            console.log(`[Papierkorb] ${titel}: ${text}`);
        }
    },

    // -----------------------------------------------------------------
    // Laden
    // -----------------------------------------------------------------

    /**
     * Haupteinstieg - wird von App.showView('papierkorb') aufgerufen.
     */
    async laden() {
        if (this.laedt) return;
        this.laedt = true;

        try {
            await Promise.all([
                this.ladeImporte(),
                this.ladeBereich('datev'),
                this.ladeBereich('rechnungen'),
                this.ladeBereich('shoplisten')
            ]);
        } finally {
            this.laedt = false;
        }
    },

    /**
     * Laedt einen der beiden Bereiche.
     * Fehlende Berechtigung (403) ist kein Fehler, sondern heisst: dieser
     * Bereich wird fuer diesen Benutzer ausgeblendet.
     */
    async ladeBereich(bereich) {
        const container = document.getElementById(`papierkorb-${bereich}`);
        const abschnitt = document.getElementById(`papierkorb-abschnitt-${bereich}`);
        if (!container) return;

        container.replaceChildren(this.el('p', I18n.t('trash.loading'), 'text-muted'));

        let daten;
        try {
            if (bereich === 'datev') {
                daten = await ApiClient.getPapierkorbDatev();
            } else if (bereich === 'shoplisten') {
                daten = await ApiClient.getPapierkorbShopListen();
            } else {
                daten = await ApiClient.getPapierkorbRechnungen();
            }
        } catch (error) {
            // ApiClient wirft bei 403 einen Fehler mit der Servermeldung
            if (String(error.message).includes('permission') || String(error.message).includes('403')) {
                if (abschnitt) abschnitt.classList.add('hidden');
                return;
            }
            container.replaceChildren(this.el('p', I18n.t('trash.loadError'), 'text-danger'));
            console.error(`Papierkorb ${bereich} laden:`, error);
            return;
        }

        if (abschnitt) abschnitt.classList.remove('hidden');

        if (!Array.isArray(daten) || daten.length === 0) {
            container.replaceChildren(this.el('p', I18n.t('trash.empty'), 'text-muted'));
            return;
        }

        container.replaceChildren(this.baueTabelle(bereich, daten));
    },

    // -----------------------------------------------------------------
    // Darstellung
    // -----------------------------------------------------------------

    /** Anzeigename der Shop-Liste */
    LISTEN_SCHLUESSEL: {
        besitz: 'trash.listBesitz',
        buecher_kommission: 'trash.listBuecherKommission',
        buecher_besitz: 'trash.listBuecherBesitz'
    },

    listenName(liste) {
        return I18n.t(this.LISTEN_SCHLUESSEL[liste] || 'trash.listKommission');
    },

    /** Spaltendefinition je Bereich */
    spalten(bereich) {
        if (bereich === 'datev') {
            return [
                { kopf: I18n.t('trash.col.supplier'), wert: (z) => z.fornitore_name },
                { kopf: I18n.t('trash.col.document'), wert: (z) => z.dokument_nr },
                { kopf: I18n.t('trash.col.date'),     wert: (z) => this.datum(z.datum) },
                { kopf: I18n.t('trash.col.amount'),   wert: (z) => this.betrag(z.betrag), klasse: 'text-right' },
                { kopf: I18n.t('trash.col.account'),  wert: (z) => z.konto_nr }
            ];
        }
        if (bereich === 'shoplisten') {
            // Beide Listen in einer Tabelle: die Spalte "Liste" sagt,
            // aus welcher die Zeile kommt. Die Felder heissen in den
            // beiden Tabellen unterschiedlich, deshalb der Fallback.
            return [
                { kopf: I18n.t('trash.col.list'),   wert: (z) => this.listenName(z.liste) },
                { kopf: I18n.t('trash.col.object'), wert: (z) => z.objekt },
                { kopf: I18n.t('trash.col.maker'),  wert: (z) => z.kuenstler || z.hersteller || '' },
                { kopf: I18n.t('trash.col.photos'), wert: (z) => String(z.fotos || 0), klasse: 'text-right' }
            ];
        }
        return [
            { kopf: I18n.t('trash.col.file'),     wert: (z) => z.file_name },
            { kopf: I18n.t('trash.col.invoiceNr'), wert: (z) => z.invoice_number },
            { kopf: I18n.t('trash.col.supplier'), wert: (z) => z.fornitore_name },
            { kopf: I18n.t('trash.col.vatId'),    wert: (z) => z.partita_iva }
        ];
    },

    baueTabelle(bereich, daten) {
        const spalten = this.spalten(bereich);

        const tabelle = this.el('table', null, 'data-table');
        const kopf = this.el('thead');
        const kopfZeile = this.el('tr');

        spalten.forEach((s) => kopfZeile.appendChild(this.el('th', s.kopf, s.klasse)));
        kopfZeile.appendChild(this.el('th', I18n.t('trash.col.deletedAt')));
        kopfZeile.appendChild(this.el('th', I18n.t('trash.col.deletedBy')));
        kopfZeile.appendChild(this.el('th', I18n.t('trash.col.action')));

        kopf.appendChild(kopfZeile);
        tabelle.appendChild(kopf);

        const koerper = this.el('tbody');

        daten.forEach((zeile) => {
            const tr = this.el('tr');
            tr.dataset.id = zeile.id;

            spalten.forEach((s) => tr.appendChild(this.el('td', s.wert(zeile), s.klasse)));
            tr.appendChild(this.el('td', this.datumZeit(zeile.deleted_at)));
            tr.appendChild(this.el('td', zeile.deleted_by_name || ''));

            const aktionZelle = this.el('td');
            const knopf = this.el('button', I18n.t('trash.restore'), 'btn btn-sm');
            knopf.type = 'button';
            // Kein onclick im Markup - der Handler haengt am Element.
            knopf.addEventListener('click', () => this.wiederherstellen(bereich, zeile, tr, knopf));
            aktionZelle.appendChild(knopf);
            tr.appendChild(aktionZelle);

            koerper.appendChild(tr);
        });

        tabelle.appendChild(koerper);
        return tabelle;
    },

    // -----------------------------------------------------------------
    // Wiederherstellen
    // -----------------------------------------------------------------

    // -----------------------------------------------------------------
    // Importlaeufe
    // -----------------------------------------------------------------

    async ladeImporte() {
        const container = document.getElementById('papierkorb-importe');
        const abschnitt = document.getElementById('papierkorb-abschnitt-importe');
        if (!container) return;

        container.replaceChildren(this.el('p', I18n.t('trash.loading'), 'text-muted'));

        let laeufe;
        try {
            laeufe = await ApiClient.getImportLaeufe();
        } catch (error) {
            if (String(error.message).includes('permission')) {
                if (abschnitt) abschnitt.classList.add('hidden');
                return;
            }
            container.replaceChildren(this.el('p', I18n.t('trash.loadError'), 'text-danger'));
            console.error('Importlaeufe laden:', error);
            return;
        }

        if (abschnitt) abschnitt.classList.remove('hidden');

        if (!Array.isArray(laeufe) || laeufe.length === 0) {
            container.replaceChildren(this.el('p', I18n.t('trash.noImports'), 'text-muted'));
            return;
        }

        container.replaceChildren(this.baueImportTabelle(laeufe));
    },

    /** Status eines Laufs in Worten */
    importStatus(lauf) {
        if (lauf.rueckgaengig_at) return I18n.t('trash.statusUndone');
        if (!lauf.abgeschlossen_at) return I18n.t('trash.statusAborted');
        return I18n.t('trash.statusDone');
    },

    baueImportTabelle(laeufe) {
        const tabelle = this.el('table', null, 'data-table');
        const kopf = this.el('thead');
        const kopfZeile = this.el('tr');

        [
            I18n.t('trash.col.file'),
            I18n.t('trash.col.started'),
            I18n.t('trash.col.startedBy'),
            I18n.t('trash.col.active'),
            I18n.t('trash.col.inTrash'),
            I18n.t('trash.col.status'),
            I18n.t('trash.col.action')
        ].forEach((text) => kopfZeile.appendChild(this.el('th', text)));

        kopf.appendChild(kopfZeile);
        tabelle.appendChild(kopf);

        const koerper = this.el('tbody');

        laeufe.forEach((lauf) => {
            const tr = this.el('tr');
            tr.appendChild(this.el('td', lauf.datei || '-'));
            tr.appendChild(this.el('td', this.datumZeit(lauf.gestartet_at)));
            tr.appendChild(this.el('td', lauf.gestartet_von_name || ''));
            tr.appendChild(this.el('td', lauf.aktiv, 'text-right'));
            tr.appendChild(this.el('td', lauf.geloescht, 'text-right'));
            tr.appendChild(this.el('td', this.importStatus(lauf)));

            const aktionZelle = this.el('td');
            const zurueckgedreht = !!lauf.rueckgaengig_at;

            // Nichts anzubieten, wenn der Lauf leer ist
            if (Number(lauf.gesamt) > 0) {
                const knopf = this.el(
                    'button',
                    zurueckgedreht ? I18n.t('trash.redoRun') : I18n.t('trash.undoRun'),
                    'btn btn-sm'
                );
                knopf.type = 'button';
                knopf.addEventListener('click', () => this.frageNach(aktionZelle, knopf, lauf, zurueckgedreht));
                aktionZelle.appendChild(knopf);
            }

            tr.appendChild(aktionZelle);
            koerper.appendChild(tr);
        });

        tabelle.appendChild(koerper);
        return tabelle;
    },

    /**
     * Zweistufige Bestaetigung direkt in der Zelle.
     * Ein Lauf kann hunderte Buchungen betreffen - das soll nicht mit
     * einem einzelnen Klick passieren. Bewusst kein confirm(): das
     * blockiert die Seite und sieht aus wie eine Browsermeldung.
     */
    frageNach(zelle, knopf, lauf, zurueckgedreht) {
        knopf.remove();

        const frage = this.el('span', I18n.t(zurueckgedreht ? 'trash.confirmRedo' : 'trash.confirmUndo'));
        frage.style.marginRight = '0.5rem';

        const ja = this.el('button', I18n.t('trash.yes'), 'btn btn-sm');
        ja.type = 'button';
        const nein = this.el('button', I18n.t('trash.cancel'), 'btn btn-sm');
        nein.type = 'button';
        nein.style.marginLeft = '0.25rem';

        ja.addEventListener('click', () => this.importAktion(lauf, zurueckgedreht, zelle));
        nein.addEventListener('click', () => {
            zelle.replaceChildren(knopf);
        });

        zelle.replaceChildren(frage, ja, nein);
    },

    async importAktion(lauf, zurueckgedreht, zelle) {
        zelle.replaceChildren(this.el('span', I18n.t('trash.working'), 'text-muted'));

        try {
            const ergebnis = zurueckgedreht
                ? await ApiClient.importLaufWiederherstellen(lauf.id)
                : await ApiClient.importLaufRueckgaengig(lauf.id);

            const anzahl = ergebnis.zurueckgedreht ?? ergebnis.wiederhergestellt ?? 0;
            this.melden(
                'success',
                I18n.t(zurueckgedreht ? 'trash.redone' : 'trash.undone'),
                I18n.t('trash.affected', { anzahl })
            );

            if (typeof DataManager !== 'undefined' && typeof DataManager.clearCache === 'function') {
                DataManager.clearCache();
            }

            // Komplett neu laden - der Lauf und beide Listen aendern sich
            this.laedt = false;
            await this.laden();
        } catch (error) {
            this.melden('error', I18n.t('trash.restoreError'), error.message || '');
            this.laedt = false;
            await this.laden();
        }
    },

    async wiederherstellen(bereich, zeile, tr, knopf) {
        knopf.disabled = true;
        knopf.textContent = I18n.t('trash.restoring');

        try {
            if (bereich === 'datev') {
                await ApiClient.papierkorbDatevWiederherstellen(zeile.id);
            } else if (bereich === 'shoplisten') {
                await ApiClient.papierkorbShopListeWiederherstellen(zeile.liste, zeile.id);
            } else {
                await ApiClient.papierkorbRechnungWiederherstellen(zeile.id);
            }

            // Zeile aus der Ansicht nehmen - sie ist jetzt wieder aktiv
            tr.remove();
            this.melden('success', I18n.t('trash.restored'), I18n.t('trash.restoredHint'));

            // Zwischenspeicher der App verwerfen, damit die
            // wiederhergestellte Zeile in den Listen auftaucht
            if (typeof DataManager !== 'undefined' && typeof DataManager.clearCache === 'function') {
                DataManager.clearCache();
            }
        } catch (error) {
            // Haeufigster Fall: identischer Eintrag existiert bereits
            // (nach dem Loeschen erneut importiert). Die Servermeldung ist
            // dafuer bereits verstaendlich formuliert.
            this.melden('error', I18n.t('trash.restoreError'), error.message || '');
            knopf.disabled = false;
            knopf.textContent = I18n.t('trash.restore');
        }
    }
};

console.log('Papierkorb-Modul geladen');
