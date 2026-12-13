const TenantRequestsState = {
    requests: [],
    activeContracts: [],
    selectedPhotos: [],
    currentRequestId: null
};

document.addEventListener("DOMContentLoaded", () => {
    initTenantRequests();
});

async function initTenantRequests() {
    const auth = typeof initTenantShell === "function" ? initTenantShell("requests") : null;
    const token = auth?.token || localStorage.getItem("token");
    if (!token) return;

    document.getElementById("reqSearch")?.addEventListener("input", renderTenantRequests);
    document.getElementById("reqStatusFilter")?.addEventListener("change", renderTenantRequests);

    const createModal = document.getElementById("createRequestModal");
    const detailModal = document.getElementById("detailRequestModal");

    document.getElementById("newRequestBtn")?.addEventListener("click", () => {
        if (!TenantRequestsState.activeContracts.length) {
            showReqMessage("Создавать заявки можно только при наличии действующего договора аренды.", true);
            return;
        }
        createModal.hidden = false;
        createModal.classList.remove("hidden");
        createModal.style.display = "flex";
        createModal.style.opacity = "1";
        createModal.style.pointerEvents = "auto";
        createModal.style.visibility = "visible";
    });

    const closeCreate = () => {
        createModal.hidden = true;
        createModal.classList.add("hidden");
        createModal.style.display = "none";
        document.getElementById("createRequestForm")?.reset();
        TenantRequestsState.selectedPhotos = [];
        const preview = document.getElementById("reqPhotosPreview");
        if (preview) preview.innerHTML = "";
    };
    const closeDetail = () => {
        detailModal.hidden = true;
        detailModal.classList.add("hidden");
        detailModal.style.display = "none";
        TenantRequestsState.currentRequestId = null;
    };
    document.getElementById("closeCreateReqBtn")?.addEventListener("click", closeCreate);
    document.getElementById("cancelCreateReqBtn")?.addEventListener("click", closeCreate);
    createModal?.addEventListener("click", (e) => { if (e.target === createModal) closeCreate(); });

    document.getElementById("closeDetailReqBtn")?.addEventListener("click", closeDetail);
    detailModal?.addEventListener("click", (e) => { if (e.target === detailModal) closeDetail(); });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
            closeCreate();
            closeDetail();
        }
    });

    document.getElementById("reqPhotos")?.addEventListener("change", handlePhotoSelect);
    document.getElementById("createRequestForm")?.addEventListener("submit", (e) => submitCreateRequest(e, closeCreate));
    document.getElementById("detailCommentForm")?.addEventListener("submit", submitRequestComment);

    await Promise.all([loadActiveContracts(token), loadTenantRequests(token)]);
}

async function loadActiveContracts(token) {
    try {
        const res = await fetch(`${typeof API_URL !== "undefined" ? API_URL : ""}/api/tenant/contracts`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        if (res.status === 401) return logout();
        const data = await res.json();
        const contracts = Array.isArray(data.contracts) ? data.contracts : [];
        TenantRequestsState.activeContracts = contracts.filter((c) => c.status === "ACTIVE");

        const select = document.getElementById("reqProperty");
        if (select) {
            if (!TenantRequestsState.activeContracts.length) {
                select.innerHTML = `<option value="">Нет действующих договоров</option>`;
            } else {
                const seen = new Set();
                select.innerHTML = TenantRequestsState.activeContracts
                    .filter((c) => {
                        if (!c.property?.id || seen.has(c.property.id)) return false;
                        seen.add(c.property.id);
                        return true;
                    })
                    .map((c) => `<option value="${c.property.id}">${escapeHtml(c.property.name)} (${escapeHtml(c.property.address || "Без адреса")})</option>`)
                    .join("");
            }
        }
    } catch (error) {
        console.error(error);
    }
}

async function loadTenantRequests(token = localStorage.getItem("token")) {
    try {
        const res = await fetch(`${typeof API_URL !== "undefined" ? API_URL : ""}/api/requests`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        if (res.status === 401) return logout();
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || "Не удалось загрузить заявки");

        TenantRequestsState.requests = Array.isArray(data.requests) ? data.requests : [];
        const s = data.summary || {};
        document.getElementById("reqStatTotal").textContent = s.total ?? TenantRequestsState.requests.length;
        document.getElementById("reqStatNew").textContent = s.new ?? 0;
        document.getElementById("reqStatProgress").textContent = s.inProgress ?? 0;
        document.getElementById("reqStatCompleted").textContent = s.completed ?? 0;

        renderTenantRequests();
    } catch (error) {
        showReqMessage(error.message || "Ошибка загрузки заявок", true);
        const list = document.getElementById("tenantRequestsList");
        if (list) list.innerHTML = `<div class="empty-state">Не удалось загрузить заявки.</div>`;
    }
}

function renderTenantRequests() {
    const list = document.getElementById("tenantRequestsList");
    if (!list) return;

    const search = (document.getElementById("reqSearch")?.value || "").trim().toLowerCase();
    const statusFilter = document.getElementById("reqStatusFilter")?.value || "ALL";

    const filtered = TenantRequestsState.requests.filter((r) => {
        if (statusFilter !== "ALL" && r.status !== statusFilter) return false;
        if (!search) return true;
        return (
            String(r.title || "").toLowerCase().includes(search) ||
            String(r.description || "").toLowerCase().includes(search) ||
            String(r.property?.name || "").toLowerCase().includes(search)
        );
    });

    if (!filtered.length) {
        list.innerHTML = `<div class="empty-state">Заявки не найдены.</div>`;
        return;
    }

    const statusLabels = { NEW: "Новая", IN_PROGRESS: "В работе", WAITING: "Ожидает", COMPLETED: "Выполнена", CANCELLED: "Отменена" };
    const priorityLabels = { LOW: "Низкий", NORMAL: "Обычный", HIGH: "Высокий", URGENT: "Срочный" };

    list.innerHTML = filtered.map((reqItem) => {
        const photosCount = Array.isArray(reqItem.photos) ? reqItem.photos.length : 0;
        const commentsCount = Array.isArray(reqItem.comments) ? reqItem.comments.length : 0;
        return `
            <article class="request-card" data-open-request="${reqItem.id}" style="cursor:pointer;">
                <div class="request-card-main">
                    <div>
                        <div class="request-card-title">${escapeHtml(reqItem.title)}</div>
                        <div class="request-card-description">${escapeHtml(reqItem.description)}</div>
                        <div class="request-badges">
                            <span class="request-badge">${escapeHtml(statusLabels[reqItem.status] || reqItem.status)}</span>
                            <span class="request-badge">${escapeHtml(priorityLabels[reqItem.priority] || reqItem.priority)}</span>
                            ${photosCount ? `<span class="request-badge">Фото: ${photosCount}</span>` : ""}
                            ${commentsCount ? `<span class="request-badge">Записи: ${commentsCount}</span>` : ""}
                        </div>
                    </div>
                </div>
                <div class="request-card-meta">
                    <div class="request-card-meta-label">Объект</div>
                    <div class="request-card-meta-value">${escapeHtml(reqItem.property?.name || "Объект")}</div>
                    <div class="request-card-subvalue">${escapeHtml(reqItem.property?.address || "")}</div>
                </div>
                <div class="request-card-meta">
                    <div class="request-card-meta-label">Создана</div>
                    <div class="request-card-meta-value">${tenantFormatDateTime(reqItem.createdAt)}</div>
                </div>
                <div class="request-card-actions">
                    <button type="button" class="outline-button" data-open-request="${reqItem.id}">Подробнее</button>
                </div>
            </article>
        `;
    }).join("");

    list.querySelectorAll("[data-open-request]").forEach((el) => {
        el.addEventListener("click", (e) => {
            e.stopPropagation();
            openRequestDetail(el.dataset.openRequest);
        });
    });
}

function renderSelectedPhotosPreview() {
    const preview = document.getElementById("reqPhotosPreview");
    if (!preview) return;
    preview.innerHTML = TenantRequestsState.selectedPhotos.map((p, idx) => `
        <div style="position:relative;width:68px;height:68px;">
            <img src="${p.dataUrl}" alt="${escapeHtml(p.name)}" style="width:68px;height:68px;object-fit:cover;border-radius:10px;border:1px solid var(--border);display:block;">
            <button type="button" data-remove-photo="${idx}" aria-label="Удалить фото" style="position:absolute;top:-6px;right:-6px;width:20px;height:20px;border-radius:50%;border:none;background:#ef4444;color:#fff;font-size:12px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;">×</button>
        </div>
    `).join("");
    preview.querySelectorAll("[data-remove-photo]").forEach(btn => {
        btn.addEventListener("click", () => {
            const idx = Number(btn.getAttribute("data-remove-photo"));
            TenantRequestsState.selectedPhotos.splice(idx, 1);
            renderSelectedPhotosPreview();
        });
    });
}

async function handlePhotoSelect(event) {
    const files = Array.from(event.target.files || []);
    for (const file of files) {
        if (TenantRequestsState.selectedPhotos.length >= 4) {
            showReqMessage("Можно прикрепить не более 4 фотографий.", true);
            break;
        }
        if (file.size > 5_000_000) {
            showReqMessage(`Файл "${file.name}" превышает 5 МБ.`, true);
            continue;
        }
        const dataUrl = await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(file);
        });
        if (typeof dataUrl === "string") {
            TenantRequestsState.selectedPhotos.push({ name: file.name, dataUrl });
        }
    }
    event.target.value = "";
    renderSelectedPhotosPreview();
}

async function submitCreateRequest(event, onSuccess) {
    event.preventDefault();
    const token = localStorage.getItem("token");
    const submitBtn = document.getElementById("submitCreateReqBtn");
    submitBtn.disabled = true;
    submitBtn.textContent = "Отправка...";

    try {
        const res = await fetch(`${typeof API_URL !== "undefined" ? API_URL : ""}/api/requests`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({
                propertyId: Number(document.getElementById("reqProperty").value),
                title: document.getElementById("reqTitle").value.trim(),
                type: document.getElementById("reqType").value,
                priority: document.getElementById("reqPriority").value,
                description: document.getElementById("reqDescription").value.trim(),
                photos: TenantRequestsState.selectedPhotos
            })
        });
        if (res.status === 401) return logout();
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || "Не удалось создать заявку");

        onSuccess();
        showReqMessage("Заявка успешно отправлена.", false);
        await loadTenantRequests(token);
    } catch (error) {
        showReqMessage(error.message || "Ошибка создания заявки", true);
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = "Отправить заявку";
    }
}

async function openRequestDetail(requestId) {
    const token = localStorage.getItem("token");
    const modal = document.getElementById("detailRequestModal");
    const body = document.getElementById("detailReqBody");
    const titleEl = document.getElementById("detailReqTitle");
    const metaEl = document.getElementById("detailReqMeta");

    TenantRequestsState.currentRequestId = Number(requestId);
    body.innerHTML = `<div class="empty-state">Загрузка подробностей...</div>`;
    modal.hidden = false;
    modal.classList.remove("hidden");
    modal.style.display = "flex";
    modal.style.opacity = "1";
    modal.style.pointerEvents = "auto";
    modal.style.visibility = "visible";

    try {
        const apiBase = typeof API_URL !== "undefined" ? API_URL : "";
        const res = await fetch(`${apiBase}/api/requests/${Number(requestId)}`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        if (res.status === 401) return logout();
        const reqItem = await res.json();
        if (!res.ok) throw new Error(reqItem.message || "Не удалось загрузить заявку");

        const statusLabels = { NEW: "Новая", IN_PROGRESS: "В работе", WAITING: "Ожидает", COMPLETED: "Выполнена", CANCELLED: "Отменена" };
        const priorityLabels = { LOW: "Низкий", NORMAL: "Обычный", HIGH: "Высокий", URGENT: "Срочный" };
        const typeLabels = { REPAIR: "Ремонт", MAINTENANCE: "Обслуживание", INSPECTION: "Осмотр", COMPLAINT: "Жалоба", OTHER: "Другое" };
        titleEl.textContent = `#${reqItem.id} · ${reqItem.title || "Заявка"}`;
        metaEl.textContent = `${reqItem.property?.name || "Объект"} · ${statusLabels[reqItem.status] || reqItem.status} · ${tenantFormatDateTime(reqItem.createdAt)}`;

        const attachments = Array.isArray(reqItem.attachments) ? reqItem.attachments : [];
        const legacyPhotos = Array.isArray(reqItem.photos) ? reqItem.photos : [];
        const allMedia = [
            ...attachments.map(att => ({ kind: "auth", url: `${apiBase}/api/requests/attachments/${att.id}`, name: att.fileName || "Фото" })),
            ...legacyPhotos.map(p => ({ kind: "direct", url: typeof p === "string" ? p : p?.dataUrl, name: p?.name || "Фото" })).filter(m => m.url)
        ];
        const comments = Array.isArray(reqItem.comments) ? reqItem.comments : [];

        body.innerHTML = `
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:12px 14px;border-radius:10px;background:var(--bg-secondary);border:1px solid var(--border);font-size:13px;">
                <div><span style="color:var(--text-muted);display:block;font-size:11px;">Объект</span><strong>${escapeHtml(reqItem.property?.name || "Не указано")}</strong></div>
                <div><span style="color:var(--text-muted);display:block;font-size:11px;">Адрес</span><strong>${escapeHtml(reqItem.property?.address || "Не указано")}</strong></div>
                <div><span style="color:var(--text-muted);display:block;font-size:11px;">Категория</span><strong>${escapeHtml(typeLabels[reqItem.type] || reqItem.type || "Не указано")}</strong></div>
                <div><span style="color:var(--text-muted);display:block;font-size:11px;">Приоритет</span><strong>${escapeHtml(priorityLabels[reqItem.priority] || reqItem.priority || "Не указано")}</strong></div>
            </div>
            <div style="padding:12px 14px;border-radius:10px;background:var(--bg-secondary);border:1px solid var(--border);">
                <div style="font-size:12px;color:var(--text-muted);margin-bottom:4px;">Описание проблемы</div>
                <div style="font-size:14px;white-space:pre-wrap;">${escapeHtml(reqItem.description || "Не указано")}</div>
            </div>
            <div>
                <div style="font-size:12px;color:var(--text-muted);margin-bottom:6px;">Фотографии</div>
                ${allMedia.length ? `
                    <div class="rm-req-gallery" style="display:flex;gap:10px;flex-wrap:wrap;">
                        ${allMedia.map((m, idx) => m.kind === "auth"
                            ? `<img class="rm-gallery-img" data-auth-src="${escapeHtml(m.url)}" data-idx="${idx}" alt="${escapeHtml(m.name)}" style="width:88px;height:88px;object-fit:cover;border-radius:10px;border:1px solid var(--border);cursor:zoom-in;">`
                            : `<img class="rm-gallery-img" src="${escapeHtml(m.url)}" data-idx="${idx}" alt="${escapeHtml(m.name)}" style="width:88px;height:88px;object-fit:cover;border-radius:10px;border:1px solid var(--border);cursor:zoom-in;">`
                        ).join("")}
                    </div>
                ` : `<div style="font-size:13px;color:var(--text-muted);">Фотографии не прикреплены.</div>`}
            </div>
            <div>
                <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">История и комментарии</div>
                <div style="display:flex;flex-direction:column;gap:8px;">
                    ${comments.length ? comments.map((c) => `
                        <div style="padding:10px 12px;border-radius:10px;background:var(--surface);border:1px solid var(--border);">
                            <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-muted);margin-bottom:4px;">
                                <strong>${escapeHtml(c.author?.name || "Система")} (${escapeHtml(getRoleName(c.author?.role || ""))})</strong>
                                <span>${tenantFormatDateTime(c.createdAt)}</span>
                            </div>
                            <div style="font-size:13.5px;">${escapeHtml(c.body)}</div>
                        </div>
                    `).join("") : `<div style="font-size:13px;color:var(--text-muted);">Комментариев пока нет.</div>`}
                </div>
            </div>
        `;
        if (typeof hydrateAuthenticatedImages === "function") {
            await hydrateAuthenticatedImages(body);
        }
        body.querySelectorAll(".rm-gallery-img").forEach((img) => {
            img.addEventListener("click", () => {
                const imgs = Array.from(body.querySelectorAll(".rm-gallery-img")).map(el => el.src).filter(Boolean);
                const idx = Number(img.getAttribute("data-idx") || 0);
                if (typeof openRmLightbox === "function") openRmLightbox(img.src, imgs, idx);
            });
        });
    } catch (error) {
        body.innerHTML = `<div class="empty-state">${escapeHtml(error.message || "Ошибка загрузки")}</div>`;
    }
}

async function submitRequestComment(event) {
    event.preventDefault();
    if (!TenantRequestsState.currentRequestId) return;
    const token = localStorage.getItem("token");
    const input = document.getElementById("detailCommentInput");
    const btn = document.getElementById("submitCommentBtn");
    const text = input.value.trim();
    if (!text) return;

    btn.disabled = true;
    try {
        const apiBase = typeof API_URL !== "undefined" ? API_URL : "";
        const res = await fetch(`${apiBase}/api/requests/${TenantRequestsState.currentRequestId}/comments`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({ body: text })
        });
        if (res.status === 401) return logout();
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || "Не удалось отправить комментарий");

        input.value = "";
        await openRequestDetail(TenantRequestsState.currentRequestId);
        await loadTenantRequests(token);
    } catch (error) {
        showReqMessage(error.message || "Ошибка добавления комментария", true);
    } finally {
        btn.disabled = false;
    }
}

function showReqMessage(message, isError = false) {
    const el = document.getElementById("tenantMessage");
    if (!el) return;
    el.textContent = message;
    el.classList.toggle("error", isError);
    el.hidden = false;
}
