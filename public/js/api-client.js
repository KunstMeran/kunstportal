/**
 * API Client for Hetzner Backend
 * Ersetzt Supabase-Client mit fetch()-basierter API
 * Projektsoftware Kunst Meran v3.0
 */

const ApiClient = {
    baseUrl: null,
    session: null,

    /**
     * Initialisierung
     */
    init() {
        this.baseUrl = Config.api.baseUrl;
        console.log('🔌 API Client initialisiert:', this.baseUrl);
    },

    /**
     * Basis-Fetch mit Error-Handling und Session
     */
    async request(endpoint, options = {}) {
        const url = `${this.baseUrl}${endpoint}`;

        const defaultOptions = {
            credentials: 'include', // Session-Cookie mitsenden
            headers: {
                'Content-Type': 'application/json',
            },
        };

        const fetchOptions = {
            ...defaultOptions,
            ...options,
            headers: {
                ...defaultOptions.headers,
                ...options.headers,
            },
        };

        try {
            const response = await fetch(url, fetchOptions);

            if (response.status === 401) {
                // Nicht autorisiert - zur Login-Seite
                window.location.href = 'index.html';
                throw new Error('Nicht autorisiert');
            }

            if (!response.ok) {
                const error = await response.json().catch(() => ({ error: response.statusText }));
                throw new Error(error.error || `HTTP ${response.status}`);
            }

            return await response.json();
        } catch (error) {
            console.error(`API Error [${endpoint}]:`, error);
            throw error;
        }
    },

    // ========== AUTH ==========

    /**
     * Anmeldung am Backend.
     *
     * Aenderung 26.10.2026: Es wird nur noch das ID-Token aus dem
     * MSAL-Login uebergeben. E-Mail, Name und Microsoft-ID ermittelt das
     * Backend selbst aus den verifizierten Token-Claims - vorher wurden
     * sie hier im Body mitgeschickt und serverseitig ungeprueft
     * uebernommen (Anmeldung mit beliebiger E-Mail war moeglich).
     *
     * @param {string} idToken Rohes ID-Token (msalResponse.idToken)
     */
    async login(idToken) {
        const data = await this.request('/auth/login', {
            method: 'POST',
            body: JSON.stringify({ id_token: idToken }),
        });
        this.session = data.user;
        return data;
    },

    async getSession() {
        try {
            const data = await this.request('/auth/session');
            this.session = data.user;
            return data.user;
        } catch (error) {
            this.session = null;
            return null;
        }
    },

    async logout() {
        await this.request('/auth/logout', { method: 'POST' });
        this.session = null;
    },

    // ========== USERS ==========

    async getUsers() {
        return await this.request('/users');
    },

    // Nur ID + Anzeigename, ohne Recht auf "Konfiguration" (E19, 16.12.2026)
    async getUserNamen() {
        return await this.request('/users/namen');
    },

    async getUserById(id) {
        return await this.request(`/users/${id}`);
    },

    async updateUser(id, data) {
        return await this.request(`/users/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async createUser(data) {
        return await this.request('/users', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    // ========== PROJECTS ==========

    async getProjects() {
        return await this.request('/projects');
    },

    async getProjectById(id) {
        return await this.request(`/projects/${id}`);
    },

    async createProject(data) {
        return await this.request('/projects', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateProject(id, data) {
        return await this.request(`/projects/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async deleteProject(id) {
        return await this.request(`/projects/${id}`, { method: 'DELETE' });
    },

    // Bilanzkonten eines Projekts. Ein internes Projekt hat keine
    // DATEV-Kostenstelle; seine Buchungen kommen ueber diese Konten.
    async getProjektKonten(id) {
        return await this.request(`/projects/${id}/konten`);
    },

    async setProjektKonten(id, konten) {
        return await this.request(`/projects/${id}/konten`, {
            method: 'PUT',
            body: JSON.stringify({ konten })
        });
    },

    async projektKontenZuordnen(id) {
        return await this.request(`/projects/${id}/konten-zuordnen`, { method: 'POST' });
    },

    /** Wie viele Buchungen passen nicht mehr zu den Konten des Projekts? */
    async projektKontenVerwaist(id) {
        return await this.request(`/projects/${id}/konten-verwaist`);
    },

    /** Loest genau diese Buchungen wieder vom Projekt. */
    async projektKontenLoesen(id) {
        return await this.request(`/projects/${id}/konten-loesen`, { method: 'POST' });
    },

    // ========== INVOICES ==========

    async getInvoices(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/invoices${params ? '?' + params : ''}`);
    },

    async getInvoiceById(id) {
        return await this.request(`/invoices/${id}`);
    },

    async createInvoice(data) {
        return await this.request('/invoices', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateInvoice(id, data) {
        return await this.request(`/invoices/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async deleteInvoice(id) {
        return await this.request(`/invoices/${id}`, { method: 'DELETE' });
    },

    async bulkArchiveInvoices(invoiceIds, archived = true) {
        return await this.request('/invoices/bulk-archive', {
            method: 'POST',
            body: JSON.stringify({ invoiceIds, archived }),
        });
    },

    async bulkDeleteInvoices(invoiceIds) {
        return await this.request('/invoices/bulk-delete', {
            method: 'POST',
            body: JSON.stringify({ invoiceIds }),
        });
    },

    // ========== DATEV BOOKINGS ==========

    async getDatevBookings(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/datev${params ? '?' + params : ''}`);
    },

    async getDatevBookingById(id) {
        return await this.request(`/datev/${id}`);
    },

    async getDatevAggregated(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/datev/aggregated${params ? '?' + params : ''}`);
    },

    async createDatevBooking(data) {
        return await this.request('/datev', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async importDatevBookings(bookings) {
        return await this.request('/datev/import', {
            method: 'POST',
            body: JSON.stringify({ bookings }),
        });
    },

    async getDatevYears() {
        return await this.request('/datev/years');
    },

    async updateDatevBooking(id, data) {
        return await this.request(`/datev/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async deleteDatevBooking(id) {
        return await this.request(`/datev/${id}`, { method: 'DELETE' });
    },

    async bulkUpdateDatevStatusByDokument(documents, status, userId) {
        return await this.request('/datev/bulk-status-by-dokument', {
            method: 'POST',
            body: JSON.stringify({ documents, status, userId }),
        });
    },

    async bulkArchiveDatevBookings(bookingIds, archived = true) {
        return await this.request('/datev/bulk-archive', {
            method: 'POST',
            body: JSON.stringify({ bookingIds, archived }),
        });
    },

    async bulkDeleteDatevBookings(bookingIds) {
        return await this.request('/datev/bulk-delete', {
            method: 'POST',
            body: JSON.stringify({ bookingIds }),
        });
    },

    // ========== SUPPLIERS ==========

    async getSuppliers() {
        return await this.request('/suppliers');
    },

    async getSupplierById(id) {
        return await this.request(`/suppliers/${id}`);
    },

    async createSupplier(data) {
        return await this.request('/suppliers', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateSupplier(id, data) {
        return await this.request(`/suppliers/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async deleteSupplier(id) {
        return await this.request(`/suppliers/${id}`, { method: 'DELETE' });
    },

    // ========== IMPORTLAEUFE ==========
    // Ein Import besteht aus mehreren Requests (Bloecke zu 100). Damit es
    // trotzdem EIN Lauf bleibt, wird er einmal eroeffnet und seine ID an
    // jede Buchung geschrieben. Siehe
    // database/migrations/20261026b_import-laeufe.sql

    async getImportLaeufe(limit = 50) {
        return await this.request(`/imports?limit=${encodeURIComponent(limit)}`);
    },

    async importLaufEroeffnen(daten) {
        return await this.request('/imports', {
            method: 'POST',
            body: JSON.stringify(daten),
        });
    },

    async importLaufAbschliessen(id, anzahl) {
        return await this.request(`/imports/${encodeURIComponent(id)}/abschliessen`, {
            method: 'POST',
            body: JSON.stringify({ anzahl }),
        });
    },

    async importLaufRueckgaengig(id) {
        return await this.request(`/imports/${encodeURIComponent(id)}/rueckgaengig`, {
            method: 'POST',
        });
    },

    async importLaufWiederherstellen(id) {
        return await this.request(`/imports/${encodeURIComponent(id)}/wiederherstellen`, {
            method: 'POST',
        });
    },

    // ========== PAPIERKORB ==========
    // Geloeschte Buchungen/Rechnungen ansehen und zurueckholen.
    // Seit 26.10.2026 wird nichts mehr wirklich geloescht, nur deleted_at
    // gesetzt - siehe database/migrations/20261026_soft-delete-datev-invoices.sql

    async getPapierkorbDatev(limit = 200) {
        return await this.request(`/papierkorb/datev?limit=${encodeURIComponent(limit)}`);
    },

    async getPapierkorbRechnungen(limit = 200) {
        return await this.request(`/papierkorb/rechnungen?limit=${encodeURIComponent(limit)}`);
    },

    async papierkorbDatevWiederherstellen(id) {
        return await this.request(`/papierkorb/datev/${encodeURIComponent(id)}/wiederherstellen`, {
            method: 'POST',
        });
    },

    // Shop-Listen: Kommission und Besitz, seit 27.10.2026
    async getPapierkorbShopListen(liste = null) {
        const q = liste ? `?liste=${encodeURIComponent(liste)}` : '';
        return await this.request(`/papierkorb/shop-listen${q}`);
    },

    async papierkorbShopListeWiederherstellen(liste, id) {
        return await this.request(`/papierkorb/shop-listen/${encodeURIComponent(liste)}/${id}/wiederherstellen`, {
            method: 'POST'
        });
    },

    async papierkorbRechnungWiederherstellen(id) {
        return await this.request(`/papierkorb/rechnungen/${encodeURIComponent(id)}/wiederherstellen`, {
            method: 'POST',
        });
    },

    // ========== MEMBERS ==========

    async getMembers(params = {}) {
        const queryString = new URLSearchParams(params).toString();
        const url = queryString ? `/members?${queryString}` : '/members';
        return await this.request(url);
    },

    async getMemberById(id) {
        return await this.request(`/members/${id}`);
    },

    async createMember(data) {
        return await this.request('/members', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateMember(id, data) {
        return await this.request(`/members/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async deleteMember(id) {
        return await this.request(`/members/${id}`, { method: 'DELETE' });
    },

    async getMemberPayments(memberId) {
        return await this.request(`/members/${memberId}/payments`);
    },

    async createMemberPayment(memberId, data) {
        return await this.request(`/members/${memberId}/payments`, {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async getMemberPaymentsByYear(year) {
        return await this.request(`/members/payments/year/${year}`);
    },

    /**
     * Protokoll der Budget-Aenderungen eines Projekts.
     * Gefuellt vom Trigger trg_log_budget_aenderung auf projects.
     */
    async getBudgetHistorie(projectId, limit = 100) {
        return await this.request(`/projects/${projectId}/budget-historie?limit=${encodeURIComponent(limit)}`);
    },

    // ========== FUNDING SOURCES ==========

    async getFundingSources(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/funding-sources${params ? '?' + params : ''}`);
    },

    async getFundingSourceById(id) {
        return await this.request(`/funding-sources/${id}`);
    },

    async getActiveAbgabestellen(year = null) {
        const filters = { is_abgabestelle: 'true' };
        if (year) filters.year = year;
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/funding-sources${params ? '?' + params : ''}`);
    },

    async createFundingSource(data) {
        return await this.request('/funding-sources', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateFundingSource(id, data) {
        return await this.request(`/funding-sources/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async deleteFundingSource(id) {
        return await this.request(`/funding-sources/${id}`, { method: 'DELETE' });
    },

    async getFundingSourceExpenses(fundingSourceId) {
        return await this.request(`/funding-sources/${fundingSourceId}/expenses`);
    },

    async updateInvoiceFundingSource(invoiceId, fundingSourceId) {
        return await this.request(`/invoices/${invoiceId}`, {
            method: 'PUT',
            body: JSON.stringify({ funding_source_id: fundingSourceId }),
        });
    },

    // ========== EINNAHMEN-RATEN (Liquiditätsplanung) ==========

    async getEinnahmenRaten(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/funding-sources/raten${params ? '?' + params : ''}`);
    },

    async getRatenForFundingSource(fundingSourceId) {
        return await this.request(`/funding-sources/${fundingSourceId}/raten`);
    },

    async createEinnahmeRate(fundingSourceId, data) {
        return await this.request(`/funding-sources/${fundingSourceId}/raten`, {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateEinnahmeRate(rateId, data) {
        return await this.request(`/funding-sources/raten/${rateId}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async deleteEinnahmeRate(rateId) {
        return await this.request(`/funding-sources/raten/${rateId}`, { method: 'DELETE' });
    },

    // ========== LIQUIDITÄT: KONTOSTÄNDE ==========

    async getKontostaende() {
        return await this.request('/liquiditaet/kontostaende');
    },

    async createKontostand(data) {
        return await this.request('/liquiditaet/kontostaende', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateKontostand(id, data) {
        return await this.request(`/liquiditaet/kontostaende/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async deleteKontostand(id) {
        return await this.request(`/liquiditaet/kontostaende/${id}`, { method: 'DELETE' });
    },

    // ========== LIQUIDITÄT: PLANPOSITIONEN + DATEN FÜR DEN PLAN ==========

    async getLiquiditaetPositionen() {
        return await this.request('/liquiditaet/positionen');
    },

    async createLiquiditaetPosition(data) {
        return await this.request('/liquiditaet/positionen', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateLiquiditaetPosition(id, data) {
        return await this.request(`/liquiditaet/positionen/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async deleteLiquiditaetPosition(id) {
        return await this.request(`/liquiditaet/positionen/${id}`, { method: 'DELETE' });
    },

    async getLiquiditaetRaten() {
        return await this.request('/liquiditaet/raten');
    },

    async getLiquiditaetOffeneRechnungen(stichtag = null) {
        return await this.request(`/liquiditaet/offene-rechnungen${stichtag ? '?stichtag=' + encodeURIComponent(stichtag) : ''}`);
    },

    async getLiquiditaetPlankosten() {
        return await this.request('/liquiditaet/plankosten');
    },

    async getLiquiditaetFixkosten(jahre) {
        return await this.request(`/liquiditaet/fixkosten?jahre=${encodeURIComponent(jahre.join(','))}`);
    },

    // ========== SHOP-LISTEN (Kommission, später Besitz/Inventur/Kassabuch) ==========

    async getShopKommission() {
        return await this.request('/shop-listen/kommission');
    },

    async createShopKommission(data) {
        return await this.request('/shop-listen/kommission', { method: 'POST', body: JSON.stringify(data) });
    },

    async updateShopKommission(id, data) {
        return await this.request(`/shop-listen/kommission/${id}`, { method: 'PUT', body: JSON.stringify(data) });
    },

    async verkaufShopKommission(id, menge, datum) {
        return await this.request(`/shop-listen/kommission/${id}/verkauf`, { method: 'POST', body: JSON.stringify({ menge, datum }) });
    },

    async verschiebeShopKommission(id, blatt) {
        return await this.request(`/shop-listen/kommission/${id}/verschieben`, { method: 'POST', body: JSON.stringify({ blatt }) });
    },

    async deleteShopKommission(id) {
        return await this.request(`/shop-listen/kommission/${id}`, { method: 'DELETE' });
    },

    // Foto hochladen (multipart, ohne JSON-Header)
    async getShopBesitz() {
        return await this.request('/shop-listen/besitz');
    },

    async createShopBesitz(data) {
        return await this.request('/shop-listen/besitz', { method: 'POST', body: JSON.stringify(data) });
    },

    async updateShopBesitz(id, data) {
        return await this.request(`/shop-listen/besitz/${id}`, { method: 'PUT', body: JSON.stringify(data) });
    },

    async verkaufShopBesitz(id, menge, datum) {
        return await this.request(`/shop-listen/besitz/${id}/verkauf`, { method: 'POST', body: JSON.stringify({ menge, datum }) });
    },

    async deleteShopBesitz(id) {
        return await this.request(`/shop-listen/besitz/${id}`, { method: 'DELETE' });
    },

    // Buecher-Listen (buecher-kommission / buecher-besitz) - gleiche
    // Routen wie oben, nur ein anderer Pfad. Eine gemeinsame Funktion
    // mit Listennamen als Parameter, damit nicht zehn fast gleiche
    // Methoden entstehen.
    async getShopBuecher(liste) {
        return await this.request(`/shop-listen/${liste}`);
    },

    async createShopBuecher(liste, data) {
        return await this.request(`/shop-listen/${liste}`, { method: 'POST', body: JSON.stringify(data) });
    },

    async updateShopBuecher(liste, id, data) {
        return await this.request(`/shop-listen/${liste}/${id}`, { method: 'PUT', body: JSON.stringify(data) });
    },

    async verkaufShopBuecher(liste, id, menge, datum) {
        return await this.request(`/shop-listen/${liste}/${id}/verkauf`, { method: 'POST', body: JSON.stringify({ menge, datum }) });
    },

    async verschiebeShopBuecher(liste, id, blatt) {
        return await this.request(`/shop-listen/${liste}/${id}/verschieben`, { method: 'POST', body: JSON.stringify({ blatt }) });
    },

    async deleteShopBuecher(liste, id) {
        return await this.request(`/shop-listen/${liste}/${id}`, { method: 'DELETE' });
    },

    async uploadShopFoto(liste, eintragId, blob, dateiname = 'foto.jpg') {
        const fd = new FormData();
        fd.append('foto', blob, dateiname);
        const response = await fetch(`${this.baseUrl}/shop-listen/fotos/${liste}/${eintragId}`, {
            method: 'POST', credentials: 'include', body: fd
        });
        if (response.status === 401) { window.location.href = 'index.html'; throw new Error('Nicht autorisiert'); }
        const json = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(json.error || `HTTP ${response.status}`);
        return json;
    },

    async deleteShopFoto(fotoId) {
        return await this.request(`/shop-listen/fotos/${fotoId}`, { method: 'DELETE' });
    },

    // ========== BUDGET ==========

    async getBudgetEntries(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/budget/entries${params ? '?' + params : ''}`);
    },

    async upsertBudgetEntry(data) {
        return await this.request('/budget/entries', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateBudgetEntry(id, data) {
        return await this.request(`/budget/entries/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async getKontenplan() {
        return await this.request('/budget/kontenplan');
    },

    async createKontenplanEntry(data) {
        return await this.request('/budget/kontenplan', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateKontenplanEntry(id, data) {
        return await this.request(`/budget/kontenplan/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async deleteKontenplanEntry(id) {
        return await this.request(`/budget/kontenplan/${id}`, { method: 'DELETE' });
    },

    async getKontoBezeichnungen() {
        return await this.request('/budget/konto-bezeichnungen');
    },

    async getBudgetNotes(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/budget/notes${params ? '?' + params : ''}`);
    },

    async createBudgetNote(data) {
        return await this.request('/budget/notes', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async getKontoNotes(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/budget/konto-notes${params ? '?' + params : ''}`);
    },

    async upsertKontoNote(data) {
        return await this.request('/budget/konto-notes', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async getCostTypes() {
        return await this.request('/budget/cost-types');
    },

    async createCostType(data) {
        return await this.request('/budget/cost-types', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateCostType(id, data) {
        return await this.request(`/budget/cost-types/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async deleteCostType(id) {
        return await this.request(`/budget/cost-types/${id}`, { method: 'DELETE' });
    },

    // ========== SHOP ==========

    async getShopArtikel() {
        return await this.request('/shop/artikel');
    },

    async createShopArtikel(data) {
        return await this.request('/shop/artikel', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateShopArtikel(id, data) {
        return await this.request(`/shop/artikel/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async getShopArtikeltypen() {
        return await this.request('/shop/artikeltypen');
    },

    async getShopVerkaeufe(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/shop/verkaeufe${params ? '?' + params : ''}`);
    },

    async createShopVerkauf(data) {
        return await this.request('/shop/verkaeufe', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async getShopEinkaeufe() {
        return await this.request('/shop/einkaeufe');
    },

    async createShopEinkauf(data) {
        return await this.request('/shop/einkaeufe', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async getShopEintrittKategorien() {
        return await this.request('/shop/eintritt-kategorien');
    },

    async getShopMitgliedKategorien() {
        return await this.request('/shop/mitglied-kategorien');
    },

    async getShopKassenBewegungen(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/shop/kassen-bewegungen${params ? '?' + params : ''}`);
    },

    async createShopKassenBewegung(data) {
        return await this.request('/shop/kassen-bewegungen', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async getShopKassenabschluss(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/shop/kassenabschluss${params ? '?' + params : ''}`);
    },

    async upsertShopKassenabschluss(data) {
        return await this.request('/shop/kassenabschluss', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async getShopAusgaben() {
        return await this.request('/shop/ausgaben');
    },

    async createShopAusgabe(data) {
        return await this.request('/shop/ausgaben', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async deleteShopAusgabe(id) {
        return await this.request(`/shop/ausgaben/${id}`, { method: 'DELETE' });
    },

    async deleteShopVerkauf(id) {
        return await this.request(`/shop/verkaeufe/${id}`, { method: 'DELETE' });
    },

    async deleteShopEinkauf(id) {
        return await this.request(`/shop/einkaeufe/${id}`, { method: 'DELETE' });
    },

    async getShopExterneEmpfaenger() {
        return await this.request('/shop/externe-empfaenger');
    },

    async getShopRechnungen() {
        return await this.request('/shop/rechnungen');
    },

    async createShopRechnung(data) {
        return await this.request('/shop/rechnungen', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    // ========== WORKSPACES ==========

    async getWorkspaces() {
        return await this.request('/workspaces');
    },

    async getWorkspaceById(id) {
        return await this.request(`/workspaces/${id}`);
    },

    async createWorkspace(data) {
        return await this.request('/workspaces', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateWorkspace(id, data) {
        return await this.request(`/workspaces/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async getWorkspaceUsers(workspaceId) {
        return await this.request(`/workspaces/${workspaceId}/users`);
    },

    async assignUserToWorkspace(workspaceId, userId) {
        return await this.request(`/workspaces/${workspaceId}/users`, {
            method: 'POST',
            body: JSON.stringify({ user_id: userId }),
        });
    },

    async removeUserFromWorkspace(workspaceId, userId) {
        return await this.request(`/workspaces/${workspaceId}/users/${userId}`, {
            method: 'DELETE',
        });
    },

    async getUserPermissions(userId) {
        return await this.request(`/workspaces/permissions/${userId}`);
    },

    // ========== COSTS ==========

    async getCosts(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/costs${params ? '?' + params : ''}`);
    },

    // Geplant und manuelles IST je Projekt
    async getKostenSummen() {
        return await this.request('/costs/summen');
    },

    async getCostById(id) {
        return await this.request(`/costs/${id}`);
    },

    async createCost(data) {
        return await this.request('/costs', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateCost(id, data) {
        return await this.request(`/costs/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async deleteCost(id) {
        return await this.request(`/costs/${id}`, { method: 'DELETE' });
    },

    // ========== TIME ENTRIES ==========

    async getTimeEntries(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/zeiterfassung${params ? '?' + params : ''}`);
    },

    async getTimeEntryById(id) {
        return await this.request(`/zeiterfassung/${id}`);
    },

    async getTimeEntriesStats(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/zeiterfassung/stats/summary${params ? '?' + params : ''}`);
    },

    // Auswahllisten fuer das Popup "Zeit erfassen": Mitarbeiter (Admins
    // alle, sonst nur man selbst) und alle Lieferanten. Braucht nur
    // "projekte lesen" - /users haengt an "konfiguration".
    async getZeitAuswahl() {
        return await this.request('/zeiterfassung/auswahl');
    },

    async createTimeEntry(data) {
        return await this.request('/zeiterfassung', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateTimeEntry(id, data) {
        return await this.request(`/zeiterfassung/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async deleteTimeEntry(id) {
        return await this.request(`/zeiterfassung/${id}`, { method: 'DELETE' });
    },

    // ========== KURSE ==========

    async getKurse() {
        return await this.request('/kurse');
    },

    async getKursById(id) {
        return await this.request(`/kurse/${id}`);
    },

    async createKurs(data) {
        return await this.request('/kurse', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateKurs(id, data) {
        return await this.request(`/kurse/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async deleteKurs(id) {
        return await this.request(`/kurse/${id}`, { method: 'DELETE' });
    },

    async getKursTermine(kursId) {
        return await this.request(`/kurse/${kursId}/termine`);
    },

    async createKursTermin(kursId, data) {
        return await this.request(`/kurse/${kursId}/termine`, {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async getKursTeilnehmer(terminId) {
        return await this.request(`/kurse/termine/${terminId}/teilnehmer`);
    },

    async addKursTeilnehmer(terminId, data) {
        return await this.request(`/kurse/termine/${terminId}/teilnehmer`, {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async getKursKategorien() {
        return await this.request('/kurse/kategorien/all');
    },

    async getKursAnbieter() {
        return await this.request('/kurse/anbieter/all');
    },

    async createKursAnbieter(data) {
        return await this.request('/kurse/anbieter', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    // ========== ANWESENHEIT ==========

    async getAnwesenheitPlanung(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/anwesenheit/planung${params ? '?' + params : ''}`);
    },

    async getHeuteAnwesend() {
        return await this.request('/anwesenheit/heute');
    },

    async upsertAnwesenheitPlanung(data) {
        return await this.request('/anwesenheit/planung', {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updateAnwesenheitPlanung(id, data) {
        return await this.request(`/anwesenheit/planung/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    async deleteAnwesenheitPlanung(id) {
        return await this.request(`/anwesenheit/planung/${id}`, { method: 'DELETE' });
    },

    async getAnwesenheitSummary(filters = {}) {
        const params = new URLSearchParams(filters).toString();
        return await this.request(`/anwesenheit/summary${params ? '?' + params : ''}`);
    },

    // ========== STORAGE ==========

    async uploadFile(folder, file, filename = null) {
        const formData = new FormData();
        formData.append('file', file);

        // Filename als Query-Parameter senden (nicht im Body, da Multer den Body erst nach dem Speichern parsed)
        let url = `${this.baseUrl}/storage/${folder}`;
        if (filename) {
            url += `?filename=${encodeURIComponent(filename)}`;
        }

        const response = await fetch(url, {
            method: 'POST',
            credentials: 'include',
            body: formData,
        });

        if (!response.ok) {
            const error = await response.json().catch(() => ({ error: response.statusText }));
            throw new Error(error.error || `Upload failed: ${response.status}`);
        }

        return await response.json();
    },

    async listFiles(folder) {
        return await this.request(`/storage/${folder}`);
    },

    async deleteFile(folder, filename) {
        return await this.request(`/storage/${folder}/${filename}`, { method: 'DELETE' });
    },

    getFileUrl(path) {
        return `${Config.storage.baseUrl}/${path}`;
    },

    getStorageUrl(path) {
        // Alias für getFileUrl - für konsistente API
        return this.getFileUrl(path);
    },

    // ========== COST LINKS ==========

    async getCostLinksForProject(projectId) {
        return await this.request(`/cost-links/project/${projectId}`);
    },

    async getExistingCostLinks(projectId) {
        return await this.request(`/cost-links/links/${projectId}`);
    },

    async createBulkCostLinks(links) {
        return await this.request('/cost-links/bulk', {
            method: 'POST',
            body: JSON.stringify({ links }),
        });
    },

    async deleteCostLink(linkId) {
        return await this.request(`/cost-links/${linkId}`, { method: 'DELETE' });
    },

    // ========== WIEDERKEHRENDE STUNDEN (E23, 16.12.2026) ==========

    async getZeitVorlagen() {
        return await this.request('/zeiterfassung/vorlagen');
    },

    async speichereZeitVorlage(vorlage) {
        return await this.request('/zeiterfassung/vorlagen', {
            method: 'POST',
            body: JSON.stringify(vorlage),
        });
    },

    async loescheZeitVorlage(id) {
        return await this.request(`/zeiterfassung/vorlagen/${id}`, { method: 'DELETE' });
    },

    async trageZeitVorlagenEin(datum) {
        return await this.request('/zeiterfassung/vorlagen/eintragen', {
            method: 'POST',
            body: JSON.stringify({ datum }),
        });
    },

    // ========== PROJEKT ALS VORLAGE (E21, 16.12.2026) ==========

    async dupliziereProjekt(projectId, daten) {
        return await this.request(`/projects/${projectId}/duplizieren`, {
            method: 'POST',
            body: JSON.stringify(daten),
        });
    },

    async kopiereGeplanteKosten(costIds, zielProjectId) {
        return await this.request('/costs/kopieren', {
            method: 'POST',
            body: JSON.stringify({ cost_ids: costIds, ziel_project_id: zielProjectId }),
        });
    },

    // ========== BUDGETPOSITIONEN (A2/A3, 16.12.2026) ==========

    async getBudgetPositionen(projectId) {
        return await this.request(`/budget-positionen/project/${projectId}`);
    },

    /** Ersetzt alle Positionen; setzt Budget und PL-Budgets aus den Summen. */
    async speichereBudgetPositionen(projectId, positionen, grund) {
        return await this.request(`/budget-positionen/project/${projectId}`, {
            method: 'PUT',
            body: JSON.stringify({ positionen, grund }),
        });
    },

    // ========== PERSOENLICHE EINSTELLUNGEN (16.12.2026) ==========

    /** Alle Einstellungen des angemeldeten Benutzers: { schluessel: wert } */
    async getEinstellungen() {
        return await this.request('/einstellungen');
    },

    async setzeEinstellung(schluessel, wert) {
        return await this.request(`/einstellungen/${encodeURIComponent(schluessel)}`, {
            method: 'PUT',
            body: JSON.stringify({ wert }),
        });
    },

    async loescheEinstellung(schluessel) {
        return await this.request(`/einstellungen/${encodeURIComponent(schluessel)}`, {
            method: 'DELETE',
        });
    },

    // ========== PREVENTIVI (Angebote zu geplanten Kosten) ==========

    async getPreventiviForProject(projectId) {
        return await this.request(`/cost-preventivi/project/${projectId}`);
    },

    async getPreventivi(costId) {
        return await this.request(`/cost-preventivi/cost/${costId}`);
    },

    async createPreventivo(costId, data) {
        return await this.request(`/cost-preventivi/cost/${costId}`, {
            method: 'POST',
            body: JSON.stringify(data),
        });
    },

    async updatePreventivo(id, data) {
        return await this.request(`/cost-preventivi/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        });
    },

    // Waehlen bzw. die Wahl aufheben. Die API schreibt die Summe der
    // gewaehlten als geplanten Betrag in die Kostenposition - ausser mit
    // betragUebernehmen: false. So ruft es das Popup "Kosten erfassen"
    // auf, das den Betrag der Position selbst speichert.
    // ersterBetragName: Bezeichnung, unter der die API den bisherigen
    // Betrag der Position festhaelt (in der Sprache der Oberflaeche).
    async setPreventivoGewaehlt(id, gewaehlt, { betragUebernehmen = true, ersterBetragName } = {}) {
        const daten = { gewaehlt: gewaehlt === true };
        if (!betragUebernehmen) daten.betrag_uebernehmen = false;
        if (ersterBetragName) daten.erster_betrag_name = ersterBetragName;
        return await this.request(`/cost-preventivi/${id}/gewaehlt`, {
            method: 'PUT',
            body: JSON.stringify(daten),
        });
    },

    async deletePreventivo(id, { betragUebernehmen = true } = {}) {
        return await this.request(`/cost-preventivi/${id}${betragUebernehmen ? '' : '?betrag_uebernehmen=false'}`, { method: 'DELETE' });
    },

    // ========== HEALTH CHECK ==========

    async healthCheck() {
        return await this.request('/health');
    }
};

// Initialisierung
ApiClient.init();

console.log('🔌 API Client geladen');
