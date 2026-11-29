import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import bcrypt from "bcryptjs";
import puppeteer from "puppeteer";

const baseDirectory = fileURLToPath(new URL("../", import.meta.url));
const password = "Rental-demo-5742";
const database = process.env.TEST_DATABASE_URL;

async function startApp(t) {
    const app = spawn(process.execPath, ["server.js"], {
        cwd: baseDirectory,
        env: { ...process.env, DATABASE_URL: database, JWT_SECRET: randomBytes(32).toString("hex"),
            LOCK_ALLOW_HTTP: "true", PORT: "0", HOST: "127.0.0.1" },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true
    });
    t.after(async () => {
        if (app.exitCode === null && app.signalCode === null) {
            const exited = once(app, "exit");
            app.kill();
            await exited;
        }
    });
    const [output] = await Promise.race([
        once(app.stdout, "data"),
        once(app, "exit").then(([code]) => { throw new Error(`Server stopped: ${code}`); })
    ]);
    const port = /localhost:(\d+)/.exec(output.toString())?.[1];
    assert.ok(port, output.toString());
    return `http://127.0.0.1:${port}`;
}

async function client(base, path, { session, body, method, headers } = {}) {
    const response = await fetch(base + path, {
        redirect: "manual",
        method: method || (body === undefined ? "GET" : "POST"),
        headers: { "Content-Type": "application/json", ...session, ...headers },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    const raw = await response.text();
    const data = response.headers.get("content-type")?.includes("application/json") ? JSON.parse(raw) : raw;
    return { status: response.status, data, headers: response.headers };
}

function expectStatus(result, status) {
    assert.equal(result.status, status, typeof result.data === "string" ? result.data.slice(0, 220) : JSON.stringify(result.data));
    return result.data;
}

async function login(base, email) {
    const result = await client(base, "/api/auth/login", { body: { email, password } });
    const user = expectStatus(result, 200);
    const cookie = result.headers.get("set-cookie");
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    return { Authorization: `Bearer ${user.token}`, Cookie: cookie.split(";")[0] };
}

async function uiLogin(page, base, email) {
    await page.goto(base + "/pages/login.html", { waitUntil: "domcontentloaded" });
    await page.type("#email", email);
    await page.type("#password", password);
    await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click('#loginForm button[type="submit"]')]);
}

async function assertLayout(page, width) {
    await page.setViewport({ width, height: 900 });
    const overflow = await page.$eval("body", (body, width) => body.scrollWidth > width || (width <= 640 &&
        [...document.querySelectorAll(".workspace-scroll")].some(section => section.scrollWidth > section.clientWidth)), width);
    assert.equal(overflow, false, `Horizontal overflow at ${width}px`);
}

async function checkConcurrentRevocation(db, revoke, synchronize) {
    const ready = Promise.withResolvers();
    const commit = Promise.withResolvers();
    const revocation = db.$transaction(async tx => {
        const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        await revoke(tx);
        ready.resolve(pid);
        await commit.promise;
    }, { timeout: 6500 });
    const blocker = await Promise.race([ready.promise, revocation]);
    const synchronization = synchronize();
    let complete = false;
    void synchronization.then(() => { complete = true; }, () => { complete = true; });

    try {
        const deadline = Date.now() + 2500;
        let blocked = false;
        while (!complete && Date.now() < deadline) {
            [{ blocked }] = await db.$queryRaw`
                SELECT EXISTS (
                    SELECT 1 FROM pg_stat_activity
                    WHERE datname = current_database() AND ${blocker}::int = ANY(pg_blocking_pids(pid))
                        AND query LIKE '%FOR SHARE%'
                ) AS blocked
            `;
            if (blocked) break;
            await delay(20);
        }
        assert.equal(blocked, true, "Synchronization must wait for the authorization row undergoing revocation");
    } finally {
        commit.resolve();
        await revocation;
    }
    return synchronization;
}

test("company workspaces, role guards and ESP32 acknowledgement", { timeout: 45000 }, async t => {
    assert.ok(database, "Set TEST_DATABASE_URL to a migrated, isolated PostgreSQL database");
    const base = await startApp(t);
    const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: database }) });
    const prefix = randomUUID();
    const accounts = [];
    const companies = [];
    t.after(async () => {
        try {
            const workspaces = await db.managementCompany.findMany({ where: { id: { in: companies } }, select: { workspaceOwnerId: true } });
            await db.lockCommand.deleteMany({ where: { requestedById: { in: accounts } } });
            await db.user.updateMany({ where: { id: { in: accounts } }, data: { companyId: null } });
            await db.managementCompany.deleteMany({ where: { id: { in: companies } } });
            await db.user.deleteMany({ where: { id: { in: [...accounts, ...workspaces.map(item => item.workspaceOwnerId)] } } });
        } finally {
            await db.$disconnect();
        }
    });
    const passwordHash = await bcrypt.hash(password, 4);
    async function account(name, role) {
        const user = await db.user.create({ data: { name, role, email: `${name}.${prefix}@test.invalid`, passwordHash } });
        accounts.push(user.id);
        return user;
    }
    const admin = await account("admin", "ADMIN");
    const manager = await account("manager", "MANAGER");
    const colleague = await account("colleague", "MANAGER");
    const outsider = await account("outsider", "MANAGER");
    const owner = await account("owner", "OWNER");
    const tenant = await account("tenant", "TENANT");
    const adminSession = await login(base, admin.email);
    const ownerSession = await login(base, owner.email);
    const tenantSession = await login(base, tenant.email);
    const unassigned = await login(base, manager.email);
    const secondAdminSession = await login(base, admin.email);
    assert.notEqual(secondAdminSession.Authorization, adminSession.Authorization);
    expectStatus(await client(base, "/api/auth/logout", { session: secondAdminSession, method: "POST" }), 204);
    expectStatus(await client(base, "/api/admin", { session: secondAdminSession }), 401);
    expectStatus(await client(base, "/admin", { session: secondAdminSession }), 302);
    const adminPath = "/api/admin";
    async function assign(user, companyId, role = "MANAGER") {
        return client(base, `${adminPath}/users/${user.id}`, {
            session: adminSession, method: "PATCH", body: { name: user.name, role, companyId }
        });
    }
    async function createCompany(name) {
        const result = expectStatus(await client(base, adminPath + "/companies", { session: adminSession, body: { name } }), 201);
        companies.push(result.company.id);
        return result.company;
    }

    assert.equal((await client(base, "/admin")).headers.get("location"), "/pages/login.html?next=%2Fadmin");
    expectStatus(await client(base, "/admin", { session: adminSession }), 200);
    expectStatus(await client(base, "/company", { session: adminSession }), 403);
    expectStatus(await client(base, "/company", { session: unassigned }), 403);
    expectStatus(await client(base, "/company", { session: tenantSession }), 403);
    expectStatus(await client(base, "/admin", { session: ownerSession }), 403);
    expectStatus(await client(base, "/api/properties", { session: tenantSession }), 403);
    expectStatus(await client(base, adminPath, { session: ownerSession }), 403);
    expectStatus(await client(base, "/api/auth/register", {
        body: { name: "Доступ", email: `${prefix}@test.invalid`, password, role: "ADMIN" }
    }), 400);

    const company = await createCompany(`Север ${prefix}`);
    const other = await createCompany(`Юг ${prefix}`);
    expectStatus(await assign(admin, company.id), 403);
    expectStatus(await assign(manager, company.id), 200);
    expectStatus(await assign(colleague, company.id), 200);
    expectStatus(await assign(outsider, other.id), 200);
    expectStatus(await client(base, "/api/company", { session: unassigned }), 401);
    const managerSession = await login(base, manager.email);
    const colleagueSession = await login(base, colleague.email);
    const outsiderSession = await login(base, outsider.email);
    expectStatus(await client(base, "/admin", { session: managerSession }), 403);
    expectStatus(await client(base, "/api/users", { session: managerSession }), 403);
    expectStatus(await client(base, "/api/messages/users", { session: managerSession }), 403);

    const propertyBody = { name: "Объект компании", address: "ул. Северная, 2", type: "APARTMENT",
        area: 48, rooms: 2, floor: 4, rent: 35000, status: "AVAILABLE" };
    await client(base, "/api/properties", { session: managerSession, body: propertyBody }).then(result => expectStatus(result, 201));
    const [property] = expectStatus(await client(base, "/api/properties", { session: colleagueSession }), 200);
    assert.equal(property.name, propertyBody.name);
    assert.deepEqual(expectStatus(await client(base, "/api/properties", { session: outsiderSession }), 200), []);
    assert.deepEqual(expectStatus(await client(base, "/api/properties", { session: ownerSession }), 200), []);
    expectStatus(await client(base, `/api/properties/${property.id}`, { session: outsiderSession, method: "PUT", body: propertyBody }), 404);
    const propertyPage = `/company/properties/${property.id}`;
    expectStatus(await client(base, propertyPage, { session: managerSession }), 200);
    expectStatus(await client(base, propertyPage, { session: outsiderSession }), 404);
    expectStatus(await client(base, `/api/locks/property/${property.id}`, { session: outsiderSession }), 404);
    const overview = expectStatus(await client(base, "/api/company", { session: managerSession }), 200);
    assert.deepEqual(overview.counts, { properties: 1, contracts: 0, requests: 0, payments: 0 });

    const workspace = await db.managementCompany.findUniqueOrThrow({ where: { id: company.id } });
    const tenantProfile = await db.tenant.create({ data: { ownerId: workspace.workspaceOwnerId, fullName: "Тестовый арендатор" } });
    const now = Date.now();
    const contract = await db.contract.create({ data: { ownerId: workspace.workspaceOwnerId, propertyId: property.id,
        tenantId: tenantProfile.id, number: "Т-123", startDate: new Date(now - 86400000), endDate: new Date(now + 86400000 * 30),
        paymentDay: 7, rent: 35000, status: "ACTIVE" } });
    expectStatus(await client(base, `/api/contracts/${contract.id}`, { session: outsiderSession }), 404);
    expectStatus(await client(base, `/api/contracts/${contract.id}`, { session: colleagueSession }), 200);
    expectStatus(await client(base, "/api/payments/generate", { session: managerSession, body: {} }), 200);
    const requestBody = { title: "Проверить освещение", description: "Лампа в коридоре", propertyId: property.id, type: "ELECTRICITY", priority: "NORMAL" };
    expectStatus(await client(base, "/api/requests", { session: managerSession, body: { ...requestBody, assignedToId: outsider.id } }), 400);
    expectStatus(await client(base, "/api/requests", { session: managerSession, body: { ...requestBody, assignedToId: colleague.id } }), 201);
    const companyCounts = expectStatus(await client(base, "/api/company", { session: managerSession }), 200).counts;
    assert.equal(companyCounts.contracts, 1);
    assert.equal(companyCounts.requests, 1);
    assert.ok(companyCounts.payments > 0);
    assert.deepEqual(expectStatus(await client(base, "/api/company", { session: outsiderSession }), 200).counts,
        { properties: 0, contracts: 0, requests: 0, payments: 0 });

    const lock = expectStatus(await client(base, "/api/locks", { session: managerSession, body: { propertyId: property.id, name: "Имитатор ESP32" } }), 201);
    const lockUri = `/api/locks/${lock.device.id}/commands`;
    const lockProperty = `/api/locks/property/${property.id}`;
    const submit = (session, action, confirmed = false) => client(base, lockUri, { session, body: { action, confirmed } });
    const headers = { "X-Device-Id": lock.device.id, "X-Device-Token": lock.token };
    const report = { doorClosed: true, unlocked: false, rssi: -53, hardwareReady: true, bootId: "0123456789abcdef",
        lastCommandId: null, lastCommandResult: "none" };
    async function sync(change = {}) {
        return expectStatus(await client(base, "/api/locks/device/sync", { headers, body: { ...report, ...change } }), 200);
    }
    expectStatus(await submit(outsiderSession, "UNLOCK", true), 404);
    expectStatus(await submit(managerSession, "UNLOCK"), 400);
    assert.equal(expectStatus(await submit(managerSession, "LOCK"), 409).outcome, "unavailable");
    await sync();
    const command = expectStatus(await submit(managerSession, "UNLOCK", true), 202).command;
    assert.equal(expectStatus(await submit(managerSession, "UNLOCK", true), 202).command.id, command.id);
    assert.equal((await sync()).command.action, "UNLOCK");
    assert.equal((await sync()).command, null);
    await sync({ lastCommandId: command.id, lastCommandResult: "applied", unlocked: true });
    const status = expectStatus(await client(base, lockProperty, { session: colleagueSession }), 200).device;
    assert.equal(status.doorClosed, true);
    assert.equal(status.commands[0].status, "APPLIED");
    assert.equal(status.commands[0].requestedBy.id, manager.id);
    const close = expectStatus(await submit(colleagueSession, "LOCK"), 202).command;
    assert.equal((await sync()).command.action, "LOCK");
    await sync({ lastCommandId: close.id, lastCommandResult: "rejected" });
    assert.equal((await db.lockCommand.findUniqueOrThrow({ where: { id: close.id } })).status, "FAILED");
    const unconfirmed = expectStatus(await submit(managerSession, "LOCK"), 202).command;
    await sync();
    await db.lockCommand.update({ where: { id: unconfirmed.id }, data: { expiresAt: new Date(0) } });
    assert.equal(expectStatus(await client(base, lockProperty, { session: managerSession }), 200)
        .device.commands.find(item => item.id === unconfirmed.id).status, "EXPIRED");

    let page;
    if (process.env.BROWSER_PATH) {
        const browser = await puppeteer.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
            timeout: 12000, protocolTimeout: 15000 });
        t.after(() => browser.close());
        page = await browser.newPage();
        await page.setRequestInterception(true);
        page.on("request", request => request.url().startsWith(`${base}/`) ? request.continue() : request.abort());
        page.setDefaultTimeout(6500);
        await uiLogin(page, base, admin.email);
        await page.waitForSelector("#newCompany", { visible: true });
        assert.match(page.url(), /\/admin$/);
        assert.equal((await page.$$('[data-workspace] [aria-current="page"]')).length, 1);
        assert.equal(await page.$eval(`[data-user-id="${manager.id}"]`, button => button.getAttribute("aria-label")),
            "Изменить данные пользователя manager");
        for (const width of [1440, 1024, 768, 390, 320]) await assertLayout(page, width);
        await page.click("#newCompany");
        const browserCompany = `УК тест ${prefix}`;
        await page.type("#companyName", browserCompany);
        await page.click('#companyForm button[type="submit"]');
        await page.waitForFunction(name => document.querySelector("#companyRows").textContent.includes(name), {}, browserCompany);
        const generated = await db.managementCompany.findUniqueOrThrow({ where: { name: browserCompany } });
        companies.push(generated.id);
        await page.click(`[data-company-id="${generated.id}"]`);
        await page.$eval("#companyName", input => { input.value += " обновлена"; });
        await page.click('#companyForm button[type="submit"]');
        await page.waitForFunction(() => document.querySelector("#companyRows").textContent.includes("обновлена"));
        await page.click(`[data-user-id="${colleague.id}"]`);
        await page.select("#userCompany", String(generated.id));
        await page.click('#userForm button[type="submit"]');
        await page.waitForFunction(() => document.querySelector("#adminStatus").textContent.includes("сохранены"));
        assert.equal((await page.goto(base + "/company", { waitUntil: "domcontentloaded" })).status(), 403);
        assert.equal(await page.$eval("h1", element => element.textContent), "Доступ ограничен");

        await uiLogin(page, base, manager.email);
        await page.waitForSelector("#portfolioRows a", { visible: true });
        assert.match(page.url(), /\/company$/);
        assert.equal(await page.$eval('#portfolioRows [data-label="Дверная ручка"]', cell => cell.textContent), "Привязана");
        for (const width of [1440, 1024, 768, 390, 320]) await assertLayout(page, width);
        await assertLayout(page, 390);
        for (const section of ["contracts", "payments", "requests", "properties"]) {
            const link = `[data-workspace] a[href="/pages/${section}.html"]`;
            await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(link)]);
            assert.ok(page.url().endsWith(`/pages/${section}.html`));
            if (section !== "properties") await page.goBack({ waitUntil: "domcontentloaded" });
        }
        await page.waitForSelector(".property-detail-link", { visible: true });
        await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(".property-detail-link")]);
        assert.ok(page.url().endsWith(propertyPage));
        await sync({ doorClosed: false });
        await page.waitForFunction(() => !document.querySelector("#doorOpen").disabled);
        await assertLayout(page, 390);
        await page.click("#doorOpen");
        await page.click('#unlockDialog button[value="cancel"]');
        assert.equal((await sync()).command, null);
        await page.click("#doorOpen");
        await page.click('#unlockDialog button[value="open"]');
        await page.waitForFunction(() => document.querySelector("#commandStatus").textContent.includes("очереди"));
        assert.equal(await page.$eval("#doorClose", button => button.disabled), true);
        const uiOpen = (await sync({ doorClosed: false })).command;
        assert.equal(uiOpen.action, "UNLOCK");
        await sync({ doorClosed: false, lastCommandId: uiOpen.id, lastCommandResult: "applied", unlocked: true });
        await page.waitForFunction(() => document.querySelector("#commandStatus").textContent.includes("подтвердила"));
        assert.equal(await page.$eval("#doorPosition", element => element.textContent), "Открыта");
        await page.click("#doorClose");
        await page.waitForFunction(() => document.querySelector("#commandStatus").textContent.includes("очереди"));
        const uiClose = (await sync()).command;
        assert.equal(uiClose.action, "LOCK");
        await sync({ lastCommandId: uiClose.id, lastCommandResult: "rejected" });
        await page.waitForFunction(() => document.querySelector("#commandStatus").textContent.includes("Ошибка выполнения"));
        await assertLayout(page, 320);
        assert.equal((await page.goto(base + "/admin", { waitUntil: "domcontentloaded" })).status(), 403);
    }

    const grantUrl = `/api/locks/lease/contracts/${contract.id}/access`;
    const invite = expectStatus(await client(base, grantUrl, { session: managerSession, body: { action: "issue" } }), 200);
    expectStatus(await client(base, "/api/locks/lease/redeem", { session: tenantSession, body: { code: invite.code } }), 204);
    await sync();
    const leaseCommand = expectStatus(await client(base, `/api/locks/lease/devices/${lock.device.id}/close`,
        { session: tenantSession, body: {} }), 202).command;
    const afterLeaseRevocation = await checkConcurrentRevocation(db,
        tx => tx.lockLeaseGrant.delete({ where: { contractId: contract.id } }),
        sync);
    assert.equal(afterLeaseRevocation.command, null);
    assert.equal((await db.lockCommand.findUniqueOrThrow({ where: { id: leaseCommand.id } })).failureReason, "access_revoked");

    const revoked = expectStatus(await submit(managerSession, "LOCK"), 202).command;
    const afterMemberRevocation = await checkConcurrentRevocation(db,
        tx => tx.user.update({ where: { id: manager.id }, data: { companyId: other.id } }),
        sync);
    assert.equal(afterMemberRevocation.command, null);
    const failed = await db.lockCommand.findUniqueOrThrow({ where: { id: revoked.id } });
    assert.equal(failed.failureReason, "access_revoked");
    expectStatus(await client(base, "/api/company", { session: managerSession }), 401);
    expectStatus(await assign(manager, company.id), 200);
    expectStatus(await client(base, "/api/company", { session: managerSession }), 401);
    const restoredManagerSession = await login(base, manager.email);
    const canceled = expectStatus(await submit(restoredManagerSession, "LOCK"), 202).command;
    expectStatus(await assign(manager, other.id), 200);
    assert.equal((await db.lockCommand.findUniqueOrThrow({ where: { id: canceled.id } })).failureReason, "access_revoked");
    expectStatus(await assign(manager, company.id), 200);
    assert.equal((await sync()).command, null);

    const archiveSession = await login(base, manager.email);
    const interrupted = expectStatus(await submit(archiveSession, "LOCK"), 202).command;
    expectStatus(await client(base, `/api/properties/${property.id}`, { session: archiveSession, method: "DELETE" }), 200);
    expectStatus(await client(base, "/api/locks/device/sync", { headers, body: report }), 401);
    const archive = expectStatus(await client(base, "/api/locks/archive", { session: archiveSession }), 200).commands;
    assert.ok(archive.some(item => item.id === command.id && item.status === "APPLIED" && item.propertyId === property.id
        && item.propertyName === propertyBody.name && item.requestedBy.name === manager.name && item.acknowledgedAt));
    assert.ok(archive.some(item => item.id === interrupted.id && item.status === "FAILED" && item.failureReason === "device_removed"));
    assert.deepEqual(expectStatus(await client(base, "/api/locks/archive", { session: outsiderSession }), 200).commands, []);
    expectStatus(await client(base, `/api/locks/archive?before=${interrupted.id}`, { session: outsiderSession }), 404);
    expectStatus(await client(base, "/api/locks/archive", { session: tenantSession }), 403);

    if (page) {
        await uiLogin(page, base, manager.email);
        await page.goto(base + "/pages/access.html", { waitUntil: "domcontentloaded" });
        await page.waitForSelector("#loadArchive", { visible: true });
        await page.click("#loadArchive");
        await page.waitForFunction(() => document.querySelector("#archiveRows").textContent.includes("Объект удалён до отправки"));
        assert.match(await page.$eval("#archiveRows", rows => rows.textContent), /Объект компании/);
        await assertLayout(page, 390);
    }

    expectStatus(await assign(owner, null), 200);
    expectStatus(await client(base, "/api/auth/me", { session: ownerSession }), 401);
    const updatedOwnerSession = await login(base, owner.email);
    assert.equal(expectStatus(await client(base, "/api/auth/me", { session: updatedOwnerSession }), 200).user.role, "MANAGER");
});
