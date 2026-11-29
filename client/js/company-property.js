(() => {
    const element = id => document.getElementById(id);
    const propertyId = Number(location.pathname.replace(/\/$/, "").split("/").at(-1));
    const unlockDialog = element("unlockDialog");
    const textByStatus = {
        PENDING: "В очереди",
        SENT: "Доставлена. Ожидается ответ ESP32.",
        APPLIED: "ESP32 подтвердила выполнение команды.",
        FAILED: "Ошибка выполнения команды.",
        EXPIRED: "Нет подтверждения выполнения."
    };
    const failures = {
        unavailable: "Устройство недоступно.",
        access_revoked: "Доступ к объекту отозван.",
        busy: "Устройство занято."
    };
    const state = { device: null, fetching: null, sending: false, tracked: null, refreshFailed: false };
    const isPending = command => ["PENDING", "SENT"].includes(command?.status);
    const resultText = command => failures[command.failureReason] || textByStatus[command.status] || "Неизвестно";

    function notice(id, text, kind = "") {
        const node = element(id);
        if (node.textContent !== text) node.textContent = text;
        node.dataset.kind = kind;
    }

    function updateButtons() {
        const { device, sending, tracked, refreshFailed } = state;
        const disabled = sending || Boolean(tracked) || refreshFailed || !device?.online || !device?.hardwareReady || device.commands.some(isPending);
        element("doorOpen").disabled = disabled || Boolean(device?.unlocked);
        element("doorClose").disabled = disabled;
    }

    function renderDevice() {
        const { device, refreshFailed } = state;
        const availability = !device ? ["Устройство не подключено.", "warning"]
            : !device.online ? ["Устройство недоступно. Нет связи с ESP32.", "warning"]
            : !device.hardwareReady ? ["Устройство в сети. Управление отключено в прошивке.", "warning"]
            : ["Устройство в сети.", "success"];
        if (!refreshFailed) notice("doorStatus", ...availability);
        element("doorFacts").hidden = !device;
        element("doorActions").hidden = !device;
        element("doorHistory").hidden = !device;
        if (device) {
            element("doorName").textContent = device.name;
            element("doorPosition").textContent = refreshFailed || device.doorClosed === null
                ? "Неизвестно"
                : device.doorClosed ? "Закрыта" : "Открыта";
            element("doorHistoryTable").hidden = device.commands.length === 0;
            element("doorHistoryEmpty").hidden = device.commands.length > 0;
            element("doorHistoryRows").innerHTML = device.commands.map(command => `
                <tr>
                    <td data-label="Время"><time datetime="${new Date(command.createdAt).toISOString()}">${new Date(command.createdAt).toLocaleString("ru-RU")}</time></td>
                    <td data-label="Пользователь">${escapeHtml(command.requestedBy?.name ?? "—")}</td>
                    <td data-label="Команда">${command.action === "UNLOCK" ? "Открыть" : "Закрыть"}</td>
                    <td data-label="Результат">${resultText(command)}</td>
                </tr>`).join("");
        }
        if (state.tracked) {
            const command = device?.commands.find(item => item.id === state.tracked.id);
            if (!refreshFailed && command && !isPending(command)) {
                const kind = command.status === "APPLIED" ? "success" : command.status === "EXPIRED" ? "warning" : "error";
                notice("commandStatus", resultText(command), kind);
                state.tracked = null;
            } else if (Date.now() >= state.tracked.deadline) {
                notice("commandStatus", textByStatus.EXPIRED, "warning");
                state.tracked = null;
            } else if (!refreshFailed && command) {
                notice("commandStatus", resultText(command));
            }
        }
        updateButtons();
    }

    function refreshDevice() {
        if (state.fetching) return state.fetching;
        state.fetching = (async () => {
            try {
                const { device } = await apiRequest(`/api/locks/property/${propertyId}`, { signal: AbortSignal.timeout(5000) });
                state.device = device;
                state.refreshFailed = false;
            } catch (error) {
                state.refreshFailed = true;
                notice("doorStatus", `Не удалось получить состояние. ${error.message}`, "error");
            } finally {
                state.fetching = null;
                renderDevice();
            }
        })();
        return state.fetching;
    }

    async function send(action) {
        updateButtons();
        const button = element(action === "UNLOCK" ? "doorOpen" : "doorClose");
        if (button.disabled) return;
        state.sending = true;
        updateButtons();
        notice("commandStatus", "Отправляем команду…");
        try {
            const { command } = await apiRequest(`/api/locks/${state.device.id}/commands`, {
                method: "POST",
                body: JSON.stringify({ action, confirmed: action === "UNLOCK" }),
                signal: AbortSignal.timeout(7000)
            });
            state.tracked = { id: command.id, deadline: Date.now() + 17000 };
            notice("commandStatus", textByStatus.PENDING);
        } catch (error) {
            if (error.outcome === "unavailable") {
                notice("commandStatus", "Устройство недоступно. Команда не отправлена.", "warning");
            } else if (error.name === "TimeoutError" || error instanceof TypeError) {
                notice("commandStatus", "Нет подтверждения отправки. Проверьте журнал команд.", "warning");
            } else {
                notice("commandStatus", error.message, "error");
            }
        } finally {
            if (state.fetching) await state.fetching;
            await refreshDevice();
            state.sending = false;
            updateButtons();
        }
    }

    async function loadProperty() {
        element("reloadProperty").hidden = true;
        notice("propertyStatus", "Загрузка объекта…");
        try {
            const property = await apiRequest(`/api/properties/${propertyId}`);
            const typeLabels = { APARTMENT: "Квартира", HOUSE: "Дом", COMMERCIAL: "Коммерческая недвижимость" };
            element("propertyTitle").textContent = property.name;
            element("propertyAddress").textContent = property.address;
            element("propertyType").textContent = typeLabels[property.type] || "—";
            element("occupancy").textContent = propertyStatusLabel(property.status);
            element("propertyArea").textContent = `${Number(property.area).toLocaleString("ru-RU")} м²`;
            element("propertyRent").textContent = formatMoney(property.rent);
            element("unlockProperty").textContent = [property.name, property.address].filter(Boolean).join(" · ");
            element("doorSettings").href = `/pages/access.html?property=${propertyId}`;
            notice("propertyStatus", "");
            element("propertyDetails").hidden = false;
            element("doorSection").hidden = false;
            await refreshDevice();
            window.setInterval(() => { if (!document.hidden) void refreshDevice(); }, 2000);
            document.addEventListener("visibilitychange", () => { if (!document.hidden) void refreshDevice(); });
        } catch (error) {
            notice("propertyStatus", error.message, "error");
            element("reloadProperty").hidden = false;
        }
    }

    element("doorOpen").addEventListener("click", () => {
        unlockDialog.returnValue = "";
        unlockDialog.showModal();
    });
    unlockDialog.addEventListener("close", () => {
        if (unlockDialog.returnValue === "open") void send("UNLOCK");
    });
    element("doorClose").addEventListener("click", () => send("LOCK"));
    element("reloadProperty").addEventListener("click", loadProperty);
    void loadProperty();
})();
