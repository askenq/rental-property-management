import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import { createAuth } from "../auth.js";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import createLocksRouter from "../routes/locks.js";
import { hashToken, newToken } from "../locks/protocol.js";

test("lease access is scoped, time limited and rechecked before delivery", async () => {
    const connectionString = process.env.TEST_DATABASE_URL;
    assert.ok(connectionString, "Set TEST_DATABASE_URL to an isolated migrated test database");
    process.env.LOCK_ALLOW_HTTP = "true";
    const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    const users = [];
    const app = express();
    app.use(express.json());
    const secret = randomUUID();
    const auth = createAuth(db, secret);
    app.use("/locks", createLocksRouter(db, auth.authenticateToken));
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const call = async (path, user, body, headers = {}) => {
        const response = await fetch(`http://127.0.0.1:${server.address().port}/locks${path}`, {
            method: body === undefined ? "GET" : "POST",
            headers: { "Content-Type": "application/json", ...(user && { Authorization: `Bearer ${user.token}` }), ...headers },
            body: body === undefined ? undefined : JSON.stringify(body)
        });
        return { status: response.status, data: await response.json().catch(() => null) };
    };
    async function account(role) {
        const user = await db.user.create({ data: { role, name: role, email: `${randomUUID()}@test.invalid` } });
        users.push(user.id);
        return { ...user, token: await auth.createSession(user) };
    }
    try {
        const owner = await account("OWNER");
        const renter = await account("TENANT");
        const other = await account("TENANT");
        const foreignOwner = await account("OWNER");
        const tenant = await db.tenant.create({ data: { ownerId: owner.id, fullName: "Tenant" } });
        const propertyData = { ownerId: owner.id, name: "Test property", address: "Test address", type: "APARTMENT", area: 20, rooms: 1, floor: 1, rent: 1, status: "RENTED" };
        const property = await db.property.create({ data: propertyData });
        const otherProperty = await db.property.create({ data: propertyData });
        const now = Date.now();
        const contract = await db.contract.create({ data: { ownerId: owner.id, propertyId: property.id, tenantId: tenant.id, number: randomUUID(), status: "ACTIVE", rent: 1, startDate: new Date(now - 60000), endDate: new Date(now + 60000) } });
        const deviceKey = newToken();
        const deviceData = { name: "Lock", lastSeenAt: new Date(), hardwareReady: true, unlocked: false, tokenHash: hashToken(deviceKey) };
        const device = await db.lockDevice.create({ data: { ...deviceData, id: randomUUID(), propertyId: property.id } });
        const otherDevice = await db.lockDevice.create({ data: { ...deviceData, id: randomUUID(), propertyId: otherProperty.id } });
        const issue = `/lease/contracts/${contract.id}/access`;
        const open = `/lease/devices/${device.id}/open`;
        const close = `/lease/devices/${device.id}/close`;
        const sync = (bootId = "1234567890abcdef") => call("/device/sync", null, { bootId, doorClosed: true, unlocked: false, hardwareReady: true, rssi: -50, lastCommandId: null, lastCommandResult: "none" }, { "X-Device-Id": device.id, "X-Device-Token": deviceKey });

        assert.equal((await call(open, renter, {})).status, 404);
        assert.equal((await call(issue, foreignOwner, { action: "issue" })).status, 404);
        assert.equal((await call(issue, renter, { action: "issue" })).status, 403);
        const invite = await call(issue, owner, { action: "issue" });
        assert.equal(invite.status, 200);
        assert.equal((await call("/lease/redeem", renter, { code: invite.data.code })).status, 204);
        assert.equal((await call("/lease/redeem", other, { code: invite.data.code })).status, 404);
        const list = await call("/lease/devices", renter);
        assert.deepEqual(list.data.devices.map(item => item.id), [device.id]);
        assert.equal(Object.hasOwn(list.data.devices[0], "tokenHash"), false);
        assert.equal((await call(open, other, {})).status, 404);
        assert.equal((await call(`/lease/devices/${otherDevice.id}/open`, renter, {})).status, 404);
        assert.equal((await call(`/${device.id}/rotate-token`, renter, {})).status, 403);
        await db.contract.update({ where: { id: contract.id }, data: { startDate: new Date(now + 20000) } });
        assert.equal((await call(open, renter, {})).status, 404);
        await db.contract.update({ where: { id: contract.id }, data: { startDate: new Date(now - 60000), endDate: new Date(now - 1000) } });
        assert.equal((await call(open, renter, {})).status, 404);
        await db.contract.update({ where: { id: contract.id }, data: { endDate: new Date(now + 60000) } });
        const accepted = await call(open, renter, { action: "LOCK" });
        assert.equal(accepted.status, 202);
        assert.equal((await sync()).data.command.action, "UNLOCK");
        await db.lockCommand.update({ where: { id: accepted.data.command.id }, data: { status: "APPLIED", createdAt: new Date(now - 10000) } });
        assert.equal((await call(close, other, {})).status, 404);
        assert.equal((await call(`/lease/devices/${otherDevice.id}/close`, renter, {})).status, 404);
        const closed = await call(close, renter, { action: "UNLOCK" });
        assert.equal(closed.status, 202);
        assert.equal((await sync()).data.command.action, "LOCK");
        await db.lockCommand.update({ where: { id: closed.data.command.id }, data: { status: "APPLIED", createdAt: new Date(now - 10000) } });
        const pendingOpen = await call(open, renter, {});
        assert.equal(pendingOpen.status, 202);
        assert.equal((await call(open, renter, {})).data.command.id, pendingOpen.data.command.id);
        const priorityClose = await call(close, renter, {});
        assert.equal(priorityClose.status, 202);
        assert.equal((await db.lockCommand.findUnique({ where: { id: pendingOpen.data.command.id } })).status, "FAILED");
        assert.equal((await sync()).data.command.action, "LOCK");
        await db.lockCommand.update({ where: { id: priorityClose.data.command.id }, data: { status: "APPLIED" } });
        const beforeRestart = await call(open, renter, {});
        assert.equal(beforeRestart.status, 202);
        assert.equal((await sync("abcdef1234567890")).data.command, null);
        assert.equal((await db.lockCommand.findUnique({ where: { id: beforeRestart.data.command.id } })).status, "FAILED");
        await db.lockCommand.update({ where: { id: beforeRestart.data.command.id }, data: { createdAt: new Date(now - 10000) } });
        const queued = await call(open, renter, {});
        assert.equal(queued.status, 202);
        assert.equal((await call(issue, owner, { action: "revoke" })).status, 204);
        const afterRevocation = await sync("abcdef1234567890");
        assert.equal(afterRevocation.status, 200);
        assert.equal(afterRevocation.data.command, null);
        assert.equal((await db.lockCommand.findUnique({ where: { id: queued.data.command.id } })).status, "FAILED");
        assert.equal((await call(open, renter, {})).status, 404);
    } finally {
        await new Promise(resolve => server.close(resolve));
        await db.lockCommand.deleteMany({ where: { requestedById: { in: users } } });
        await db.user.deleteMany({ where: { id: { in: users } } });
        await db.$disconnect();
    }
});
