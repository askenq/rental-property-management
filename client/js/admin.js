(() => {
    const element = id => document.getElementById(id);
    const roles = ["ADMIN", "OWNER", "MANAGER", "TENANT"];
    let users = [];
    let companies = [];
    let companiesLoaded = false;
    let editedUser;
    let editedCompany;
    let displayedCompany;
    let companyProperties = [];
    let companyManagers = [];
    let eventCursors = [];
    let nextEventCursor;
    const eventLabels = {
        LOGIN_SUCCEEDED: "Вход выполнен", LOGIN_FAILED: "Неудачный вход", LOGIN_LIMITED: "Вход ограничен",
        ROLE_CHANGED: "Роль изменена", ACCESS_CHANGED: "Доступ изменён", ACCOUNT_BLOCKED: "Аккаунт заблокирован",
        ACCOUNT_UNBLOCKED: "Аккаунт разблокирован", ACCESS_DENIED: "Отказ в доступе"
    };
    const operationLabels = {
        PROPERTY_ASSIGNED: "Управляющий назначен", PROPERTY_REVOKED: "Назначение отозвано", MEMBERSHIP_CHANGED: "Изменены полномочия"
    };
    const eventTime = new Intl.DateTimeFormat("ru", { dateStyle: "short", timeStyle: "short" });

    for (const select of [element("userRole"), element("roleFilter")]) {
        select.append(...roles.map(role => new Option(getRoleName(role), role)));
    }
    element("eventFilter").append(...Object.entries(eventLabels).map(([type, label]) => new Option(label, type)));

    function renderUsers() {
        const query = element("userSearch").value.trim().toLocaleLowerCase("ru");
        const role = element("roleFilter").value;
        const matching = users.filter(user => (!role || role === user.role)
            && [user.name, user.email].some(value => value.toLocaleLowerCase("ru").includes(query)));
        const selfId = getSavedUser()?.id;
        const rows = element("userRows");
        rows.innerHTML = matching.map(user => `
            <tr>
                <td>
                    <strong>${escapeHtml(user.name)}</strong><small>${escapeHtml(user.email)}</small>
                    ${user.blockedAt ? '<small class="workspace-field-error">Заблокирован</small>' : ""}
                    <small class="workspace-mobile-summary">${getRoleName(user.role)}${user.company ? ` · ${escapeHtml(user.company.name)}` : ""}</small>
                </td>
                <td class="workspace-desktop-cell">${getRoleName(user.role)}</td>
                <td class="workspace-desktop-cell">${escapeHtml(user.company?.name ?? "—")}</td>
                <td>${user.id === selfId ? '<span class="workspace-muted">Ваш аккаунт</span>'
                    : `<button class="secondary-button" type="button" data-user-id="${user.id}">Изменить</button>`}</td>
            </tr>`).join("");
        for (const [index, row] of [...rows.rows].entries()) {
            row.querySelector("button")?.setAttribute("aria-label", `Изменить данные пользователя ${matching[index].name}`);
        }
        element("userCount").textContent = query || role ? `${matching.length} из ${users.length}` : `Всего: ${users.length}`;
        element("usersScroll").hidden = !matching.length;
        element("noUsers").hidden = Boolean(matching.length);
        element("noUsers").textContent = query || role ? "По заданным условиям ничего не найдено." : "Пользователей пока нет.";
    }

    function renderCompanies() {
        element("companyRows").innerHTML = companies.map(company => `
            <tr>
                <td><strong>${escapeHtml(company.name)}</strong><small class="workspace-mobile-summary">Сотрудников: ${company._count.members}</small></td>
                <td class="workspace-desktop-cell">${company._count.members}</td>
                <td><div class="workspace-actions">
                    <button class="secondary-button" type="button" data-company-id="${company.id}">Переименовать</button>
                    <button class="secondary-button" type="button" data-company-properties="${company.id}">Объекты</button>
                </div></td>
            </tr>`).join("");
        for (const [index, row] of [...element("companyRows").rows].entries()) {
            row.querySelector("button").setAttribute("aria-label", `Переименовать компанию ${companies[index].name}`);
        }
        element("companiesScroll").hidden = !companies.length;
        element("noCompanies").hidden = Boolean(companies.length);
    }

    const loadUsers = loadWorkspaceBlock("usersSection", {
        url: "/api/admin/users",
        loading: "Загрузка пользователей…",
        failure: "Не удалось загрузить пользователей.",
        render(data) {
            users = data.users;
            renderUsers();
        }
    });
    const loadCompanies = loadWorkspaceBlock("companiesSection", {
        url: "/api/admin/companies",
        loading: "Загрузка компаний…",
        failure: "Не удалось загрузить управляющие компании.",
        render(data) {
            companies = data.companies;
            companiesLoaded = true;
            renderCompanies();
            if (editedUser && element("userDialog").open && element("userCompany").disabled) {
                fillCompanies(element("userCompany").value);
            }
        }
    });

    function fillCompanies(selected) {
        const select = element("userCompany");
        const choices = companiesLoaded ? companies : editedUser.company ? [editedUser.company] : [];
        select.replaceChildren(new Option("Без компании", ""), ...choices.map(company => new Option(company.name, company.id)));
        select.value = String(selected ?? "");
        if (select.selectedIndex === -1) select.value = "";
        updateCompanyField();
    }

    function updateCompanyField() {
        const manager = element("userRole").value === "MANAGER";
        element("userCompanyField").hidden = !manager;
        element("userCompany").disabled = !manager || !companiesLoaded;
        element("companyChoiceHint").hidden = companiesLoaded;
        if (!manager) fieldFeedback(element("userCompany"), "");
    }

    function fieldFeedback(field, message) {
        element(field.getAttribute("aria-describedby")).textContent = message;
        if (message) field.setAttribute("aria-invalid", "true");
        else field.removeAttribute("aria-invalid");
    }

    function bindEditor(kind, title, makeRequest, refresh) {
        const dialog = element(`${kind}Dialog`);
        const form = element(`${kind}Form`);
        const save = form.querySelector('[type="submit"]');
        const cancel = form.querySelector("[data-cancel]");
        const block = form.querySelector("#toggleUserBlock");
        const errorBox = element(`${kind}Error`);
        const fields = [...form.querySelectorAll("[name]")];
        cancel.addEventListener("click", () => dialog.close());
        dialog.addEventListener("cancel", event => {
            if (save.disabled) event.preventDefault();
        });
        form.addEventListener("input", event => {
            if (fields.includes(event.target)) fieldFeedback(event.target, "");
            errorBox.textContent = "";
        });

        form.addEventListener("submit", async event => {
            event.preventDefault();
            if (save.disabled) return;
            errorBox.textContent = "";
            const name = form.elements.name;
            if (!name.value.trim()) {
                fieldFeedback(name, `Введите ${title}.`);
                name.focus();
                return;
            }
            const { url, method, data, success } = makeRequest(name.value.trim());
            save.disabled = true;
            cancel.disabled = true;
            if (block) block.disabled = true;
            save.textContent = "Сохранение…";
            try {
                await apiRequest(url, { method, body: JSON.stringify(data) });
                dialog.close();
                element("adminStatus").textContent = success;
                void refresh();
            } catch (error) {
                const field = fields.find(input => input.name === error.field && !input.disabled);
                if (field) {
                    fieldFeedback(field, error.message);
                    field.focus();
                } else {
                    errorBox.textContent = (error.status && error.status < 500) ? error.message : "Не удалось сохранить изменения. Повторите попытку.";
                }
            } finally {
                save.disabled = false;
                cancel.disabled = false;
                if (block) block.disabled = false;
                save.textContent = "Сохранить";
            }
        });

        return function open() {
            fields.forEach(field => fieldFeedback(field, ""));
            errorBox.textContent = "";
            element("adminStatus").textContent = "";
            dialog.showModal();
            form.elements.name.focus();
        };
    }

    const openUser = bindEditor("user", "имя", name => {
        const role = element("userRole").value;
        return {
            url: `/api/admin/users/${editedUser.id}`,
            method: "PATCH",
            data: { name, role, companyId: role === "MANAGER" ? Number(element("userCompany").value) || null : null },
            success: "Данные пользователя сохранены."
        };
    }, () => Promise.all([loadUsers(), loadCompanies()]));

    const openCompany = bindEditor("company", "название", name => ({
        url: editedCompany ? `/api/admin/companies/${editedCompany.id}` : "/api/admin/companies",
        method: editedCompany ? "PATCH" : "POST",
        data: { name },
        success: editedCompany ? "Название компании сохранено." : "Компания добавлена."
    }), () => Promise.all([loadCompanies(), loadUsers()]));

    function editCompany(company) {
        editedCompany = company;
        element("companyDialogTitle").textContent = company ? "Переименовать компанию" : "Добавить компанию";
        element("companyName").value = company?.name ?? "";
        openCompany();
    }

    function renderEvents({ events, next }) {
        nextEventCursor = next;
        const person = (name, id) => name || (id ? `#${id}` : "");
        element("eventRows").innerHTML = events.map(event => {
            const participants = [person(event.actorName, event.actorId), person(event.targetName, event.targetId)].filter(Boolean);
            const details = [operationLabels[event.operation] ?? event.operation, event.propertyId && `Объект №${event.propertyId}`].filter(Boolean);
            const names = escapeHtml(participants.join(" → ") || "—");
            const description = escapeHtml(details.join(" · "));
            return `<tr><td>${eventTime.format(new Date(event.createdAt))}</td>
                <td><strong>${escapeHtml(eventLabels[event.type])}</strong>
                    <small class="workspace-mobile-summary">${names}</small>
                    <small class="workspace-mobile-summary">${description}</small></td>
                <td class="workspace-desktop-cell">${names}<small>${description}</small></td></tr>`;
        }).join("");
        element("eventsScroll").hidden = !events.length;
        element("noEvents").hidden = Boolean(events.length);
        element("newerEvents").hidden = !eventCursors.length;
        element("olderEvents").hidden = !next;
    }

    const loadEvents = loadWorkspaceBlock("eventsSection", {
        url: () => {
            const query = new URLSearchParams();
            const type = element("eventFilter").value;
            if (type) query.set("type", type);
            if (eventCursors.length) query.set("before", eventCursors.at(-1));
            return `/api/admin/events?${query}`;
        },
        loading: "Загрузка журнала…",
        failure: "Не удалось загрузить журнал событий.",
        render: renderEvents
    });

    function refreshEvents() {
        eventCursors = [];
        return loadEvents();
    }

    const assignmentDialog = element("companyPropertiesDialog");
    const propertySelect = element("managedProperty");
    const managerSelect = element("propertyManager");
    const assignmentStatus = element("companyPropertiesStatus");
    const saveAssignment = element("saveCompanyPropertyManager");
    const closeAssignment = element("closeCompanyProperties");
    const retryAssignment = element("retryCompanyProperties");

    function showManager() {
        const property = companyProperties.find(item => item.id === Number(propertySelect.value));
        const choices = companyManagers.map(manager => new Option(`${manager.name} · ${manager.email}`, manager.id));
        if (property?.manager && !companyManagers.some(manager => manager.id === property.managerId)) {
            choices.push(new Option(`${property.manager.name} (назначен ранее)`, property.managerId));
        }
        managerSelect.replaceChildren(new Option("Не назначен", ""), ...choices);
        managerSelect.value = property?.managerId ?? "";
        managerSelect.disabled = !property;
        saveAssignment.disabled = !property;
    }

    async function readAssignments() {
        const company = displayedCompany;
        assignmentStatus.textContent = "Загрузка объектов…";
        retryAssignment.hidden = true;
        propertySelect.disabled = true;
        managerSelect.disabled = true;
        saveAssignment.disabled = true;
        propertySelect.replaceChildren();
        managerSelect.replaceChildren();
        try {
            const { properties, managers } = await apiRequest(`/api/admin/companies/${company.id}/properties`);
            if (displayedCompany !== company || !assignmentDialog.open) return;
            companyProperties = properties;
            companyManagers = managers;
            propertySelect.append(...properties.map(property => new Option(property.name, property.id)));
            propertySelect.disabled = !properties.length;
            showManager();
            assignmentStatus.textContent = properties.length ? "" : "У компании пока нет собственных объектов.";
        } catch (error) {
            if (displayedCompany !== company || !assignmentDialog.open) return;
            assignmentStatus.textContent = error.message;
            retryAssignment.hidden = false;
        }
    }

    propertySelect.addEventListener("change", showManager);
    closeAssignment.addEventListener("click", () => assignmentDialog.close());
    retryAssignment.addEventListener("click", readAssignments);
    assignmentDialog.addEventListener("cancel", event => {
        if (closeAssignment.disabled) event.preventDefault();
    });
    element("companyPropertiesForm").addEventListener("submit", async event => {
        event.preventDefault();
        if (saveAssignment.disabled) return;
        const property = companyProperties.find(item => item.id === Number(propertySelect.value));
        const managerId = Number(managerSelect.value) || null;
        if (property.managerId === managerId) return;
        saveAssignment.disabled = closeAssignment.disabled = propertySelect.disabled = managerSelect.disabled = true;
        assignmentStatus.textContent = "Сохранение…";
        try {
            const data = await apiRequest(`/api/admin/companies/${displayedCompany.id}/properties/${property.id}/manager`,
                { method: "PUT", body: JSON.stringify({ managerId }) });
            Object.assign(property, data.property);
            assignmentStatus.textContent = "Назначение сохранено.";
            void refreshEvents();
        } catch (error) {
            assignmentStatus.textContent = error.message;
        } finally {
            saveAssignment.disabled = closeAssignment.disabled = propertySelect.disabled = managerSelect.disabled = false;
        }
    });

    element("userSearch").addEventListener("input", renderUsers);
    element("roleFilter").addEventListener("change", renderUsers);
    element("userRole").addEventListener("change", updateCompanyField);
    element("newCompany").addEventListener("click", () => editCompany(null));
    element("userRows").addEventListener("click", event => {
        const button = event.target.closest("[data-user-id]");
        if (!button) return;
        editedUser = users.find(user => user.id === Number(button.dataset.userId));
        element("userEmail").textContent = editedUser.email;
        element("userName").value = editedUser.name;
        element("userRole").value = editedUser.role;
        element("toggleUserBlock").textContent = editedUser.blockedAt ? "Разблокировать" : "Заблокировать";
        fillCompanies(editedUser.company?.id);
        openUser();
    });
    element("companyRows").addEventListener("click", event => {
        const button = event.target.closest("[data-company-id]");
        if (button) editCompany(companies.find(company => company.id === Number(button.dataset.companyId)));
        const assignments = event.target.closest("[data-company-properties]");
        if (!assignments) return;
        displayedCompany = companies.find(company => company.id === Number(assignments.dataset.companyProperties));
        element("propertyCompanyName").textContent = displayedCompany.name;
        assignmentDialog.showModal();
        void readAssignments();
    });
    element("toggleUserBlock").addEventListener("click", async event => {
        const button = event.currentTarget;
        const dialog = element("userDialog");
        const user = editedUser;
        const blocked = !user.blockedAt;
        const question = blocked ? "Заблокировать аккаунт и завершить все его сессии?" : "Разблокировать аккаунт?";
        if (!window.confirm(question)) return;
        const controls = [...dialog.querySelectorAll("button")];
        controls.forEach(control => { control.disabled = true; });
        element("userError").textContent = "";
        try {
            await apiRequest(`/api/admin/users/${user.id}/block`, { method: "PATCH", body: JSON.stringify({ blocked }) });
            dialog.close();
            element("adminStatus").textContent = blocked ? "Аккаунт заблокирован." : "Аккаунт разблокирован.";
            void loadUsers();
            void refreshEvents();
        } catch (error) {
            element("userError").textContent = error.message;
        } finally {
            controls.forEach(control => { control.disabled = false; });
        }
    });
    element("eventFilter").addEventListener("change", refreshEvents);
    element("refreshEvents").addEventListener("click", refreshEvents);
    element("olderEvents").addEventListener("click", () => {
        if (!nextEventCursor) return;
        eventCursors.push(nextEventCursor);
        void loadEvents();
    });
    element("newerEvents").addEventListener("click", () => {
        eventCursors.pop();
        void loadEvents();
    });
    void loadUsers();
    void loadCompanies();
    void loadEvents();
})();
