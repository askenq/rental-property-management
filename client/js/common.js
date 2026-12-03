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
    moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>'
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
    "analytics.html": { title: "Аналитика", crumb: "Аналитика" }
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

    const navItems = [
        { key: "index.html", href: appUrl("index.html"), icon: RM_ICONS.home, label: isTenant ? "Мой кабинет" : "Главная" },
        { key: "properties.html", href: appUrl("pages/properties.html"), icon: RM_ICONS.building, label: isTenant ? "Мой объект" : "Объекты" },
        ...(!isTenant ? [{ key: "tenants.html", href: appUrl("pages/tenants.html"), icon: RM_ICONS.users, label: "Арендаторы" }] : []),
        { key: "contracts.html", href: appUrl("pages/contracts.html"), icon: RM_ICONS.fileText, label: isTenant ? "Мой договор" : "Договоры" },
        { key: "payments.html", href: appUrl("pages/payments.html"), icon: RM_ICONS.creditCard, label: isTenant ? "Мои платежи" : "Платежи" },
        { key: "requests.html", href: appUrl("pages/requests.html"), icon: RM_ICONS.wrench, label: isTenant ? "Мои заявки" : "Заявки" },
        { key: "messages.html", href: appUrl("pages/messages.html"), icon: RM_ICONS.messageSquare, label: "Сообщения", hasBadge: true },
        ...(!isTenant ? [{ key: "analytics.html", href: appUrl("pages/analytics.html"), icon: RM_ICONS.barChart, label: "Аналитика" }] : [])
    ];

    const userName = user?.name || "Пользователь";
    const userRoleLabel = getRoleName(role);
    const initials = getInitials(userName);

    sidebar.innerHTML = `
        <div class="sidebar-header-row">
            <a href="${appUrl("index.html")}" class="brand" data-rm-nav>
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
                <a href="${appUrl("index.html")}" data-rm-nav>Rental Manager</a>
                <span class="rm-breadcrumb-sep">/</span>
                <span class="rm-breadcrumb-current">${escapeHtml(meta.crumb)}</span>
            </nav>
        </div>

        <div class="rm-topbar-right">
            <a href="${appUrl("pages/requests.html")}" class="rm-topbar-btn" title="Заявки и уведомления" aria-label="Уведомления" data-rm-nav>
                ${RM_ICONS.bell}
                <span class="rm-notif-dot"></span>
            </a>

            <button type="button" class="rm-topbar-btn" id="rmThemeToggle" title="Сменить тему" aria-label="Сменить тему"></button>

            <div class="rm-topbar-user" title="${escapeHtml(userName)}">
                <span class="rm-topbar-avatar">${escapeHtml(initials)}</span>
                <span class="rm-topbar-username">${escapeHtml(userName)}</span>
            </div>
        </div>
    `;

    wrap.appendChild(topbar);
    wrap.appendChild(mainContent);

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
