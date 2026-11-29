(() => {
    const panel = document.querySelector("[data-door-preview]");
    if (!panel || !getToken() || getSavedUser()?.role !== panel.dataset.doorPreview) return;

    panel.innerHTML = `
        <header class="panel-header">
            <div>
                <h2 id="doorPreviewTitle">Дверная ручка</h2>
                <p>Демонстрация. Кнопки меняют состояние двери только на экране.</p>
            </div>
        </header>
        <div class="door-preview-controls">
            <p class="door-preview-state" id="doorPreviewState" role="status" data-open="false">Закрыта</p>
            <div class="workspace-actions">
                <button class="primary-button" type="button" id="doorPreviewOpen">Открыть</button>
                <button class="secondary-button" type="button" id="doorPreviewClose" disabled>Закрыть</button>
            </div>
        </div>
        <dialog class="workspace-dialog" id="doorPreviewConfirm" aria-labelledby="doorPreviewConfirmTitle">
            <form method="dialog">
                <h2 id="doorPreviewConfirmTitle">Открыть демонстрационную дверь?</h2>
                <div class="workspace-actions">
                    <button class="secondary-button" value="cancel" autofocus>Отмена</button>
                    <button class="primary-button" value="open">Подтвердить</button>
                </div>
            </form>
        </dialog>`;

    const status = panel.querySelector("#doorPreviewState");
    const openButton = panel.querySelector("#doorPreviewOpen");
    const closeButton = panel.querySelector("#doorPreviewClose");
    const confirmation = panel.querySelector("#doorPreviewConfirm");

    function showDoorState(isOpen) {
        status.textContent = isOpen ? "Открыта" : "Закрыта";
        status.dataset.open = String(isOpen);
        openButton.disabled = isOpen;
        closeButton.disabled = !isOpen;
        (isOpen ? closeButton : openButton).focus({ preventScroll: true });
    }

    openButton.addEventListener("click", () => {
        confirmation.returnValue = "";
        confirmation.showModal();
    });
    confirmation.addEventListener("close", () => {
        if (confirmation.returnValue === "open") showDoorState(true);
    });
    closeButton.addEventListener("click", () => showDoorState(false));

    panel.hidden = false;
    const link = document.querySelector("[data-door-preview-link]");
    if (link) link.hidden = false;
})();
