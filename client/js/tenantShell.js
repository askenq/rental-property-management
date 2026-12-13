function initTenantShell() {
    const token = localStorage.getItem("token");
    if (!token) {
        window.location.replace("/pages/login.html");
        return null;
    }

    let user = null;
    try {
        user = JSON.parse(localStorage.getItem("user") || "null");
    } catch {
        user = null;
    }

    if (!user || user.role !== "TENANT") {
        window.location.replace("/index.html");
        return null;
    }

    return { token, user };
}

function tenantFormatDateTime(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });
}
