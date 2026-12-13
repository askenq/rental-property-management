document.addEventListener("DOMContentLoaded", () => {
    initializeTenantContracts();
});

async function initializeTenantContracts() {
    const auth = typeof initTenantShell === "function" ? initTenantShell("contract") : null;
    const token = auth?.token || localStorage.getItem("token");
    if (!token) return;

    const container = document.getElementById("contractsContainer");
    try {
        const response = await fetch("/api/tenant/contracts", {
            headers: { Authorization: `Bearer ${token}` }
        });
        if (response.status === 401) {
            logout();
            return;
        }
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.message || "Не удалось загрузить договоры");
        }
        const contracts = Array.isArray(data.contracts) ? data.contracts : [];
        renderTenantContracts(contracts);
    } catch (error) {
        showContractMessage(error.message || "Ошибка загрузки договоров", true);
        if (container) {
            container.innerHTML = `<div class="empty-state">Не удалось загрузить договоры.</div>`;
        }
    }
}

function renderTenantContracts(contracts) {
    const container = document.getElementById("contractsContainer");
    if (!container) return;

    if (!contracts.length) {
        container.innerHTML = `
            <div class="panel tenant-panel">
                <div class="tenant-empty">
                    <strong>Договоры не найдены</strong>
                    <p>После оформления договора аренды здесь появятся все условия и файл для скачивания.</p>
                </div>
            </div>
        `;
        return;
    }

    const statusLabels = {
        ACTIVE: "Активный",
        DRAFT: "Черновик",
        FINISHED: "Завершён",
        EXPIRED: "Истёк",
        CANCELLED: "Расторгнут",
        TERMINATED: "Расторгнут"
    };

    container.innerHTML = contracts.map((contract) => {
        const property = contract.property || {};
        const owner = contract.owner || {};
        const manager = property.manager || null;
        return `
            <article class="panel tenant-panel">
                <div class="panel-header">
                    <div>
                        <div class="eyebrow">${escapeHtml(statusLabels[contract.status] || contract.status)}</div>
                        <h2>Договор № ${escapeHtml(contract.number || contract.id)}</h2>
                        <p>${escapeHtml(property.name || "Объект недвижимости")} — ${escapeHtml(property.address || "Адрес не указан")}</p>
                    </div>
                    <button type="button" class="primary-button" data-download-contract="${contract.id}" data-contract-number="${escapeHtml(contract.number || contract.id)}">
                        Скачать договор (PDF)
                    </button>
                </div>

                <div class="tenant-detail-content">
                    <div class="tenant-detail-row">
                        <span>Адрес объекта</span>
                        <strong>${escapeHtml(property.address || "Не указан")}</strong>
                    </div>
                    <div class="tenant-detail-row">
                        <span>Срок действия</span>
                        <strong>${formatContractDate(contract.startDate)} — ${formatContractDate(contract.endDate)}</strong>
                    </div>
                    <div class="tenant-detail-row">
                        <span>Ежемесячная арендная плата</span>
                        <strong>${formatMoney(contract.rent)}</strong>
                    </div>
                    <div class="tenant-detail-row">
                        <span>Периодичность платежей</span>
                        <strong>Ежемесячно, ${Number(contract.paymentDay || 1)}-го числа</strong>
                    </div>
                    <div class="tenant-detail-row">
                        <span>Обеспечительный депозит</span>
                        <strong>${contract.deposit != null ? formatMoney(contract.deposit) : "Не предусмотрен"}</strong>
                    </div>
                    <div class="tenant-detail-row">
                        <span>Владелец</span>
                        <strong>${escapeHtml(owner.name || "—")}${owner.email ? ` (${escapeHtml(owner.email)})` : ""}</strong>
                    </div>
                    ${manager ? `
                        <div class="tenant-detail-row">
                            <span>Управляющий</span>
                            <strong>${escapeHtml(manager.name || "—")}${manager.email ? ` (${escapeHtml(manager.email)})` : ""}</strong>
                        </div>
                    ` : ""}
                    ${contract.notes ? `
                        <div style="margin-top:12px;padding:12px 14px;border-radius:10px;background:var(--bg-secondary);border:1px solid var(--border);">
                            <div style="font-size:12px;color:var(--text-muted);margin-bottom:4px;">Условия аренды</div>
                            <div style="font-size:13.5px;color:var(--text);white-space:pre-wrap;">${escapeHtml(contract.notes)}</div>
                        </div>
                    ` : ""}
                </div>
            </article>
        `;
    }).join("");

    container.querySelectorAll("[data-download-contract]").forEach((btn) => {
        btn.addEventListener("click", () => {
            downloadContractPdf(btn.dataset.downloadContract, btn.dataset.contractNumber, btn);
        });
    });
}

async function downloadContractPdf(contractId, contractNumber, button) {
    const token = localStorage.getItem("token");
    if (!token) {
        logout();
        return;
    }
    const origText = button.textContent;
    button.disabled = true;
    button.textContent = "Формирование PDF...";
    try {
        const response = await fetch(`/api/tenant/contracts/${Number(contractId)}/pdf`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        if (response.status === 401) {
            logout();
            return;
        }
        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            throw new Error(errData.message || "Не удалось скачать файл договора");
        }
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `contract-${String(contractNumber || contractId).replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showContractMessage("Файл договора скачан.", false);
    } catch (error) {
        showContractMessage(error.message || "Ошибка скачивания договора", true);
    } finally {
        button.disabled = false;
        button.textContent = origText;
    }
}

function formatContractDate(value) {
    if (!value) return "—";
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("ru-RU");
}

function showContractMessage(message, isError = false) {
    const el = document.getElementById("tenantMessage");
    if (!el) return;
    el.textContent = message;
    el.classList.toggle("error", isError);
    el.hidden = false;
}
