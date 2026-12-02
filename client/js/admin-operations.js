(() => {
    const element = id => document.getElementById(id);
    const dialog = element("adminTicketDialog");
    const form = element("adminTicketForm");
    const ticketFilter = element("ticketFilter");
    const statuses = { NEW: "Новое", IN_PROGRESS: "В работе", RESOLVED: "Закрыто" };
    const timestamp = new Intl.DateTimeFormat("ru", { dateStyle: "short", timeStyle: "short" });
    let rows = [];
    let editing;
    let next;
    let cursors = [];

    const loadTickets = loadWorkspaceBlock("supportSection", {
        url: () => {
            const query = new URLSearchParams();
            if (ticketFilter.value) query.set("status", ticketFilter.value);
            if (cursors.length) query.set("before", cursors.at(-1));
            return `/api/admin/support?${query}`;
        },
        loading: "Загрузка обращений…",
        failure: "Не удалось загрузить обращения.",
        render({ tickets, next: cursor }) {
            rows = tickets;
            next = cursor;
            element("adminTicketRows").innerHTML = tickets.map(ticket => `<tr>
                <td><button class="workspace-ticket-link" type="button" data-admin-ticket="${ticket.id}">${escapeHtml(ticket.subject)}</button>
                    <small>№${ticket.id} · ${timestamp.format(new Date(ticket.createdAt))}</small>
                    <small class="workspace-mobile-summary">${escapeHtml(ticket.author.name)}</small></td>
                <td class="workspace-desktop-cell">${escapeHtml(ticket.author.name)}<small>${escapeHtml(ticket.author.email)}</small></td>
                <td>${statuses[ticket.status]}</td>
            </tr>`).join("");
            element("ticketsScroll").hidden = !tickets.length;
            element("noAdminTickets").hidden = Boolean(tickets.length);
            element("newerTickets").hidden = !cursors.length;
            element("olderTickets").hidden = !cursor;
        }
    });

    const loadMonitor = loadWorkspaceBlock("monitorSection", {
        url: "/api/admin/monitor",
        loading: "Проверка состояния…",
        failure: "Не удалось загрузить состояние системы.",
        render(data) {
            const minutes = Math.floor(data.uptimeSeconds / 60);
            element("monitorDatabase").textContent = "Доступна";
            element("monitorLatency").textContent = `${data.databaseLatencyMs} мс`;
            element("monitorSessions").textContent = data.sessions;
            element("monitorTickets").textContent = data.openTickets;
            element("monitorBlocked").textContent = data.blockedAccounts;
            element("monitorRequests").textContent = data.requests;
            element("monitorWindow").textContent = `За последние ${data.windowMinutes} мин`;
            element("monitorFailures").textContent = data.failures;
            element("monitorLastError").textContent = data.lastFailure ? `Последняя · ${timestamp.format(new Date(data.lastFailure))}` : "За время работы сбоев нет";
            element("monitorUptime").textContent = minutes ? `${Math.floor(minutes / 60)} ч ${minutes % 60} мин` : `${data.uptimeSeconds} с`;
            element("monitorChecked").textContent = `Проверено · ${timestamp.format(new Date(data.checkedAt))}`;
        }
    });

    const refresh = () => { cursors = []; return loadTickets(); };
    const clearEditor = bindWorkspaceForm(form, data => apiRequest(`/api/admin/support/${editing.id}`, {
        method: "PATCH", body: JSON.stringify(data)
    }), () => {
        dialog.close();
        element("ticketNotice").textContent = "Обращение обновлено.";
        return refresh();
    });

    element("adminTicketRows").addEventListener("click", event => {
        const button = event.target.closest("[data-admin-ticket]");
        if (!button) return;
        editing = rows.find(ticket => ticket.id === Number(button.dataset.adminTicket));
        clearEditor();
        element("ticketNotice").textContent = "";
        element("adminTicketTitle").textContent = editing.subject;
        element("adminTicketAuthor").textContent = `${editing.author.name} · ${editing.author.email}`;
        element("adminTicketDescription").textContent = editing.description;
        form.elements.updatedAt.value = editing.updatedAt;
        form.elements.status.value = editing.status;
        form.elements.response.value = editing.response;
        dialog.showModal();
    });
    element("closeAdminTicket").addEventListener("click", () => dialog.close());
    ticketFilter.addEventListener("change", refresh);
    element("refreshTickets").addEventListener("click", refresh);
    element("refreshMonitor").addEventListener("click", loadMonitor);
    element("newerTickets").addEventListener("click", () => { cursors.pop(); void loadTickets(); });
    element("olderTickets").addEventListener("click", () => {
        if (next) { cursors.push(next); void loadTickets(); }
    });

    function show(section) {
        if (section === "supportSection") void refresh();
        if (section === "monitorSection") void loadMonitor();
    }

    window.addEventListener("workspace:section", event => show(event.detail));
    show(location.hash.slice(1));
})();
