const loginForm = document.getElementById("loginForm");
const loginButton = document.getElementById("loginButton");
const loginMessage = document.getElementById("authMessage");

loginForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (loginButton.disabled) return;
    const email = loginForm.elements.email.value.trim();
    const password = loginForm.elements.password.value;
    loginMessage.className = "auth-message";
    loginButton.disabled = true;
    loginButton.textContent = "Вход…";
    try {
        const response = await fetch("/api/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, password })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || "Не удалось войти.");
        if (!data.token || !data.user) throw new Error("Сервер не подтвердил вход.");

        localStorage.setItem("token", data.token);
        localStorage.setItem("user", JSON.stringify(data.user));
        const home = accountHome(data.user);
        const next = new URLSearchParams(location.search).get("next");
        const companyPage = /^\/company(?:\/properties\/\d+)?\/?$/i.test(next ?? "");
        const portfolioPage = /^\/pages\/(properties|tenants|contracts|payments|requests|analytics)\.html$/i.test(next ?? "");
        const canContinue = (home === "/admin" && /^\/admin\/?$/i.test(next ?? ""))
            || (data.user.role === "TENANT" && next === "/tenant/rentals")
            || (["OWNER", "MANAGER"].includes(data.user.role) && (next === "/rentals/manage" || portfolioPage))
            || (home === "/company" && companyPage);
        location.assign(canContinue ? next : home);
    } catch (error) {
        loginMessage.textContent = error.message;
        loginMessage.className = "auth-message error";
        loginButton.disabled = false;
        loginButton.textContent = "Войти";
    }
});
