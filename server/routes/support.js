import { Router } from "express";
import { requireRole } from "../auth.js";
import { writePortfolio } from "../portfolio.js";
import { rateKey } from "../rate-limit.js";
import { validId } from "./property-management.js";

const statuses = new Set(["NEW", "IN_PROGRESS", "RESOLVED"]);
const text = value => typeof value === "string" ? value.trim() : "";
const pageSize = 20;

async function listTickets(db, where, include) {
    const tickets = await db.supportTicket.findMany({ where, include, orderBy: { id: "desc" }, take: pageSize + 1 });
    const items = tickets.slice(0, pageSize);
    return { tickets: items, next: tickets.length > pageSize ? items.at(-1).id : null };
}

export function createSupportRouter(prisma, auth, limiter) {
    const router = Router();
    router.use(auth.authenticateToken, requireRole("OWNER", "MANAGER", "TENANT"));
    router.get("/", async (req, res) => {
        const before = req.query.before;
        if (before && !validId(Number(before))) return res.status(400).json({ message: "Некорректная страница обращений" });
        return res.json(await listTickets(prisma, { authorId: req.user.id, ...(before && { id: { lt: Number(before) } }) }));
    });

    router.post("/", async (req, res, next) => {
        const subject = text(req.body?.subject);
        const description = text(req.body?.description);
        if (!subject || subject.length > 120) return res.status(400).json({ field: "subject", message: "Введите тему до 120 символов" });
        if (!description || description.length > 4000) return res.status(400).json({ field: "description", message: "Введите описание до 4000 символов" });
        await limiter.cleanup();
        const slot = await limiter.take(rateKey("support-user", String(req.user.id)), 15, 60 * 60 * 1000);
        if (!slot) return res.status(429).json({ message: "Лимит обращений достигнут. Попробуйте позже." });
        return next();
    }, writePortfolio(prisma, auth, async (req, res, db) => {
        const ticket = await db.supportTicket.create({ data: {
            authorId: req.user.id, subject: text(req.body.subject), description: text(req.body.description)
        } });
        return res.status(201).json({ ticket });
    }));

    return router;
}

export function createAdminSupportRouter(prisma, auth) {
    const router = Router();
    router.get("/", async (req, res) => {
        const { status, before } = req.query;
        if ((status && !statuses.has(status)) || (before && !validId(Number(before)))) {
            return res.status(400).json({ message: "Некорректный фильтр обращений" });
        }
        return res.json(await listTickets(prisma, { ...(status && { status }), ...(before && { id: { lt: Number(before) } }) },
            { author: { select: { name: true, email: true } } }));
    });

    router.patch("/:id", writePortfolio(prisma, auth, async (req, res, db) => {
        const id = Number(req.params.id);
        const { status, response, updatedAt } = req.body ?? {};
        const reply = text(response);
        if (!validId(id) || !statuses.has(status) || typeof updatedAt !== "string" || !Number.isFinite(Date.parse(updatedAt))) {
            return res.status(400).json({ message: "Проверьте статус обращения" });
        }
        if (typeof response !== "string" || reply.length > 4000 || (status === "RESOLVED" && !reply)) {
            return res.status(400).json({ field: "response", message: "Укажите ответ до 4000 символов. Для закрытия обращения ответ обязателен." });
        }
        const ticket = await db.supportTicket.findUnique({ where: { id }, select: { response: true } });
        if (!ticket) return res.status(404).json({ message: "Обращение не найдено" });
        const changed = await db.supportTicket.updateMany({
            where: { id, updatedAt: new Date(updatedAt) },
            data: { status, response: reply, handledById: req.user.id,
                ...(ticket.response !== reply && { respondedAt: reply ? new Date() : null }) }
        });
        if (!changed.count) return res.status(409).json({ message: "Обращение уже изменено. Обновите список." });
        return res.json({ ticket: await db.supportTicket.findUniqueOrThrow({ where: { id } }) });
    }));

    return router;
}
