(() => {
    const element = id => document.getElementById(id);
    const form = element("submitSupport");
    const dialog = element("myTicketDialog");
    const statuses = { NEW: "Новое", IN_PROGRESS: "В работе", RESOLVED: "Закрыто" };
    let items = [];
    let next;
    let cursors = [];

    const load = loadWorkspaceBlock("mySupportSection", {
        url: () => cursors.length ? `/api/support?before=${cursors.at(-1)}` : "/api/support",
        loading: "Загрузка обращений…",
        failure: "Не удалось загрузить обращения.",
        render({ tickets, next: cursor }) {
            items = tickets;
            next = cursor;
            element("mySupportRows").innerHTML = tickets.map(ticket => `<tr>
                <td><button class="workspace-ticket-link" type="button" data-ticket="${ticket.id}">${escapeHtml(ticket.subject)}</button>
                    <small>№${ticket.id} · ${workspaceDate(ticket.createdAt)}</small></td>
                <td>${statuses[ticket.status]}</td>
            </tr>`).join("");
            element("mySupportScroll").hidden = !tickets.length;
            element("noMySupport").hidden = Boolean(tickets.length);
            element("newerMySupport").hidden = !cursors.length;
            element("olderMySupport").hidden = !cursor;
        }
    });

    const refresh = () => { cursors = []; return load(); };
    bindWorkspaceForm(form, data => apiRequest("/api/support", { method: "POST", body: JSON.stringify(data) }), ({ ticket }) => {
        form.reset();
        element("supportNotice").textContent = `Обращение №${ticket.id} отправлено.`;
        return refresh();
    });
    element("refreshMySupport").addEventListener("click", refresh);
    element("newerMySupport").addEventListener("click", () => { cursors.pop(); void load(); });
    element("olderMySupport").addEventListener("click", () => {
        if (next) { cursors.push(next); void load(); }
    });
    element("mySupportRows").addEventListener("click", event => {
        const button = event.target.closest("[data-ticket]");
        if (!button) return;
        const ticket = items.find(item => item.id === Number(button.dataset.ticket));
        element("myTicketTitle").textContent = ticket.subject;
        element("myTicketDescription").textContent = ticket.description;
        element("myTicketResponse").textContent = ticket.response || "Ответа пока нет.";
        dialog.showModal();
    });
    void load();
})();
