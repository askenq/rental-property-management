async function setupLeaseAccess(isTenant) {
    const form = document.getElementById(isTenant ? "redeemAccess" : "manageAccess");
    form.hidden = false;
    const selector = document.getElementById("leaseContract");
    const output = document.getElementById("leaseCode");
    async function loadContracts() {
        const { contracts } = await apiRequest("/api/locks/lease/contracts");
        const previous = selector.value;
        selector.replaceChildren(new Option("Выберите договор", ""), ...contracts.map(contract => {
            const grant = contract.lockLeaseGrant;
            const state = grant?.userId ? "доступ привязан" : grant?.inviteExpiresAt && new Date(grant.inviteExpiresAt) > new Date() ? "код выдан" : "доступ не выдан";
            return new Option(`№ ${contract.number} · ${contract.property.name} · ${contract.tenant.fullName} · ${state}`, contract.id);
        }));
        if ([...selector.options].some(option => option.value === previous)) selector.value = previous;
    }
    form.addEventListener("submit", async event => {
        event.preventDefault();
        const controls = [...form.querySelectorAll("button")];
        controls.forEach(button => button.disabled = true);
        try {
            if (isTenant) {
                const code = document.getElementById("inviteCode").value.trim();
                await apiRequest("/api/locks/lease/redeem", { method: "POST", body: JSON.stringify({ code }) });
                form.reset();
                notice("Договор привязан. Дверь появится в списке на время аренды.");
                await refreshDevices();
            } else {
                const action = event.submitter?.value || "issue";
                if (!window.confirm(action === "issue" ? "Выдать новый код? Он заменит прежний доступ к этому договору." : "Отозвать доступ арендатора по этому договору?")) return;
                const response = await apiRequest(`/api/locks/lease/contracts/${selector.value}/access`, { method: "POST", body: JSON.stringify({ action }) });
                output.hidden = action !== "issue";
                output.textContent = response?.code ? `Одноразовый код: ${response.code}\nДействует до ${dateLabel(response.expiresAt)}. Передайте его лично арендатору.` : "";
                notice(action === "issue" ? "Код создан" : "Доступ отозван");
                await loadContracts();
            }
        } catch (error) {
            notice(error.message, true);
        } finally {
            controls.forEach(button => button.disabled = false);
        }
    });
    if (!isTenant) {
        try { await loadContracts(); } catch (error) { notice(error.message, true); }
    }
}
