"use strict";

document.addEventListener("DOMContentLoaded", () => {
    const tableBody = document.getElementById("paymentsTableBody");
    const searchInput = document.getElementById("searchInput");
    const statusFilter = document.getElementById("statusFilter");
    const generateButton = document.getElementById("generateButton");
    const refreshButton = document.getElementById("refreshButton");
    const notice = document.getElementById("notice");
    const from = document.getElementById("paymentFrom");
    const to = document.getElementById("paymentTo");
    const dialog = document.getElementById("paymentDialog");
    const form = document.getElementById("receiptForm");
    const historyList = document.getElementById("receiptHistory");
    const receiptNotice = document.getElementById("receiptNotice");
    const receiptEntry = document.getElementById("receiptEntry");

    let payments = [];
    let isLoading = false;
    let page = 1;
    let selectedPayment;
    let pendingReceipt;

    const statusNames = {
        PAID: "Оплачен",
        PENDING: "Ожидает оплаты",
        PARTIAL: "Частично оплачен",
        OVERDUE: "Просрочен"
    };

    function money(value) {
        return new Intl.NumberFormat("ru-RU", {
            style: "currency",
            currency: "RUB",
            maximumFractionDigits: 2
        }).format(Number(value) || 0);
    }

    function safe(value) {
        if (typeof escapeHtml === "function") {
            return escapeHtml(value ?? "");
        }

        const element = document.createElement("span");
        element.textContent = value ?? "";
        return element.innerHTML;
    }

    function formatDate(value) {
        if (!value) return "—";

        const date = new Date(value);

        if (Number.isNaN(date.getTime())) {
            return "—";
        }

        return new Intl.DateTimeFormat("ru-RU", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric"
        }).format(date);
    }

    function showNotice(message, isError = false) {
        notice.textContent = message;
        notice.classList.toggle("error", isError);
        notice.hidden = false;
    }

    function hideNotice() {
        notice.hidden = true;
        notice.textContent = "";
        notice.classList.remove("error");
    }

    function showTableMessage(message) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="6" class="table-message">
                    ${safe(message)}
                </td>
            </tr>
        `;
    }

    function statusClass(status) {
        if (status === "PAID") return "status-paid";
        if (status === "OVERDUE") return "status-overdue";
        return "status-pending";
    }

    function updateStatistics(summary) {
        document.getElementById("paidValue").textContent =
            money(summary.paid);

        document.getElementById("debtValue").textContent =
            money(summary.debt);

        document.getElementById("overdueValue").textContent =
            money(summary.overdue);

        document.getElementById("totalCount").textContent =
            summary.totalCount ?? payments.length;

        document.getElementById("paidCount").textContent =
            `${summary.paidCount ?? 0} платежей`;

        document.getElementById("pendingCount").textContent =
            `${(summary.pendingCount ?? 0) + (summary.overdueCount ?? 0)} платежей`;

        document.getElementById("overdueCount").textContent =
            `${summary.overdueCount ?? 0} просрочек`;
    }

    function getFilteredPayments() {
        const query = searchInput.value
            .trim()
            .toLocaleLowerCase("ru-RU");

        const selectedStatus = statusFilter.value;

        return payments.filter(payment => {
            if (selectedStatus === "OVERDUE" ? !payment.isOverdue : selectedStatus !== "ALL" && payment.status !== selectedStatus) return false;
            const date = payment.dueDate.slice(0, 10);
            if ((from.value && date < from.value) || (to.value && date > to.value)) return false;

            const contract = payment.contract || {};
            const tenant = contract.tenant || {};
            const property = contract.property || {};

            const searchableText = [
                payment.id,
                payment.notes,
                contract.number,
                tenant.fullName,
                property.name,
                property.address
            ]
                .filter(Boolean)
                .join(" ")
                .toLocaleLowerCase("ru-RU");

            return searchableText.includes(query);
        });
    }

    function renderPayments() {
        const filtered = getFilteredPayments();
        const pageCount = Math.max(1, Math.ceil(filtered.length / 20));
        page = Math.min(page, pageCount);
        const items = filtered.slice((page - 1) * 20, page * 20);
        document.getElementById("paymentPages").hidden = pageCount === 1;
        document.getElementById("previousPayments").disabled = page === 1;
        document.getElementById("nextPayments").disabled = page === pageCount;

        document.getElementById("resultsCount").textContent =
            `Показано: ${items.length} из ${filtered.length} · Страница ${page} из ${pageCount}`;

        if (filtered.length === 0) {
            showTableMessage(
                payments.length === 0
                    ? "Платежей пока нет. Нажмите «Сформировать график»."
                    : "По заданным фильтрам ничего не найдено."
            );

            return;
        }

        tableBody.innerHTML = items.map(payment => {
            const contract = payment.contract || {};
            const tenant = contract.tenant || {};
            const property = contract.property || {};

            const status = payment.status;
            const paid = status === "PAID";

            const title = tenant.fullName || "Арендатор не указан";
            const propertyName = property.name || "Объект не указан";

            const dateDescription = paid && payment.paidAt
                ? `Оплачен ${formatDate(payment.paidAt)}`
                : payment.isOverdue
                    ? "Срок оплаты истёк"
                    : "Срок платежа";

            return `
                <tr>
                    <td>
                        <div class="payment-main">
                            <div class="payment-icon">₽</div>
                            <div>
                                <div class="payment-name">
                                    Платёж #${payment.id}
                                </div>
                                <div class="payment-subtitle">
                                    ${safe(title)}
                                </div>
                            </div>
                        </div>
                    </td>

                    <td>
                        <div class="contract-number">
                            Договор №${safe(contract.number || "—")}
                        </div>
                        <div class="muted-text">
                            ${safe(propertyName)}
                        </div>
                    </td>

                    <td>
                        <div class="date-main">
                            ${formatDate(payment.dueDate)}
                        </div>
                        <div class="date-subtitle">
                            ${safe(dateDescription)}
                        </div>
                    </td>

                    <td>
                        <span class="status-pill ${statusClass(payment.isOverdue ? "OVERDUE" : status)}">
                            ${safe(statusNames[status] || status)}
                        </span>
                    </td>

                    <td class="amount-cell ${paid ? "paid-amount" : ""}">
                        ${money(payment.amount)}
                        ${payment.received > 0 && !paid ? `<div class="date-subtitle">Получено ${money(payment.received)}</div>
                            <div class="date-subtitle">Осталось ${money(payment.debt)}</div>` : ""}
                    </td>

                    <td>
                        <button class="row-action ${payment.debt > 0 ? "mark-paid" : ""}" type="button" data-payment="${payment.id}">
                            ${payment.debt > 0 ? "Внести оплату" : "История оплат"}
                        </button>
                    </td>
                </tr>
            `;
        }).join("");
    }

    async function loadPayments() {
        if (isLoading) return;

        isLoading = true;
        refreshButton.disabled = true;

        showTableMessage("Загружаем платежи...");

        try {
            const data = await apiRequest("/api/payments");

            payments = Array.isArray(data.payments)
                ? data.payments
                : [];

            updateStatistics(data.summary || {});
            renderPayments();
        } catch (error) {
            showTableMessage("Не удалось загрузить платежи.");
            showNotice(
                error.message || "Ошибка загрузки платежей",
                true
            );
        } finally {
            isLoading = false;
            refreshButton.disabled = false;
        }
    }

    async function generateSchedule() {
        if (isLoading) return;

        const confirmed = window.confirm(
            "Сформировать график платежей по всем активным договорам?"
        );

        if (!confirmed) return;

        generateButton.disabled = true;
        generateButton.textContent = "Формирование...";

        hideNotice();

        try {
            const result = await apiRequest(
                "/api/payments/generate",
                {
                    method: "POST",
                    body: JSON.stringify({})
                }
            );

            showNotice(
                `${result.message}. ` +
                `Активных договоров: ${result.contractsProcessed}. ` +
                `Всего платежей: ${result.paymentsTotal}.`
            );

            await loadPayments();
        } catch (error) {
            showNotice(
                error.message || "Не удалось сформировать график",
                true
            );
        } finally {
            generateButton.disabled = false;
            generateButton.innerHTML =
                '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg> Сформировать график';
        }
    }

    function renderReceiptDialog(payment) {
        selectedPayment = payment;
        const today = new Date().toISOString().slice(0, 10);
        document.getElementById("paymentDialogTitle").textContent = `Платёж №${payment.id}`;
        document.getElementById("receiptBalance").textContent = `Получено ${money(payment.received)} · Осталось ${money(payment.debt)}`;
        receiptEntry.hidden = payment.debt <= 0;
        form.elements.amount.value = payment.debt || "";
        form.elements.receivedOn.max = today;
        form.elements.receivedOn.value = today;
        document.getElementById("emptyReceipts").hidden = Boolean(payment.receipts.length);
        historyList.innerHTML = payment.receipts.map(receipt => `<li>
            <span><strong>${money(receipt.amount)}</strong> · ${workspaceDate(receipt.receivedOn)}</span>
            ${receipt.voidedAt ? '<span class="workspace-muted">Отменена</span>'
                : `<button class="row-action" type="button" data-void-receipt="${receipt.id}">Отменить оплату</button>`}
        </li>`).join("");
    }

    tableBody.addEventListener("click", event => {
        const button = event.target.closest("[data-payment]");
        if (!button) return;
        const payment = payments.find(item => item.id === Number(button.dataset.payment));
        if (!payment) return;
        clearReceiptErrors();
        receiptNotice.textContent = "";
        pendingReceipt = null;
        renderReceiptDialog(payment);
        dialog.showModal();
    });

    const clearReceiptErrors = bindWorkspaceForm(form, values => {
        const payload = JSON.stringify(values);
        if (pendingReceipt?.payload !== payload) pendingReceipt = { payload, id: crypto.randomUUID() };
        return apiRequest(`/api/payments/${selectedPayment.id}/receipts`, {
            method: "POST", body: JSON.stringify({ ...values, requestId: pendingReceipt.id })
        });
    }, ({ payment }) => {
        pendingReceipt = null;
        renderReceiptDialog(payment);
        receiptNotice.textContent = "Оплата записана.";
        return loadPayments();
    });

    historyList.addEventListener("click", async event => {
        const button = event.target.closest("[data-void-receipt]");
        if (!button || form.getAttribute("aria-busy") === "true" || !window.confirm("Отменить выбранную оплату?")) return;
        const controls = [...form.elements];
        controls.forEach(control => { control.disabled = true; });
        form.setAttribute("aria-busy", "true");
        clearReceiptErrors();
        receiptNotice.textContent = "";
        try {
            const { payment } = await apiRequest(`/api/payments/${selectedPayment.id}/receipts/${button.dataset.voidReceipt}`, { method: "DELETE" });
            pendingReceipt = null;
            renderReceiptDialog(payment);
            receiptNotice.textContent = "Оплата отменена.";
            await loadPayments();
        } catch (error) {
            form.querySelector("[data-form-error]").textContent = error.message;
        } finally {
            form.removeAttribute("aria-busy");
            controls.forEach(control => { control.disabled = false; });
        }
    });
    document.getElementById("closePaymentDialog").addEventListener("click", () => dialog.close());
    document.getElementById("previousPayments").addEventListener("click", () => { page--; renderPayments(); });
    document.getElementById("nextPayments").addEventListener("click", () => { page++; renderPayments(); });
    const applyFilters = () => { page = 1; renderPayments(); };
    searchInput.addEventListener("input", applyFilters);
    statusFilter.addEventListener("change", applyFilters);
    from.addEventListener("change", () => { to.min = from.value; applyFilters(); });
    to.addEventListener("change", () => { from.max = to.value; applyFilters(); });

    refreshButton.addEventListener("click", () => {
        hideNotice();
        loadPayments();
    });

    generateButton.addEventListener("click", generateSchedule);

    document.querySelectorAll("[data-soon]").forEach(link => {
        link.addEventListener("click", event => {
            event.preventDefault();

            showNotice(
                `Раздел «${link.dataset.soon}» пока находится в разработке.`
            );
        });
    });

    loadPayments();
});
