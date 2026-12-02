import { randomUUID } from "node:crypto";
import express from "express";
import { accountSelect, publicAccount, requireCompany, requireRole } from "../auth.js";
import { contractScope, paymentScope, propertyScope, requestScope } from "../portfolio.js";
import { findManagedProperty, listManagedProperties, setPropertyManager, validId } from "./property-management.js";
import { createAdminSupportRouter } from "./support.js";

const roles = ["ADMIN", "OWNER", "MANAGER", "TENANT"];
const companySelect = { id: true, name: true, _count: { select: { members: true } } };
const readName = value => typeof value === "string" ? value.trim() : "";
const eventTypes = new Set(["LOGIN_SUCCEEDED", "LOGIN_FAILED", "LOGIN_LIMITED", "ROLE_CHANGED", "ACCESS_CHANGED",
    "ACCOUNT_BLOCKED", "ACCOUNT_UNBLOCKED", "ACCESS_DENIED"]);

export function createAdminRouter(prisma, auth, monitor) {
    const router = express.Router();
    const { authenticateToken, lockSession } = auth;
    router.use(authenticateToken, requireRole("ADMIN"));
    router.use("/support", createAdminSupportRouter(prisma, auth));

    async function administrator(req, tx) {
        if ((await lockSession(req, tx))?.role === "ADMIN") return;
        throw Object.assign(new Error("Сессия администратора завершена"), { status: 401 });
    }

    const listUsers = async () => (await prisma.user.findMany({
        where: { workspace: null },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: accountSelect
    })).map(publicAccount);
    const listCompanies = () => prisma.managementCompany.findMany({ orderBy: { name: "asc" }, select: companySelect });

    router.get("/", async (req, res) => {
        const [users, companies] = await Promise.all([listUsers(), listCompanies()]);
        res.json({ users, companies });
    });
    router.get("/users", async (req, res) => res.json({ users: await listUsers() }));
    router.get("/companies", async (req, res) => res.json({ companies: await listCompanies() }));
    router.get("/monitor", async (req, res) => {
        try {
            return res.json(await monitor.snapshot());
        } catch (error) {
            console.error("Не удалось загрузить мониторинг", error?.code ?? "");
            return res.status(503).json({ message: "Данные мониторинга временно недоступны" });
        }
    });
    router.get("/events", async (req, res) => {
        const { type, before } = req.query;
        if ((type !== undefined && !eventTypes.has(type)) || (before !== undefined && !validId(Number(before)))) {
            return res.status(400).json({ message: "Некорректный фильтр журнала" });
        }
        const events = await prisma.securityEvent.findMany({
            where: { ...(type ? { type } : {}), ...(before ? { id: { lt: Number(before) } } : {}) },
            orderBy: { id: "desc" }, take: 21
        });
        const page = events.slice(0, 20);
        const ids = [...new Set(page.flatMap(event => [event.actorId, event.targetId]).filter(Boolean))];
        const people = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
        const names = new Map(people.map(person => [person.id, person.name]));
        return res.json({
            events: page.map(event => ({ ...event, actorName: names.get(event.actorId), targetName: names.get(event.targetId) })),
            next: events.length > page.length ? page.at(-1).id : null
        });
    });

    router.patch("/users/:id/block", async (req, res) => {
        const id = Number(req.params.id);
        const { blocked } = req.body ?? {};
        if (!validId(id) || typeof blocked !== "boolean") return res.status(400).json({ message: "Некорректный запрос" });
        if (id === req.user.id) return res.status(403).json({ message: "Нельзя заблокировать свой аккаунт" });
        const account = await prisma.$transaction(async tx => {
            await administrator(req, tx);
            await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
            const existing = await tx.user.findFirst({ where: { id, workspace: null }, select: accountSelect });
            if (!existing || Boolean(existing.blockedAt) === blocked) return existing;
            const updated = await tx.user.update({ where: { id }, data: { blockedAt: blocked ? new Date() : null }, select: accountSelect });
            if (blocked) await tx.authSession.deleteMany({ where: { userId: id } });
            await tx.securityEvent.create({ data: { type: blocked ? "ACCOUNT_BLOCKED" : "ACCOUNT_UNBLOCKED", actorId: req.user.id, targetId: id } });
            return updated;
        });
        if (!account) return res.status(404).json({ message: "Пользователь не найден" });
        return res.json({ user: publicAccount(account) });
    });

    router.patch("/users/:id", async (req, res) => {
        const id = Number(req.params.id);
        const { role, companyId = null } = req.body ?? {};
        const name = readName(req.body?.name);
        if (!validId(id)) return res.status(400).json({ message: "Некорректный пользователь" });
        if (!name || name.length > 120) {
            return res.status(400).json({ field: "name", message: "Введите имя длиной до 120 символов" });
        }
        if (!roles.includes(role)) return res.status(400).json({ field: "role", message: "Выберите роль" });
        if (companyId !== null && (role !== "MANAGER" || !validId(companyId))) {
            return res.status(400).json({ field: "company", message: "Выберите управляющую компанию" });
        }
        if (id === req.user.id) return res.status(403).json({ message: "Свой аккаунт может изменить другой администратор" });

        const account = await prisma.$transaction(async tx => {
            await administrator(req, tx);
            await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
            const existing = await tx.user.findFirst({ where: { id, workspace: null }, select: accountSelect });
            if (!existing) return null;
            const company = companyId === null ? null : await tx.managementCompany.findUnique({ where: { id: companyId } });
            if (companyId !== null && !company) return false;

            const updated = await tx.user.update({ where: { id }, data: { name, role, companyId }, select: accountSelect });
            const roleChanged = existing.role !== role;
            const companyChanged = (existing.company?.id ?? null) !== companyId;
            if (roleChanged || companyChanged) {
                await tx.authSession.deleteMany({ where: { userId: id } });
                if (existing.role === "MANAGER") {
                    await tx.property.updateMany({ where: { managerId: id }, data: { managerId: null } });
                    await tx.request.updateMany({ where: { assignedToId: id }, data: { assignedToId: null } });
                }
                if (roleChanged) await tx.securityEvent.create({
                    data: { type: "ROLE_CHANGED", actorId: req.user.id, targetId: id, operation: `${existing.role}_TO_${role}` }
                });
                if (companyChanged || existing.role === "MANAGER") await tx.securityEvent.create({
                    data: { type: "ACCESS_CHANGED", actorId: req.user.id, targetId: id, operation: "MEMBERSHIP_CHANGED" }
                });
            }
            if (existing.role === "OWNER" && role !== "OWNER") {
                await tx.request.updateMany({
                    where: { assignedToId: id },
                    data: { assignedToId: null }
                });
            }
            return updated;
        }, { isolationLevel: "Serializable" });
        if (account === null) return res.status(404).json({ message: "Пользователь не найден" });
        if (account === false) return res.status(400).json({ field: "company", message: "Управляющая компания не найдена" });
        res.json({ user: publicAccount(account) });
    });

    router.get("/companies/:id/properties", async (req, res) => {
        const id = Number(req.params.id);
        const company = validId(id) && await prisma.managementCompany.findUnique({ where: { id } });
        if (!company) return res.status(404).json({ message: "Компания не найдена" });
        const [properties, managers] = await Promise.all([
            listManagedProperties(prisma, company.workspaceOwnerId),
            prisma.user.findMany({ where: { companyId: id, role: "MANAGER", blockedAt: null },
                select: { id: true, name: true, email: true }, orderBy: [{ name: "asc" }, { id: "asc" }] })
        ]);
        return res.json({ properties, managers });
    });

    router.put("/companies/:id/properties/:propertyId/manager", async (req, res) => {
        const id = Number(req.params.id);
        const propertyId = Number(req.params.propertyId);
        const { managerId } = req.body ?? {};
        if (!validId(id) || !validId(propertyId) || (managerId !== null && !validId(managerId))) {
            return res.status(400).json({ message: "Некорректное назначение" });
        }
        const result = await prisma.$transaction(async tx => {
            await administrator(req, tx);
            const company = await tx.managementCompany.findUnique({ where: { id } });
            const property = company && await findManagedProperty(tx, propertyId, company.workspaceOwnerId);
            if (!property) return { status: 404, message: "Объект не найден в этой компании" };
            return setPropertyManager(tx, property, managerId, req.user.id, id);
        });
        if (result.status) return res.status(result.status).json({ message: result.message });
        return res.json({ property: result.property });
    });

    router.post("/companies", async (req, res) => {
        const name = readName(req.body?.name);
        if (!name || name.length > 120) {
            return res.status(400).json({ field: "name", message: "Введите название длиной до 120 символов" });
        }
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
        if (!validId(id)) return res.status(400).json({ message: "Некорректная компания" });
        if (!name || name.length > 120) {
            return res.status(400).json({ field: "name", message: "Введите название длиной до 120 символов" });
        }
        const company = await prisma.$transaction(async tx => {
            await administrator(req, tx);
            return tx.managementCompany.update({ where: { id }, data: { name }, select: companySelect });
        });
        res.json({ company });
    });

    router.use((error, req, res, next) => {
        if (error.status === 401) return res.status(401).json({ message: error.message });
        if (error.code === "P2002") return res.status(409).json({ field: "name", message: "Компания с таким названием уже существует" });
        if (error.code === "P2025") return res.status(404).json({ message: "Запись не найдена" });
        if (error.code === "P2034") return res.status(409).json({ message: "Данные изменились. Повторите действие" });
        next(error);
    });
    return router;
}

export function createCompanyRouter(prisma, authenticateToken) {
    const router = express.Router();
    router.use(authenticateToken, requireCompany);

    async function metrics(req) {
        const [properties, contracts, requests, payments] = await Promise.all([
            prisma.property.count({ where: propertyScope(req.user) }),
            prisma.contract.count({ where: { ...contractScope(req.user), status: "ACTIVE" } }),
            prisma.request.count({ where: { ...requestScope(req.user), status: { in: ["NEW", "IN_PROGRESS", "WAITING"] } } }),
            prisma.payment.count({ where: { ...paymentScope(req.user), status: { in: ["PENDING", "OVERDUE", "PARTIAL"] } } })
        ]);
        return { company: publicAccount(req.user).company, counts: { properties, contracts, requests, payments } };
    }

    const properties = req => prisma.property.findMany({
        where: propertyScope(req.user),
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 8,
        select: { id: true, name: true, address: true, status: true }
    });
    router.get("/", async (req, res) => {
        const [summary, recentProperties] = await Promise.all([metrics(req), properties(req)]);
        res.json({ ...summary, recentProperties });
    });
    router.get("/metrics", async (req, res) => res.json(await metrics(req)));
    router.get("/properties", async (req, res) => res.json({ recentProperties: await properties(req) }));
    return router;
}
