import { cancelPendingCommands, enqueueCommand, queueTransaction } from "./queue.js";
import { hashToken, newToken, publicDevice } from "./protocol.js";
import { workspaceOwnerId } from "../auth.js";

const rentalRelation = { select: { id: true } };
const grantInclude = { contract: { include: { tenant: true, property: { include: { lockDevice: true } }, rentalApplication: rentalRelation } } };
const leaseEnd = contract => contract.rentalApplication ? new Date(+contract.endDate + 86400000) : contract.endDate;

function validGrant(grant, now) {
    if (!grant) return false;
    const c = grant.contract;
    return c.status === "ACTIVE" && c.startDate <= now && now < leaseEnd(c)
        && c.tenant.status === "ACTIVE" && c.tenant.id === grant.tenantId
        && c.propertyId === grant.propertyId && c.ownerId === c.property.ownerId && c.ownerId === c.tenant.ownerId;
}

export async function lockLeaseAccess(tx, contractId, userId, propertyId) {
    const locked = await tx.$queryRaw`
        SELECT grant_row."contractId"
        FROM "LockLeaseGrant" AS grant_row
        JOIN "Contract" AS contract_row ON contract_row."id" = grant_row."contractId"
        JOIN "Tenant" AS tenant_row ON tenant_row."id" = contract_row."tenantId"
        JOIN "User" AS actor ON actor."id" = grant_row."userId"
        WHERE grant_row."contractId" = ${contractId} AND actor."id" = ${userId}
        FOR SHARE OF grant_row, contract_row, tenant_row, actor
    `;
    if (!locked.length) return null;
    const grant = await tx.lockLeaseGrant.findUnique({ where: { contractId, user: { role: "TENANT" } }, include: grantInclude });
    return validGrant(grant, new Date()) && grant.userId === userId && grant.propertyId === propertyId ? grant : null;
}

export function mountLeaseRoutes(router, prisma, lockSession) {
    router.get("/lease/devices", async (req, res) => {
        if (req.user.role !== "TENANT") return res.sendStatus(403);
        const now = new Date();
        const grants = await prisma.lockLeaseGrant.findMany({ where: { userId: req.user.userId }, include: grantInclude });
        const devices = new Map();
        for (const grant of grants) {
            if (!validGrant(grant, now)) continue;
            const { lockDevice, id, name, address } = grant.contract.property;
            if (!lockDevice) continue;
            const commands = await prisma.lockCommand.findMany({
                where: { deviceId: lockDevice.id, requestedById: req.user.userId, leaseContractId: grant.contractId },
                orderBy: { createdAt: "desc" }, take: 10,
                select: { id: true, status: true, action: true, createdAt: true, expiresAt: true }
            });
            for (const command of commands) {
                if (["PENDING", "SENT"].includes(command.status) && command.expiresAt <= now) command.status = "EXPIRED";
            }
            devices.set(lockDevice.id, { ...publicDevice({ ...lockDevice, property: { id, name, address }, commands }), leaseEndsAt: leaseEnd(grant.contract) });
        }
        res.json({ devices: [...devices.values()] });
    });

    router.post("/lease/redeem", async (req, res) => {
        if (req.user.role !== "TENANT") return res.sendStatus(403);
        const code = req.body?.code;
        if (typeof code !== "string" || !/^[a-f0-9]{64}$/.test(code)) return res.status(400).json({ message: "Неверный код доступа" });
        const now = new Date();
        const inviteHash = hashToken(code);
        const result = await prisma.$transaction(async tx => {
            const account = await lockSession(req, tx);
            if (account?.role !== "TENANT") return null;
            return tx.lockLeaseGrant.updateMany({
                where: { inviteHash, inviteExpiresAt: { gt: now }, userId: null, contract: { status: "ACTIVE", tenant: { status: "ACTIVE" } } },
                data: { userId: account.id, inviteHash: null, inviteExpiresAt: null }
            });
        });
        if (!result) return res.sendStatus(401);
        if (!result.count) return res.status(404).json({ message: "Код уже использован или истёк" });
        res.sendStatus(204);
    });

    const commandFor = action => async (req, res) => {
        if (req.user.role !== "TENANT") return res.sendStatus(403);
        const result = await queueTransaction(prisma, async tx => {
            if ((await lockSession(req, tx))?.role !== "TENANT") return { status: 401, message: "Сессия завершена" };
            const device = await tx.lockDevice.findUnique({
                where: { id: req.params.deviceId },
                include: { property: { select: { name: true, ownerId: true } } }
            });
            if (!device) return { status: 404, message: "Дверь недоступна" };
            const grants = await tx.lockLeaseGrant.findMany({ where: { userId: req.user.userId, propertyId: device.propertyId }, include: grantInclude });
            const eligible = grants.find(item => validGrant(item, new Date()));
            const grant = eligible && await lockLeaseAccess(tx, eligible.contractId, req.user.userId, device.propertyId);
            if (!grant) return { status: 404, message: "Дверь недоступна" };
            return enqueueCommand(tx, {
                device, actor: req.user, action, now: new Date(), leaseContractId: grant.contractId, leaseEndsAt: leaseEnd(grant.contract)
            });
        });
        res.status(result.status).json(result.command ? { command: { id: result.command.id, status: result.command.status } } : { message: result.message });
    };

    router.post("/lease/devices/:deviceId/open", commandFor("UNLOCK"));
    router.post("/lease/devices/:deviceId/close", commandFor("LOCK"));

    router.get("/lease/contracts", async (req, res) => {
        if (!req.workspaceOwnerId) return res.sendStatus(403);
        const contracts = await prisma.contract.findMany({
            where: { ownerId: req.workspaceOwnerId, property: { ownerId: req.workspaceOwnerId, lockDevice: { isNot: null } }, tenant: { ownerId: req.workspaceOwnerId } },
            select: { id: true, number: true, status: true, startDate: true, endDate: true, property: { select: { name: true } }, tenant: { select: { fullName: true } }, lockLeaseGrant: { select: { userId: true, inviteExpiresAt: true } } },
            orderBy: { endDate: "desc" }
        });
        res.json({ contracts });
    });

    router.post("/lease/contracts/:contractId/access", async (req, res) => {
        if (!req.workspaceOwnerId) return res.sendStatus(403);
        const contractId = Number(req.params.contractId);
        const action = req.body?.action;
        if (!Number.isSafeInteger(contractId) || contractId < 1 || contractId > 2147483647 || !["issue", "revoke"].includes(action)) return res.sendStatus(400);
        const ownerId = req.workspaceOwnerId;
        const result = await prisma.$transaction(async tx => {
            const account = await lockSession(req, tx);
            if (!account || workspaceOwnerId(account) !== ownerId) return { status: 401 };
            await tx.$queryRaw`SELECT "id" FROM "Contract" WHERE "id" = ${contractId} AND "ownerId" = ${ownerId} FOR SHARE`;
            const contract = await tx.contract.findFirst({ where: { id: contractId, ownerId, property: { ownerId }, tenant: { ownerId } },
                include: { rentalApplication: rentalRelation } });
            if (!contract) return { status: 404 };
            if (action === "revoke") {
                await tx.lockLeaseGrant.deleteMany({ where: { contractId } });
                await cancelPendingCommands(tx, { leaseContractId: contractId });
                return { status: 204 };
            }
            const end = leaseEnd(contract);
            const now = Date.now();
            if (contract.status !== "ACTIVE" || +end <= now) return { status: 409, message: "Нужен действующий или будущий активный договор" };
            const code = newToken();
            const data = { userId: null, tenantId: contract.tenantId, propertyId: contract.propertyId,
                inviteHash: hashToken(code), inviteExpiresAt: new Date(Math.min(now + 86400000, +end)) };
            await tx.lockLeaseGrant.upsert({ where: { contractId }, create: { contractId, ...data }, update: data });
            await cancelPendingCommands(tx, { leaseContractId: contractId });
            return { status: 200, code, expiresAt: data.inviteExpiresAt };
        });
        if (result.status === 200) return res.json({ code: result.code, expiresAt: result.expiresAt });
        if (result.message) return res.status(result.status).json({ message: result.message });
        res.sendStatus(result.status);
    });
}
