(() => {
    const byId = id => document.getElementById(id);
    const isTenant = location.pathname === "/tenant/rentals";
    const listingForm = byId("rentalListingForm");
    const signForm = byId("rentalSignForm");
    const dialog = byId("rentalDialog");
    const preview = byId("rentalPdfPreview");
    const documentPreview = createRentalPdfPreview();
    const download = byId("rentalDownloadPreview");
    const openPreview = byId("rentalOpenPreview");
    const pdfLinks = byId("rentalPdfLinks");
    const cmsDownloads = byId("rentalCmsDownloads");
    const signatureFields = signForm.elements;
    const status = byId("rentalStatus");
    const signStatus = byId("rentalSignStatus");
    const close = byId("rentalDialogClose");
    const submitSignature = signForm.querySelector('button[type="submit"]');
    const currency = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
    const dateFormatter = new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", dateStyle: "medium" });
    const money = cents => currency.format(Number(cents) / 100);
    const dateRange = item => `${dateFormatter.format(new Date(item.startsOn))} — ${dateFormatter.format(new Date(item.endsOn))}`;
    const pendingStatus = isTenant ? "AWAITING_TENANT" : "AWAITING_OWNER";
    const labels = {
        AWAITING_TENANT: "Ожидает вашей подписи",
        AWAITING_OWNER: isTenant ? "Ожидает второй подписи" : "Ожидает вашей подписи",
        SIGNED: "Подписан обеими сторонами",
        CANCELLED: "Оформление отменено"
    };
    let catalog = [];
    let properties = [];
    let applications = [];
    let currentApplication = null;
    let previewUrl = null;
    let signingOptions = null;

    function notice(target, text, kind = "") {
        target.textContent = text;
        target.dataset.kind = kind;
    }

    function request(path, method, body) {
        return apiRequest(`/api/rentals${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    }

    function terms(item) {
        return `<dl>
            <div><dt>Срок</dt><dd>${dateRange(item)}</dd></div>
            <div><dt>Аренда в месяц</dt><dd>${money(item.rentCents)}</dd></div>
            <div><dt>Депозит</dt><dd>${money(item.depositCents)}</dd></div>
            <div><dt>Нужно на кошельке</dt><dd>${money(item.requiredCents)}</dd></div>
        </dl>`;
    }

    function renderCatalog(data) {
        catalog = data.listings;
        byId("rentalBalance").textContent = money(data.balanceCents);
        byId("rentalWallet").hidden = false;
        byId("rentalListingCards").innerHTML = catalog.length ? catalog.map(item => `
            <article class="workspace-panel rental-card">
                <div><h3>${escapeHtml(item.name)}</h3><p class="workspace-muted">${escapeHtml(item.address)}</p></div>
                <p>${escapeHtml(item.publisher)} · комнат: ${item.rooms} · ${item.area} м²</p>
                ${terms(item)}
                <div><button class="primary-button" type="button" data-choose="${item.propertyId}">Выбрать квартиру</button></div>
            </article>`).join("") : '<p class="workspace-muted">Сейчас нет опубликованных свободных квартир.</p>';
        byId("rentalCatalog").hidden = false;
    }

    function renderPortfolio(data) {
        properties = data;
        const select = listingForm.elements.propertyId;
        const previous = select.value;
        select.replaceChildren(...properties.map(property => new Option(`${property.name} — ${property.address}`, property.id)));
        if (properties.some(property => String(property.id) === previous)) select.value = previous;
        listingForm.hidden = !properties.length;
        byId("rentalNoProperties").hidden = properties.length > 0;
        byId("rentalPortfolio").hidden = false;
        if (properties.length) populateListing();
    }

    function populateListing() {
        const property = properties.find(item => item.id === Number(listingForm.elements.propertyId.value));
        const listing = property.listing;
        const fields = listingForm.elements;
        const currentDate = new Date().toISOString().slice(0, 10);
        fields.startsOn.min = currentDate;
        fields.endsOn.min = currentDate;
        fields.startsOn.value = listing?.startsOn.slice(0, 10) ?? "";
        fields.endsOn.value = listing?.endsOn.slice(0, 10) ?? "";
        fields.deposit.value = listing ? Number(listing.depositCents) / 100 : 0;
        fields.paymentDay.value = listing?.paymentDay ?? 5;
        fields.terms.value = listing?.terms ?? "";
        const listingStatus = listing ? (listing.current && property.canPublish ? "Опубликована" : "Объявление скрыто. Обновите условия для публикации.") : "Не опубликована";
        byId("rentalPropertyStatus").textContent = property.canPublish ? `${listingStatus} · ${money(property.rentCents)} в месяц` : "Квартира пока недоступна для публикации.";
        byId("rentalPublish").disabled = !property.canPublish;
        byId("rentalPublish").textContent = listing ? "Обновить объявление" : "Опубликовать";
        byId("rentalWithdraw").hidden = !listing;
    }

    function renderApplications(data) {
        applications = data.applications;
        signingOptions = data;
        byId("rentalApplicationCards").innerHTML = applications.length ? applications.map(application => {
            const { id, status: applicationStatus } = application;
            const canSign = applicationStatus === pendingStatus;
            const canCancel = ["AWAITING_TENANT", "AWAITING_OWNER"].includes(applicationStatus);
            return `<article class="workspace-panel rental-card">
                <div><h3>${escapeHtml(application.propertyName)}</h3><p class="workspace-muted">${labels[applicationStatus]}</p></div>
                ${terms(application)}
                <div class="workspace-actions">
                    <button type="button" class="${canSign ? "primary" : "secondary"}-button" data-review="${id}">${canSign ? "Открыть и подписать" : "Открыть PDF"}</button>
                    ${applicationStatus === "SIGNED" ? `<button type="button" class="secondary-button" data-signatures="${id}">Скачать подтверждение</button>` : ""}
                    ${canCancel ? `<button type="button" class="secondary-button" data-cancel="${id}">Отменить оформление</button>` : ""}
                </div>
            </article>`;
        }).join("") : '<p class="workspace-muted">Договоров на оформление пока нет.</p>';
        byId("rentalApplications").hidden = false;
    }

    async function load() {
        const retry = byId("rentalReload");
        retry.hidden = true;
        notice(status, "Загрузка…");
        try {
            const [main, documents] = await Promise.all([request(isTenant ? "/catalog" : "/portfolio"), request("/applications")]);
            if (isTenant) renderCatalog(main);
            else renderPortfolio(main);
            renderApplications(documents);
            notice(status, "");
        } catch (error) {
            notice(status, error.message, "error");
            retry.hidden = false;
        }
    }

    async function action(button, callback) {
        button.disabled = true;
        notice(status, "");
        try {
            await callback();
        } catch (error) {
            notice(status, error.message, "error");
        } finally {
            button.disabled = false;
        }
    }

    async function fetchFile(application, kind) {
        const response = await fetch(`/api/rentals/applications/${application.id}/${kind}`, {
            headers: { Authorization: `Bearer ${getToken()}` }, cache: "no-store"
        });
        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.message || "Не удалось получить документ");
        }
        return response.blob();
    }

    async function downloadFile(application, kind, extension) {
        const url = URL.createObjectURL(await fetchFile(application, kind));
        const link = document.createElement("a");
        link.href = url;
        link.download = `rental-${application.id}${extension}`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function updateSigningMethod() {
        const useCms = signatureFields.signingMethod.value === "CMS";
        const linked = signingOptions?.certificateLinked;
        byId("rentalPasswordField").hidden = useCms;
        signatureFields.password.disabled = useCms;
        byId("rentalCmsField").hidden = !useCms || !linked;
        signatureFields.cmsFile.disabled = !useCms || !linked;
        const instructions = byId("rentalCmsInstructions");
        instructions.hidden = !useCms;
        instructions.textContent = linked ? "Скачайте PDF выше, подпишите его в программе для ЭЦП и прикрепите отсоединённый файл .p7s (DER, до 48 КБ)." :
            "Для этого способа администратор должен привязать ваш публичный сертификат к учётной записи.";
        byId("rentalConsent").textContent = useCms ? signingOptions?.cmsConsent : signingOptions?.consent;
        submitSignature.disabled = useCms && !linked;
    }

    async function showCmsDownloads(application) {
        const roles = await request(`/applications/${application.id}/cms`);
        if (!dialog.open || currentApplication !== application) return;
        cmsDownloads.replaceChildren(...roles.map(role => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "secondary-button";
            button.dataset.cms = role;
            button.textContent = role === "tenant" ? "Скачать .p7s нанимателя" : "Скачать .p7s наймодателя";
            return button;
        }));
        cmsDownloads.hidden = !roles.length;
    }

    async function review(application) {
        currentApplication = application;
        signForm.hidden = true;
        signForm.reset();
        updateSigningMethod();
        preview.hidden = true;
        pdfLinks.hidden = true;
        cmsDownloads.hidden = true;
        byId("rentalDialogTitle").textContent = application.status === "SIGNED" ? "Подписанный договор" : "Ознакомление с договором";
        notice(signStatus, "Загрузка PDF…");
        dialog.showModal();
        try {
            const file = await fetchFile(application, "pdf");
            if (!dialog.open || currentApplication !== application) return;
            const url = URL.createObjectURL(file);
            previewUrl = url;
            openPreview.href = `${url}#view=Fit&zoom=page-fit`;
            download.href = url;
            download.download = `rental-${application.id}.pdf`;
            preview.hidden = false;
            pdfLinks.hidden = false;
            if (application.status === pendingStatus) signForm.hidden = false;
            notice(signStatus, "");
            await documentPreview.open(file).catch(() => {
                if (dialog.open && currentApplication === application) notice(signStatus, "Откройте PDF в новой вкладке для просмотра", "warning");
            });
            if (!dialog.open || currentApplication !== application) return;
            if (application.status === "SIGNED") await showCmsDownloads(application);
        } catch (error) {
            if (dialog.open && currentApplication === application) notice(signStatus, error.message, "error");
        }
    }

    byId("rentalsHeading").textContent = isTenant ? "Найти квартиру" : "Оформление аренды";
    byId("rentalsHome").href = accountHome(getSavedUser());
    byId("rentalReload").addEventListener("click", load);
    listingForm.elements.propertyId.addEventListener("change", populateListing);

    listingForm.addEventListener("submit", event => {
        event.preventDefault();
        const fields = listingForm.elements;
        const property = properties.find(item => item.id === Number(fields.propertyId.value));
        if (property.listing && !confirm("Обновить объявление и отменить незавершённые договоры со старыми условиями?")) return;
        void action(byId("rentalPublish"), async () => {
            await request(`/listings/${fields.propertyId.value}`, "PUT", { startsOn: fields.startsOn.value,
                endsOn: fields.endsOn.value, depositCents: String(Math.round(Number(fields.deposit.value) * 100)),
                paymentDay: Number(fields.paymentDay.value), terms: fields.terms.value });
            await load();
        });
    });

    byId("rentalWithdraw").addEventListener("click", event => {
        if (!confirm("Снять квартиру с публикации и отменить незавершённые договоры по ней?")) return;
        void action(event.currentTarget, async () => {
            await request(`/listings/${listingForm.elements.propertyId.value}`, "DELETE");
            await load();
        });
    });

    byId("rentalListingCards").addEventListener("click", event => {
        const button = event.target.closest("[data-choose]");
        if (!button) return;
        const listing = catalog.find(item => item.propertyId === Number(button.dataset.choose));
        void action(button, async () => {
            const application = await request(`/listings/${listing.propertyId}/applications`, "POST", { revision: listing.revision });
            await load();
            await review(application);
        });
    });

    byId("rentalApplicationCards").addEventListener("click", event => {
        const button = event.target.closest("button");
        if (!button) return;
        const { review: reviewId, cancel, signatures } = button.dataset;
        if (reviewId) void review(applications.find(item => item.id === reviewId));
        if (cancel && confirm("Отменить оформление этого договора?")) {
            void action(button, async () => {
                await request(`/applications/${cancel}/cancel`, "POST");
                await load();
            });
        }
        if (signatures) void action(button, async () => {
            await downloadFile(applications.find(item => item.id === signatures), "signatures", "-signatures.json");
        });
    });

    cmsDownloads.addEventListener("click", async event => {
        const button = event.target.closest("[data-cms]");
        if (!button || !currentApplication) return;
        const role = button.dataset.cms;
        button.disabled = true;
        try {
            await downloadFile(currentApplication, `cms/${role}`, `-${role}.p7s`);
        } catch (error) {
            notice(signStatus, error.message, "error");
        } finally {
            button.disabled = false;
        }
    });

    signatureFields.signingMethod.addEventListener("change", () => {
        signatureFields.consent.checked = false;
        signatureFields.password.value = "";
        updateSigningMethod();
    });

    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", event => {
        if (close.disabled) event.preventDefault();
    });
    dialog.addEventListener("close", () => {
        documentPreview.reset();
        download.removeAttribute("href");
        openPreview.removeAttribute("href");
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        previewUrl = null;
        currentApplication = null;
        signForm.reset();
    });

    signForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (submitSignature.disabled || !currentApplication) return;
        const { id, digest } = currentApplication;
        const { consent, password, cmsFile, signingMethod } = signatureFields;
        const method = signingMethod.value;
        close.disabled = submitSignature.disabled = true;
        signingMethod.disabled = true;
        notice(signStatus, "Подписание…");
        try {
            const credential = {};
            if (method === "CMS") {
                const file = cmsFile.files[0];
                if (!file?.size || file.size > 48 * 1024) throw new Error("Выберите непустой файл CMS размером до 48 КБ.");
                credential.cms = btoa(String.fromCharCode(...new Uint8Array(await file.arrayBuffer())));
            } else {
                credential.password = password.value;
            }
            await request(`/applications/${id}/sign`, "POST", { digest, consent: consent.checked, method, ...credential });
            dialog.close();
            await load();
        } catch (error) {
            notice(signStatus, error.message, "error");
        } finally {
            password.value = "";
            close.disabled = signingMethod.disabled = false;
            updateSigningMethod();
        }
    });

    void load();
})();
