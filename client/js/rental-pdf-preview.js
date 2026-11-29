function createRentalPdfPreview() {
    const previous = document.getElementById("rentalPdfPrevious");
    const next = document.getElementById("rentalPdfNext");
    const fitWidth = document.getElementById("rentalPdfFitWidth");
    const status = document.getElementById("rentalPdfPageStatus");
    const surface = document.getElementById("rentalPdfPage");
    const canvas = document.getElementById("rentalPdfCanvas");
    let loadingTask;
    let pdf;
    let pageNumber = 1;
    let byWidth = false;
    let generation = 0;
    let renderVersion = 0;
    let renderTask;
    let rendered = Promise.resolve();

    function updateControls() {
        previous.disabled = !pdf || pageNumber === 1;
        next.disabled = !pdf || pageNumber === pdf.numPages;
        fitWidth.disabled = !pdf;
        fitWidth.setAttribute("aria-pressed", String(byWidth));
    }

    function render() {
        const version = ++renderVersion;
        renderTask?.cancel();
        rendered = rendered.catch(() => {}).then(async () => {
            if (version !== renderVersion || !pdf) return;
            const page = await pdf.getPage(pageNumber);
            if (version !== renderVersion) return;
            const base = page.getViewport({ scale: 1 });
            const styles = getComputedStyle(surface);
            const width = surface.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight);
            const height = surface.clientHeight - parseFloat(styles.paddingTop) - parseFloat(styles.paddingBottom);
            if (width <= 0 || height <= 0) return;
            const scale = byWidth ? width / base.width : Math.min(width / base.width, height / base.height);
            const viewport = page.getViewport({ scale });
            const density = Math.min(devicePixelRatio, 2);
            canvas.width = Math.floor(viewport.width * density);
            canvas.height = Math.floor(viewport.height * density);
            canvas.style.width = `${Math.floor(viewport.width)}px`;
            canvas.style.height = `${Math.floor(viewport.height)}px`;
            renderTask = page.render({ canvas, viewport, transform: [density, 0, 0, density, 0, 0] });
            await renderTask.promise;
            if (version !== renderVersion) return;
            status.textContent = `${pageNumber} из ${pdf.numPages}`;
            canvas.setAttribute("aria-label", `Страница ${pageNumber} из ${pdf.numPages}`);
            canvas.hidden = false;
            updateControls();
        }).catch(error => {
            if (version !== renderVersion || error.name === "RenderingCancelledException") return;
            canvas.hidden = true;
            status.textContent = "Страница недоступна";
        });
        return rendered;
    }

    function reset() {
        generation++;
        renderVersion++;
        renderTask?.cancel();
        renderTask = null;
        const closing = loadingTask;
        loadingTask = null;
        if (closing) void closing.destroy().catch(() => {});
        pdf = null;
        pageNumber = 1;
        byWidth = false;
        canvas.hidden = true;
        status.textContent = "";
        updateControls();
    }

    previous.addEventListener("click", () => {
        if (!pdf || pageNumber <= 1) return;
        pageNumber--;
        surface.scrollTop = 0;
        updateControls();
        void render();
    });
    next.addEventListener("click", () => {
        if (!pdf || pageNumber >= pdf.numPages) return;
        pageNumber++;
        surface.scrollTop = 0;
        updateControls();
        void render();
    });
    fitWidth.addEventListener("click", () => {
        byWidth = !byWidth;
        surface.scrollTop = 0;
        updateControls();
        void render();
    });
    new ResizeObserver(() => { if (pdf) void render(); }).observe(surface);

    return {
        reset,
        async open(blob) {
            reset();
            const current = generation;
            status.textContent = "Загрузка страницы…";
            const [pdfjs, data] = await Promise.all([import("/assets/rental-pdf/pdf.mjs"), blob.arrayBuffer()]);
            if (current !== generation) return;
            pdfjs.GlobalWorkerOptions.workerSrc = "/assets/rental-pdf/pdf.worker.mjs";
            loadingTask = pdfjs.getDocument({ data, useSystemFonts: false });
            try {
                const document = await loadingTask.promise;
                if (current !== generation) return;
                pdf = document;
                await render();
            } catch {
                if (current === generation) status.textContent = "Предпросмотр недоступен";
            }
        }
    };
}
