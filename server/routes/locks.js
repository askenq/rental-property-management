import { commandData, enqueueCommand, isTransactionConflict, queueTransaction } from "../locks/queue.js";
import express from "express";
import { lockLeaseAccess, mountLeaseRoutes } from "../locks/lease.js";
import { randomUUID } from "node:crypto";
import { UNLOCK_MS, hashToken, newToken, publicDevice, tokenMatches, validReport } from "../locks/protocol.js";
import { accountSelect, requireCompany, requireRole, workspaceOwnerId } from "../auth.js";

const activeStatuses = ["PENDING", "SENT"];
const propertySelect = { id: true, name: true, address: true };
const commandFields = {
    id: true, action: true, status: true, createdAt: true, sentAt: true, acknowledgedAt: true, failureReason: true,
    requestedById: true, requestedByName: true
};
const historyEntry = ({ requestedById, requestedByName, ...entry }) => ({
    ...entry, requestedBy: { id: requestedById, name: requestedByName }
});

async function lockActorAccess(tx, userId, ownerId) {
    const locked = await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR SHARE`;
    if (!locked.length) return false;
    const account = await tx.user.findFirst({ where: { id: userId, workspace: null }, select: accountSelect });
    return account !== null && workspaceOwnerId(account) === ownerId;
}

export default function createLocksRouter(prisma, { authenticateToken, lockSession }) {
    const router = express.Router();
    async function currentWorkspace(req, tx) {
        const account = await lockSession(req, tx);
        return account && workspaceOwnerId(account) === req.workspaceOwnerId;
    }
    router.use((req, res, next) => {
        res.set("Cache-Control", "no-store");
        if (!req.secure && process.env.LOCK_ALLOW_HTTP !== "true") return res.status(426).json({ message: "Для управления замком требуется HTTPS" });
        next();
    });

    router.post("/device/sync", async (req, res) => {
        const device = await prisma.lockDevice.findUnique({
            where: { id: String(req.get("X-Device-Id") || "") },
            include: { property: { select: { ownerId: true } } }
        });
        if (!device || !tokenMatches(req.get("X-Device-Token"), device.tokenHash)) return res.status(401).json({ message: "Устройство не авторизовано" });
        if (!validReport(req.body)) return res.status(400).json({ message: "Некорректное состояние устройства" });
        const report = req.body;
        const now = new Date();
        const result = await prisma.$transaction(async tx => {
            const updated = await tx.lockDevice.updateMany({ where: { id: device.id, tokenHash: device.tokenHash, bootId: device.bootId }, data: { lastSeenAt: now, doorClosed: report.doorClosed, unlocked: report.unlocked, rssi: report.rssi, bootId: report.bootId, hardwareReady: report.hardwareReady } });
            if (!updated.count) return { retry: true };
            if (device.bootId !== null && device.bootId !== report.bootId) {
                await tx.lockCommand.updateMany({
                    where: { deviceId: device.id, status: { in: ["PENDING", "SENT"] } },
                    data: { status: "FAILED" }
                });
                return { command: null };
            }
            if (report.lastCommandId && report.lastCommandResult !== "none") {
                const status = { applied: "APPLIED", rejected: "FAILED", uncertain: "EXPIRED" }[report.lastCommandResult];
                await tx.lockCommand.updateMany({ where: { id: report.lastCommandId, deviceId: device.id, status: "SENT", expiresAt: { gt: now } }, data: { status, acknowledgedAt: now } });
            }
            await tx.lockCommand.updateMany({ where: { deviceId: device.id, status: { in: ["PENDING", "SENT"] }, expiresAt: { lte: now } }, data: { status: "EXPIRED" } });
            const command = await tx.lockCommand.findFirst({ where: { deviceId: device.id, status: "PENDING", expiresAt: { gt: now } }, orderBy: { createdAt: "asc" } });
            if (!command) return { command: null };
            const allowed = command.leaseContractId !== null
                ? Boolean(await lockLeaseAccess(tx, command.leaseContractId, command.requestedById, device.propertyId))
                : await lockActorAccess(tx, command.requestedById, device.property.ownerId);
            if (!allowed || !report.hardwareReady) {
                const failureReason = allowed ? "unavailable" : "access_revoked";
                await tx.lockCommand.updateMany({ where: { id: command.id, status: "PENDING" }, data: { status: "FAILED", failureReason } });
                return { command: null };
            }
            const sentAt = new Date();
            if (command.expiresAt <= sentAt) {
                await tx.lockCommand.updateMany({ where: { id: command.id, status: "PENDING" }, data: { status: "EXPIRED" } });
                return { command: null };
            }
            const claimed = await tx.lockCommand.updateMany({
                where: { id: command.id, status: "PENDING" }, data: { status: "SENT", sentAt }
            });
            return { command: claimed.count ? { id: command.id, action: command.action, expiresAt: command.expiresAt } : null };
        }, { isolationLevel: "ReadCommitted" });
        if (result.retry) return res.status(409).json({ message: "Состояние устройства изменилось. Повторите синхронизацию" });
        const ttlMs = result.command && +result.command.expiresAt - Date.now();
        const command = ttlMs > 0 ? {
            id: result.command.id, action: result.command.action, durationMs: UNLOCK_MS, ttlMs
        } : null;
        res.json({ command });
    });

    router.use(authenticateToken);
    mountLeaseRoutes(router, prisma, lockSession);
    router.use(requireRole("OWNER", "MANAGER"));

    router.get("/property/:propertyId", requireCompany, async (req, res) => {
        const id = Number(req.params.propertyId);
        if (!Number.isInteger(id) || id < 1 || id > 2147483647) return res.status(404).json({ message: "Объект не найден" });
        const property = await prisma.property.findFirst({
            where: { id, ownerId: req.workspaceOwnerId },
            select: { ...propertySelect, lockDevice: true }
        });
        if (!property) return res.status(404).json({ message: "Объект не найден" });
        const { lockDevice, ...details } = property;
        if (!lockDevice) return res.json({ device: null });
        const deviceId = lockDevice.id;
        await prisma.lockCommand.updateMany({
            where: { deviceId, status: { in: activeStatuses }, expiresAt: { lte: new Date() } },
            data: { status: "EXPIRED" }
        });
        const commands = await prisma.lockCommand.findMany({ where: { deviceId }, orderBy: { createdAt: "desc" }, take: 15, select: commandFields });
        res.json({ device: publicDevice({ ...lockDevice, property: details, commands: commands.map(historyEntry) }) });
    });

    router.get("/archive", async (req, res) => {
        const { before } = req.query;
        const where = { workspaceOwnerId: req.workspaceOwnerId, deviceId: null };
        let cursor;
        if (before !== undefined) {
            if (typeof before !== "string" || !/^[a-f0-9-]{36}$/.test(before)) {
                return res.status(400).json({ message: "Некорректная страница журнала" });
            }
            cursor = await prisma.lockCommand.findFirst({ where: { ...where, id: before }, select: { id: true } });
            if (!cursor) return res.status(404).json({ message: "Страница журнала не найдена" });
        }
        const pageSize = 25;
        const rows = await prisma.lockCommand.findMany({
            where,
            ...(cursor && { cursor, skip: 1 }),
            select: { ...commandFields, propertyId: true, propertyName: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: pageSize + 1
        });
        const commands = rows.slice(0, pageSize).map(historyEntry);
        res.json({ commands, next: rows.length > pageSize ? commands.at(-1).id : null });
    });

    router.get("/", async (req, res) => {
        const where = { property: { ownerId: req.workspaceOwnerId } };
        await prisma.lockCommand.updateMany({ where: { device: where, status: { in: activeStatuses }, expiresAt: { lte: new Date() } }, data: { status: "EXPIRED" } });
        const devices = await prisma.lockDevice.findMany({ where, include: { property: { select: propertySelect }, commands: { orderBy: { createdAt: "desc" }, take: 15, select: commandFields } }, orderBy: { createdAt: "asc" } });
        res.json({ devices: devices.map(device => publicDevice({ ...device, commands: device.commands.map(historyEntry) })) });
    });

    router.post("/", async (req, res) => {
        const { propertyId, name } = req.body || {};
        if (!Number.isSafeInteger(propertyId) || typeof name !== "string" || !name.trim() || name.trim().length > 80) return res.status(400).json({ message: "Выберите объект и укажите имя до 80 символов" });
        const token = newToken();
        try {
            const device = await prisma.$transaction(async tx => {
                if (!await currentWorkspace(req, tx)) return null;
                const property = await tx.property.findFirst({ where: { id: propertyId, ownerId: req.workspaceOwnerId }, select: { id: true } });
                if (!property) return false;
                return tx.lockDevice.create({ data: { id: randomUUID(), propertyId, name: name.trim(), tokenHash: hashToken(token) } });
            });
            if (device === null) return res.sendStatus(401);
            if (device === false) return res.status(404).json({ message: "Объект не найден" });
            res.status(201).json({ device: publicDevice(device), token });
        } catch (error) {
            if (error.code === "P2002") return res.status(409).json({ message: "У этого объекта уже есть замок" });
            throw error;
        }
    });

    router.param("id", async (req, res, next, id) => {
        const device = await prisma.lockDevice.findFirst({ where: { id, property: { ownerId: req.workspaceOwnerId } } });
        if (!device) return res.status(404).json({ message: "Замок не найден" });
        req.lockDevice = device;
        next();
    });

    router.post("/:id/commands", async (req, res) => {
        const { action, confirmed } = req.body || {};
        if (!["UNLOCK", "LOCK"].includes(action)) return res.status(400).json({ message: "Неизвестная команда" });
        if (req.user.company && action === "UNLOCK" && confirmed !== true) {
            return res.status(400).json({ message: "Подтвердите открытие двери" });
        }
        const result = await queueTransaction(prisma, async tx => {
            const device = await tx.lockDevice.findFirst({
                where: { id: req.lockDevice.id, property: { ownerId: req.workspaceOwnerId } },
                include: { property: { select: { name: true, ownerId: true } } }
            });
            if (!device) return { status: 404, message: "Замок не найден" };
            if (!await currentWorkspace(req, tx)) {
                return { status: 403, message: "Доступ к объекту отозван" };
            }
            const now = new Date();
            const queued = await enqueueCommand(tx, { device, actor: req.user, action, now });
            if (req.user.company && queued.outcome) {
                await tx.lockCommand.create({
                    data: { ...commandData(device, req.user, action), status: "FAILED",
                        expiresAt: now, failureReason: queued.outcome }
                });
            }
            return queued;
        });
        if (!result.command) return res.status(result.status).json({ message: result.message, outcome: result.outcome });
        const { workspaceOwnerId: owner, propertyId, propertyName, requestedByName, ...command } = result.command;
        res.status(result.status).json({ command });
    });

    router.post("/:id/rotate-token", async (req, res) => {
        const token = newToken();
        const rotated = await prisma.$transaction(async tx => {
            if (!await currentWorkspace(req, tx)) return null;
            const result = await tx.lockDevice.updateMany({ where: { id: req.lockDevice.id, property: { ownerId: req.workspaceOwnerId } },
                data: { tokenHash: hashToken(token), lastSeenAt: null, doorClosed: null, unlocked: null } });
            if (!result.count) return false;
            await tx.lockCommand.updateMany({ where: { deviceId: req.lockDevice.id, status: { in: ["PENDING", "SENT"] } }, data: { status: "FAILED" } });
            return true;
        });
        if (rotated === null) return res.sendStatus(401);
        if (!rotated) return res.sendStatus(404);
        res.json({ deviceId: req.lockDevice.id, token });
    });

    router.use((error, req, res, next) => {
        if (isTransactionConflict(error)) return res.status(409).json({ message: "Состояние замка изменилось. Повторите запрос" });
        console.error("Lock API:", error.message);
        res.status(500).json({ message: "Не удалось обработать запрос к замку" });
    });
    return router;
}
