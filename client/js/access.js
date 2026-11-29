const tenantAccess = getSavedUser()?.role === "TENANT";
const accessState = { devices: [], properties: [], loading: false, failed: false, busy: new Set(), trackedCommand: null, pressedPointer: null };
const statusLabels = { PENDING: "Ожидает ESP32", SENT: "Доставлена, ждём ответ", APPLIED: "Сигнал подан ESP32", FAILED: "Отказ или нет подтверждения", EXPIRED: "Нет подтверждения" };
const $ = id => document.getElementById(id);
const dateLabel = value => value ? new Date(value).toLocaleString("ru-RU") : "Ещё не подключалось";
const archiveReasons = {
    device_removed: "Объект удалён до отправки",
    access_revoked: "Доступ отозван",
    unavailable: "Устройство недоступно",
    busy: "Устройство занято"
};

function notice(text, error = false) {
    $("notice").textContent = text;
    $("notice").classList.toggle("error", error);
    $("notice").hidden = false;
}

function updateCommandNotice() {
    const tracked = accessState.trackedCommand;
    if (!tracked) return;
    const command = accessState.devices
        .find(device => device.id === tracked.deviceId)?.commands
        .find(item => item.id === tracked.id);
    if (command?.status === "APPLIED") {
        notice("ESP32 подтвердила сигнал. Положение двери отображает геркон.");
    } else if (command?.status === "FAILED" || command?.status === "EXPIRED" || Date.now() >= tracked.deadline) {
        notice("ESP32 не подтвердила выполнение команды.", true);
    } else {
        notice(command?.status === "SENT" ? "Команда доставлена. Ждём ответа ESP32." : "Команда в очереди.");
        return;
    }
    accessState.trackedCommand = null;
}

function renderDevices() {
    if (accessState.pressedPointer !== null) return;
    $("deviceCount").textContent = accessState.devices.length;
    $("onlineCount").textContent = accessState.failed ? "—" : accessState.devices.filter(d => d.online).length;
    $("openCount").textContent = accessState.failed ? "—" : accessState.devices.filter(d => d.online && d.doorClosed === false).length;
    if (!accessState.devices.length) {
        $("devices").innerHTML = tenantAccess ? '<div class="empty-devices">Нет дверей с действующим доступом. Активируйте код от владельца.</div>' : '<div class="empty-devices">Здесь появится ваша первая дверь.<br>Добавьте устройство и перенесите ключ в прошивку ESP32.</div>';
        return;
    }
    const expanded = new Set([...document.querySelectorAll("details[open]")].map(el => el.dataset.device));
    const active = document.activeElement;
    const focusId = active?.dataset?.id;
    const focusAction = active?.dataset?.action;
    $("devices").innerHTML = accessState.devices.map(device => {
        const live = device.online && !accessState.failed;
        const door = !live || device.doorClosed === null ? "Состояние неизвестно" : device.doorClosed ? "Дверь закрыта" : "Дверь открыта";
        const pending = device.commands.find(c => ["PENDING", "SENT"].includes(c.status));
        const disabled = !live || !device.hardwareReady || accessState.busy.has(device.id);
        const relay = !live || device.unlocked === null ? "Нет данных" : device.unlocked ? "Импульс открытия" : "Состояние покоя";
        return `<article class="device-card">
            <div class="device-top"><h3>${escapeHtml(device.name)}</h3><span class="connection ${live ? "live" : ""}">${live ? "● В сети" : "○ Нет связи"}</span></div>
            <p class="device-address">${escapeHtml(device.property?.name)} · ${escapeHtml(device.property?.address)}</p>
            ${tenantAccess ? `<p>Доступ до ${dateLabel(device.leaseEndsAt)}</p>` : ""}
            <div class="door-view ${!live ? "unknown" : device.doorClosed === false ? "open" : ""}"><div class="door-icon" aria-hidden="true"></div><div><small>ДАТЧИК ДВЕРИ</small><strong>${door}</strong></div></div>
            <div class="device-detail"><span>Управление замком</span><span>${relay}</span></div>
            <div class="device-detail"><span>Последняя связь</span><span>${dateLabel(device.lastSeenAt)}</span></div>
            <div class="device-detail"><span>Сигнал Wi-Fi</span><span>${live ? `${device.rssi} dBm` : "—"}</span></div>
            ${!device.hardwareReady ? '<div class="device-detail"><span>Требуется проверка реле и настройка прошивки</span></div>' : ""}
            <div class="device-actions"><button class="primary-button" data-action="UNLOCK" data-id="${device.id}" ${disabled || pending || device.unlocked ? "disabled" : ""}>Открыть дверь</button><button class="secondary-button" data-action="LOCK" data-id="${device.id}" ${disabled || pending?.action === "LOCK" ? "disabled" : ""}>Закрыть замок</button></div>
            <details data-device="${device.id}" ${expanded.has(device.id) ? "open" : ""}><summary>История команд · ${device.commands.length}</summary>${device.commands.length ? device.commands.map(command => `<div class="command-row"><span>${command.action === "UNLOCK" ? "Открытие" : "Закрытие"}</span><span class="${command.status}">${statusLabels[command.status] || "Неизвестно"}</span><time>${dateLabel(command.createdAt)}</time></div>`).join("") : '<p>Команд пока нет</p>'}</details>
            ${tenantAccess ? "" : `<button class="rotate-key" data-action="rotate" data-id="${device.id}">Выпустить новый ключ устройства</button>`}
        </article>`;
    }).join("");
    if (focusId && focusAction) document.querySelector(`[data-id="${focusId}"][data-action="${focusAction}"]`)?.focus({ preventScroll: true });
}

async function refreshDevices() {
    if (accessState.loading) return;
    accessState.loading = true;
    try {
        const data = await apiRequest(tenantAccess ? "/api/locks/lease/devices" : "/api/locks/", { signal: AbortSignal.timeout(8000) });
        accessState.devices = data.devices;
        accessState.failed = false;
        updateCommandNotice();
        $("refreshStatus").textContent = `Обновлено ${new Date().toLocaleTimeString("ru-RU")} · каждые 2 секунды`;
    } catch (error) {
        accessState.failed = true;
        $("refreshStatus").textContent = "Нет связи с сервером";
        notice(error.message, true);
    } finally {
        accessState.loading = false;
        renderDevices();
    }
}

function showCredentials(id, token) {
    $("credentials").textContent = `constexpr char DEVICE_ID[] = "${id}";\nconstexpr char DEVICE_TOKEN[] = "${token}";`;
    $("credentialsDialog").showModal();
}

function setupCommandArchive() {
    if (tenantAccess) return;
    const section = $("archivedCommands");
    const button = $("loadArchive");
    const status = $("archiveStatus");
    let next = null;

    section.hidden = false;
    button.addEventListener("click", async () => {
        button.disabled = true;
        status.dataset.kind = "";
        status.textContent = "Загружаем журнал…";
        try {
            const query = next ? `?before=${encodeURIComponent(next)}` : "";
            const page = await apiRequest("/api/locks/archive" + query);
            const rows = page.commands.map(command => `
                <tr>
                    <td>${escapeHtml(command.propertyName)} <small>Объект № ${command.propertyId}</small></td>
                    <td data-label="Пользователь">${escapeHtml(command.requestedBy.name)}</td>
                    <td data-label="Время"><time datetime="${new Date(command.createdAt).toISOString()}">${dateLabel(command.createdAt)}</time></td>
                    <td data-label="Команда">${command.action === "UNLOCK" ? "Открыть" : "Закрыть"}</td>
                    <td data-label="Результат">${archiveReasons[command.failureReason] ?? statusLabels[command.status] ?? "Неизвестно"}</td>
                </tr>`).join("");
            const archiveRows = $("archiveRows");
            if (!next) archiveRows.replaceChildren();
            archiveRows.insertAdjacentHTML("beforeend", rows);
            const hasEntries = archiveRows.childElementCount > 0;
            $("archiveTable").hidden = !hasEntries;
            status.textContent = hasEntries ? "" : "Архив пока пуст.";
            next = page.next;
            button.textContent = next ? "Показать ещё" : "Обновить архив";
        } catch (error) {
            status.dataset.kind = "error";
            status.textContent = error.message;
        } finally {
            button.disabled = false;
        }
    });
}

document.addEventListener("DOMContentLoaded", async () => {
    if (!getToken()) return logout();
    $("showSetup").hidden = tenantAccess;
    setupCommandArchive();
    void setupLeaseAccess(tenantAccess);
    $("showSetup").addEventListener("click", async () => {
        try {
            const data = await getProperties();
            accessState.properties = Array.isArray(data) ? data : data.properties || [];
            const available = accessState.properties.filter(p => !accessState.devices.some(d => d.propertyId === p.id));
            if (!available.length) return notice("Сначала создайте объект недвижимости без подключённого замка.");
            $("propertyId").replaceChildren(...available.map(p => new Option(p.name, p.id)));
            const selectedId = new URLSearchParams(location.search).get("property");
            if (available.some(property => String(property.id) === selectedId)) $("propertyId").value = selectedId;
            $("setupDialog").showModal();
        } catch (error) { notice(error.message, true); }
    });
    $("cancelSetup").addEventListener("click", () => $("setupDialog").close());
    $("setupForm").addEventListener("submit", async event => {
        event.preventDefault();
        $("createDevice").disabled = true;
        try {
            const data = await apiRequest("/api/locks/", { method: "POST", body: JSON.stringify({ propertyId: Number($("propertyId").value), name: $("deviceName").value.trim() }) });
            $("setupDialog").close();
            showCredentials(data.device.id, data.token);
            await refreshDevices();
        } catch (error) { notice(error.message, true); }
        finally { $("createDevice").disabled = false; }
    });
    $("devices").addEventListener("pointerdown", event => {
        if (event.target.closest("button[data-id]:not(:disabled)")) accessState.pressedPointer = event.pointerId;
    });
    function releasePointer(event) {
        if (accessState.pressedPointer !== event.pointerId) return;
        requestAnimationFrame(() => {
            if (accessState.pressedPointer !== event.pointerId) return;
            accessState.pressedPointer = null;
            renderDevices();
        });
    }
    document.addEventListener("pointerup", releasePointer);
    document.addEventListener("pointercancel", releasePointer);
    window.addEventListener("blur", () => {
        accessState.pressedPointer = null;
        renderDevices();
    });
    $("devices").addEventListener("click", async event => {
        const button = event.target.closest("button[data-id]");
        if (!button || button.disabled || accessState.busy.has(button.dataset.id)) return;
        const { id, action } = button.dataset;
        if (action === "rotate" && !window.confirm("Старый ключ перестанет работать. Потребуется обновить прошивку ESP32. Продолжить?")) return;
        if (action === "UNLOCK" && !window.confirm("Подтвердите открытие двери.")) return;
        accessState.busy.add(id);
        renderDevices();
        try {
            if (action === "rotate") {
                const data = await apiRequest(`/api/locks/${id}/rotate-token`, { method: "POST" });
                showCredentials(data.deviceId, data.token);
            } else {
                const { command } = await apiRequest(tenantAccess ? `/api/locks/lease/devices/${id}/${action === "LOCK" ? "close" : "open"}` : `/api/locks/${id}/commands`, { method: "POST", body: JSON.stringify({ action, confirmed: action === "UNLOCK" }) });
                accessState.trackedCommand = { id: command.id, deviceId: id, deadline: Date.now() + 20000 };
                updateCommandNotice();
            }
        } catch (error) { notice(error.message, true); }
        finally { accessState.busy.delete(id); await refreshDevices(); }
    });
    $("copyCredentials").addEventListener("click", async () => {
        try { await navigator.clipboard.writeText($("credentials").textContent); $("copyCredentials").textContent = "Скопировано"; }
        catch { notice("Выделите и скопируйте ключ вручную."); }
    });
    $("closeCredentials").addEventListener("click", () => $("credentialsDialog").close());
    $("credentialsDialog").addEventListener("close", () => { $("credentials").textContent = ""; $("copyCredentials").textContent = "Скопировать"; });
    await refreshDevices();
    setInterval(() => { if (!document.hidden) refreshDevices(); }, 2000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshDevices(); });
});
