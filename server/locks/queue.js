import { randomUUID } from "node:crypto";
import { COMMAND_MS, online } from "./protocol.js";

const activeStatuses = ["PENDING", "SENT"];

export function commandData(device, actor, action) {
    return {
        id: randomUUID(),
        deviceId: device.id,
        propertyId: device.propertyId,
        propertyName: device.property.name,
        workspaceOwnerId: device.property.ownerId,
        requestedById: actor.id,
        requestedByName: actor.name,
        action
    };
}

export function cancelPendingCommands(tx, scope) {
    return tx.lockCommand.updateMany({ where: { ...scope, status: "PENDING" }, data: { status: "FAILED", failureReason: "access_revoked" } });
}

export async function enqueueCommand(tx, { device, actor, action, now, leaseContractId = null, leaseEndsAt = null }) {
    if (!online(device, +now) || !device.hardwareReady) return { status: 409, outcome: "unavailable", message: "Устройство недоступно" };
    const deviceId = device.id;
    await tx.lockCommand.updateMany({
        where: { deviceId, status: { in: activeStatuses }, expiresAt: { lte: now } },
        data: { status: "EXPIRED" }
    });
    const active = await tx.lockCommand.findFirst({ where: { deviceId, status: { in: activeStatuses } } });
    if (active) {
        if (active.action === action && active.requestedById === actor.id && active.leaseContractId === leaseContractId) {
            return { status: 202, command: active };
        }
        if (action !== "LOCK" || active.action !== "UNLOCK") {
            return { status: 409, outcome: "busy", message: "Предыдущая команда ещё выполняется" };
        }
        await tx.lockCommand.updateMany({ where: { id: active.id, status: { in: activeStatuses } }, data: { status: "FAILED" } });
    }
    if (action === "UNLOCK" && device.unlocked) return { status: 409, outcome: "busy", message: "Импульс открытия уже идёт" };
    const expiresAt = new Date(Math.min(+now + COMMAND_MS, leaseEndsAt === null ? Infinity : +leaseEndsAt));
    const command = await tx.lockCommand.create({
        data: { ...commandData(device, actor, action), leaseContractId, expiresAt }
    });
    return { status: 202, command };
}

export async function queueTransaction(prisma, run) {
    for (let attempt = 0; ; attempt++) {
        try {
            return await prisma.$transaction(run, { isolationLevel: "Serializable" });
        } catch (error) {
            if (error.code !== "P2002" && !isTransactionConflict(error)) throw error;
            if (attempt >= 2) return { status: 409, message: "Замок занят. Проверьте состояние и повторите команду" };
        }
    }
}

export function isTransactionConflict(error) {
    return error.code === "P2034" || ["40001", "40P01"].includes(error.meta?.code);
}
