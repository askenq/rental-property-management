const API_URL = window.location.origin;

function getToken() {
    return localStorage.getItem("token");
}


function getSavedUser() {
    try {
        return JSON.parse(
            localStorage.getItem("user")
        );
    } catch (error) {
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
    window.location.replace("/pages/login.html");
}

function formatMoney(value) {

    return new Intl.NumberFormat(
        "ru-RU"
    ).format(
        Number(value) || 0
    ) + " ₽";

}


function escapeHtml(value) {

    const div =
        document.createElement("div");

    div.textContent =
        value ?? "";

    return div.innerHTML;

}


function getRoleName(role) {

    const roles = {

        ADMIN: "Администратор",
        OWNER: "Владелец",

        MANAGER: "Управляющий",

        TENANT: "Арендатор"

    };

    return roles[role] || role;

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

    if (!name) {
        return "?";
    }


    const parts =
        name
            .trim()
            .split(/\s+/);


    if (parts.length === 1) {

        return parts[0]
            .substring(0, 2)
            .toUpperCase();

    }


    return (
        parts[0][0] +
        parts[1][0]
    ).toUpperCase();

}

async function apiRequest(
    url,
    options = {}
) {

    const token =
        getToken();


    if (!token) {

        logout();

        throw Object.assign(new Error("Требуется авторизация"), { status: 401 });

    }


    const response =
        await fetch(
            `${API_URL}${url}`,
            {
                ...options,

                headers: {

                    "Content-Type":
                        "application/json",

                    ...(options.headers || {}),

                    Authorization:
                        `Bearer ${token}`

                }

            }
        );


    let data = null;


    try {

        data =
            await response.json();

    } catch (error) {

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

    return await apiRequest(
        "/api/auth/me"
    );

}

async function getProperties() {

    return await apiRequest(
        "/api/properties"
    );

}


async function createProperty(
    property
) {

    return await apiRequest(
        "/api/properties",
        {
            method: "POST",

            body:
                JSON.stringify(
                    property
                )
        }
    );

}


async function updateProperty(
    id,
    property
) {

    return await apiRequest(
        `/api/properties/${id}`,
        {
            method: "PUT",

            body:
                JSON.stringify(
                    property
                )
        }
    );

}


async function deleteProperty(
    id
) {

    return await apiRequest(
        `/api/properties/${id}`,
        {
            method: "DELETE"
        }
    );

}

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

document.addEventListener("DOMContentLoaded", () => {
    const sidebar = document.querySelector(".sidebar");
    const user = getSavedUser();
    const company = user?.role === "MANAGER" && user.company;
    if (!sidebar) return;

    const nav = sidebar.querySelector(".sidebar-nav");
    if (!nav) return;
    if (company || user?.role === "ADMIN") {
        const home = accountHome(user);
        sidebar.querySelectorAll('a[href$="index.html"]').forEach(link => {
            link.href = home;
            if (nav.contains(link)) link.lastElementChild.textContent = company ? "Кабинет компании" : "Кабинет администратора";
        });
        if (company) sidebar.querySelector('a[href$="messages.html"]')?.remove();
    }

});

document.addEventListener(
    "DOMContentLoaded",
    () => {

        const logoutButton =
            document.getElementById(
                "logoutButton"
            );


        if (logoutButton) {

            logoutButton.addEventListener(
                "click",
                event => {

                    event.preventDefault();

                    logout();

                }
            );

        }

    }
);

document.addEventListener("DOMContentLoaded", () => {
    const path = window.location.pathname.replace(/\/+$/, "") || "/";
    const currentPage = path === "/" ? "/index.html"
        : /^\/company\/properties\//i.test(path) ? "/pages/properties.html" : path;
    document.querySelectorAll(".sidebar nav a[href], .sidebar-bottom a[href]").forEach(link => {
        const href = link.getAttribute("href");
        if (!href || href.startsWith("#") || href.startsWith("javascript:")) return;
        const linkPath = new URL(link.href).pathname.replace(/\/+$/, "") || "/index.html";
        const active = linkPath === currentPage;
        link.classList.toggle("active", active);
        if (active) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
    });
});
