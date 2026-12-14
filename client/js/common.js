const API_URL = (() => {
    try {
        const override = localStorage.getItem("rm_api_url");
        if (override) return override.replace(/\/+$/, "");
    } catch {}
    if (window.RM_CONFIG && window.RM_CONFIG.API_URL) {
        return String(window.RM_CONFIG.API_URL).replace(/\/+$/, "");
    }
    return window.location.origin;
})();

(function applySavedThemeEarly() {
    try {
        const saved = localStorage.getItem("rm_theme") || "dark";
        document.documentElement.setAttribute("data-theme", saved);
        document.documentElement.classList.add("rm-preload");
        if (localStorage.getItem("rm_sidebar_collapsed") === "1") {
            document.documentElement.classList.add("sidebar-collapsed");
        }
    } catch {
        document.documentElement.setAttribute("data-theme", "dark");
    }
})();

function getBasePath() {
    const path = window.location.pathname;
    if (path.startsWith("/rental-property-management/") || path === "/rental-property-management") {
        return "/rental-property-management";
    }
    return "";
}

function appUrl(relativePath) {
    const clean = String(relativePath || "").replace(/^\/+/, "");
    return `${getBasePath()}/${clean}`;
}

function getToken() {
    return (
        localStorage.getItem("token") ||
        localStorage.getItem("authToken") ||
        localStorage.getItem("accessToken") ||
        localStorage.getItem("jwt")
    );
}

function getSavedUser() {
    try {
        return JSON.parse(localStorage.getItem("user"));
    } catch {
        return null;
    }
}

async function logout() {
    const token = getToken();
    try {
        const response = await fetch(API_URL + "/api/auth/logout", {
            method: "POST",
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            signal: AbortSignal.timeout(5000)
        });
        if (!response.ok) throw new Error("Logout failed");
    } catch {
        window.alert("Не удалось завершить сессию. Повторите выход.");
        return;
    }
    for (const key of ["token", "authToken", "accessToken", "jwt", "user"]) localStorage.removeItem(key);
    window.location.replace(typeof appUrl === "function" ? appUrl("pages/login.html") : "/pages/login.html");
}

function formatMoney(value) {
    return new Intl.NumberFormat("ru-RU").format(Number(value) || 0) + " ₽";
}

function escapeHtml(value) {
    const div = document.createElement("div");
    div.textContent = value ?? "";
    return div.innerHTML;
}

function getRoleName(role) {
    const roles = {
        ADMIN: "Администратор",
        OWNER: "Владелец",
        MANAGER: "Управляющий",
        TENANT: "Арендатор"
    };
    return roles[role] || role || "Пользователь";
}

function propertyStatusLabel(status) {
    const labels = { RENTED: "Сдан", AVAILABLE: "Свободен", MAINTENANCE: "На обслуживании" };
    return labels[status] || "—";
}

function accountHome(user) {
    if (user?.role === "ADMIN") return "/admin";
    if (user?.role === "MANAGER" && user.company) return "/company";
    if (user?.role === "TENANT") return "/pages/tenantDashboard.html";
    return "/index.html";
}
function getInitials(name) {
    if (!name) return "?";
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "?";
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
}

async function apiRequest(url, options = {}) {
    const token = getToken();
    if (!token) {
        logout();
        throw Object.assign(new Error("Требуется авторизация"), { status: 401 });
    }

    const response = await fetch(`${API_URL}${url}`, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            ...(options.headers || {}),
            Authorization: `Bearer ${token}`
        }
    });

    let data = null;
    try {
        data = await response.json();
    } catch {
        data = null;
    }

    if (response.status === 401) {
        void logout();

        throw Object.assign(new Error("Сессия закончилась. Выполните вход снова."), { status: 401 });
    }

    if (!response.ok) {
        const error = new Error(
            data?.message ||
            "Ошибка сервера"
        );
        error.status = response.status;
        error.outcome = data?.outcome;
        error.field = data?.field;
        throw error;
    }

    return data;
}

async function getCurrentUser() {
    return await apiRequest("/api/auth/me");
}

async function getProperties() {
    return await apiRequest("/api/properties");
}

async function createProperty(property) {
    return await apiRequest("/api/properties", {
        method: "POST",
        body: JSON.stringify(property)
    });
}

async function updateProperty(id, property) {
    return await apiRequest(`/api/properties/${id}`, {
        method: "PUT",
        body: JSON.stringify(property)
    });
}

async function deleteProperty(id) {
    return await apiRequest(`/api/properties/${id}`, {
        method: "DELETE"
    });
}

const RM_ICONS = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>',
    building: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="16" height="20" x="4" y="2" rx="2" ry="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    fileText: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="16" x2="8" y1="13" y2="13"/><line x1="16" x2="8" y1="17" y2="17"/><line x1="10" x2="8" y1="9" y2="9"/></svg>',
    creditCard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/></svg>',
    wrench: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
    messageSquare: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    barChart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" x2="12" y1="20" y2="10"/><line x1="18" x2="18" y1="20" y2="4"/><line x1="6" x2="6" y1="20" y2="16"/></svg>',
    logOut: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/></svg>',
    panelLeftClose: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m16 15-3-3 3-3"/></svg>',
    panelLeftOpen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m14 9 3 3-3 3"/></svg>',
    menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="18" y2="18"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
    bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
    sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>',
    moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
    helpCircle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>'
};

function bindApplicationMenu(sidebar, toggle) {
    function setOpen(open) {
        sidebar.dataset.menuOpen = String(open);
        toggle.setAttribute("aria-expanded", String(open));
    }

    setOpen(false);
    toggle.addEventListener("click", () => setOpen(sidebar.dataset.menuOpen === "false"));
    sidebar.addEventListener("keydown", event => {
        if (event.key === "Escape" && sidebar.dataset.menuOpen === "true") {
            setOpen(false);
            toggle.focus();
        }
    });
    document.addEventListener("pointerdown", event => {
        if (sidebar.dataset.menuOpen === "true" && !sidebar.contains(event.target)) setOpen(false);
    });
    return () => setOpen(false);
}

const RM_PAGE_META = {
    "index.html": { title: "Обзор", crumb: "Главная" },
    "properties.html": { title: "Объекты недвижимости", crumb: "Объекты" },
    "tenants.html": { title: "Арендаторы", crumb: "Арендаторы" },
    "contracts.html": { title: "Договоры", crumb: "Договоры" },
    "payments.html": { title: "Платежи", crumb: "Платежи" },
    "requests.html": { title: "Заявки", crumb: "Заявки" },
    "messages.html": { title: "Сообщения", crumb: "Сообщения" },
    "analytics.html": { title: "Аналитика", crumb: "Аналитика" },
    "tenantDashboard.html": { title: "Кабинет арендатора", crumb: "Главная" },
    "tenantContract.html": { title: "Мой договор", crumb: "Мой договор" },
    "tenantPayments.html": { title: "Мои платежи", crumb: "Мои платежи" },
    "tenantRequests.html": { title: "Заявки на обслуживание", crumb: "Заявки" },
    "tenantMessages.html": { title: "Сообщения", crumb: "Сообщения" },
    "tenantProfile.html": { title: "Мой профиль", crumb: "Мой профиль" },
    "settings.html": { title: "Настройки", crumb: "Настройки" }
};

function getCurrentPageKey() {
    const path = window.location.pathname.replace(/\/+$/, "");
    const last = path.split("/").pop() || "index.html";
    return RM_PAGE_META[last] ? last : "index.html";
}

function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("rm_theme", next);
    updateThemeToggleIcon();
}

function updateThemeToggleIcon() {
    const btn = document.getElementById("rmThemeToggle");
    if (!btn) return;
    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    btn.innerHTML = isLight ? RM_ICONS.moon : RM_ICONS.sun;
    btn.title = isLight ? "Переключить на тёмную тему" : "Переключить на светлую тему";
    btn.setAttribute("aria-label", btn.title);
}

function buildUnifiedSidebar(sidebar) {
    const user = getSavedUser();
    const role = user?.role || "OWNER";
    const isTenant = role === "TENANT";
    const currentKey = getCurrentPageKey();

    const navItems = isTenant
        ? [
            { key: "tenantDashboard.html", href: appUrl("pages/tenantDashboard.html"), icon: RM_ICONS.home, label: "Главная" },
            { key: "tenantContract.html", href: appUrl("pages/tenantContract.html"), icon: RM_ICONS.fileText, label: "Мой договор" },
            { key: "tenantPayments.html", href: appUrl("pages/tenantPayments.html"), icon: RM_ICONS.creditCard, label: "Мои платежи" },
            { key: "tenantRequests.html", href: appUrl("pages/tenantRequests.html"), icon: RM_ICONS.wrench, label: "Заявки" },
            { key: "tenantMessages.html", href: appUrl("pages/tenantMessages.html"), icon: RM_ICONS.messageSquare, label: "Сообщения", hasBadge: true },
            { key: "tenantProfile.html", href: appUrl("pages/tenantProfile.html"), icon: RM_ICONS.user, label: "Мой профиль" },
            { key: "rentals", href: "/tenant/rentals", icon: RM_ICONS.search, label: "Найти квартиру" }
        ]
        : [
            { key: "index.html", href: appUrl("index.html"), icon: RM_ICONS.home, label: "Главная" },
            { key: "properties.html", href: appUrl("pages/properties.html"), icon: RM_ICONS.building, label: "Объекты" },
            { key: "tenants.html", href: appUrl("pages/tenants.html"), icon: RM_ICONS.users, label: "Арендаторы" },
            { key: "contracts.html", href: appUrl("pages/contracts.html"), icon: RM_ICONS.fileText, label: "Договоры" },
            { key: "payments.html", href: appUrl("pages/payments.html"), icon: RM_ICONS.creditCard, label: "Платежи" },
            { key: "requests.html", href: appUrl("pages/requests.html"), icon: RM_ICONS.wrench, label: "Заявки" },
            { key: "messages.html", href: appUrl("pages/messages.html"), icon: RM_ICONS.messageSquare, label: "Сообщения", hasBadge: true },
            { key: "analytics.html", href: appUrl("pages/analytics.html"), icon: RM_ICONS.barChart, label: "Аналитика" }
        ];

    const userName = user?.name || "Пользователь";
    const userRoleLabel = getRoleName(role);
    const initials = getInitials(userName);

    sidebar.innerHTML = `
        <div class="sidebar-header-row">
            <a href="${isTenant ? appUrl("pages/tenantDashboard.html") : appUrl("index.html")}" class="brand" data-rm-nav>
                <span class="brand-logo">
                    <svg viewBox="0 0 40 40" width="38" height="38" fill="none" aria-hidden="true">
                        <rect width="40" height="40" rx="11" fill="#141618"/>
                        <rect x="0.75" y="0.75" width="38.5" height="38.5" rx="10.25" stroke="#D4AF6A" stroke-opacity="0.38" stroke-width="1.5"/>
                        <path d="M10 31V11.5L19 8V31H10Z" fill="#D4AF6A"/>
                        <path d="M21.5 14L30.5 17.5V31H21.5V14Z" fill="#2EA87E"/>
                        <rect x="12.75" y="14" width="3.5" height="5.5" rx="0.75" fill="#141618"/>
                        <rect x="12.75" y="22" width="3.5" height="9" rx="0.75" fill="#141618"/>
                        <rect x="24.25" y="19" width="3.5" height="4" rx="0.75" fill="#141618"/>
                    </svg>
                </span>
                <span class="brand-text">Rental Manager</span>
            </a>
            <button type="button" class="sidebar-collapse-btn" id="rmSidebarCollapseBtn" title="Свернуть панель" aria-label="Свернуть панель">
                ${RM_ICONS.panelLeftClose}
            </button>
        </div>

        <div class="sidebar-section-label">Навигация</div>
        <nav class="sidebar-nav" aria-label="Основная навигация">
            ${navItems.map(item => {
                const active = item.key === currentKey;
                return `
                    <a href="${item.href}" class="nav-item nav-link${active ? " active" : ""}"${active ? ' aria-current="page"' : ""} data-rm-nav>
                        <span class="nav-icon">${item.icon}</span>
                        <span class="nav-label">${item.label}</span>
                        ${item.hasBadge ? '<span class="message-count" id="unreadMessagesCount" hidden>0</span>' : ""}
                    </a>
                `;
            }).join("")}
            <div class="rm-sidebar-ad">
                <a href="https://foodflow.lermak.duckdns.org" target="_blank" rel="noopener noreferrer" style="display:block;">
                    <img src="${appUrl("assets/foodflow-ad.jpg")}" alt="FoodFlow" loading="lazy">
                </a>
            </div>
        </nav>

        <div class="sidebar-bottom">
            <div class="sidebar-user-card">
                <span class="sidebar-user-avatar">${escapeHtml(initials)}</span>
                <span class="sidebar-user-meta">
                    <span class="sidebar-user-name">${escapeHtml(userName)}</span>
                    <span class="sidebar-user-role">${escapeHtml(userRoleLabel)}</span>
                </span>
            </div>
            <button type="button" class="logout-button" id="logoutButton">
                <span class="nav-icon">${RM_ICONS.logOut}</span>
                <span class="nav-label">Выйти</span>
            </button>
        </div>
    `;
}

function buildTopbar(mainContent) {
    if (document.querySelector(".rm-topbar")) return;

    const currentKey = getCurrentPageKey();
    const meta = RM_PAGE_META[currentKey] || { title: "Rental Manager", crumb: "Главная" };
    const user = getSavedUser();
    const userName = user?.name || "Пользователь";
    const initials = getInitials(userName);

    const wrap = document.createElement("div");
    wrap.className = "app-main-wrap";
    mainContent.parentNode.insertBefore(wrap, mainContent);

    const topbar = document.createElement("header");
    topbar.className = "rm-topbar";
    topbar.innerHTML = `
        <div class="rm-topbar-left">
            <button type="button" class="rm-mobile-menu-btn" id="rmMobileMenuBtn" aria-label="Открыть меню">
                ${RM_ICONS.menu}
            </button>
            <button type="button" class="rm-expand-sidebar-btn" id="rmExpandSidebarBtn" title="Развернуть панель" aria-label="Развернуть панель">
                ${RM_ICONS.panelLeftOpen}
            </button>
            <nav class="rm-breadcrumbs" aria-label="Навигационная цепочка">
                <a href="${user?.role === "TENANT" ? appUrl("pages/tenantDashboard.html") : appUrl("index.html")}" data-rm-nav>Rental Manager</a>
                <span class="rm-breadcrumb-sep">/</span>
                <span class="rm-breadcrumb-current">${escapeHtml(meta.crumb)}</span>
            </nav>
        </div>

        <div class="rm-topbar-right">
            <div class="rm-notif-wrap" id="rmNotifWrap" style="position:relative;">
                <button type="button" class="rm-topbar-btn" id="rmNotifBtn" title="Уведомления" aria-label="Уведомления" aria-expanded="false">
                    ${RM_ICONS.bell}
                    <span class="rm-notif-dot" id="rmNotifDot" hidden></span>
                </button>
                <div class="rm-notif-dropdown" id="rmNotifDropdown" hidden>
                    <div class="rm-notif-head">
                        <strong>Уведомления</strong>
                        <div style="display:flex;align-items:center;gap:8px;">
                            <button type="button" id="rmNotifMarkAll" style="background:none;border:none;color:var(--accent-gold,#c9a25e);font-size:11px;cursor:pointer;padding:0;">Прочитано</button>
                            <span id="rmNotifCount"></span>
                        </div>
                    </div>
                    <div id="rmNotifList" class="rm-notif-list">
                        <div class="rm-notif-empty">Загрузка...</div>
                    </div>
                </div>
            </div>

            <button type="button" class="rm-topbar-btn" id="rmThemeToggle" title="Сменить тему" aria-label="Сменить тему"></button>

            <div class="rm-topbar-user" title="${escapeHtml(userName)}">
                <span class="rm-topbar-avatar">${escapeHtml(initials)}</span>
                <span class="rm-topbar-username">${escapeHtml(userName)}</span>
            </div>
        </div>
    `;

    wrap.appendChild(topbar);
    wrap.appendChild(mainContent);

    const notifBtn = document.getElementById("rmNotifBtn");
    const notifDropdown = document.getElementById("rmNotifDropdown");
    const notifList = document.getElementById("rmNotifList");
    const notifDot = document.getElementById("rmNotifDot");
    const notifCount = document.getElementById("rmNotifCount");

    if (!document.getElementById("rmNotifStyles")) {
        const st = document.createElement("style");
        st.id = "rmNotifStyles";
        st.textContent = `
            .rm-notif-dropdown{position:absolute;right:0;top:calc(100% + 8px);width:320px;max-width:90vw;background:#141619;color:#f4f4f5;border:1px solid rgba(255,255,255,0.12);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,0.35);z-index:1000;overflow:hidden;opacity:0;transform:translateY(-6px);transition:opacity .18s ease,transform .18s ease;}
            .rm-notif-dropdown.is-open{opacity:1;transform:translateY(0);}
            @media (prefers-reduced-motion:reduce){.rm-notif-dropdown{transition:none;transform:none;}}
            .rm-notif-head{padding:12px 14px;border-bottom:1px solid rgba(255,255,255,0.08);display:flex;align-items:center;justify-content:space-between;font-size:13px;}
            .rm-notif-head span{font-size:11px;color:#a1a1aa;}
            .rm-notif-list{max-height:300px;overflow-y:auto;padding:6px;}
            .rm-notif-empty{padding:16px;text-align:center;font-size:12px;color:#a1a1aa;}
            .rm-notif-item{display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:8px;text-decoration:none;color:inherit;transition:background 0.15s;}
            .rm-notif-item:hover{background:rgba(255,255,255,0.06);}
            .rm-notif-item.is-read{opacity:0.65;}
            .rm-notif-badge{width:7px;height:7px;border-radius:50%;background:#c9a25e;margin-top:5px;flex-shrink:0;}
            .rm-notif-item.is-read .rm-notif-badge{background:transparent;}
            .rm-notif-item-body{min-width:0;flex:1;}
            .rm-notif-item-title{font-size:13px;font-weight:600;color:#f4f4f5;margin-bottom:2px;}
            .rm-notif-item-desc{font-size:12px;color:#a1a1aa;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
            html[data-theme="light"] .rm-notif-dropdown{background:#ffffff;color:#111827;border-color:rgba(0,0,0,0.1);box-shadow:0 12px 32px rgba(0,0,0,0.12);}
            html[data-theme="light"] .rm-notif-head{border-bottom-color:rgba(0,0,0,0.08);}
            html[data-theme="light"] .rm-notif-head span,html[data-theme="light"] .rm-notif-empty,html[data-theme="light"] .rm-notif-item-desc{color:#6b7280;}
            html[data-theme="light"] .rm-notif-item-title{color:#111827;}
            html[data-theme="light"] .rm-notif-item:hover{background:rgba(0,0,0,0.04);}
            .rm-sidebar-ad{margin:auto 12px 12px;border-radius:14px;overflow:hidden;box-shadow:0 4px 14px rgba(0,0,0,0.18);flex-shrink:0;}
            .rm-sidebar-ad img{display:block;width:100%;height:auto;object-fit:cover;}
            body.sidebar-collapsed .rm-sidebar-ad,.sidebar.collapsed .rm-sidebar-ad{display:none;}
        `;
        document.head.appendChild(st);
    }

    async function loadNotifications() {
        if (!notifList) return;
        let items = [];
        let unreadCount = 0;
        try {
            const data = await apiRequest("/api/notifications").catch(() => null);
            if (data && Array.isArray(data.notifications)) {
                items = data.notifications.map(n => ({
                    id: n.id,
                    title: n.title,
                    desc: n.body || "",
                    href: n.link ? appUrl(n.link.replace(/^\//, "")) : "#",
                    isRead: Boolean(n.isRead)
                }));
                unreadCount = Number(data.unreadCount || 0);
            }
        } catch {
        }

        if (notifDot) notifDot.hidden = unreadCount === 0;
        if (notifCount) notifCount.textContent = unreadCount ? `${unreadCount}` : "0";

        if (!items.length) {
            notifList.innerHTML = `<div class="rm-notif-empty">Новых уведомлений нет</div>`;
            return;
        }

        notifList.innerHTML = items.map(item => `
            <a href="${item.href}" class="rm-notif-item${item.isRead ? " is-read" : ""}" data-notif-id="${item.id}">
                <span class="rm-notif-badge"></span>
                <div class="rm-notif-item-body">
                    <div class="rm-notif-item-title">${escapeHtml(item.title)}</div>
                    <div class="rm-notif-item-desc">${escapeHtml(item.desc)}</div>
                </div>
                <button type="button" class="rm-notif-del-btn" data-del-id="${item.id}" title="Удалить уведомление" style="background:none;border:none;color:inherit;opacity:0.55;cursor:pointer;font-size:15px;line-height:1;padding:2px 4px;flex-shrink:0;">×</button>
            </a>
        `).join("");

        notifList.querySelectorAll(".rm-notif-del-btn").forEach(btn => {
            btn.addEventListener("click", async (e) => {
                e.preventDefault();
                e.stopPropagation();
                const nid = Number(btn.getAttribute("data-del-id"));
                btn.closest(".rm-notif-item")?.remove();
                const remaining = notifList.querySelectorAll(".rm-notif-item").length;
                if (notifDot) notifDot.hidden = remaining === 0;
                if (notifCount) notifCount.textContent = remaining ? `${remaining}` : "0";
                if (remaining === 0) {
                    notifList.innerHTML = `<div class="rm-notif-empty">Новых уведомлений нет</div>`;
                }
                if (nid) {
                    await apiRequest("/api/notifications/read", {
                        method: "POST",
                        body: JSON.stringify({ notificationId: nid })
                    }).catch(() => {});
                }
            });
        });

        notifList.querySelectorAll(".rm-notif-item").forEach(el => {
            el.addEventListener("click", async (e) => {
                e.preventDefault();
                const nid = Number(el.getAttribute("data-notif-id"));
                const href = el.getAttribute("href");
                el.remove();
                const remaining = notifList.querySelectorAll(".rm-notif-item").length;
                if (notifDot) notifDot.hidden = remaining === 0;
                if (notifCount) notifCount.textContent = remaining ? `${remaining}` : "0";
                if (remaining === 0) {
                    notifList.innerHTML = `<div class="rm-notif-empty">Новых уведомлений нет</div>`;
                }
                if (nid) {
                    await apiRequest("/api/notifications/read", {
                        method: "POST",
                        body: JSON.stringify({ notificationId: nid })
                    }).catch(() => {});
                }
                if (href && href !== "#") {
                    window.location.href = href;
                }
            });
        });

        const markAllBtn = document.getElementById("rmNotifMarkAll");
        if (markAllBtn) {
            markAllBtn.onclick = async (e) => {
                e.stopPropagation();
                await apiRequest("/api/notifications/read", {
                    method: "POST",
                    body: JSON.stringify({})
                }).catch(() => {});
                loadNotifications();
            };
        }
    }

    function closeNotifDropdown() {
        if (!notifDropdown || notifDropdown.hidden) return;
        notifDropdown.classList.remove("is-open");
        notifBtn?.setAttribute("aria-expanded", "false");
        setTimeout(() => {
            if (!notifDropdown.classList.contains("is-open")) notifDropdown.hidden = true;
        }, 180);
    }

    if (notifBtn && notifDropdown) {
        loadNotifications();
        setInterval(loadNotifications, 15000);
        notifBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (notifDropdown.hidden) {
                notifDropdown.hidden = false;
                requestAnimationFrame(() => notifDropdown.classList.add("is-open"));
                notifBtn.setAttribute("aria-expanded", "true");
                loadNotifications();
            } else {
                closeNotifDropdown();
            }
        });
        document.addEventListener("click", (e) => {
            if (!notifDropdown.hidden && !e.target.closest("#rmNotifWrap")) {
                closeNotifDropdown();
            }
        });
        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape") closeNotifDropdown();
        });
    }

    const backdrop = document.createElement("div");
    backdrop.className = "rm-sidebar-backdrop";
    backdrop.id = "rmSidebarBackdrop";
    document.body.appendChild(backdrop);

    updateThemeToggleIcon();
}

function setSidebarCollapsed(collapsed) {
    document.documentElement.classList.toggle("sidebar-collapsed", collapsed);
    document.body.classList.toggle("sidebar-collapsed", collapsed);
    localStorage.setItem("rm_sidebar_collapsed", collapsed ? "1" : "0");
}

function setupShellInteractions() {
    if (!document.getElementById("rmMobileCssLink")) {
        const link = document.createElement("link");
        link.id = "rmMobileCssLink";
        link.rel = "stylesheet";
        link.href = appUrl("css/mobile.css");
        document.head.appendChild(link);
    }
    if (localStorage.getItem("rm_sidebar_collapsed") === "1") {
        document.documentElement.classList.add("sidebar-collapsed");
        document.body.classList.add("sidebar-collapsed");
    }

    document.getElementById("rmSidebarCollapseBtn")?.addEventListener("click", () => {
        setSidebarCollapsed(true);
    });

    document.getElementById("rmExpandSidebarBtn")?.addEventListener("click", () => {
        setSidebarCollapsed(false);
    });

    const closeMobileSidebar = () => document.body.classList.remove("sidebar-mobile-open");

    document.getElementById("rmMobileMenuBtn")?.addEventListener("click", () => {
        document.body.classList.toggle("sidebar-mobile-open");
    });

    document.getElementById("rmSidebarBackdrop")?.addEventListener("click", closeMobileSidebar);

    document.getElementById("rmThemeToggle")?.addEventListener("click", toggleTheme);

    document.getElementById("logoutButton")?.addEventListener("click", (event) => {
        event.preventDefault();
        logout();
    });

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.addEventListener("click", (event) => {
        const link = event.target.closest("a[data-rm-nav]");
        if (!link) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target === "_blank") return;

        const href = link.getAttribute("href");
        if (!href || href.startsWith("#") || href.startsWith("javascript:")) return;

        closeMobileSidebar();

        if (reducedMotion || ("onpagereveal" in window)) {
            return;
        }

        event.preventDefault();
        document.body.classList.add("rm-page-leaving");
        setTimeout(() => {
            window.location.href = link.href;
        }, 160);
    });
}

document.addEventListener("DOMContentLoaded", () => {
    const sidebar = document.querySelector(".sidebar");
    const mainContent = document.querySelector(".main-content");

    if (sidebar && mainContent) {
        buildUnifiedSidebar(sidebar);
        buildTopbar(mainContent);
        setupShellInteractions();
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                document.documentElement.classList.remove("rm-preload");
            });
        });
    } else {
        document.documentElement.classList.remove("rm-preload");
        const logoutButton = document.getElementById("logoutButton");
        if (logoutButton) {
            logoutButton.addEventListener("click", (event) => {
                event.preventDefault();
                logout();
            });
        }
    }
});

window.hydrateAuthenticatedImages = async function hydrateAuthenticatedImages(root = document) {
    const token = typeof getToken === "function" ? getToken() : localStorage.getItem("token");
    if (!token) return;
    const imgs = root.querySelectorAll("img[data-auth-src]:not([data-auth-loaded])");
    await Promise.all(Array.from(imgs).map(async (img) => {
        img.setAttribute("data-auth-loaded", "1");
        const url = img.getAttribute("data-auth-src");
        if (!url) return;
        try {
            const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
            if (!res.ok) return;
            const blob = await res.blob();
            const objUrl = URL.createObjectURL(blob);
            img.src = objUrl;
        } catch {
        }
    }));
};

window.openRmLightbox = function openRmLightbox(src, gallery = null, startIndex = 0) {
    if (!src) return;
    let overlay = document.getElementById("rmLightbox");
    if (!overlay) {
        overlay = document.createElement("div");
        overlay.id = "rmLightbox";
        overlay.style.cssText = "position:fixed;inset:0;z-index:2500;background:rgba(0,0,0,0.88);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:20px;opacity:0;transition:opacity .18s ease;";
        overlay.innerHTML = `
            <button type="button" id="rmLightboxClose" aria-label="Закрыть" style="position:fixed;top:20px;right:20px;width:40px;height:40px;border-radius:10px;border:1px solid rgba(255,255,255,0.2);background:rgba(20,22,25,0.85);color:#fff;font-size:20px;cursor:pointer;display:flex;align-items:center;justify-content:center;">×</button>
            <button type="button" id="rmLightboxPrev" aria-label="Предыдущее" style="position:fixed;left:20px;top:50%;transform:translateY(-50%);width:42px;height:42px;border-radius:10px;border:1px solid rgba(255,255,255,0.2);background:rgba(20,22,25,0.85);color:#fff;font-size:22px;cursor:pointer;display:none;align-items:center;justify-content:center;">‹</button>
            <img id="rmLightboxImg" src="" alt="Просмотр фото" style="max-width:90vw;max-height:86vh;object-fit:contain;border-radius:12px;box-shadow:0 20px 60px rgba(0,0,0,0.5);">
            <button type="button" id="rmLightboxNext" aria-label="Следующее" style="position:fixed;right:20px;top:50%;transform:translateY(-50%);width:42px;height:42px;border-radius:10px;border:1px solid rgba(255,255,255,0.2);background:rgba(20,22,25,0.85);color:#fff;font-size:22px;cursor:pointer;display:none;align-items:center;justify-content:center;">›</button>
        `;
        document.body.appendChild(overlay);
        const close = () => {
            overlay.style.opacity = "0";
            setTimeout(() => { overlay.style.display = "none"; }, 180);
        };
        overlay.addEventListener("click", (e) => {
            if (e.target === overlay || e.target.id === "rmLightboxClose") close();
        });
        document.addEventListener("keydown", (e) => {
            if (overlay.style.display === "none") return;
            if (e.key === "Escape") close();
            if (e.key === "ArrowLeft") document.getElementById("rmLightboxPrev")?.click();
            if (e.key === "ArrowRight") document.getElementById("rmLightboxNext")?.click();
        });
    }

    const list = Array.isArray(gallery) && gallery.length > 0 ? gallery : [src];
    let idx = Math.max(0, Math.min(startIndex, list.length - 1));
    const img = document.getElementById("rmLightboxImg");
    const prev = document.getElementById("rmLightboxPrev");
    const next = document.getElementById("rmLightboxNext");

    const showAt = (i) => {
        idx = (i + list.length) % list.length;
        if (img) img.src = list[idx];
    };
    showAt(idx);

    if (prev && next) {
        const multi = list.length > 1;
        prev.style.display = multi ? "flex" : "none";
        next.style.display = multi ? "flex" : "none";
        prev.onclick = (e) => { e.stopPropagation(); showAt(idx - 1); };
        next.onclick = (e) => { e.stopPropagation(); showAt(idx + 1); };
    }

    overlay.style.display = "flex";
    requestAnimationFrame(() => { overlay.style.opacity = "1"; });
};
