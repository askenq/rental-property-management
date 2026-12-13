import { existsSync } from "node:fs";
import { join } from "node:path";

const dynamicImport = new Function("m", "return import(m)");
let cachedPDFDocument;
async function loadPDFDocument() {
    if (!cachedPDFDocument) {
        const mod = await dynamicImport("pdfkit");
        cachedPDFDocument = mod.default || mod;
    }
    return cachedPDFDocument;
}

function timesFonts() {
    const defaultDirectory = {
        win32: join(process.env.WINDIR || "C:\\Windows", "Fonts"),
        darwin: "/System/Library/Fonts/Supplemental",
        linux: "/usr/share/fonts/truetype/msttcorefonts"
    }[process.platform];
    const defaultNames = process.platform === "darwin" ? ["Times New Roman.ttf", "Times New Roman Bold.ttf"] : ["times.ttf", "timesbd.ttf"];
    const regular = process.env.RENTAL_PDF_TIMES_REGULAR || (defaultDirectory && join(defaultDirectory, defaultNames[0]));
    const bold = process.env.RENTAL_PDF_TIMES_BOLD || (defaultDirectory && join(defaultDirectory, defaultNames[1]));
    if (!regular || !bold || !existsSync(regular) || !existsSync(bold)) {
        throw new Error("Укажите файлы Times New Roman в RENTAL_PDF_TIMES_REGULAR и RENTAL_PDF_TIMES_BOLD");
    }
    return { regular, bold };
}
const calendar = new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", dateStyle: "long" });
const money = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const decimal = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const rubles = cents => `${money.format(Number(cents) / 100)} руб.`;
const margin = 50;
const ink = "#17212a";
const muted = "#485661";
const line = "#c7cdd3";

export async function renderRentalPdf(id, listing, tenantName, sample = null) {
    const PDFDocument = await loadPDFDocument();
    return new Promise((resolve, reject) => {
        const { regular, bold } = timesFonts();
        const number = sample?.number ?? `ЭД-${id}`;
        const pdf = new PDFDocument({ size: "A4", margin, bufferPages: true,
            info: { Title: `Договор найма жилого помещения № ${number}`, Creator: "Rental Manager" } });
        const chunks = [];
        pdf.on("data", chunk => chunks.push(chunk));
        pdf.on("end", () => resolve(Buffer.concat(chunks)));
        pdf.on("error", reject);

        const width = pdf.page.width - 2 * margin;
        const starts = calendar.format(listing.startsOn);
        const ends = calendar.format(listing.endsOn);
        const details = `${decimal.format(listing.area)} кв. м, комнат: ${listing.rooms}`;
        const style = (font, size = 11, color = ink) => pdf.font(font).fontSize(size).fillColor(color);

        function ensureSpace(height) {
            if (pdf.y + height > pdf.page.height - margin) pdf.addPage();
        }

        function title(text, subtitle) {
            style(bold, 17).text(text, margin, pdf.y, { width, align: "center" });
            pdf.y += 3;
            style(regular, 10, muted).text(subtitle, margin, pdf.y, { width, align: "center" });
            pdf.y += 13;
        }

        function section(label) {
            ensureSpace(58);
            pdf.y += 11;
            style(bold, 12).text(label, margin, pdf.y, { width });
            pdf.y += 4;
        }

        function paragraph(text) {
            style(regular).text(text, margin, pdf.y, { width, lineGap: 2.5 });
            pdf.y += 6;
        }

        function table(rows, widths, header = false) {
            rows.forEach((cells, rowIndex) => {
                const isHeader = header && rowIndex === 0;
                const fontFor = column => isHeader || (!header && column === 0) ? bold : regular;
                const heights = cells.map((cell, column) => style(fontFor(column), 11).heightOfString(cell, { width: widths[column] - 16, lineGap: 1.5 }));
                const height = Math.max(26, Math.max(...heights) + 13);
                ensureSpace(height);
                const top = pdf.y;
                let left = margin;
                cells.forEach((cell, column) => {
                    pdf.rect(left, top, widths[column], height).fillAndStroke(isHeader ? "#eef1f3" : "#ffffff", line);
                    style(fontFor(column), 11).text(cell, left + 8, top + 6, { width: widths[column] - 16, lineGap: 1.5 });
                    left += widths[column];
                });
                pdf.x = margin;
                pdf.y = top + height;
            });
            pdf.y += 6;
        }

        const fieldWidths = [145, width - 145];
        title("Договор найма жилого помещения", `№ ${number}`);
        if (sample) {
            const cityDateY = pdf.y;
            style(regular).text(sample.city, margin, cityDateY, { width });
            style(regular).text(calendar.format(sample.agreementDate), margin, cityDateY, { width, align: "right" });
        }

        section("1. Стороны договора");
        table([
            ["Наймодатель", [listing.publisher, sample?.ownerIdentity].filter(Boolean).join("\n")],
            ["Наниматель", [tenantName, sample?.tenantIdentity].filter(Boolean).join("\n")]
        ], fieldWidths);
        paragraph("Наймодатель и Наниматель далее именуются Сторонами.");

        section("2. Предмет договора и срок найма");
        table([["Адрес квартиры", listing.address], ["Характеристики", `${listing.name}, ${details}`], ["Срок найма", `С ${starts} по ${ends} включительно`]], fieldWidths);
        paragraph("2.1. Наймодатель подтверждает своё право сдавать указанную квартиру и передаёт её Нанимателю на согласованный срок. Наниматель использует квартиру для проживания и вносит плату в указанные в договоре сроки.");
        paragraph("2.2. В день начала найма стороны вместе осматривают квартиру. Результаты осмотра оформляют актом. В него заносят замечания, состав имущества, ключи и показания приборов учёта.");

        section("3. Плата за наём и порядок расчётов");
        table([
            ["Плата за календарный месяц", rubles(listing.rentCents)],
            ["Обеспечительный платёж", rubles(listing.depositCents)],
            ["К началу найма", `${rubles(listing.rentCents + listing.depositCents)} (первый месяц и обеспечительный платёж)`],
            ["Последующие платежи", `Не позднее ${listing.paymentDay}-го числа каждого следующего месяца`]
        ], fieldWidths);
        paragraph("3.1. Наймодатель письменно сообщает реквизиты для оплаты. Наниматель сохраняет квитанцию или другое подтверждение каждого платежа.");
        paragraph("3.2. Указанная в таблице плата покрывает коммунальные услуги. Исключения стороны записывают в разделе дополнительных условий.");

        pdf.addPage();
        title("Условия найма", `Договор № ${number}`);
        section("4. Обеспечительный платёж");
        paragraph("4.1. Когда квартира возвращена, стороны сверяют платежи и состояние помещения по актам. Наймодатель возвращает депозит за вычетом задолженности и подтверждённых расходов на устранение повреждений сверх обычного износа.");
        paragraph("4.2. При удержании Наймодатель сообщает сумму по каждому основанию и передаёт документы, которые подтверждают расчёт.");

        section("5. Права и обязанности сторон");
        paragraph("5.1. Наймодатель отвечает за передачу квартиры в состоянии, пригодном для проживания. Время плановых визитов он заранее согласует с Нанимателем. При аварии стороны помогают обеспечить доступ для ремонта.");
        paragraph("5.2. Наниматель оплачивает наём в срок, бережно пользуется квартирой и переданным имуществом. Об аварии или неисправности он сообщает Наймодателю сразу после обнаружения.");
        paragraph("5.3. До поднайма или переустройства Наниматель получает письменное согласие Наймодателя. Стороны соблюдают установленные законом требования.");

        section("6. Изменение договора и возврат квартиры");
        paragraph("6.1. Новые условия стороны принимают совместно и оформляют письменно. При досрочном прекращении договора стороны соблюдают порядок и сроки уведомления, установленные законом и их соглашением.");
        paragraph("6.2. В последний день найма стороны сверяют имущество и показания счётчиков, осматривают квартиру и составляют акт возврата. Наниматель передаёт Наймодателю все полученные комплекты ключей.");

        if (listing.terms) {
            section("7. Дополнительные условия");
            paragraph(listing.terms);
        }

        section(`${listing.terms ? "8" : "7"}. Подписание договора`);
        paragraph("Момент заключения договора совпадает с моментом второй подписи. Каждая сторона сохраняет PDF, который был представлен при подписании, и подтверждение из кабинета. Если использован личный сертификат, подпись проверяется по этому PDF и соответствующему файлу CMS.");
        table([["Наймодатель", listing.publisher], ["Наниматель", tenantName]], fieldWidths);

        pdf.addPage();
        title("Акт приёма-передачи квартиры", `Приложение № 1 к договору № ${number}`);
        const act = sample?.handover;
        paragraph(act ? "Пример заполнения акта." : "Форма заполняется и подписывается Сторонами отдельно при фактической передаче квартиры.");
        table([
            ["Дата передачи", act ? calendar.format(act.date) : "__________________________________"],
            ["Адрес квартиры", listing.address],
            ["Передал", listing.publisher],
            ["Принял", tenantName]
        ], fieldWidths);
        section("1. Ключи, имущество и состояние");
        table([
            ["Ключи", act?.keys ?? "_______________________________________________"],
            ["Имущество", act?.inventory ?? "_______________________________________________\n_______________________________________________"],
            ["Состояние и замечания", act?.condition ?? "_______________________________________________\n_______________________________________________"]
        ], fieldWidths);

        section("2. Показания счётчиков");
        table([
            ["Ресурс", "Показание", "Единица"],
            ["Электроэнергия", act?.electricity ?? "__________________", "кВт·ч"],
            ["Холодная вода", act?.coldWater ?? "__________________", "куб. м"],
            ["Горячая вода", act?.hotWater ?? "__________________", "куб. м"]
        ], [185, 185, width - 370], true);

        section("3. Подписи сторон по акту");
        paragraph("Подписи под актом подтверждают, что квартира передана и результаты осмотра записаны выше. Если стороны подготовили опись или фотографии, они прилагаются к акту.");
        table([["Наймодатель", "__________________________"], ["Наниматель", "__________________________"]], fieldWidths);

        const pages = pdf.bufferedPageRange();
        for (let page = pages.start; page < pages.start + pages.count; page++) {
            pdf.switchToPage(page);
            const footer = sample ? "ОБРАЗЕЦ · ДАННЫЕ УСЛОВНЫЕ" : `Договор № ${number}`;
            const pageNumber = `${page + 1} / ${pages.count}`;
            const footerY = pdf.page.height - 35;
            pdf.moveTo(margin, footerY - 6).lineTo(margin + width, footerY - 6).lineWidth(0.5).stroke(line);
            style(regular, 8.5, muted).text(footer, margin, footerY, { lineBreak: false });
            style(regular, 8.5, muted).text(pageNumber, margin + width - pdf.widthOfString(pageNumber), footerY, { lineBreak: false });
        }
        pdf.end();
    });
}

export async function renderContractPdf(contract) {
    const PDFDocument = await loadPDFDocument();
    return new Promise((resolve, reject) => {
        const { regular, bold } = timesFonts();
        const number = contract.number || String(contract.id);
        const pdf = new PDFDocument({
            size: "A4",
            margin,
            info: { Title: `Договор аренды № ${number}`, Creator: "Rental Manager" }
        });
        const chunks = [];
        pdf.on("data", (chunk) => chunks.push(chunk));
        pdf.on("end", () => resolve(Buffer.concat(chunks)));
        pdf.on("error", reject);

        const statusLabels = {
            ACTIVE: "Активный",
            DRAFT: "Черновик",
            FINISHED: "Завершён",
            EXPIRED: "Истёк",
            CANCELLED: "Расторгнут",
            TERMINATED: "Расторгнут"
        };

        pdf.font(bold).fontSize(16).fillColor(ink)
            .text(`ДОГОВОР АРЕНДЫ № ${number}`, { align: "center" });
        pdf.moveDown(0.5);
        pdf.font(regular).fontSize(10.5).fillColor(muted)
            .text(`Статус: ${statusLabels[contract.status] || contract.status}`, { align: "center" });
        pdf.moveDown(1.2);

        const rows = [
            ["Объект недвижимости", contract.property?.name || "—"],
            ["Адрес объекта", contract.property?.address || "—"],
            ["Арендодатель", contract.owner?.name || "—"],
            ["Арендатор", contract.tenant?.fullName || "—"],
            ["Дата начала", contract.startDate ? calendar.format(new Date(contract.startDate)) : "—"],
            ["Дата окончания", contract.endDate ? calendar.format(new Date(contract.endDate)) : "—"],
            ["Ежемесячная плата", `${money.format(Number(contract.rent || 0))} руб.`],
            ["Периодичность оплаты", `Ежемесячно, ${contract.paymentDay || 1}-го числа`],
            ["Обеспечительный депозит", contract.deposit != null ? `${money.format(Number(contract.deposit))} руб.` : "Не предусмотрен"]
        ];

        for (const [label, value] of rows) {
            pdf.font(bold).fontSize(10.5).fillColor(ink).text(`${label}: `, { continued: true });
            pdf.font(regular).fillColor(muted).text(String(value));
            pdf.moveDown(0.35);
        }

        if (contract.notes) {
            pdf.moveDown(0.6);
            pdf.font(bold).fontSize(11).fillColor(ink).text("Условия аренды и примечания:");
            pdf.moveDown(0.25);
            pdf.font(regular).fontSize(10.5).fillColor(muted).text(String(contract.notes));
        }

        pdf.end();
    });
}
