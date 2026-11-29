(() => {
    const element = id => document.getElementById(id);
    const state = { users: [], companies: [], selfId: getSavedUser()?.id, userId: null, companyId: null };

    function renderUsers() {
        const query = element("userSearch").value.trim().toLocaleLowerCase("ru");
        const users = state.users.filter(user => [user.name, user.email].some(value => value.toLocaleLowerCase("ru").includes(query)));
        const rows = element("userRows");
        rows.innerHTML = users.map(user => `
            <tr>
                <td><strong>${escapeHtml(user.name)}</strong><small>${escapeHtml(user.email)}</small></td>
                <td data-label="Роль">${getRoleName(user.role)}</td>
                <td data-label="Компания">${escapeHtml(user.company?.name ?? "—")}</td>
                <td>${user.id === state.selfId ? "Ваш аккаунт" : `<button class="secondary-button" type="button" data-user-id="${user.id}">Изменить</button>`}</td>
            </tr>`).join("");
        const names = new Map(users.map(user => [String(user.id), user.name]));
        for (const button of rows.querySelectorAll("[data-user-id]")) {
            button.setAttribute("aria-label", `Изменить данные пользователя ${names.get(button.dataset.userId)}`);
        }
        element("noUsers").hidden = users.length > 0;
        element("usersTable").hidden = users.length === 0;
    }

    function renderCompanies() {
        element("companyRows").innerHTML = state.companies.map(company => `
            <tr>
                <td><strong>${escapeHtml(company.name)}</strong></td>
                <td data-label="Сотрудники">${company._count.members}</td>
                <td><button class="secondary-button" type="button" data-company-id="${company.id}">Переименовать</button></td>
            </tr>`).join("");
        element("noCompanies").hidden = state.companies.length > 0;
        element("companiesTable").hidden = state.companies.length === 0;
    }

    function notice(message, kind = "") {
        const status = element("adminStatus");
        status.textContent = message;
        status.dataset.kind = kind;
    }

    async function load(successMessage = "") {
        element("reloadAdmin").hidden = true;
        notice("Загрузка данных…");
        try {
            const data = await apiRequest("/api/admin");
            state.users = data.users;
            state.companies = data.companies;
            renderUsers();
            renderCompanies();
            element("usersSection").hidden = false;
            element("companiesSection").hidden = false;
            notice(successMessage, "success");
        } catch (error) {
            notice(successMessage ? `${successMessage} ${error.message}` : error.message, "error");
            element("reloadAdmin").hidden = false;
        }
    }

    function changeRole() {
        const manager = element("userRole").value === "MANAGER";
        element("userCompanyField").hidden = !manager;
        element("userCompany").disabled = !manager;
    }

    function openUser(user) {
        state.userId = user.id;
        element("userEmail").textContent = user.email;
        element("userName").value = user.name;
        element("userRole").value = user.role;
        const select = element("userCompany");
        select.replaceChildren(new Option("Без компании", ""), ...state.companies.map(company => new Option(company.name, company.id)));
        select.value = user.company?.id ?? "";
        changeRole();
        element("userError").textContent = "";
        element("userDialog").showModal();
    }

    function openCompany(company) {
        state.companyId = company?.id ?? null;
        element("companyDialogTitle").textContent = company ? "Переименовать компанию" : "Добавить компанию";
        element("companyName").value = company?.name ?? "";
        element("companyError").textContent = "";
        element("companyDialog").showModal();
    }

    function bindForm(kind, getRequest) {
        const form = element(`${kind}Form`);
        const dialog = element(`${kind}Dialog`);
        const buttons = Array.from(form.querySelectorAll("button"));
        const errorBox = element(`${kind}Error`);
        form.querySelector("[data-cancel]").addEventListener("click", () => dialog.close());
        form.addEventListener("submit", async event => {
            event.preventDefault();
            const { url, method, data, success } = getRequest();
            errorBox.textContent = "";
            buttons.forEach(button => { button.disabled = true; });
            try {
                await apiRequest(url, { method, body: JSON.stringify(data) });
                dialog.close();
                await load(success);
            } catch (error) {
                errorBox.textContent = error.message;
            } finally {
                buttons.forEach(button => { button.disabled = false; });
            }
        });
        dialog.addEventListener("cancel", event => {
            if (buttons[0].disabled) event.preventDefault();
        });
    }

    element("userSearch").addEventListener("input", renderUsers);
    element("userRole").addEventListener("change", changeRole);
    element("reloadAdmin").addEventListener("click", () => load());
    element("newCompany").addEventListener("click", () => openCompany());
    element("userRows").addEventListener("click", event => {
        const button = event.target.closest("[data-user-id]");
        if (button) openUser(state.users.find(user => user.id === Number(button.dataset.userId)));
    });
    element("companyRows").addEventListener("click", event => {
        const button = event.target.closest("[data-company-id]");
        if (button) openCompany(state.companies.find(company => company.id === Number(button.dataset.companyId)));
    });
    bindForm("user", () => ({
        url: `/api/admin/users/${state.userId}`,
        method: "PATCH",
        data: {
            name: element("userName").value,
            role: element("userRole").value,
            companyId: element("userCompany").disabled ? null : Number(element("userCompany").value) || null
        },
        success: "Данные пользователя сохранены."
    }));
    bindForm("company", () => ({
        url: state.companyId ? `/api/admin/companies/${state.companyId}` : "/api/admin/companies",
        method: state.companyId ? "PATCH" : "POST",
        data: { name: element("companyName").value },
        success: state.companyId ? "Название компании сохранено." : "Компания добавлена."
    }));
    void load();
})();
