document.addEventListener("DOMContentLoaded", () => {
    initializeTenantDashboard();
});

async function initializeTenantDashboard() {
    const auth = typeof initTenantShell === "function" ? initTenantShell("dashboard") : null;
    const token = auth?.token || localStorage.getItem("token");
    if (!token) return;

    try {
        const response = await fetch("/api/tenant/dashboard", {
            headers: {
                Authorization: `Bearer ${token}`
            }
        });

        const data = await response.json();

        if (response.status === 401) {
            logout();
            return;
        }

        if (!response.ok) {
            throw new Error(
                data.message || "Не удалось загрузить данные"
            );
        }

        renderTenantDashboard(data);
    } catch (error) {
        console.error("Ошибка загрузки кабинета:", error);

        showTenantMessage(
            error.message || "Не удалось загрузить личный кабинет",
            true
        );
    }
}

function renderTenantDashboard(data) {
    const tenant = data.tenant || {};

    const contracts = Array.isArray(data.contracts)
        ? data.contracts
        : data.contract
            ? [data.contract]
            : [];

    const properties = Array.isArray(data.properties)
        ? data.properties
        : [];

    const activeContracts = contracts.filter(
        contract => contract.status === "ACTIVE"
    );

    const totalRent = data.totalRent !== undefined
        ? Number(data.totalRent)
        : activeContracts.reduce(
            (sum, contract) => sum + Number(contract.rent || 0),
            0
        );

    const userName = tenant.fullName || "Арендатор";

    const welcomeEl = document.getElementById("welcomeName");
    const userNameEl = document.getElementById("userName");
    const userInitialsEl = document.getElementById("userInitials");
    if (welcomeEl) welcomeEl.textContent = userName;
    if (userNameEl) userNameEl.textContent = userName;
    if (userInitialsEl) userInitialsEl.textContent = getInitials(userName);

    document.getElementById("rentValue").textContent =
        formatMoney(totalRent);

    document.getElementById("debtValue").textContent =
        formatMoney(data.totalDebt || 0);

    document.getElementById("paymentsCount").textContent =
        data.paymentsCount || 0;

    document.getElementById("paidPaymentsCount").textContent =
        data.paidPaymentsCount || 0;

    document.getElementById("unpaidPaymentsCount").textContent =
        Math.max(
            0,
            (data.paymentsCount || 0) -
            (data.paidPaymentsCount || 0)
        );

    document.getElementById("contractStatus").textContent =
        activeContracts.length
            ? `Активен: ${activeContracts.length}`
            : "Не найден";

    document.getElementById("contractNumber").textContent =
        activeContracts.length
            ? `Договоров: ${activeContracts.length}`
            : "Нет активных договоров";

    const activeReqEl = document.getElementById("activeRequestsCount");
    if (activeReqEl) {
        activeReqEl.textContent = data.activeRequestsCount || 0;
    }

    renderNextPayment(data.nextPayment);
    renderProperties(properties);
    renderContracts(activeContracts);
    renderRecentRequests(Array.isArray(data.recentRequests) ? data.recentRequests : []);
    renderRecentMessages(Array.isArray(data.recentMessages) ? data.recentMessages : []);
}

function renderNextPayment(payment) {
    const dateElement = document.getElementById("nextPaymentDate");
    const amountElement = document.getElementById("nextPaymentAmount");

    if (!payment) {
        dateElement.textContent = "—";
        amountElement.textContent = "Нет предстоящих платежей";
        return;
    }

    dateElement.textContent = formatDate(payment.dueDate);
    amountElement.textContent = formatMoney(payment.amount);
}

function renderProperties(properties) {
    const container = document.getElementById("propertyContent");

    if (!properties.length) {
        container.innerHTML = `
            <div class="tenant-empty">
                <div class="placeholder-icon">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/></svg>
                </div>
                <strong>За вами пока не закреплён объект недвижимости</strong>
                <p>После оформления договора аренды здесь появятся характеристики вашей квартиры.</p>
            </div>
        `;
        return;
    }

    container.innerHTML = `
        <div class="tenant-record-list">
            ${properties.map(property => `
                <article class="tenant-record-card">
                    <div class="tenant-property-name">
                        ${escapeTenantHtml(property.name || "Объект недвижимости")}
                    </div>

                    <div class="tenant-detail-row">
                        <span>Адрес</span>
                        <strong>${escapeTenantHtml(property.address || "Не указан")}</strong>
                    </div>

                    <div class="tenant-detail-row">
                        <span>Статус</span>
                        <strong>${escapeTenantHtml(property.status || "Не указан")}</strong>
                    </div>

                    <div class="tenant-detail-row">
                        <span>Тип объекта</span>
                        <strong>${escapeTenantHtml(property.type || "Не указан")}</strong>
                    </div>

                    ${property.area ? `
                        <div class="tenant-detail-row">
                            <span>Площадь</span>
                            <strong>${escapeTenantHtml(property.area)} м²</strong>
                        </div>
                    ` : ""}
                </article>
            `).join("")}
        </div>
    `;
}

function renderContracts(contracts) {
    const container = document.getElementById("contractContent");

    if (!contracts.length) {
        container.innerHTML = `
            <div class="tenant-empty">
                <div class="placeholder-icon">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                </div>
                <strong>Активные договоры не найдены</strong>
                <p>После оформления договора здесь появятся его номер, срок действия и условия аренды.</p>
            </div>
        `;
        return;
    }

    container.innerHTML = `
        <div class="tenant-record-list">
            ${contracts.map(contract => `
                <article class="tenant-record-card">
                    <div class="tenant-contract-number">
                        Договор № ${escapeTenantHtml(contract.number || contract.id)}
                    </div>

                    <div class="tenant-detail-row">
                        <span>Объект</span>
                        <strong>${escapeTenantHtml(contract.property?.name || "Не указан")}</strong>
                    </div>

                    <div class="tenant-detail-row">
                        <span>Начало аренды</span>
                        <strong>${formatDate(contract.startDate)}</strong>
                    </div>

                    <div class="tenant-detail-row">
                        <span>Окончание аренды</span>
                        <strong>${formatDate(contract.endDate)}</strong>
                    </div>

                    <div class="tenant-detail-row">
                        <span>Арендная плата</span>
                        <strong>${formatMoney(contract.rent)}</strong>
                    </div>

                    <div class="tenant-detail-row">
                        <span>День оплаты</span>
                        <strong>${contract.paymentDay || "Не указан"}</strong>
                    </div>

                    <div class="tenant-detail-row">
                        <span>Статус</span>
                        <strong>${escapeTenantHtml(contract.status || "Не указан")}</strong>
                    </div>
                </article>
            `).join("")}
        </div>
    `;
}

function formatMoney(value) {
    return new Intl.NumberFormat("ru-RU", {
        style: "currency",
        currency: "RUB",
        maximumFractionDigits: 2
    }).format(Number(value) || 0);
}

function formatDate(value) {
    if (!value) {
        return "Не указана";
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "Не указана";
    }

    return date.toLocaleDateString("ru-RU");
}

function getInitials(name) {
    return String(name || "")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map(part => part[0])
        .join("")
        .toUpperCase() || "?";
}

function escapeTenantHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function renderRecentRequests(requests) {
    const container = document.getElementById("tenantRequestsContent");
    if (!container) return;
    if (!requests.length) {
        container.innerHTML = `
            <div class="tenant-empty">
                <strong>Заявок пока нет</strong>
                <p>Если потребуется ремонт или обслуживание, создайте обращение в разделе «Заявки».</p>
            </div>
        `;
        return;
    }
    const statusLabels = {
        NEW: "Новая",
        IN_PROGRESS: "В работе",
        WAITING: "Ожидает",
        COMPLETED: "Выполнена",
        CANCELLED: "Отменена"
    };
    container.innerHTML = `
        <div class="tenant-record-list">
            ${requests.map((reqItem) => `
                <article class="tenant-record-card">
                    <div class="tenant-detail-row">
                        <strong>${escapeTenantHtml(reqItem.title)}</strong>
                        <span>${escapeTenantHtml(statusLabels[reqItem.status] || reqItem.status)}</span>
                    </div>
                    <div class="tenant-detail-row">
                        <span>${escapeTenantHtml(reqItem.property?.name || "Объект")}</span>
                        <span>${formatDate(reqItem.createdAt)}</span>
                    </div>
                </article>
            `).join("")}
        </div>
    `;
}

function renderRecentMessages(messages) {
    const container = document.getElementById("tenantMessagesContent");
    if (!container) return;
    if (!messages.length) {
        container.innerHTML = `
            <div class="tenant-empty">
                <strong>Сообщений пока нет</strong>
                <p>Напишите владельцу или управляющему в разделе «Сообщения».</p>
            </div>
        `;
        return;
    }
    container.innerHTML = `
        <div class="tenant-record-list">
            ${messages.map((msg) => `
                <article class="tenant-record-card">
                    <div class="tenant-detail-row">
                        <strong>${escapeTenantHtml(msg.sender?.name || "Собеседник")}</strong>
                        <span>${typeof tenantFormatDateTime === "function" ? tenantFormatDateTime(msg.createdAt) : formatDate(msg.createdAt)}</span>
                    </div>
                    <p style="margin:6px 0 0;color:var(--text-secondary);font-size:13px;">${escapeTenantHtml(msg.content || "")}</p>
                </article>
            `).join("")}
        </div>
    `;
}

function showTenantMessage(message, isError = false) {
    const element = document.getElementById("tenantMessage");

    element.textContent = message;
    element.classList.toggle("error", isError);
    element.hidden = false;
}
