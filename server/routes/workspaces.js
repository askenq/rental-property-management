import { randomUUID } from "node:crypto";
import express from "express";
import { accountSelect, publicAccount, requireCompany, requireRole, workspaceOwnerId } from "../auth.js";
import { cancelPendingCommands } from "../locks/queue.js";

const roles = ["ADMIN", "OWNER", "MANAGER", "TENANT"];
const companySelect = { id: true, name: true, _count: { select: { members: true } } };
const validId = id => Number.isInteger(id) && id > 0 && id <= 2147483647;
const readName = value => typeof value === "string" ? value.trim() : "";

export function createAdminRouter(prisma, { authenticateToken, lockSession }) {
    const router = express.Router();
    router.use(authenticateToken, requireRole("ADMIN"));

    async function administrator(req, tx) {
        if ((await lockSession(req, tx))?.role === "ADMIN") return;
        throw Object.assign(new Error("Сессия администратора завершена"), { status: 401 });
    }

    router.get("/", async (req, res) => {
        const [users, companies] = await Promise.all([
            prisma.user.findMany({
                where: { workspace: null },
                orderBy: [{ name: "asc" }, { id: "asc" }],
                select: accountSelect
            }),
            prisma.managementCompany.findMany({ orderBy: { name: "asc" }, select: companySelect })
        ]);
        res.json({ users: users.map(publicAccount), companies });
    });

    router.patch("/users/:id", async (req, res) => {
        const id = Number(req.params.id);
        const { role, companyId = null } = req.body ?? {};
        const name = readName(req.body?.name);
        if (!validId(id) || !name || name.length > 120 || !roles.includes(role)
            || (companyId !== null && (role !== "MANAGER" || !validId(companyId)))) {
            return res.status(400).json({ message: "Проверьте имя, роль и компанию" });
        }
        if (id === req.user.id) return res.status(403).json({ message: "Свой аккаунт может изменить другой администратор" });

        const account = await prisma.$transaction(async tx => {
            await administrator(req, tx);
            const existing = await tx.user.findFirst({ where: { id, workspace: null }, select: accountSelect });
            if (!existing) return null;
            const company = companyId === null ? null : await tx.managementCompany.findUnique({ where: { id: companyId } });
            if (companyId !== null && !company) return false;

            const updated = await tx.user.update({ where: { id }, data: { name, role, companyId }, select: accountSelect });
            if (existing.role !== role || (existing.company?.id ?? null) !== companyId) {
                await tx.authSession.deleteMany({ where: { userId: id } });
                await cancelPendingCommands(tx, { requestedById: id });
            }
            const nextOwnerId = workspaceOwnerId(updated);
            if (workspaceOwnerId(existing) !== nextOwnerId) {
                await tx.request.updateMany({
                    where: { assignedToId: id, ...(nextOwnerId && { ownerId: { not: nextOwnerId } }) },
                    data: { assignedToId: null }
                });
            }
            return updated;
        }, { isolationLevel: "Serializable" });
        if (account === null) return res.status(404).json({ message: "Пользователь не найден" });
        if (account === false) return res.status(400).json({ message: "Управляющая компания не найдена" });
        res.json({ user: publicAccount(account) });
    });

    router.post("/companies", async (req, res) => {
        const name = readName(req.body?.name);
        if (!name || name.length > 120) return res.status(400).json({ message: "Введите название длиной до 120 символов" });
        const company = await prisma.$transaction(async tx => {
            await administrator(req, tx);
            return tx.managementCompany.create({ data: {
                name, workspaceOwner: { create: { name, email: `workspace-${randomUUID()}@rental.invalid`, role: "MANAGER" } }
            }, select: companySelect });
        });
        res.status(201).json({ company });
    });

    router.patch("/companies/:id", async (req, res) => {
        const id = Number(req.params.id);
        const name = readName(req.body?.name);
        if (!validId(id) || !name || name.length > 120) {
            return res.status(400).json({ message: "Введите название длиной до 120 символов" });
        }
        const company = await prisma.$transaction(async tx => {
            await administrator(req, tx);
            return tx.managementCompany.update({ where: { id }, data: { name }, select: companySelect });
        });
        res.json({ company });
    });

    router.use((error, req, res, next) => {
        if (error.status === 401) return res.status(401).json({ message: error.message });
        if (error.code === "P2002") return res.status(409).json({ message: "Компания с таким названием уже существует" });
        if (error.code === "P2025") return res.status(404).json({ message: "Запись не найдена" });
        if (error.code === "P2034") return res.status(409).json({ message: "Данные изменились. Повторите действие" });
        next(error);
    });
    return router;
}

export function createCompanyRouter(prisma, authenticateToken) {
    const router = express.Router();
    router.use(authenticateToken, requireCompany);

    router.get("/", async (req, res) => {
        const where = { ownerId: req.workspaceOwnerId };
        const [properties, contracts, requests, payments, recentProperties] = await Promise.all([
            prisma.property.count({ where }),
            prisma.contract.count({ where: { ...where, status: "ACTIVE" } }),
            prisma.request.count({ where: { ...where, status: { in: ["NEW", "IN_PROGRESS", "WAITING"] } } }),
            prisma.payment.count({ where: { ...where, status: { in: ["PENDING", "OVERDUE"] } } }),
            prisma.property.findMany({
                where,
                orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                take: 8,
                select: { id: true, name: true, address: true, status: true, lockDevice: { select: { id: true } } }
            })
        ]);
        res.json({ company: publicAccount(req.user).company, counts: { properties, contracts, requests, payments }, recentProperties });
    });
    return router;
}
