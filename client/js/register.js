const registerForm = document.getElementById("registerForm");
const registerButton = document.getElementById("registerButton");
const registerError = document.getElementById("errorMessage");

registerForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (registerButton.disabled) return;
    const { name, email, password, role } = registerForm.elements;
    registerError.style.display = "none";
    registerButton.disabled = true;
    registerButton.textContent = "Регистрация…";
    try {
        const response = await fetch("/api/auth/register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: name.value.trim(), email: email.value.trim(), password: password.value, role: role.value })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || "Не удалось зарегистрировать пользователя.");
        if (!data.token || !data.user) throw new Error("Сервер не подтвердил регистрацию.");
        localStorage.setItem("token", data.token);
        localStorage.setItem("user", JSON.stringify(data.user));
        location.assign(accountHome(data.user));
    } catch (error) {
        registerError.textContent = error.message;
        registerError.style.display = "block";
        registerButton.disabled = false;
        registerButton.textContent = "Зарегистрироваться";
    }
});
