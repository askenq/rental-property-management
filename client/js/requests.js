"use strict";

document.addEventListener("DOMContentLoaded", () => {
    const $ = (id) => document.getElementById(id);

    const elements = {
        notice: $("requestNotice"),
        list: $("requestsList"),
        total: $("totalRequests"),
        newCount: $("newRequests"),
        inProgress: $("inProgressRequests"),
        completed: $("completedRequests"),
        results: $("requestsResultsCount"),

        addButton: $("addRequestButton"),
        refreshButton: $("refreshRequestsButton"),

        search: $("requestSearch"),
        statusFilter: $("requestStatusFilter"),
        priorityFilter: $("requestPriorityFilter"),
        typeFilter: $("requestTypeFilter"),

        modal: $("requestModal"),
        modalTitle: $("requestModalTitle"),
        closeModal: $("closeRequestModal"),
        cancelButton: $("cancelRequestButton"),

        form: $("requestForm"),
        formError: $("requestFormError"),
        requestId: $("requestId"),
        title: $("requestTitle"),
        description: $("requestDescription"),
        property: $("requestProperty"),
        tenant: $("requestTenant"),
        type: $("requestType"),
        priority: $("requestPriority"),
        status: $("requestStatus"),
        statusGroup: $("requestStatusGroup"),
        saveButton: $("saveRequestButton")
    };

    const state = {
        requests: [],
        properties: [],
        tenants: [],
        searchTimer: null,
        loading: false
    };

    const labels = {
        status: {
            NEW: "Новая",
            IN_PROGRESS: "В работе",
            WAITING: "Ожидает",
            COMPLETED: "Выполнена",
            CANCELLED: "Отменена"
        },
        priority: {
            LOW: "Низкий",
            NORMAL: "Обычный",
            HIGH: "Высокий",
            URGENT: "Срочный"
        },
        type: {
            REPAIR: "Ремонт",
            PLUMBING: "Сантехника",
            ELECTRICITY: "Электрика",
            HEATING: "Отопление",
            CLEANING: "Уборка",
            OTHER: "Другое"
        }
    };

    function escapeHtml(value) {
        const div = document.createElement("div");
        div.textContent = value == null ? "" : String(value);
        return div.innerHTML;
    }

    function formatDate(value) {
        if (!value) return "—";

        const date = new Date(value);

        if (Number.isNaN(date.getTime())) return "—";

        return new Intl.DateTimeFormat("ru-RU", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric"
        }).format(date);
    }

    function showNotice(message, isError = false) {
        elements.notice.textContent = message;
        elements.notice.classList.toggle("error", isError);
        elements.notice.hidden = false;

        if (state.noticeTimer) {
            clearTimeout(state.noticeTimer);
        }

        state.noticeTimer = setTimeout(() => {
            elements.notice.hidden = true;
        }, 5000);
    }

    function hideNotice() {
        elements.notice.hidden = true;
        elements.notice.classList.remove("error");
    }

    async function requestApi(url, options = {}) {
        const token = localStorage.getItem("token");

        if (!token) {
            throw new Error("Нет токена авторизации. Выполните вход заново.");
        }

        const response = await fetch(url, {
            ...options,
            headers: {
                ...(options.body ? { "Content-Type": "application/json" } : {}),
                ...(options.headers || {}),
                Authorization: `Bearer ${token}`
            }
        });

        let data = null;

        try {
            data = await response.json();
        } catch {
            data = null;
        }

        if (response.status === 401 || response.status === 403) {
            throw new Error("Сессия недействительна. Перезайдите в приложение.");
        }

        if (!response.ok) {
            throw new Error(data?.message || `Ошибка сервера: ${response.status}`);
        }

        return data;
    }

    function statusClass(status) {
        return {
            NEW: "request-status-new",
            IN_PROGRESS: "request-status-progress",
            WAITING: "request-status-waiting",
            COMPLETED: "request-status-completed",
            CANCELLED: "request-status-cancelled"
        }[status] || "request-status-new";
    }

    function priorityClass(priority) {
        return {
            LOW: "request-priority-low",
            NORMAL: "request-priority-normal",
            HIGH: "request-priority-high",
            URGENT: "request-priority-urgent"
        }[priority] || "request-priority-normal";
    }

    function typeIcon(type) {
        return {
            REPAIR: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" width="18" height="18"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
            PLUMBING: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" width="18" height="18"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg>',
            ELECTRICITY: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" width="18" height="18"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
            HEATING: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" width="18" height="18"><path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"/></svg>',
            CLEANING: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" width="18" height="18"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>',
            OTHER: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" width="18" height="18"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M8 12h8"/></svg>'
        }[type] || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" width="18" height="18"><rect width="18" height="18" x="3" y="3" rx="2"/></svg>';
    }

    function renderStats(summary = {}) {
        elements.total.textContent = summary.total ?? state.requests.length;
        elements.newCount.textContent = summary.new ?? 0;
        elements.inProgress.textContent = summary.inProgress ?? 0;
        elements.completed.textContent = summary.completed ?? 0;
    }

    function renderRequests() {
        const search = elements.search.value.trim().toLocaleLowerCase("ru");
        const status = elements.statusFilter.value;
        const priority = elements.priorityFilter.value;
        const type = elements.typeFilter.value;

        const filtered = state.requests.filter((request) => {
            const searchable = [
                request.title,
                request.description,
                request.property?.name,
                request.property?.address,
                request.tenant?.fullName
            ].filter(Boolean).join(" ").toLocaleLowerCase("ru");

            return (!search || searchable.includes(search))
                && (status === "ALL" || request.status === status)
                && (priority === "ALL" || request.priority === priority)
                && (type === "ALL" || request.type === type);
        });

        elements.results.textContent =
            `Показано: ${filtered.length} из ${state.requests.length}`;

        if (!filtered.length) {
            const hasFilters = Boolean(search)
                || status !== "ALL"
                || priority !== "ALL"
                || type !== "ALL";

            elements.list.innerHTML = `
                <div class="requests-empty">
                    <div class="requests-empty-icon">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                    </div>
                    <strong>${hasFilters ? "Ничего не найдено" : "Заявок пока нет"}</strong>
                    <p>${
                        hasFilters
                            ? "Измените поисковый запрос или параметры фильтров."
                            : "Создайте первую заявку, чтобы начать отслеживать обслуживание недвижимости."
                    }</p>
                </div>
            `;
            return;
        }

        elements.list.innerHTML = filtered.map((request) => {
            const propertyName = request.property?.name || "Объект не указан";
            const propertyAddress = request.property?.address || "";
            const tenantName = request.tenant?.fullName || "Арендатор не указан";
            const assigneeName = request.assignedTo?.name || "Не назначен";

            return `
                <article class="request-card" data-request-id="${request.id}" style="cursor:pointer;">
                    <div class="request-card-main">
                        <div class="request-card-icon">${typeIcon(request.type)}</div>
                        <div>
                            <div class="request-card-title">${escapeHtml(request.title)}</div>
                            <div class="request-card-description">${escapeHtml(request.description)}</div>
                            ${(Array.isArray(request.attachments) && request.attachments.length) || (Array.isArray(request.photos) && request.photos.length) ? `
                                <div class="request-card-photos" style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0;">
                                    ${(request.attachments || []).map(att => {
                                        const apiBase = typeof API_URL !== "undefined" ? API_URL : "";
                                        return `<img data-auth-src="${escapeHtml(apiBase + "/api/requests/attachments/" + att.id)}" alt="${escapeHtml(att.fileName || "Фото")}" onclick="event.stopPropagation();openRmLightbox(this.src)" style="width:64px;height:64px;object-fit:cover;border-radius:8px;cursor:zoom-in;border:1px solid rgba(255,255,255,0.12);">`;
                                    }).join("")}
                                    ${(request.photos || []).map(p => {
                                        const src = typeof p === "string" ? p : p?.dataUrl;
                                        if (!src) return "";
                                        return `<img src="${escapeHtml(src)}" alt="Фото заявки" loading="lazy" onclick="event.stopPropagation();openRmLightbox(this.src)" style="width:64px;height:64px;object-fit:cover;border-radius:8px;cursor:zoom-in;border:1px solid rgba(255,255,255,0.12);">`;
                                    }).join("")}
                                </div>
                            ` : ""}
                            <div class="request-badges">
                                <span class="request-badge ${statusClass(request.status)}">
                                    ${escapeHtml(labels.status[request.status] || request.status)}
                                </span>
                                <span class="request-badge ${priorityClass(request.priority)}">
                                    ${escapeHtml(labels.priority[request.priority] || request.priority)}
                                </span>
                            </div>
                        </div>
                    </div>

                    <div class="request-card-meta">
                        <div class="request-card-meta-label">Объект / арендатор</div>
                        <div class="request-card-meta-value">${escapeHtml(propertyName)}</div>
                        <div class="request-card-subvalue">${escapeHtml(propertyAddress)}</div>
                        <div class="request-card-subvalue">${escapeHtml(tenantName)}</div>
                    </div>

                    <div class="request-card-meta">
                        <div class="request-card-meta-label">Создана</div>
                        <div class="request-card-meta-value">${formatDate(request.createdAt)}</div>
                        <div class="request-card-subvalue">${escapeHtml(labels.type[request.type] || "Другое")}</div>
                    </div>

                    <div class="request-card-meta">
                        <div class="request-card-meta-label">Ответственный</div>
                        <div class="request-card-meta-value">${escapeHtml(assigneeName)}</div>
                    </div>

                    <div class="request-card-actions">
                        <button
                            type="button"
                            class="request-action-button"
                            data-action="edit"
                            data-id="${request.id}"
                            title="Редактировать"
                            aria-label="Редактировать заявку"
                        ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></button>
                        <button
                            type="button"
                            class="request-action-button danger"
                            data-action="delete"
                            data-id="${request.id}"
                            title="Удалить"
                            aria-label="Удалить заявку"
                        ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
                    </div>
                </article>
            `;
        }).join("");
        if (typeof hydrateAuthenticatedImages === "function") {
            hydrateAuthenticatedImages(elements.list);
        }
    }

    async function loadRequests() {
        if (state.loading) return;

        state.loading = true;
        elements.list.innerHTML = `
            <div class="requests-loading">
                <span class="loading-spinner"></span>
                <span>Загружаем заявки...</span>
            </div>
        `;

        try {
            const data = await requestApi("/api/requests");

            state.requests = Array.isArray(data.requests) ? data.requests : [];
            renderStats(data.summary || {});
            renderRequests();
            hideNotice();
        } catch (error) {
            elements.list.innerHTML = `
                <div class="requests-error">
                    <strong>Не удалось загрузить заявки</strong>
                    <span>${escapeHtml(error.message)}</span>
                    <button type="button" class="secondary-button" id="retryRequestsButton">Повторить</button>
                </div>
            `;

            $("retryRequestsButton")?.addEventListener("click", loadRequests);
            showNotice(error.message, true);
        } finally {
            state.loading = false;
        }
    }

    async function loadFormOptions() {
        const [propertiesResult, tenantsResult] = await Promise.allSettled([
            requestApi("/api/properties"),
            requestApi("/api/tenants")
        ]);

        if (propertiesResult.status === "fulfilled") {
            const data = propertiesResult.value;
            state.properties = Array.isArray(data)
                ? data
                : Array.isArray(data.properties)
                    ? data.properties
                    : [];
        } else {
            state.properties = [];
            console.error("Не удалось загрузить объекты:", propertiesResult.reason);
        }

        if (tenantsResult.status === "fulfilled") {
            const data = tenantsResult.value;
            state.tenants = Array.isArray(data)
                ? data
                : Array.isArray(data.tenants)
                    ? data.tenants
                    : [];
        } else {
            state.tenants = [];
            console.error("Не удалось загрузить арендаторов:", tenantsResult.reason);
        }

        elements.property.innerHTML = `
            <option value="">Выберите объект</option>
            ${state.properties.map((property) => `
                <option value="${property.id}">
                    ${escapeHtml(property.name)} — ${escapeHtml(property.address || "")}
                </option>
            `).join("")}
        `;

        elements.tenant.innerHTML = `
            <option value="">Автоматически из объекта</option>
            ${state.tenants.map((tenant) => `
                <option value="${tenant.id}">${escapeHtml(tenant.fullName)}</option>
            `).join("")}
        `;
    }

    function openModal(request = null) {
        elements.form.reset();
        elements.formError.hidden = true;
        elements.formError.textContent = "";
        elements.requestId.value = request?.id ?? "";

        const editing = Boolean(request);

        elements.modalTitle.textContent = editing ? "Редактирование заявки" : "Новая заявка";
        elements.saveButton.textContent = editing ? "Сохранить изменения" : "Создать заявку";
        elements.statusGroup.hidden = !editing;

        elements.type.value = request?.type || "OTHER";
        elements.priority.value = request?.priority || "NORMAL";
        elements.status.value = request?.status || "NEW";

        if (request) {
            elements.title.value = request.title || "";
            elements.description.value = request.description || "";
            elements.property.value = String(request.propertyId || "");
            elements.tenant.value = request.tenantId ? String(request.tenantId) : "";
        }

        elements.modal.hidden = false;
        document.body.style.overflow = "hidden";
        elements.title.focus();
    }

    function closeModal() {
        elements.modal.hidden = true;
        document.body.style.overflow = "";
    }

    function showFormError(message) {
        elements.formError.textContent = message;
        elements.formError.hidden = false;
    }

    async function saveRequest(event) {
        event.preventDefault();

        const id = elements.requestId.value;
        const payload = {
            title: elements.title.value.trim(),
            description: elements.description.value.trim(),
            propertyId: Number(elements.property.value),
            type: elements.type.value,
            priority: elements.priority.value
        };

        if (!payload.propertyId) {
            showFormError("Выберите объект недвижимости.");
            return;
        }

        if (elements.tenant.value) {
            payload.tenantId = Number(elements.tenant.value);
        } else if (id) {
            payload.tenantId = null;
        }

        if (id) {
            payload.status = elements.status.value;
        }

        elements.saveButton.disabled = true;
        elements.saveButton.textContent = "Сохранение...";
        elements.formError.hidden = true;

        try {
            const url = id
                ? `/api/requests/${encodeURIComponent(id)}`
                : "/api/requests";

            const data = await requestApi(url, {
                method: id ? "PUT" : "POST",
                body: JSON.stringify(payload)
            });

            closeModal();
            showNotice(data.message || (id ? "Заявка обновлена" : "Заявка создана"));
            await loadRequests();
        } catch (error) {
            showFormError(error.message);
        } finally {
            elements.saveButton.disabled = false;
            elements.saveButton.textContent = id ? "Сохранить изменения" : "Создать заявку";
        }
    }

    async function editRequest(id) {
        try {
            const request = state.requests.find((item) => String(item.id) === String(id));

            if (!request) {
                showNotice("Заявка не найдена в текущем списке. Обновите страницу.", true);
                return;
            }

            await loadFormOptions();
            openModal(request);
        } catch (error) {
            showNotice(error.message, true);
        }
    }

    async function deleteRequest(id) {
        const request = state.requests.find((item) => String(item.id) === String(id));

        if (!request) return;

        const confirmed = window.confirm(
            `Удалить заявку «${request.title}»?\nЭто действие нельзя отменить.`
        );

        if (!confirmed) return;

        try {
            const data = await requestApi(`/api/requests/${encodeURIComponent(id)}`, {
                method: "DELETE"
            });

            showNotice(data.message || "Заявка удалена");
            await loadRequests();
        } catch (error) {
            showNotice(error.message, true);
        }
    }

    elements.addButton.addEventListener("click", async () => {
        await loadFormOptions();

        if (!state.properties.length) {
            showNotice("Сначала добавьте объект недвижимости.", true);
            return;
        }

        openModal();
    });

    elements.refreshButton.addEventListener("click", loadRequests);
    elements.form.addEventListener("submit", saveRequest);
    elements.closeModal.addEventListener("click", closeModal);
    elements.cancelButton.addEventListener("click", closeModal);

    elements.modal.addEventListener("click", (event) => {
        if (event.target === elements.modal) closeModal();
    });

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !elements.modal.hidden) {
            closeModal();
        }
    });

    elements.search.addEventListener("input", () => {
        clearTimeout(state.searchTimer);
        state.searchTimer = setTimeout(renderRequests, 150);
    });

    elements.statusFilter.addEventListener("change", renderRequests);
    elements.priorityFilter.addEventListener("change", renderRequests);
    elements.typeFilter.addEventListener("change", renderRequests);

    elements.property.addEventListener("change", () => {
        if (!elements.property.value) return;

        const property = state.properties.find(
            (item) => String(item.id) === elements.property.value
        );

        if (property?.tenantId) {
            elements.tenant.value = String(property.tenantId);
        }
    });

    elements.list.addEventListener("click", async (event) => {
        const button = event.target.closest("button[data-action]");
        if (!button) return;

        const id = button.dataset.id;

        if (button.dataset.action === "edit") {
            await editRequest(id);
        }

        if (button.dataset.action === "delete") {
            await deleteRequest(id);
        }
    });

    loadRequests();
});

async function openOwnerRequestDetail(requestId) {
    let modal = document.getElementById("ownerRequestDetailModal");
    if (!modal) {
        if (!document.getElementById("ownerDetailThemeStyles")) {
            const st = document.createElement("style");
            st.id = "ownerDetailThemeStyles";
            st.textContent = `
                .rm-owner-detail-panel{display:flex;flex-direction:column;gap:18px;width:min(480px,100vw);height:100%;overflow-y:auto;background:#141619;color:#f4f4f5;border-left:1px solid rgba(255,255,255,0.1);padding:28px 24px;box-sizing:border-box;}
                .rm-owner-detail-card{padding:12px 14px;border-radius:10px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.09);color:#f4f4f5;}
                .rm-owner-detail-muted{color:#a1a1aa;}
                .rm-owner-detail-close{width:32px;height:32px;border-radius:10px;background:transparent;border:1px solid rgba(255,255,255,0.14);color:#a1a1aa;cursor:pointer;font-size:16px;flex-shrink:0;}
                html[data-theme="light"] .rm-owner-detail-panel{background:#ffffff;color:#111827;border-left-color:rgba(0,0,0,0.1);}
                html[data-theme="light"] .rm-owner-detail-card{background:#f8fafc;border-color:rgba(0,0,0,0.08);color:#111827;}
                html[data-theme="light"] .rm-owner-detail-muted{color:#6b7280;}
                html[data-theme="light"] .rm-owner-detail-close{border-color:rgba(0,0,0,0.14);color:#4b5563;}
            `;
            document.head.appendChild(st);
        }
        modal = document.createElement("div");
        modal.id = "ownerRequestDetailModal";
        modal.style.cssText = "position:fixed;inset:0;z-index:1200;background:rgba(0,0,0,0.55);backdrop-filter:blur(6px);display:flex;justify-content:flex-end;align-items:stretch;";
        modal.innerHTML = `
            <div class="rm-owner-detail-panel">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
                    <div>
                        <h2 id="ownerDetailTitle" style="margin:0;font-size:20px;color:inherit;">Заявка</h2>
                        <p id="ownerDetailMeta" class="rm-owner-detail-muted" style="margin:6px 0 0;font-size:13px;"></p>
                    </div>
                    <button type="button" id="closeOwnerDetailBtn" class="rm-owner-detail-close">×</button>
                </div>
                <div id="ownerDetailBody" style="display:flex;flex-direction:column;gap:14px;"></div>
            </div>
        `;
        document.body.appendChild(modal);
        const close = () => { modal.style.display = "none"; };
        modal.addEventListener("click", (e) => {
            if (e.target === modal || e.target.id === "closeOwnerDetailBtn") close();
        });
        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape" && modal.style.display !== "none") close();
        });
    }
    const titleEl = document.getElementById("ownerDetailTitle");
    const metaEl = document.getElementById("ownerDetailMeta");
    const bodyEl = document.getElementById("ownerDetailBody");
    modal.style.display = "flex";
    bodyEl.innerHTML = `<div style="padding:20px;text-align:center;color:var(--text-muted,#a1a1aa);">Загрузка...</div>`;

    try {
        const reqItem = await apiRequest(`/api/requests/${Number(requestId)}`);
        const statusLabels = { NEW: "Новая", IN_PROGRESS: "В работе", WAITING: "Ожидает", COMPLETED: "Выполнена", CANCELLED: "Отменена" };
        const priorityLabels = { LOW: "Низкий", NORMAL: "Обычный", HIGH: "Высокий", URGENT: "Срочный" };
        const typeLabels = { REPAIR: "Ремонт", MAINTENANCE: "Обслуживание", INSPECTION: "Осмотр", COMPLAINT: "Жалоба", OTHER: "Другое" };
        titleEl.textContent = `#${reqItem.id} · ${reqItem.title || "Заявка"}`;
        metaEl.textContent = `${statusLabels[reqItem.status] || reqItem.status} · ${new Date(reqItem.createdAt).toLocaleString("ru-RU")}`;
        const apiBase = typeof API_URL !== "undefined" ? API_URL : "";
        const attachments = Array.isArray(reqItem.attachments) ? reqItem.attachments : [];
        const legacyPhotos = Array.isArray(reqItem.photos) ? reqItem.photos : [];
        const allMedia = [
            ...attachments.map(att => ({ kind: "auth", url: `${apiBase}/api/requests/attachments/${att.id}`, name: att.fileName || "Фото" })),
            ...legacyPhotos.map(p => ({ kind: "direct", url: typeof p === "string" ? p : p?.dataUrl, name: p?.name || "Фото" })).filter(m => m.url)
        ];
        const comments = Array.isArray(reqItem.comments) ? reqItem.comments : [];
        bodyEl.innerHTML = `
            <div class="rm-owner-detail-card" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:13px;">
                <div><span class="rm-owner-detail-muted" style="display:block;font-size:11px;">Объект</span><strong>${escapeHtml(reqItem.property?.name || "Не указано")}</strong></div>
                <div><span class="rm-owner-detail-muted" style="display:block;font-size:11px;">Адрес</span><strong>${escapeHtml(reqItem.property?.address || "Не указано")}</strong></div>
                <div><span class="rm-owner-detail-muted" style="display:block;font-size:11px;">Арендатор</span><strong>${escapeHtml(reqItem.tenant?.fullName || "Не указано")}</strong></div>
                <div><span class="rm-owner-detail-muted" style="display:block;font-size:11px;">Категория / Приоритет</span><strong>${escapeHtml(typeLabels[reqItem.type] || reqItem.type || "Не указано")} · ${escapeHtml(priorityLabels[reqItem.priority] || reqItem.priority || "Не указано")}</strong></div>
            </div>
            <div class="rm-owner-detail-card">
                <div class="rm-owner-detail-muted" style="font-size:12px;margin-bottom:4px;">Описание проблемы</div>
                <div style="font-size:14px;white-space:pre-wrap;">${escapeHtml(reqItem.description || "Не указано")}</div>
            </div>
            <div>
                <div style="font-size:12px;color:#a1a1aa;margin-bottom:6px;">Фотографии</div>
                ${allMedia.length ? `
                    <div class="rm-req-gallery" style="display:flex;gap:10px;flex-wrap:wrap;">
                        ${allMedia.map((m, idx) => m.kind === "auth"
                            ? `<img class="rm-gallery-img" data-auth-src="${escapeHtml(m.url)}" data-idx="${idx}" alt="${escapeHtml(m.name)}" style="width:88px;height:88px;object-fit:cover;border-radius:10px;border:1px solid rgba(255,255,255,0.12);cursor:zoom-in;">`
                            : `<img class="rm-gallery-img" src="${escapeHtml(m.url)}" data-idx="${idx}" alt="${escapeHtml(m.name)}" style="width:88px;height:88px;object-fit:cover;border-radius:10px;border:1px solid rgba(255,255,255,0.12);cursor:zoom-in;">`
                        ).join("")}
                    </div>
                ` : `<div style="font-size:13px;color:#a1a1aa;">Фотографии не прикреплены.</div>`}
            </div>
            <div>
                <div style="font-size:12px;color:#a1a1aa;margin-bottom:6px;">История и комментарии</div>
                <div style="display:flex;flex-direction:column;gap:8px;">
                    ${comments.length ? comments.map(c => `
                        <div style="padding:10px 12px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);">
                            <div style="display:flex;justify-content:space-between;font-size:12px;color:#a1a1aa;margin-bottom:4px;">
                                <strong>${escapeHtml(c.author?.name || "Система")}</strong>
                                <span>${new Date(c.createdAt).toLocaleString("ru-RU")}</span>
                            </div>
                            <div style="font-size:13.5px;">${escapeHtml(c.body || "")}</div>
                        </div>
                    `).join("") : `<div style="font-size:13px;color:#a1a1aa;">Комментариев пока нет.</div>`}
                </div>
            </div>
        `;
        if (typeof hydrateAuthenticatedImages === "function") {
            await hydrateAuthenticatedImages(bodyEl);
        }
        bodyEl.querySelectorAll(".rm-gallery-img").forEach((img) => {
            img.addEventListener("click", () => {
                const imgs = Array.from(bodyEl.querySelectorAll(".rm-gallery-img")).map(el => el.src).filter(Boolean);
                const idx = Number(img.getAttribute("data-idx") || 0);
                if (typeof openRmLightbox === "function") openRmLightbox(img.src, imgs, idx);
            });
        });
    } catch (err) {
        bodyEl.innerHTML = `<div style="padding:20px;color:#f87171;">${escapeHtml(err.message || "Не удалось загрузить заявку")}</div>`;
    }
}

document.addEventListener("click", (e) => {
    const card = e.target.closest(".request-card[data-request-id]");
    if (!card || e.target.closest(".request-action-button") || e.target.tagName === "IMG") return;
    openOwnerRequestDetail(card.getAttribute("data-request-id"));
});
