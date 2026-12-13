document.addEventListener("DOMContentLoaded", () => {
    initializeTenantProfile();
});

async function initializeTenantProfile() {
    const auth = typeof initTenantShell === "function" ? initTenantShell("profile") : null;
    const token = auth?.token || localStorage.getItem("token");
    if (!token) return;

    const form = document.getElementById("profileForm");
    const nameInput = document.getElementById("profileName");
    const emailInput = document.getElementById("profileEmail");
    const phoneInput = document.getElementById("profilePhone");
    const saveBtn = document.getElementById("saveProfileBtn");
    const logoutBtn = document.getElementById("profileLogoutBtn");

    logoutBtn?.addEventListener("click", (e) => {
        e.preventDefault();
        logout();
    });

    try {
        const res = await fetch("/api/tenant/profile", {
            headers: { Authorization: `Bearer ${token}` }
        });
        if (res.status === 401) {
            logout();
            return;
        }
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || "Не удалось загрузить профиль");

        const p = data.profile || {};
        nameInput.value = p.name || "";
        emailInput.value = p.email || "";
        phoneInput.value = p.phone || "";
    } catch (error) {
        showProfileMessage(error.message || "Ошибка загрузки профиля", true);
    }

    form?.addEventListener("submit", async (e) => {
        e.preventDefault();
        saveBtn.disabled = true;
        saveBtn.textContent = "Сохранение...";
        try {
            const res = await fetch("/api/tenant/profile", {
                method: "PATCH",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({
                    name: nameInput.value.trim(),
                    email: emailInput.value.trim(),
                    phone: phoneInput.value.trim()
                })
            });
            if (res.status === 401) {
                logout();
                return;
            }
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || "Не удалось сохранить профиль");

            const saved = getSavedUser() || {};
            const updatedUser = {
                ...saved,
                name: data.profile?.name || nameInput.value.trim(),
                email: data.profile?.email || emailInput.value.trim()
            };
            localStorage.setItem("user", JSON.stringify(updatedUser));
            const uName = document.getElementById("userName");
            const uInit = document.getElementById("userInitials");
            if (uName) uName.textContent = updatedUser.name;
            if (uInit) uInit.textContent = getInitials(updatedUser.name);

            showProfileMessage("Контактные данные успешно обновлены.", false);
        } catch (error) {
            showProfileMessage(error.message || "Не удалось обновить профиль", true);
        } finally {
            saveBtn.disabled = false;
            saveBtn.textContent = "Сохранить изменения";
        }
    });

    const changePasswordForm = document.getElementById("changePasswordForm");
    if (changePasswordForm) {
        changePasswordForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            const currentPassword = document.getElementById("currentPassword")?.value || "";
            const newPassword = document.getElementById("newPassword")?.value || "";
            const confirmPassword = document.getElementById("confirmPassword")?.value || "";
            const btn = document.getElementById("changePasswordBtn");

            if (newPassword !== confirmPassword) {
                showProfileMessage("Новые пароли не совпадают", true);
                return;
            }
            if (newPassword.length < 6) {
                showProfileMessage("Новый пароль должен содержать минимум 6 символов", true);
                return;
            }

            btn.disabled = true;
            btn.textContent = "Сохранение...";
            try {
                const res = await fetch(`${API_URL}/api/tenant/change-password`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${getToken()}`
                    },
                    body: JSON.stringify({ currentPassword, newPassword })
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.message || "Не удалось изменить пароль");
                changePasswordForm.reset();
                showProfileMessage("Пароль успешно изменён.", false);
            } catch (error) {
                showProfileMessage(error.message || "Не удалось изменить пароль", true);
            } finally {
                btn.disabled = false;
                btn.textContent = "Изменить пароль";
            }
        });
    }
}

function showProfileMessage(message, isError = false) {
    const el = document.getElementById("tenantMessage");
    if (!el) return;
    el.textContent = message;
    el.classList.toggle("error", isError);
    el.hidden = false;
}
