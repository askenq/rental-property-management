(() => {
    const element = id => document.getElementById(id);
    const filters = element("expenseFilters");
    const form = element("expenseForm");
    const dialog = element("expenseDialog");
    const removable = element("removeExpense");
    const close = element("closeExpense");
    const save = form.querySelector('[type="submit"]');
    const categoryNames = { REPAIR: "Ремонт", UTILITIES: "Коммунальные услуги", MAINTENANCE: "Обслуживание", TAXES: "Налоги", OTHER: "Прочее" };
    let rows = [];
    let properties = [];
    let editing;
    let query = new URLSearchParams();
    let page = 1;
    const escape = value => escapeHtml(value ?? "");

    for (const select of [element("filterExpenseCategory"), element("expenseCategory")]) {
        select.append(...Object.entries(categoryNames).map(([category, name]) => new Option(name, category)));
    }

    const load = loadWorkspaceBlock("expenseSection", {
        url: () => `/api/expenses?${new URLSearchParams({ ...Object.fromEntries(query), page })}`,
        loading: "Загрузка расходов…",
        failure: "Не удалось загрузить расходы.",
        render({ expenses, amount, count, properties: available }) {
            rows = expenses;
            properties = available;
            const propertyFilter = element("filterExpenseProperty");
            propertyFilter.replaceChildren(new Option("Все объекты", ""), ...available.map(property => new Option(property.name, property.id)));
            propertyFilter.value = query.get("propertyId") ?? "";
            element("newExpense").disabled = !available.length;
            element("expenseTotal").textContent = `За период · ${workspaceMoney(amount)}`;
            element("expenseRows").innerHTML = expenses.map(expense => {
                const property = escape(expense.property.name);
                const date = workspaceDate(expense.incurredOn);
                return `<tr>
                    <td><strong class="workspace-text">${escape(expense.description)}</strong><small>${categoryNames[expense.category]}</small>
                        <small class="workspace-mobile-summary">${property} · ${date}</small></td>
                    <td class="workspace-desktop-cell">${property}<small>${date}</small></td>
                    <td><strong>${workspaceMoney(expense.amount)}</strong><div><button class="secondary-button" type="button" data-expense="${expense.id}">Изменить</button></div></td>
                </tr>`;
            }).join("");
            element("expenseScroll").hidden = !expenses.length;
            element("noExpenses").hidden = Boolean(expenses.length);
            element("noExpenses").textContent = available.length ? "За выбранный период расходов нет." : "Нет доступных объектов для учёта расходов.";
            element("expensePages").hidden = count <= 20 && page === 1;
            element("expensePage").textContent = `Страница ${page}`;
            element("previousExpenses").disabled = page === 1;
            element("nextExpenses").disabled = page * 20 >= count;
        }
    });

    function showEditor(expense) {
        editing = expense;
        clearErrors();
        form.reset();
        element("expenseDialogTitle").textContent = expense ? "Изменить расход" : "Добавить расход";
        const property = form.elements.propertyId;
        property.replaceChildren(...properties.map(item => new Option(item.name, item.id)));
        property.value = expense?.propertyId ?? (query.get("propertyId") || properties[0]?.id || "");
        form.elements.category.value = expense?.category ?? "REPAIR";
        form.elements.amount.value = expense?.amount ?? "";
        form.elements.incurredOn.value = expense?.incurredOn.slice(0, 10) ?? new Date().toISOString().slice(0, 10);
        form.elements.description.value = expense?.description ?? "";
        removable.hidden = !expense;
        dialog.showModal();
    }

    const clearErrors = bindWorkspaceForm(form, values => apiRequest(editing ? `/api/expenses/${editing.id}` : "/api/expenses", {
        method: editing ? "PUT" : "POST", body: JSON.stringify({ ...values, propertyId: Number(values.propertyId) })
    }), () => {
        dialog.close();
        element("expenseNotice").textContent = editing ? "Расход обновлён." : "Расход добавлен.";
        return load();
    });

    filters.addEventListener("submit", event => {
        event.preventDefault();
        const filterValues = new FormData(filters);
        const from = filterValues.get("from");
        const to = filterValues.get("to");
        if (from && to && from > to) {
            element("expenseFilterError").textContent = "Начало периода должно быть раньше окончания.";
            return;
        }
        element("expenseFilterError").textContent = "";
        query = new URLSearchParams([...filterValues].filter(([, value]) => value));
        page = 1;
        void load();
    });
    filters.addEventListener("reset", () => {
        element("expenseFilterError").textContent = "";
        query = new URLSearchParams();
        page = 1;
        void load();
    });
    element("previousExpenses").addEventListener("click", () => { page--; void load(); });
    element("nextExpenses").addEventListener("click", () => { page++; void load(); });
    element("newExpense").addEventListener("click", () => showEditor(null));
    element("expenseRows").addEventListener("click", event => {
        const button = event.target.closest("[data-expense]");
        if (button) showEditor(rows.find(item => item.id === Number(button.dataset.expense)));
    });
    close.addEventListener("click", () => dialog.close());
    removable.addEventListener("click", async () => {
        if (!window.confirm("Удалить запись о расходе? Она перестанет учитываться в итогах.")) return;
        const controls = [...form.elements];
        controls.forEach(control => { control.disabled = true; });
        form.setAttribute("aria-busy", "true");
        clearErrors();
        try {
            await apiRequest(`/api/expenses/${editing.id}`, { method: "DELETE" });
            dialog.close();
            if (page > 1 && rows.length === 1) page--;
            element("expenseNotice").textContent = "Расход удалён.";
            await load();
        } catch (error) {
            form.querySelector("[data-form-error]").textContent = error.message;
        } finally {
            form.removeAttribute("aria-busy");
            controls.forEach(control => { control.disabled = false; });
        }
    });
    void load();
})();
