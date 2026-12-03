import { Router } from "express";
import { requireRole } from "../auth.js";
import { normalizeEmail } from "./accounts.js";
import { writePortfolio } from "../portfolio.js";

export const validId = id => Number.isInteger(id) && id > 0 && id <= 2147483647;

const managerFields = { id: true, name: true, email: true, blockedAt: true };
const managedPropertyFields = { id: true, name: true, ownerId: true, managerId: true, manager: { select: managerFields } };

export function listManagedProperties(db, ownerId) {
    return db.property.findMany({ where: { ownerId }, select: managedPropertyFields, orderBy: [{ name: "asc" }, { id: "asc" }] });
}

export function findManagedProperty(db, id, ownerId) {
    return db.property.findFirst({ where: { id, ownerId }, select: managedPropertyFields });
}

export async function setPropertyManager(tx, property, managerId, actorId, companyId) {
    const managerIds = [...new Set([property.managerId, managerId].filter(Boolean))].sort((a, b) => a - b);
    for (const id of managerIds) await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
    if (managerId !== null) {
        const manager = await tx.user.findFirst({
            where: { id: managerId, role: "MANAGER", workspace: null, blockedAt: null, ...(companyId === undefined ? {} : { companyId }) },
            select: { id: true }
        });
        if (!manager) return { status: 400, message: "Подходящий управляющий не найден" };
    }

    const changed = await tx.property.updateMany({
        where: { id: property.id, ownerId: property.ownerId, managerId: property.managerId },
        data: { managerId }
    });
    if (!changed.count) return { status: 409, message: "Назначение изменилось. Обновите страницу." };

    if (property.managerId !== managerId) {
        if (property.managerId !== null) {
            await tx.request.updateMany({
                where: { propertyId: property.id, assignedToId: property.managerId }, data: { assignedToId: null }
            });
            await tx.securityEvent.create({
                data: { type: "ACCESS_CHANGED", actorId, targetId: property.managerId, propertyId: property.id, operation: "PROPERTY_REVOKED" }
            });
        }
        if (managerId !== null) {
            await tx.securityEvent.create({
                data: { type: "ACCESS_CHANGED", actorId, targetId: managerId, propertyId: property.id, operation: "PROPERTY_ASSIGNED" }
            });
        }
    }
    return { property: await findManagedProperty(tx, property.id, property.ownerId) };
}

export function createPropertyManagementRouter(prisma, auth) {
    const router = Router();
    router.use("/:id/manager", auth.authenticateToken, requireRole("OWNER"));

    router.get("/:id/manager", async (req, res) => {
        const id = Number(req.params.id);
        const property = validId(id) && await findManagedProperty(prisma, id, req.user.id);
        if (!property) return res.status(404).json({ message: "Объект не найден" });
        return res.json({ manager: property.manager });
    });

    router.put("/:id/manager", writePortfolio(prisma, auth, async (req, res, tx) => {
        const id = Number(req.params.id);
        const property = validId(id) && await findManagedProperty(tx, id, req.user.id);
        if (!property) return res.status(404).json({ message: "Объект не найден" });
        const { email } = req.body ?? {};
        let managerId = null;
        if (email !== null) {
            const address = normalizeEmail(email);
            if (!address) return res.status(400).json({ message: "Укажите электронную почту управляющего" });
            const manager = await tx.user.findUnique({ where: { email: address }, select: { id: true } });
            if (!manager) return res.status(400).json({ message: "Подходящий управляющий не найден" });
            managerId = manager.id;
        }
        const result = await setPropertyManager(tx, property, managerId, req.user.id);
        if (result.status) return res.status(result.status).json({ message: result.message });
        return res.json({ manager: result.property.manager });
    }));

    return router;
}
