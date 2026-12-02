(() => {
    const dialog = document.getElementById("propertyManagerDialog");
    const form = document.getElementById("propertyManagerForm");
    const email = document.getElementById("propertyManagerEmail");
    const current = document.getElementById("currentPropertyManager");
    const errorBox = document.getElementById("propertyManagerError");
    const assign = document.getElementById("assignPropertyManager");
    const clear = document.getElementById("clearPropertyManager");
    const close = document.getElementById("closePropertyManager");
    let activeProperty;

    function render(manager) {
        current.textContent = manager ? `Назначен: ${manager.name} (${manager.email})${manager.blockedAt ? " · аккаунт заблокирован" : ""}`
            : "Управляющий не назначен.";
        email.value = manager?.email ?? "";
        clear.hidden = !manager;
        assign.disabled = false;
    }

    async function save(address) {
        assign.disabled = clear.disabled = close.disabled = email.disabled = true;
        errorBox.textContent = "";
        try {
            const { manager } = await apiRequest(activeProperty.url, { method: "PUT", body: JSON.stringify({ email: address }) });
            render(manager);
        } catch (error) {
            errorBox.textContent = error.message;
        } finally {
            assign.disabled = clear.disabled = close.disabled = email.disabled = false;
        }
    }

    document.getElementById("propertiesGrid").addEventListener("click", async event => {
        const button = event.target.closest("[data-property-manager]");
        if (!button) return;
        const selection = { url: `/api/properties/${button.dataset.propertyManager}/manager` };
        activeProperty = selection;
        current.textContent = "Загрузка назначения…";
        errorBox.textContent = "";
        email.value = "";
        clear.hidden = true;
        assign.disabled = true;
        dialog.showModal();
        try {
            const { manager } = await apiRequest(selection.url);
            if (activeProperty === selection && dialog.open) render(manager);
        } catch (error) {
            if (activeProperty !== selection || !dialog.open) return;
            current.textContent = "";
            errorBox.textContent = error.message;
        }
    });

    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", event => {
        if (close.disabled) event.preventDefault();
    });
    form.addEventListener("submit", event => {
        event.preventDefault();
        if (!assign.disabled) void save(email.value.trim());
    });
    clear.addEventListener("click", () => {
        if (window.confirm("Отозвать доступ управляющего к объекту?")) void save(null);
    });
})();
