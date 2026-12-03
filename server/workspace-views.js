import { readFileSync } from "node:fs";
import path from "node:path";

const view = name => readFileSync(
    import.meta.url
        ? new URL(`./views/${name}.html`, import.meta.url)
        : path.join(process.cwd(), "server", "views", `${name}.html`),
    "utf8"
);
const layout = view("workspace");
const icons = {
    overview: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
    property: '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18ZM4 22h16M10 6h4m-4 4h4m-4 4h4m-4 4h4"/>',
    people: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    contract: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zm0 0v6h6m-12 5h8m-8 4h8"/>',
    payment: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>',
    request: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94z"/>',
    analytics: '<path d="M4 20h16M6 17v-4m6 4V8m6 9V4"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4m7 4 5 5-5 5m5-5H9"/>'
};
const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;

const homes = { admin: "/admin", company: "/company", tenant: "/pages/tenantDashboard.html", owner: "/index.html" };
const menus = {
    admin: [
        ["people", "/admin#usersSection", "Пользователи"],
        ["property", "/admin#companiesSection", "Компании"],
        ["request", "/admin#supportSection", "Обращения"],
        ["analytics", "/admin#monitorSection", "Мониторинг"],
        ["contract", "/admin#eventsSection", "Журнал событий"]
    ],
    company: [
        ["overview", "/company", "Обзор компании"],
        ["property", "/pages/properties.html", "Объекты"],
        ["people", "/pages/tenants.html", "Арендаторы"],
        ["contract", "/pages/contracts.html", "Договоры"],
        ["payment", "/pages/payments.html", "Платежи"],
        ["payment", "/expenses", "Расходы"],
        ["request", "/pages/requests.html", "Заявки"],
        ["analytics", "/pages/analytics.html", "Аналитика"],
        ["people", "/support", "Поддержка"]
    ],
    owner: [
        ["overview", "/index.html", "Кабинет"],
        ["payment", "/expenses", "Расходы"],
        ["people", "/support", "Поддержка"]
    ],
    tenant: [
        ["overview", "/pages/tenantDashboard.html", "Кабинет"],
        ["payment", "/pages/tenantPayments.html", "Платежи"],
        ["people", "/support", "Поддержка"]
    ]
};
const roleNames = { ADMIN: "Администратор", OWNER: "Владелец", MANAGER: "Управляющий", TENANT: "Арендатор" };

function escapeHtml(value) {
    const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return String(value ?? "").replace(/[&<>"']/g, character => entities[character]);
}

function sidebar(role, pathname) {
    const home = homes[role];
    const current = pathname === "/admin" ? "/admin#usersSection"
        : pathname.startsWith("/company/properties/") ? "/pages/properties.html"
        : pathname === "/rentals/manage" ? "/pages/contracts.html" : pathname;
    const markCurrent = href => href === current ? ' aria-current="' + (href.includes("#") ? "location" : "page") + '"' : "";
    const links = menus[role] ?? [["overview", home, "Кабинет"]];
    return `<aside class="workspace-sidebar" data-workspace="${role}" data-menu-open="false">
        <div class="app-brand-row">
            <a href="${home}" class="workspace-brand"><img class="brand-mark" src="/assets/brand-mark.svg" width="36" height="36" alt="">Rental Manager</a>
            <button type="button" class="app-menu-toggle workspace-menu-toggle" aria-controls="workspaceMenu" aria-expanded="false">Меню</button>
        </div>
        <div id="workspaceMenu" class="workspace-menu">
            <nav class="workspace-nav" aria-label="Основная навигация">
                ${links.map(([symbol, href, label]) => `<a href="${href}"${markCurrent(href)}>${icon(symbol)}<span>${label}</span></a>`).join("")}
            </nav>
            <div class="workspace-account">
                <a class="workspace-account-name" href="/pages/settings.html"${markCurrent("/pages/settings.html")}>${icon("settings")}<span>Настройки</span></a>
                <button type="button" class="workspace-signout">${icon("logout")}Выйти</button>
            </div>
        </div>
    </aside>`;
}

function toolbar(account) {
    const name = account.name || account.email || "Пользователь";
    const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
    return `<header class="topbar">
        <div class="topbar-actions">
            <button type="button" class="theme-toggle" id="themeToggle" aria-label="Переключить тему" title="Переключить тему"><svg class="icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg><svg class="icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg></button>
            <div class="topbar-user">
                <span class="topbar-avatar" aria-hidden="true">${escapeHtml(initials)}</span>
                <span class="topbar-name">${escapeHtml(name)}</span>
                <span class="topbar-role">${roleNames[account.role]}</span>
            </div>
        </div>
    </header>`;
}

const pages = {
    admin: { role: "admin", title: "Кабинет администратора", content: view("admin") },
    company: { role: "company", title: "Кабинет управляющей компании", content: view("company") },
    "company-property": { role: "company", title: "Карточка объекта", content: view("company-property") },
    expenses: { title: "Расходы", content: view("expenses") },
    support: { title: "Поддержка", content: view("support") }
};

function renderWorkspace(res, values) {
    return res.send(layout.replace(/@@(\w+)@@/g, (token, key) => values[key]));
}

export function sendWorkspace(res, page, account, pathname) {
    const { role = account.role === "MANAGER" && account.company ? "company" : account.role === "TENANT" ? "tenant" : "owner",
        title, content } = pages[page];
    const heading = page === "company" ? content.replace("@@company@@", () => escapeHtml(account.company.name)) : content;
    return renderWorkspace(res, {
        title, content: heading, sidebar: sidebar(role, pathname), toolbar: toolbar(account),
        script: `<script src="/js/${page}.js" defer></script>${page === "admin" ? '<script src="/js/admin-operations.js" defer></script>' : ""}`
    });
}

export function sendWorkspaceSection(res, source, account, pathname) {
    const role = account.role === "ADMIN" ? "admin" : "company";
    const pathnameWithoutSlash = pathname.toLowerCase().replace(/\/+$/, "");
    const navigation = sidebar(role, pathnameWithoutSlash);
    const topbar = toolbar(account);
    const stylesheet = '<link rel="stylesheet" href="/css/workspace-layout.css">';
    const themeScript = '<script src="/js/theme.js"></script>';
    const iconLink = '<link rel="icon" type="image/svg+xml" href="/assets/brand-mark.svg">';
    let markup = source
        .replace('<html lang="ru">', '<html lang="ru" class="workspace-theme workspace-portfolio">')
        .replace(/^[ \t]*<script src="[^"]*\/theme\.js"><\/script>\s*/m, "")
        .replace(/(?=<link rel="stylesheet")/, themeScript + "\n    ")
        .replace("</head>", `    ${stylesheet}
    ${iconLink}
    <script src="/js/workspace-shell.js" defer></script>
</head>`)
        .replace(/(<main\b[^>]*>)/, (_, tag) => tag + "\n" + topbar);
    if (pathnameWithoutSlash === "/rentals/manage") {
        markup = markup.replace("<body>", () => `<body>
<a class="workspace-skip" href="#workspaceMain">К содержимому</a>
<div class="workspace-shell">${navigation}`)
            .replace('<main class="', '<main id="workspaceMain" tabindex="-1" class="')
            .replace("</main>", "</main>\n</div>");
    } else {
        markup = markup.replace(/<aside class="sidebar">[\s\S]*?<\/aside>/, () => navigation);
    }
    if (pathnameWithoutSlash === "/pages/contracts.html") {
        markup = markup.replace('placeholder="Поиск по номеру, арендатору или объекту..."',
            'placeholder="Поиск по договору" aria-label="Поиск по номеру договора, арендатору или объекту"');
    }
    return res.send(markup);
}

export function sendWorkspaceMessage(res, account, status) {
    const role = account.role === "ADMIN" ? "admin"
        : account.role === "MANAGER" && account.company ? "company"
        : account.role === "TENANT" ? "tenant" : "owner";
    const title = status === 404 ? "Объект не найден" : "Нет доступа к разделу";
    const message = status === 404 ? "Объект удалён или вам не назначен."
        : "Этот раздел недоступен для вашей роли.";
    const href = status === 404 ? "/pages/properties.html" : homes[role];
    const action = status === 404 ? "Все объекты" : "Вернуться в кабинет";
    const content = `<section class="workspace-panel workspace-message" aria-labelledby="workspaceMessage">
        <h1 id="workspaceMessage">${title}</h1>
        <p class="workspace-muted">${message}</p>
        <a class="primary-button workspace-link" href="${href}">${action}</a>
    </section>`;
    return renderWorkspace(res.status(status), { title, content, sidebar: sidebar(role, ""), toolbar: toolbar(account), script: "" });
}
