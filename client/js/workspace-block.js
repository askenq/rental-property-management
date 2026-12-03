function loadWorkspaceBlock(id, { url, loading, failure, render }) {
    const block = document.getElementById(id);
    const content = block.querySelector("[data-block-content]");
    const status = block.querySelector("[data-block-status]");
    const retry = block.querySelector("[data-block-retry]");
    let readVersion = 0;

    async function load() {
        const version = ++readVersion;
        retry.hidden = true;
        content.hidden = true;
        status.hidden = false;
        status.textContent = loading;
        status.removeAttribute("data-kind");
        try {
            const data = await apiRequest(typeof url === "function" ? url() : url);
            if (version !== readVersion) return;
            render(data);
            content.hidden = false;
            status.hidden = true;
        } catch (error) {
            if (version !== readVersion) return;
            const retryable = ![401, 403, 404].includes(error.status);
            status.dataset.kind = "error";
            status.textContent = retryable ? failure : error.message;
            retry.hidden = !retryable;
        }
    }

    retry.addEventListener("click", load);
    return load;
}

function bindWorkspaceForm(form, submit, saved) {
    const feedback = form.querySelector("[data-form-error]");
    const fieldErrors = [...form.querySelectorAll("[data-field-error]")];
    const clear = () => {
        feedback.textContent = "";
        for (const error of fieldErrors) {
            form.elements[error.dataset.fieldError]?.removeAttribute("aria-invalid");
            error.textContent = "";
        }
    };
    const dialog = form.closest("dialog");
    form.addEventListener("input", clear);
    dialog?.addEventListener("cancel", event => {
        if (form.getAttribute("aria-busy") === "true") event.preventDefault();
    });
    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (form.getAttribute("aria-busy") === "true") return;
        clear();
        const values = Object.fromEntries(new FormData(form));
        const controls = [...form.elements].filter(control => !control.disabled);
        form.setAttribute("aria-busy", "true");
        controls.forEach(control => { control.disabled = true; });
        try {
            const data = await submit(values);
            await saved(data);
        } catch (error) {
            const field = fieldErrors.find(item => item.dataset.fieldError === error.field);
            if (field) {
                field.textContent = error.message;
                const input = form.elements[error.field];
                input.disabled = false;
                input.setAttribute("aria-invalid", "true");
                input.focus();
            } else {
                feedback.textContent = error.message;
            }
        } finally {
            form.removeAttribute("aria-busy");
            controls.forEach(control => { control.disabled = false; });
        }
    });
    return clear;
}

function workspaceDate(value) {
    return new Intl.DateTimeFormat("ru", { dateStyle: "short", timeZone: "UTC" }).format(new Date(value));
}

function workspaceMoney(value) {
    return new Intl.NumberFormat("ru", { style: "currency", currency: "RUB" }).format(value);
}
