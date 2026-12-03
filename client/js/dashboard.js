document.addEventListener("DOMContentLoaded", () => {
    const token = typeof getToken === "function" ? getToken() : localStorage.getItem("token");
    if (!token) {
        window.location.replace(typeof appUrl === "function" ? appUrl("pages/landing.html") : "pages/landing.html");
        return;
    }

    const savedUser = typeof getSavedUser === "function" ? getSavedUser() : null;
    const tokenUser = decodeJwtPayload(token);
    const user = savedUser || tokenUser || { name: "Пользователь", role: "OWNER" };
    const role = user.role || tokenUser?.role || "OWNER";
    const isTenant = role === "TENANT";

    renderHeaderAndUser(user, role, isTenant);

    if (isTenant) {
        document.getElementById("ownerDashboardView").hidden = true;
        document.getElementById("tenantPortalView").hidden = false;
        loadTenantPortal();
    } else {
        document.getElementById("ownerDashboardView").hidden = false;
        document.getElementById("tenantPortalView").hidden = true;
        loadOwnerDashboard();
    }
});

function decodeJwtPayload(token) {
    try {
        const parts = token.split(".");
        if (parts.length !== 3) return null;
        const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
        const payload = JSON.parse(atob(base64));
        return { id: payload.userId, role: payload.role, name: payload.name };
    } catch {
        return null;
    }
}

function renderHeaderAndUser(user, role, isTenant) {
    const name = user?.name || "Пользователь";
    const setText = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    };

    setText("welcomeName", name);
    setText("userName", name);
    setText("userRole", getRoleName(role));
    setText("userInitials", getInitials(name));

    const nowFormatted = new Intl.DateTimeFormat("ru-RU", {
        weekday: "long",
        day: "numeric",
        month: "long"
    }).format(new Date());
    setText("dashboardDate", nowFormatted.charAt(0).toUpperCase() + nowFormatted.slice(1));

    if (isTenant) {
        setText("dashboardEyebrow", "TENANT PORTAL / ЛИЧНЫЙ КАБИНЕТ");
        setText("dashboardSubtitle", "Ваш объект, договор, ближайшие платежи и обращения.");
        const primaryBtn = document.getElementById("heroPrimaryAction");
        const secondaryBtn = document.getElementById("heroSecondaryAction");
        if (primaryBtn) {
            primaryBtn.href = appUrl("pages/requests.html");
            primaryBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg><span>Создать заявку</span>`;
        }
        if (secondaryBtn) {
            secondaryBtn.href = appUrl("pages/messages.html");
            secondaryBtn.innerHTML = "<span>Сообщения</span>";
        }
    }
}

function normalizeArray(data) {
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.data)) return data.data;
    if (Array.isArray(data?.items)) return data.items;
    if (Array.isArray(data?.properties)) return data.properties;
    if (Array.isArray(data?.tenants)) return data.tenants;
    if (Array.isArray(data?.contracts)) return data.contracts;
    if (Array.isArray(data?.payments)) return data.payments;
    if (Array.isArray(data?.requests)) return data.requests;
    if (Array.isArray(data?.conversations)) return data.conversations;
    return [];
}

async function safeApiGet(url) {
    try {
        return await apiRequest(url);
    } catch (err) {
        console.warn(`Dashboard fetch warning for ${url}:`, err.message);
        return null;
    }
}

async function loadOwnerDashboard() {
    const [propsRes, tenantsRes, contractsRes, paymentsRes, requestsRes] = await Promise.all([
        safeApiGet("/api/properties"),
        safeApiGet("/api/tenants"),
        safeApiGet("/api/contracts"),
        safeApiGet("/api/payments"),
        safeApiGet("/api/requests")
    ]);

    const properties = normalizeArray(propsRes);
    const tenants = normalizeArray(tenantsRes);
    const contracts = normalizeArray(contractsRes);
    const payments = normalizeArray(paymentsRes);
    const requests = normalizeArray(requestsRes);

    const activeContracts = contracts.filter(c => String(c.status).toUpperCase() === "ACTIVE");
    const openRequests = requests.filter(r => !["COMPLETED", "CANCELLED"].includes(String(r.status).toUpperCase()));

    let income = 0;
    let debt = 0;
    let overdueCount = 0;
    let expected = 0;

    payments.forEach(p => {
        const amount = Number(p.amount || 0);
        const status = String(p.status || "").toUpperCase();
        expected += amount;
        if (["PAID", "COMPLETED", "SUCCESS"].includes(status)) {
            income += amount;
        } else if (["OVERDUE", "UNPAID", "PENDING", "DUE"].includes(status)) {
            debt += amount;
            if (status === "OVERDUE") overdueCount++;
        }
    });

    const setText = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    };

    setText("propertiesCount", properties.length);
    setText("tenantsCount", tenants.length);
    setText("contractsCount", activeContracts.length || contracts.length);
    setText("incomeValue", formatMoney(income));
    setText("debtValue", formatMoney(debt));
    setText("overdueMeta", `${overdueCount} просроченных`);
    setText("openRequestsCount", openRequests.length);

    renderPropertiesList(properties);
    renderPaymentProgress(income, expected);
    renderRevenueChart(payments, Number(document.getElementById("dashboardChartPeriod")?.value || 6));
    renderOccupancyDonut(properties);
    renderRecentPayments(payments);
    renderRecentRequests(requests);

    const periodSel = document.getElementById("dashboardChartPeriod");
    if (periodSel) {
        periodSel.addEventListener("change", () => {
            renderRevenueChart(payments, Number(periodSel.value || 6));
        });
    }
}

function renderPropertiesList(properties) {
    const container = document.getElementById("dashboardProperties");
    if (!container) return;

    if (!properties.length) {
        container.innerHTML = `
            <div class="empty-state">
                <h3>Объектов пока нет</h3>
                <p>Добавьте первый объект недвижимости, чтобы начать работу.</p>
            </div>
        `;
        return;
    }

    const latest = properties
        .slice()
        .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
        .slice(0, 5);

    const typeMap = { APARTMENT: "Квартира", HOUSE: "Дом", COMMERCIAL: "Коммерция" };
    const statusMap = { RENTED: "Сдана", AVAILABLE: "Свободна", MAINTENANCE: "Обслуживание" };

    container.innerHTML = latest.map(p => {
        const st = String(p.status || "AVAILABLE").toUpperCase();
        const stClass = st === "RENTED" ? "rented" : st === "MAINTENANCE" ? "maintenance" : "available";
        return `
            <div class="dashboard-property-item">
                <div class="dashboard-property-icon">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" width="18" height="18"><rect width="16" height="20" x="4" y="2" rx="2"/><path d="M9 22v-4h6v4"/></svg>
                </div>
                <div class="dashboard-property-info">
                    <strong>${escapeHtml(p.name)}</strong>
                    <span>${escapeHtml(p.address || "Адрес не указан")} · ${typeMap[p.type] || "Недвижимость"}</span>
                </div>
                <div class="dashboard-property-right">
                    <strong>${formatMoney(p.rent)} / мес</strong>
                    <span class="card-status ${stClass}">${statusMap[st] || st}</span>
                </div>
            </div>
        `;
    }).join("");
}

function renderPaymentProgress(paid, expected) {
    const pct = expected > 0 ? Math.min(100, Math.round((paid / expected) * 100)) : 0;
    const elPct = document.getElementById("paymentProgress");
    const elFill = document.getElementById("paymentProgressFill");
    const elPaid = document.getElementById("paidAmount");
    const elExp = document.getElementById("expectedAmount");

    if (elPct) elPct.textContent = `${pct}%`;
    if (elFill) elFill.style.width = `${pct}%`;
    if (elPaid) elPaid.textContent = `${formatMoney(paid)} оплачено`;
    if (elExp) elExp.textContent = `${formatMoney(expected)} всего`;
}

function buildSmoothPath(points) {
    if (!points.length) return "";
    if (points.length === 1) return `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
    let d = `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
    for (let i = 0; i < points.length - 1; i++) {
        const [x0, y0] = points[i];
        const [x1, y1] = points[i + 1];
        const cx = (x0 + x1) / 2;
        d += ` C ${cx.toFixed(1)} ${y0.toFixed(1)}, ${cx.toFixed(1)} ${y1.toFixed(1)}, ${x1.toFixed(1)} ${y1.toFixed(1)}`;
    }
    return d;
}

function formatCompactMoney(val) {
    if (val >= 1000000) return `${(val / 1000000).toFixed(1)}M ₽`;
    if (val >= 1000) return `${Math.round(val / 1000)}k ₽`;
    return `${Math.round(val)} ₽`;
}

function renderRevenueChart(payments, periodMonths = 6) {
    const wrap = document.getElementById("revenueChartWrap");
    if (!wrap) return;

    const count = Math.max(3, Math.min(12, Number(periodMonths) || 6));
    const months = [];
    const now = new Date();
    for (let i = count - 1; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const label = new Intl.DateTimeFormat("ru-RU", { month: "short" }).format(d);
        months.push({ key, label, paid: 0, expected: 0, overdue: 0 });
    }

    let totalPaidPeriod = 0;
    let totalExpectedPeriod = 0;
    let totalOverduePeriod = 0;

    payments.forEach(p => {
        const d = new Date(p.dueDate || p.paidAt || p.createdAt);
        if (Number.isNaN(d.getTime())) return;
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const bucket = months.find(m => m.key === key);
        if (!bucket) return;
        const amt = Number(p.amount || 0);
        const st = String(p.status || "").toUpperCase();
        bucket.expected += amt;
        totalExpectedPeriod += amt;
        if (["PAID", "COMPLETED", "SUCCESS"].includes(st)) {
            bucket.paid += amt;
            totalPaidPeriod += amt;
        } else if (st === "OVERDUE") {
            bucket.overdue += amt;
            totalOverduePeriod += amt;
        }
    });

    const rate = totalExpectedPeriod > 0 ? Math.round((totalPaidPeriod / totalExpectedPeriod) * 100) : 0;
    const setText = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    };
    setText("chartPeriodPaid", formatMoney(totalPaidPeriod));
    setText("chartPeriodExpected", formatMoney(totalExpectedPeriod));
    setText("chartPeriodOverdue", formatMoney(totalOverduePeriod));
    setText("chartPeriodRate", `${rate}%`);

    const maxVal = Math.max(1000, ...months.map(m => Math.max(m.paid, m.expected)));
    const measuredW = Math.max(320, Math.round(wrap.clientWidth || 680));
    const w = measuredW;
    const h = 240;
    const padLeft = 56;
    const padRight = 22;
    const padTop = 18;
    const padBottom = 18;
    const chartW = w - padLeft - padRight;
    const chartH = h - padTop - padBottom;
    const stepX = chartW / Math.max(1, months.length - 1);

    const paidPoints = months.map((m, i) => [
        padLeft + i * stepX,
        padTop + chartH - (m.paid / maxVal) * chartH
    ]);
    const expPoints = months.map((m, i) => [
        padLeft + i * stepX,
        padTop + chartH - (m.expected / maxVal) * chartH
    ]);

    const paidPath = buildSmoothPath(paidPoints);
    const expPath = buildSmoothPath(expPoints);
    const areaPath = `${paidPath} L ${paidPoints[paidPoints.length - 1][0].toFixed(1)} ${padTop + chartH} L ${paidPoints[0][0].toFixed(1)} ${padTop + chartH} Z`;

    wrap.innerHTML = `
        <svg class="rm-svg-chart" viewBox="0 0 ${w} ${h + 26}" preserveAspectRatio="xMidYMid meet">
            <defs>
                <linearGradient id="rmEmeraldArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#2EA87E" stop-opacity="0.34"/>
                    <stop offset="100%" stop-color="#2EA87E" stop-opacity="0.01"/>
                </linearGradient>
                <linearGradient id="rmEmeraldLine" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stop-color="#2EA87E"/>
                    <stop offset="100%" stop-color="#D4AF6A"/>
                </linearGradient>
            </defs>
            ${[0, 0.25, 0.5, 0.75, 1].map(ratio => {
                const y = padTop + chartH * ratio;
                const val = maxVal * (1 - ratio);
                return `
                    <line x1="${padLeft}" y1="${y}" x2="${w - padRight}" y2="${y}" stroke="var(--border)" stroke-dasharray="4 4"/>
                    <text x="${padLeft - 10}" y="${y + 4}" text-anchor="end" fill="var(--text-muted)" font-size="10.5">${formatCompactMoney(val)}</text>
                `;
            }).join("")}
            <path d="${expPath}" fill="none" stroke="#D4AF6A" stroke-opacity="0.6" stroke-width="2" stroke-dasharray="5 4"/>
            <path d="${areaPath}" fill="url(#rmEmeraldArea)"/>
            <path d="${paidPath}" fill="none" stroke="url(#rmEmeraldLine)" stroke-width="3" stroke-linecap="round"/>
            ${months.map((m, i) => {
                const [cx, cy] = paidPoints[i];
                const [, ey] = expPoints[i];
                return `
                    <g class="rm-chart-point" data-label="${m.label}" data-paid="${formatMoney(m.paid)}" data-expected="${formatMoney(m.expected)}" data-overdue="${formatMoney(m.overdue)}">
                        <line x1="${cx}" y1="${padTop}" x2="${cx}" y2="${padTop + chartH}" stroke="var(--primary)" stroke-opacity="0" class="rm-crosshair" stroke-width="1"/>
                        <circle cx="${cx}" cy="${ey}" r="3.5" fill="var(--surface)" stroke="#D4AF6A" stroke-width="2"/>
                        <circle cx="${cx}" cy="${cy}" r="5" fill="var(--surface)" stroke="#2EA87E" stroke-width="2.5"/>
                        <rect x="${cx - 18}" y="${padTop}" width="36" height="${chartH + 20}" fill="transparent" style="cursor:pointer"/>
                        <text x="${cx}" y="${h + 14}" text-anchor="middle" fill="var(--text-muted)" font-size="11">${m.label}</text>
                    </g>
                `;
            }).join("")}
        </svg>
        <div class="rm-chart-tooltip" id="rmChartTooltip"></div>
    `;

    const tooltip = document.getElementById("rmChartTooltip");
    wrap.querySelectorAll(".rm-chart-point").forEach(pt => {
        pt.addEventListener("mouseenter", () => {
            if (!tooltip) return;
            const line = pt.querySelector(".rm-crosshair");
            if (line) line.setAttribute("stroke-opacity", "0.35");
            tooltip.innerHTML = `
                <div style="font-weight:700;margin-bottom:4px;text-transform:capitalize;">${pt.dataset.label}</div>
                <div style="color:var(--success);">Получено: <strong>${pt.dataset.paid}</strong></div>
                <div style="color:var(--primary);">План: <strong>${pt.dataset.expected}</strong></div>
                ${pt.dataset.overdue !== "0 ₽" ? `<div style="color:var(--danger);">Просрочено: <strong>${pt.dataset.overdue}</strong></div>` : ""}
            `;
            const rect = pt.getBoundingClientRect();
            const wrapRect = wrap.getBoundingClientRect();
            tooltip.style.left = `${rect.left - wrapRect.left + rect.width / 2}px`;
            tooltip.style.top = `${Math.max(24, rect.top - wrapRect.top + 36)}px`;
            tooltip.classList.add("visible");
        });
        pt.addEventListener("mouseleave", () => {
            const line = pt.querySelector(".rm-crosshair");
            if (line) line.setAttribute("stroke-opacity", "0");
            tooltip?.classList.remove("visible");
        });
    });
}

function renderOccupancyDonut(properties) {
    const widget = document.getElementById("occupancyWidget");
    if (!widget) return;

    const total = properties.length;
    const rented = properties.filter(p => String(p.status).toUpperCase() === "RENTED").length;
    const maint = properties.filter(p => String(p.status).toUpperCase() === "MAINTENANCE").length;
    const avail = Math.max(0, total - rented - maint);
    const pct = total > 0 ? Math.round((rented / total) * 100) : 0;

    const r = 64;
    const c = 2 * Math.PI * r;
    const rentedLen = total > 0 ? (rented / total) * c : 0;
    const availLen = total > 0 ? (avail / total) * c : 0;
    const maintLen = total > 0 ? (maint / total) * c : 0;

    widget.innerHTML = `
        <div class="occupancy-donut-wrap">
            <svg viewBox="0 0 160 160" width="164" height="164" style="transform: rotate(-90deg)">
                <circle cx="80" cy="80" r="${r}" fill="none" stroke="var(--surface-hover)" stroke-width="14"/>
                ${rentedLen > 0 ? `<circle cx="80" cy="80" r="${r}" fill="none" stroke="#D4AF6A" stroke-width="14" stroke-dasharray="${rentedLen} ${c}" stroke-linecap="round"/>` : ""}
                ${availLen > 0 ? `<circle cx="80" cy="80" r="${r}" fill="none" stroke="#2EA87E" stroke-width="14" stroke-dasharray="${availLen} ${c}" stroke-dashoffset="${-rentedLen}"/>` : ""}
                ${maintLen > 0 ? `<circle cx="80" cy="80" r="${r}" fill="none" stroke="#B47D4F" stroke-width="14" stroke-dasharray="${maintLen} ${c}" stroke-dashoffset="${-(rentedLen + availLen)}"/>` : ""}
            </svg>
            <div class="occupancy-center">
                <strong>${pct}%</strong>
                <span>Занято</span>
            </div>
        </div>
        <div class="occupancy-legend">
            <div class="occupancy-legend-item">
                <span class="legend-left"><span class="legend-dot" style="background:#D4AF6A"></span>Сданы</span>
                <strong>${rented}</strong>
            </div>
            <div class="occupancy-legend-item">
                <span class="legend-left"><span class="legend-dot" style="background:#2EA87E"></span>Свободны</span>
                <strong>${avail}</strong>
            </div>
            <div class="occupancy-legend-item">
                <span class="legend-left"><span class="legend-dot" style="background:#B47D4F"></span>Обслуживание</span>
                <strong>${maint}</strong>
            </div>
        </div>
    `;
}

function renderRecentPayments(payments) {
    const container = document.getElementById("dashboardRecentPayments");
    if (!container) return;

    if (!payments.length) {
        container.innerHTML = `<div class="empty-state"><p>Платежей пока нет</p></div>`;
        return;
    }

    const statusLabels = { PAID: "Оплачен", PENDING: "Ожидается", OVERDUE: "Просрочен" };
    const statusClasses = { PAID: "status-paid", PENDING: "status-pending", OVERDUE: "status-overdue" };

    const recent = payments
        .slice()
        .sort((a, b) => new Date(b.dueDate || b.createdAt || 0) - new Date(a.dueDate || a.createdAt || 0))
        .slice(0, 4);

    container.innerHTML = recent.map(p => {
        const st = String(p.status || "PENDING").toUpperCase();
        const title = p.contract?.property?.name || p.contract?.contractNumber || "Платёж по аренде";
        const date = p.dueDate ? new Date(p.dueDate).toLocaleDateString("ru-RU") : "—";
        return `
            <div class="recent-row">
                <div class="recent-row-main">
                    <strong>${escapeHtml(title)}</strong>
                    <span>Срок: ${date}</span>
                </div>
                <div class="recent-row-side">
                    <strong>${formatMoney(p.amount)}</strong>
                    <span class="card-status ${statusClasses[st] || "status-pending"}">${statusLabels[st] || st}</span>
                </div>
            </div>
        `;
    }).join("");
}

function renderRecentRequests(requests) {
    const container = document.getElementById("dashboardRecentRequests");
    if (!container) return;

    if (!requests.length) {
        container.innerHTML = `<div class="empty-state"><p>Заявок пока нет</p></div>`;
        return;
    }

    const statusLabels = { NEW: "Новая", IN_PROGRESS: "В работе", WAITING: "Ожидает", COMPLETED: "Выполнена", CANCELLED: "Отменена" };
    const recent = requests
        .slice()
        .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
        .slice(0, 4);

    container.innerHTML = recent.map(r => `
        <div class="recent-row">
            <div class="recent-row-main">
                <strong>${escapeHtml(r.title || "Заявка")}</strong>
                <span>${escapeHtml(r.property?.name || "Объект")} · ${r.createdAt ? new Date(r.createdAt).toLocaleDateString("ru-RU") : "—"}</span>
            </div>
            <div class="recent-row-side">
                <span class="card-status available">${statusLabels[r.status] || r.status}</span>
            </div>
        </div>
    `).join("");
}

async function loadTenantPortal() {
    const [propsRes, contractsRes, paymentsRes, requestsRes, convsRes] = await Promise.all([
        safeApiGet("/api/properties"),
        safeApiGet("/api/contracts"),
        safeApiGet("/api/payments"),
        safeApiGet("/api/requests"),
        safeApiGet("/api/messages/conversations")
    ]);

    const properties = normalizeArray(propsRes);
    const contracts = normalizeArray(contractsRes);
    const payments = normalizeArray(paymentsRes);
    const requests = normalizeArray(requestsRes);
    const conversations = normalizeArray(convsRes);

    const prop = properties[0];
    const contract = contracts.find(c => c.status === "ACTIVE") || contracts[0];
    const nextPayment = payments.find(p => p.status !== "PAID") || payments[0];

    const setText = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    };

    setText("tenantPropertyName", prop?.name || "Объект не назначен");
    setText("tenantPropertyAddress", prop?.address || "Свяжитесь с управляющим для привязки объекта");
    setText("tenantPropertyStatus", prop ? (prop.status === "RENTED" ? "Арендован" : prop.status) : "—");
    setText("tenantPropertyRent", prop ? `${formatMoney(prop.rent)} / мес` : "0 ₽ / мес");

    setText("tenantContractNumber", contract ? `Договор №${contract.contractNumber || contract.id}` : "Нет активного договора");
    setText("tenantContractPeriod", contract ? `${new Date(contract.startDate).toLocaleDateString("ru-RU")} — ${new Date(contract.endDate).toLocaleDateString("ru-RU")}` : "—");
    setText("tenantContractStatus", contract ? contract.status : "—");

    setText("tenantNextPaymentAmount", nextPayment ? formatMoney(nextPayment.amount) : "0 ₽");
    setText("tenantNextPaymentDate", nextPayment?.dueDate ? `Оплатить до ${new Date(nextPayment.dueDate).toLocaleDateString("ru-RU")}` : "Все счета оплачены");
    setText("tenantPaymentStatusBadge", nextPayment?.status || "Актуально");

    const payList = document.getElementById("tenantRecentPayments");
    if (payList) {
        payList.innerHTML = payments.length
            ? payments.slice(0, 4).map(p => `
                <div class="recent-row">
                    <div class="recent-row-main">
                        <strong>Платёж по аренде</strong>
                        <span>Срок: ${p.dueDate ? new Date(p.dueDate).toLocaleDateString("ru-RU") : "—"}</span>
                    </div>
                    <div class="recent-row-side">
                        <strong>${formatMoney(p.amount)}</strong>
                        <span class="card-status available">${p.status}</span>
                    </div>
                </div>
            `).join("")
            : `<div class="empty-state"><p>Платежей пока нет</p></div>`;
    }

    const reqList = document.getElementById("tenantActiveRequests");
    if (reqList) {
        reqList.innerHTML = requests.length
            ? requests.slice(0, 4).map(r => `
                <div class="recent-row">
                    <div class="recent-row-main">
                        <strong>${escapeHtml(r.title)}</strong>
                        <span>${r.createdAt ? new Date(r.createdAt).toLocaleDateString("ru-RU") : "—"}</span>
                    </div>
                    <div class="recent-row-side">
                        <span class="card-status available">${r.status}</span>
                    </div>
                </div>
            `).join("")
            : `<div class="empty-state"><p>Активных заявок нет</p></div>`;
    }

    const msgList = document.getElementById("tenantRecentMessages");
    if (msgList) {
        msgList.innerHTML = conversations.length
            ? conversations.slice(0, 4).map(c => `
                <div class="recent-row">
                    <div class="recent-row-main">
                        <strong>${escapeHtml(c.title || "Диалог с управляющим")}</strong>
                        <span>${escapeHtml(c.lastMessage?.content || "Перейти к переписке")}</span>
                    </div>
                </div>
            `).join("")
            : `<div class="empty-state"><p>Сообщений пока нет</p></div>`;
    }
}
