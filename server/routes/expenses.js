import { Router } from "express";
import { requireRole } from "../auth.js";
import { parseCents, parseDateOnly, rubles } from "../finance.js";
import { propertyScope, writePortfolio } from "../portfolio.js";
import { validId } from "./property-management.js";

const categories = new Set(["REPAIR", "UTILITIES", "MAINTENANCE", "TAXES", "OTHER"]);
const propertyFields = { id: true, name: true, address: true, ownerId: true };
const expenseFields = { property: { select: propertyFields } };

function publicExpense({ amountCents, property, ...expense }) {
    return { ...expense, amount: rubles(amountCents), property: { id: property.id, name: property.name, address: property.address } };
}

export default function createExpensesRouter(prisma, auth) {
    const router = Router();
    router.use(auth.authenticateToken, requireRole("OWNER", "MANAGER"));

    router.get("/", async (req, res) => {
        const { propertyId, category, from, to, page = "1" } = req.query;
        const first = from && parseDateOnly(from);
        const last = to && parseDateOnly(to);
        if ((propertyId && !validId(Number(propertyId))) || (category && !categories.has(category))
            || (from && !first) || (to && !last) || (first && last && first > last) || !validId(Number(page))) {
            return res.status(400).json({ message: "Проверьте фильтры и даты периода" });
        }
        const property = propertyScope(req.user);
        const where = { property, deletedAt: null, ...(propertyId ? { propertyId: Number(propertyId) } : {}), ...(category ? { category } : {}),
            ...((first || last) && { incurredOn: { ...(first && { gte: first }), ...(last && { lte: last }) } }) };
        const [items, totals, properties] = await prisma.$transaction([
            prisma.propertyExpense.findMany({ where, include: expenseFields, orderBy: [{ incurredOn: "desc" }, { id: "desc" }],
                skip: (Number(page) - 1) * 20, take: 20 }),
            prisma.propertyExpense.aggregate({ where, _sum: { amountCents: true }, _count: true }),
            prisma.property.findMany({ where: property, select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }] })
        ], { isolationLevel: "RepeatableRead" });
        return res.json({ expenses: items.map(publicExpense), amount: rubles(totals._sum.amountCents ?? 0n),
            count: totals._count, properties });
    });

    function save(editing) {
        return writePortfolio(prisma, auth, async (req, res, db) => {
            const { propertyId, category, amount, incurredOn, description } = req.body ?? {};
            const id = Number(req.params.id);
            if (editing && !validId(id)) return res.status(400).json({ message: "Некорректный номер расхода" });
            if (!validId(propertyId)) return res.status(400).json({ field: "propertyId", message: "Выберите объект" });
            if (!categories.has(category)) return res.status(400).json({ field: "category", message: "Выберите категорию" });
            const amountCents = parseCents(amount);
            if (amountCents === null) return res.status(400).json({ field: "amount", message: "Введите неотрицательную сумму с точностью до копейки" });
            const date = parseDateOnly(incurredOn);
            if (!date) return res.status(400).json({ field: "incurredOn", message: "Введите корректную дату" });
            const text = typeof description === "string" ? description.trim() : "";
            if (!text || text.length > 500) return res.status(400).json({ field: "description", message: "Введите описание до 500 символов" });
            const scope = propertyScope(req.user);
            const property = await db.property.findFirst({ where: { id: propertyId, ...scope }, select: { ownerId: true } });
            if (!property) return res.status(404).json({ message: "Объект не найден" });
            const data = { propertyId, category, amountCents, incurredOn: date, description: text };
            if (!editing) {
                const expense = await db.propertyExpense.create({ data, include: expenseFields });
                return res.status(201).json({ expense: publicExpense(expense) });
            }
            const result = await db.propertyExpense.updateMany({ where: {
                id, deletedAt: null, property: { ...scope, ownerId: property.ownerId }
            }, data });
            if (!result.count) return res.status(404).json({ message: "Расход не найден для выбранного объекта" });
            return res.json({ expense: publicExpense(await db.propertyExpense.findUniqueOrThrow({ where: { id }, include: expenseFields })) });
        });
    }

    router.post("/", save(false));
    router.put("/:id", save(true));
    router.delete("/:id", writePortfolio(prisma, auth, async (req, res, db) => {
        const id = Number(req.params.id);
        if (!validId(id)) return res.status(400).json({ message: "Некорректный номер расхода" });
        const removed = await db.propertyExpense.updateMany({
            where: { id, deletedAt: null, property: propertyScope(req.user) }, data: { deletedAt: new Date() }
        });
        if (!removed.count) return res.status(404).json({ message: "Расход не найден" });
        return res.json({ message: "Расход удалён" });
    }));

    return router;
}
