(() => {
    const sidebar = document.querySelector("[data-workspace]");
    if (!sidebar) return;

    const icons = {
        overview: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
        property: '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18ZM4 22h16M10 6h4m-4 4h4m-4 4h4m-4 4h4"/>',
        people: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
        contract: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zm0 0v6h6m-12 5h8m-8 4h8"/>',
        payment: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>',
        request: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94z"/>',
        access: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 4v3"/>',
        logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4m7 4 5 5-5 5m5-5H9"/>'
    };
    const icon = name => `<span class="nav-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg></span>`;
    const admin = sidebar.dataset.workspace === "admin";
    const home = admin ? "/admin" : "/company";
    const links = admin ? [
        ["overview", home, "Обзор"],
        ["people", "#usersSection", "Пользователи"],
        ["property", "#companiesSection", "Управляющие компании"]
    ] : [
        ["overview", home, "Кабинет компании"],
        ["property", "/pages/properties.html", "Объекты"],
        ["people", "/pages/tenants.html", "Арендаторы"],
        ["contract", "/pages/contracts.html", "Договоры"],
        ["payment", "/pages/payments.html", "Платежи"],
        ["request", "/pages/requests.html", "Заявки"],
        ["access", "/pages/access.html", "Доступ"]
    ];
    sidebar.innerHTML = `
        <a href="${home}" class="sidebar-logo" aria-label="Rental Manager">${icon("property")}<span class="logo-text">Rental Manager</span></a>
        <nav class="sidebar-nav" aria-label="Основная навигация">
            ${links.map(([symbol, href, label]) => `<a href="${href}" class="nav-item" aria-label="${label}" title="${label}">${icon(symbol)}<span>${label}</span></a>`).join("")}
        </nav>
        <div class="sidebar-bottom"><button type="button" class="logout-button" id="logoutButton" aria-label="Выйти" title="Выйти">${icon("logout")}<span>Выйти</span></button></div>
    `;
    sidebar.querySelector(".sidebar-logo .nav-icon").className = "logo-icon";
})();
