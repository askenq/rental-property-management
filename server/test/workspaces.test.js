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
            PORT: "0", HOST: "127.0.0.1" },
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
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth
        || [...document.querySelectorAll(".workspace-scroll")].some(table => table.scrollWidth > table.clientWidth));
    assert.equal(overflow, false, `Horizontal overflow at ${width}px`);
}

async function workspaceAppearance(page) {
    await page.waitForFunction(() => {
        const mark = document.querySelector("img.brand-mark");
        const theme = getComputedStyle(document.body);
        return mark?.naturalWidth > 0 && theme.getPropertyValue("--workspace-title-size");
    });
    const appearance = await page.evaluate(() => {
        const main = document.querySelector("main");
        const title = main.querySelector("h1");
        const mark = document.querySelector("img.brand-mark");
        const viewport = document.querySelector('meta[name="viewport"]').content;
        const body = getComputedStyle(document.body);
        const heading = getComputedStyle(title);
        return {
            mark: new URL(mark.src).pathname,
            favicon: new URL(document.querySelector('link[rel="icon"]').href).pathname,
            markSize: [mark.offsetWidth, mark.offsetHeight],
            font: body.fontFamily,
            textSize: body.fontSize,
            titleSize: heading.fontSize,
            titleWeight: heading.fontWeight,
            gutter: getComputedStyle(main).paddingInlineStart,
            accent: body.getPropertyValue("--primary").trim(),
            viewport,
            layoutScale: visualViewport.scale
        };
    });
    assert.equal(appearance.mark, "/assets/brand-mark.svg");
    assert.equal(appearance.favicon, appearance.mark);
    assert.deepEqual(appearance.markSize, [36, 36]);
    assert.match(appearance.viewport, /width=device-width,\s*initial-scale=1/);
    assert.equal(appearance.layoutScale, 1);
    const { viewport, ...design } = appearance;
    return design;
}

test("workspace roles, company scope and independent browser panels", { timeout: 75000 }, async t => {
    assert.ok(database, "Set TEST_DATABASE_URL to a migrated, isolated PostgreSQL database");
    const base = await startApp(t);
    const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: database }) });
    const prefix = randomUUID();
    const accounts = [];
    const companies = [];
    t.after(async () => {
        try {
            const workspaces = await db.managementCompany.findMany({ where: { id: { in: companies } }, select: { workspaceOwnerId: true } });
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
    expectStatus(await client(base, "/api/properties", { session: managerSession, body: propertyBody }), 403);
    const workspace = await db.managementCompany.findUniqueOrThrow({ where: { id: company.id } });
    const property = await db.property.create({ data: { ...propertyBody, ownerId: workspace.workspaceOwnerId } });
    const companyAssignments = `/api/admin/companies/${company.id}/properties`;
    const companyAssignment = `${companyAssignments}/${property.id}/manager`;
    const setAssignee = managerId => client(base, companyAssignment, { session: adminSession, method: "PUT", body: { managerId } });
    assert.deepEqual(expectStatus(await client(base, "/api/properties", { session: managerSession }), 200), []);
    assert.equal(expectStatus(await client(base, companyAssignments, { session: adminSession }), 200).properties[0].id, property.id);
    expectStatus(await setAssignee(outsider.id), 400);
    expectStatus(await setAssignee(manager.id), 200);
    assert.equal(expectStatus(await client(base, "/api/properties", { session: managerSession }), 200)[0].id, property.id);
    assert.deepEqual(expectStatus(await client(base, "/api/properties", { session: colleagueSession }), 200), []);
    assert.deepEqual(expectStatus(await client(base, "/api/properties", { session: outsiderSession }), 200), []);
    assert.deepEqual(expectStatus(await client(base, "/api/properties", { session: ownerSession }), 200), []);
    expectStatus(await client(base, `/api/properties/${property.id}`, { session: outsiderSession, method: "PUT", body: propertyBody }), 404);
    const propertyPage = `/company/properties/${property.id}`;
    expectStatus(await client(base, propertyPage, { session: managerSession }), 200);
    expectStatus(await client(base, propertyPage, { session: outsiderSession }), 404);
    const overview = expectStatus(await client(base, "/api/company", { session: managerSession }), 200);
    assert.deepEqual(overview.counts, { properties: 1, contracts: 0, requests: 0, payments: 0 });

    const tenantProfile = await db.tenant.create({ data: { ownerId: workspace.workspaceOwnerId, fullName: "Тестовый арендатор" } });
    const now = Date.now();
    const contract = await db.contract.create({ data: { ownerId: workspace.workspaceOwnerId, propertyId: property.id,
        tenantId: tenantProfile.id, number: "Т-123", startDate: new Date(now - 86400000), endDate: new Date(now + 86400000 * 30),
        paymentDay: 7, rent: 35000, status: "ACTIVE" } });
    expectStatus(await client(base, `/api/contracts/${contract.id}`, { session: outsiderSession }), 404);
    expectStatus(await client(base, `/api/contracts/${contract.id}`, { session: colleagueSession }), 404);
    expectStatus(await client(base, `/api/contracts/${contract.id}`, { session: managerSession }), 200);
    expectStatus(await client(base, `/api/tenants/${tenantProfile.id}`, { session: colleagueSession }), 404);
    expectStatus(await client(base, "/api/payments/generate", { session: managerSession, body: {} }), 200);
    const requestBody = { title: "Проверить освещение", description: "Лампа в коридоре", propertyId: property.id, type: "ELECTRICITY", priority: "NORMAL" };
    expectStatus(await client(base, "/api/requests", { session: managerSession, body: { ...requestBody, assignedToId: outsider.id } }), 400);
    expectStatus(await client(base, "/api/requests", { session: managerSession, body: { ...requestBody, assignedToId: colleague.id } }), 400);
    const { request } = expectStatus(await client(base, "/api/requests", {
        session: managerSession, body: { ...requestBody, assignedToId: manager.id }
    }), 201);
    expectStatus(await client(base, `/api/requests/${request.id}`, { session: colleagueSession }), 404);
    const payment = await db.payment.findFirstOrThrow({ where: { contractId: contract.id } });
    expectStatus(await client(base, `/api/payments/${payment.id}/status`, {
        session: colleagueSession, method: "PATCH", body: { status: "PAID" }
    }), 404);
    const companyCounts = expectStatus(await client(base, "/api/company", { session: managerSession }), 200).counts;
    assert.equal(companyCounts.contracts, 1);
    assert.equal(companyCounts.requests, 1);
    assert.ok(companyCounts.payments > 0);
    assert.deepEqual(expectStatus(await client(base, "/api/company", { session: outsiderSession }), 200).counts,
        { properties: 0, contracts: 0, requests: 0, payments: 0 });


    expectStatus(await client(base, "/api/admin/users", { session: managerSession }), 403);
    expectStatus(await client(base, "/api/admin/companies", { session: tenantSession }), 403);
    expectStatus(await client(base, "/api/company/metrics", { session: ownerSession }), 403);
    assert.deepEqual(expectStatus(await client(base, "/api/company/properties", { session: outsiderSession }), 200).recentProperties, []);
    assert.deepEqual(expectStatus(await client(base, "/api/company/properties", { session: managerSession }), 200).recentProperties.map(item => item.id), [property.id]);
    assert.deepEqual(expectStatus(await client(base, "/api/company/metrics", { session: managerSession }), 200).counts, companyCounts);
    expectStatus(await client(base, `/api/properties/${property.id}`, { session: outsiderSession }), 404);
    const denied = expectStatus(await client(base, "/admin", { session: managerSession }), 403);
    assert.match(denied, /id="workspaceMessage"/);
    assert.match(denied, /href="\/company">Вернуться в кабинет/);
    assert.doesNotMatch(denied, /admin\.js|id="userRows"/);
    const deniedPortfolio = expectStatus(await client(base, "/pages/properties.html", { session: tenantSession }), 403);
    assert.match(deniedPortfolio, /id="workspaceMessage"/);
    assert.doesNotMatch(deniedPortfolio, /id="propertiesGrid"/);
    const missing = expectStatus(await client(base, propertyPage, { session: outsiderSession }), 404);
    assert.match(missing, /id="workspaceMessage"/);
    assert.doesNotMatch(missing, /company-property\.js|Объект компании/);
    expectStatus(await client(base, "/api/auth/me", { session: managerSession }), 200);

    const receiptPayment = await db.payment.create({ data: {
        amount: 35000, dueDate: new Date(new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10)),
        status: "OVERDUE", ownerId: workspace.workspaceOwnerId, contractId: contract.id
    } });
    const today = new Date().toISOString().slice(0, 10);
    await t.test("expenses and partial payments remain consistent and scoped to the assigned property", async () => {
        const expensesPath = "/api/expenses";
        const payload = { propertyId: property.id, category: "UTILITIES", amount: "1250,45", incurredOn: today, description: "Водоснабжение" };
        expectStatus(await client(base, expensesPath, { session: colleagueSession, body: payload }), 404);
        expectStatus(await client(base, expensesPath, { session: tenantSession, body: payload }), 403);
        expectStatus(await client(base, expensesPath, { session: managerSession, body: { ...payload, amount: "-1" } }), 400);
        const { expense } = expectStatus(await client(base, expensesPath, { session: managerSession, body: payload }), 201);
        const path = `${expensesPath}/${expense.id}`;
        expectStatus(await client(base, path, { session: colleagueSession, method: "DELETE" }), 404);
        expectStatus(await client(base, path, { session: managerSession, method: "PUT", body: { ...payload, description: "Счёт за воду" } }), 200);
        const listed = expectStatus(await client(base, `${expensesPath}?category=UTILITIES&propertyId=${property.id}&from=${today}&to=${today}`,
            { session: managerSession }), 200);
        assert.equal(listed.amount, 1250.45);
        assert.equal(listed.count, 1);
        assert.equal(listed.expenses[0].description, "Счёт за воду");
        assert.equal(expectStatus(await client(base, `${expensesPath}?category=REPAIR`, { session: managerSession }), 200).count, 0);
        assert.equal(expectStatus(await client(base, expensesPath, { session: colleagueSession }), 200).count, 0);

        const receiptsPath = `/api/payments/${receiptPayment.id}/receipts`;
        const first = { amount: "10000.25", receivedOn: today, requestId: randomUUID() };
        expectStatus(await client(base, receiptsPath, { session: colleagueSession, body: first }), 404);
        const write = body => client(base, receiptsPath, { session: managerSession, body });
        const partial = expectStatus(await write(first), 201).payment;
        assert.equal(partial.status, "PARTIAL");
        assert.equal(partial.debt, 24999.75);
        assert.equal(partial.isOverdue, true);
        assert.equal(expectStatus(await write(first), 200).payment.receipts.length, 1);
        expectStatus(await write({ ...first, amount: "1" }), 409);
        expectStatus(await write({ ...first, amount: "30000", requestId: randomUUID() }), 400);
        const competing = await Promise.all([1, 2].map(() => write({ ...first, amount: "20000", requestId: randomUUID() })));
        assert.deepEqual(competing.map(result => result.status).sort(), [201, 400]);
        const full = expectStatus(await write({ ...first, amount: "4999.75", requestId: randomUUID() }), 201).payment;
        assert.equal(full.status, "PAID");
        assert.equal(full.debt, 0);
        const cancelled = `${receiptsPath}/${full.receipts[0].id}`;
        expectStatus(await client(base, cancelled, { session: colleagueSession, method: "DELETE" }), 404);
        const corrected = expectStatus(await client(base, cancelled, { session: managerSession, method: "DELETE" }), 200).payment;
        assert.equal(corrected.received, 30000.25);
        assert.equal(corrected.debt, 4999.75);
        assert.equal(corrected.receipts.filter(receipt => receipt.voidedAt).length, 1);
        const analysis = expectStatus(await client(base, "/api/analytics", { session: managerSession }), 200);
        assert.equal(analysis.summary.paidAmount, 30000.25);
        assert.equal(analysis.summary.expenses, 1250.45);
        assert.equal(analysis.summary.financialResult, 28749.8);
        assert.equal(analysis.properties[0].financialResult, 28749.8);
        expectStatus(await client(base, path, { session: managerSession, method: "DELETE" }), 200);
        assert.equal(expectStatus(await client(base, expensesPath, { session: managerSession }), 200).amount, 0);
        assert.ok((await db.propertyExpense.findUniqueOrThrow({ where: { id: expense.id } })).deletedAt);
    });

    await t.test("support authors see their own tickets and administrators can respond and monitor", async () => {
        const supportPath = "/api/support";
        const adminTickets = "/api/admin/support";
        expectStatus(await client(base, supportPath, { session: managerSession, body: { subject: "", description: "Вопрос" } }), 400);
        const { ticket } = expectStatus(await client(base, supportPath, {
            session: managerSession, body: { subject: "Проверка поддержки", description: "Как записать оплату?" }
        }), 201);
        expectStatus(await client(base, adminTickets, { session: managerSession }), 403);
        expectStatus(await client(base, "/api/admin/monitor", { session: managerSession }), 403);
        assert.deepEqual(expectStatus(await client(base, supportPath, { session: colleagueSession }), 200).tickets, []);
        const review = expectStatus(await client(base, `${adminTickets}?status=NEW`, { session: adminSession }), 200).tickets;
        assert.ok(review.some(item => item.id === ticket.id && item.author.email === manager.email));
        const monitor = expectStatus(await client(base, "/api/admin/monitor", { session: adminSession }), 200);
        assert.ok(monitor.sessions > 0 && monitor.openTickets > 0 && monitor.requests > 0);
        assert.ok(monitor.databaseLatencyMs >= 0);
        const update = (response, updatedAt) => client(base, `${adminTickets}/${ticket.id}`, {
            session: adminSession, method: "PATCH", body: { status: "RESOLVED", response, updatedAt }
        });
        expectStatus(await update("", ticket.updatedAt), 400);
        expectStatus(await update("Используйте кнопку «Внести оплату».", ticket.updatedAt), 200);
        expectStatus(await update("Устаревший ответ", ticket.updatedAt), 409);
        const ownTicket = expectStatus(await client(base, supportPath, { session: managerSession }), 200).tickets[0];
        assert.equal(ownTicket.status, "RESOLVED");
        assert.equal(ownTicket.response, "Используйте кнопку «Внести оплату».");
    });

    await t.test("property grants, account blocks and security events", async () => {
        const ownerProperty = expectStatus(await client(base, "/api/properties", { session: ownerSession, body: propertyBody }), 201).property;
        const propertyApi = `/api/properties/${ownerProperty.id}`;
        const managementApi = `${propertyApi}/manager`;
        const grant = email => client(base, managementApi, { session: ownerSession, method: "PUT", body: { email } });
        expectStatus(await client(base, managementApi, { session: managerSession }), 403);
        expectStatus(await grant(tenant.email), 400);
        expectStatus(await grant(manager.email), 200);
        expectStatus(await client(base, propertyApi, { session: managerSession }), 200);
        expectStatus(await client(base, propertyApi, { session: colleagueSession }), 404);
        let revoke;
        let edit;
        await db.$transaction(async tx => {
            await tx.$queryRaw`SELECT "id" FROM "Property" WHERE "id" = ${ownerProperty.id} FOR UPDATE`;
            revoke = grant(null);
            let revokeWaiting = false;
            for (let attempt = 0; attempt < 80 && !revokeWaiting; attempt++) {
                const [row] = await db.$queryRaw`SELECT EXISTS (
                    SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'
                    AND query LIKE '%UPDATE%"Property"%'
                ) AS waiting`;
                revokeWaiting = row.waiting;
                if (!revokeWaiting) await delay(20);
            }
            assert.ok(revokeWaiting, "Access revocation must wait for the property write lock");
            edit = client(base, propertyApi, { session: managerSession, method: "PUT", body: { rent: 72000 } });
        });
        expectStatus(await revoke, 200);
        expectStatus(await edit, 404);
        assert.equal((await db.property.findUniqueOrThrow({ where: { id: ownerProperty.id } })).rent, propertyBody.rent);
        expectStatus(await client(base, propertyApi, { session: managerSession }), 404);
        expectStatus(await client(base, propertyApi, { session: ownerSession }), 200);

        const block = id => blocked => client(base, `/api/admin/users/${id}/block`, {
            session: adminSession, method: "PATCH", body: { blocked }
        });
        expectStatus(await block(admin.id)(true), 403);
        expectStatus(await block(colleague.id)(true), 200);
        expectStatus(await client(base, "/api/auth/me", { session: colleagueSession }), 401);
        expectStatus(await client(base, "/company", { session: colleagueSession }), 302);
        expectStatus(await client(base, "/api/auth/login", { body: { email: colleague.email, password } }), 401);
        expectStatus(await block(colleague.id)(false), 200);
        expectStatus(await client(base, "/api/auth/me", { session: colleagueSession }), 401);
        await login(base, colleague.email);

        const first = `${prefix}.limited@test.invalid`;
        for (let attempt = 0; attempt < 5; attempt++) {
            expectStatus(await client(base, "/api/auth/login", { body: { email: first, password } }), 401);
        }
        expectStatus(await client(base, "/api/auth/login", { body: { email: first, password } }), 429);

        const eventPath = "/api/admin/events";
        expectStatus(await client(base, eventPath, { session: managerSession }), 403);
        const expectedEvents = [
            ["ACCOUNT_BLOCKED", event => event.targetId === colleague.id],
            ["ACCOUNT_UNBLOCKED", event => event.targetId === colleague.id],
            ["LOGIN_FAILED", event => event.targetId === colleague.id],
            ["LOGIN_SUCCEEDED", event => event.actorId === colleague.id],
            ["ACCESS_CHANGED", event => event.propertyId === ownerProperty.id && event.operation === "PROPERTY_REVOKED"],
            ["ACCESS_DENIED", event => event.actorId === manager.id]
        ];
        for (const [type, match] of expectedEvents) {
            const { events } = expectStatus(await client(base, `${eventPath}?type=${type}`, { session: adminSession }), 200);
            assert.ok(events.some(match), type);
            assert.doesNotMatch(JSON.stringify(events), /password|token|secret/i);
        }
    });

    if (process.env.BROWSER_PATH) {
        const browser = await puppeteer.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
            timeout: 12000, protocolTimeout: 15000 });
        t.after(() => browser.close());
        const page = await browser.newPage();
        const calls = new Set();
        const failures = new Map([
            ["GET /api/admin/users", "Пользователи недоступны"],
            ["GET /api/company/metrics", "Сводка недоступна"],
            ["POST /api/admin/companies", "Ошибка сохранения"]
        ]);
        await page.setRequestInterception(true);
        page.on("request", request => {
            const url = new URL(request.url());
            if (url.origin !== base) return request.abort();
            if (url.pathname.startsWith("/api/")) calls.add(url.pathname);
            const key = `${request.method()} ${url.pathname}`;
            const failure = failures.get(key);
            if (!failure) return request.continue();
            failures.delete(key);
            return request.respond({ status: 500, contentType: "application/json", body: JSON.stringify({ message: failure }) });
        });
        page.setDefaultTimeout(7500);
        await page.setViewport({ width: 1440, height: 900 });

        await uiLogin(page, base, admin.email);
        assert.match(page.url(), /\/admin$/);
        assert.equal(await page.title(), "Кабинет администратора — Rental Manager");
        await page.waitForSelector("#usersSection [data-block-retry]", { visible: true });
        await page.waitForSelector("#companyRows tr");
        assert.equal(await page.$eval("#companiesSection", section => section.checkVisibility()), false);
        assert.equal(await page.$eval("#companiesSection [data-block-retry]", button => button.checkVisibility()), false);
        await page.click("#usersSection [data-block-retry]");
        await page.waitForSelector(`[data-user-id="${manager.id}"]`, { visible: true });
        assert.equal(await page.$eval("#usersSection [data-block-retry]", button => button.checkVisibility()), false);
        assert.equal(await page.$eval('[data-workspace] [aria-current]', link => link.textContent.trim()), "Пользователи");
        const adminAppearance = await workspaceAppearance(page);

        for (const width of [1440, 1024, 768, 390, 320]) await assertLayout(page, width);
        const menuToggle = ".workspace-menu-toggle";
        await page.click(menuToggle);
        assert.equal(await page.$eval(menuToggle, button => button.getAttribute("aria-expanded")), "true");
        await page.click('[data-workspace] a[href="/admin#companiesSection"]');
        assert.equal(await page.$eval(menuToggle, button => button.getAttribute("aria-expanded")), "false");
        assert.match(page.url(), /#companiesSection$/);
        await page.waitForSelector("#companiesTable", { visible: true });
        assert.equal(await page.$eval("#usersSection", section => section.checkVisibility()), false);
        assert.equal(await page.$eval('[data-workspace] [aria-current]', link => link.textContent.trim()), "Компании");
        assert.equal(await page.evaluate(() => scrollY), 0);

        await page.goBack();
        await page.waitForSelector("#usersTable", { visible: true });
        assert.equal(await page.$eval("#companiesSection", section => section.checkVisibility()), false);
        await page.goForward();
        await page.waitForSelector("#companiesTable", { visible: true });

        await page.click("#newCompany");
        const submitCompany = '#companyForm button[type="submit"]';
        await page.type("#companyName", "   ");
        await page.click(submitCompany);
        assert.equal(await page.$eval("#companyName", field => field.getAttribute("aria-invalid")), "true");
        assert.equal(await page.$eval("#companyNameError", message => message.textContent), "Введите название.");
        const browserCompany = `УК тест ${prefix}`;
        await page.$eval("#companyName", input => { input.value = ""; });
        await page.type("#companyName", browserCompany);
        await page.click(submitCompany);
        await page.waitForSelector("#companyError:not(:empty)", { visible: true });
        assert.equal(await page.$eval("#companyDialog", dialog => dialog.open), true);
        assert.equal(await page.$eval("#companyName", field => field.value), browserCompany);
        await page.click(submitCompany);
        await page.waitForFunction(name => !document.querySelector("#companyDialog").open
            && document.querySelector("#companyRows").textContent.includes(name), {}, browserCompany);
        const generated = await db.managementCompany.findUniqueOrThrow({ where: { name: browserCompany } });
        companies.push(generated.id);

        await page.click("#newCompany");
        await page.type("#companyName", browserCompany);
        await page.click(submitCompany);
        await page.waitForFunction(() => document.querySelector("#companyNameError").textContent.includes("уже существует"));
        await page.click("#companyForm [data-cancel]");
        await page.click(`[data-company-id="${generated.id}"]`);
        await page.type("#companyName", " обновлена");
        await page.click(submitCompany);
        await page.waitForFunction(() => document.querySelector("#companyRows").textContent.includes("обновлена"));
        await page.setViewport({ width: 1440, height: 900 });
        await page.focus('[data-workspace] a[href="/admin#usersSection"]');
        await page.keyboard.press("Enter");
        await page.waitForSelector("#usersTable", { visible: true });
        assert.equal(await page.evaluate(() => document.activeElement.id), "usersHeading");
        assert.equal(await page.$eval("#companiesSection", section => section.checkVisibility()), false);
        await page.select("#roleFilter", "MANAGER");
        await page.type("#userSearch", colleague.email);
        await page.click(`[data-user-id="${colleague.id}"]`);
        await page.select("#userCompany", String(generated.id));
        await page.click('#userForm button[type="submit"]');
        await page.waitForFunction(() => document.querySelector("#adminStatus").textContent.includes("сохранены"));
        assert.equal((await db.user.findUniqueOrThrow({ where: { id: colleague.id } })).companyId, generated.id);
        expectStatus(await client(base, "/api/company/metrics", { session: colleagueSession }), 401);
        await page.goto(base + "/admin#companiesSection", { waitUntil: "domcontentloaded" });
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForSelector("#companiesTable", { visible: true });
        assert.equal(await page.$eval("#usersSection", section => section.checkVisibility()), false);

        await t.test("administrator assigns objects, blocks accounts and reads the journal in Edge", async () => {
            await page.click(`[data-company-properties="${company.id}"]`);
            await page.waitForSelector("#companyPropertiesDialog[open] #propertyManager option");
            assert.equal(await page.$eval("#propertyManager", field => field.value), String(manager.id));
            await page.select("#propertyManager", "");
            await page.click("#saveCompanyPropertyManager");
            await page.waitForFunction(() => document.getElementById("companyPropertiesStatus").textContent === "Назначение сохранено.");
            assert.equal((await db.property.findUniqueOrThrow({ where: { id: property.id } })).managerId, null);
            await page.select("#propertyManager", String(manager.id));
            await page.click("#saveCompanyPropertyManager");
            await page.waitForFunction(() => document.getElementById("companyPropertiesStatus").textContent === "Назначение сохранено.");
            await page.click("#closeCompanyProperties");

            await page.click('[data-workspace] a[href="/admin#usersSection"]');
            await page.waitForSelector(`[data-user-id="${colleague.id}"]`, { visible: true });
            await page.click(`[data-user-id="${colleague.id}"]`);
            page.once("dialog", dialog => dialog.accept());
            await page.click("#toggleUserBlock");
            await page.waitForFunction(() => document.getElementById("adminStatus").textContent === "Аккаунт заблокирован.");
            assert.ok((await db.user.findUniqueOrThrow({ where: { id: colleague.id } })).blockedAt);
            await page.waitForSelector(`[data-user-id="${colleague.id}"]`, { visible: true });
            await page.click(`[data-user-id="${colleague.id}"]`);
            assert.equal(await page.$eval("#toggleUserBlock", button => button.textContent), "Разблокировать");
            page.once("dialog", dialog => dialog.accept());
            await page.click("#toggleUserBlock");
            await page.waitForFunction(() => document.getElementById("adminStatus").textContent === "Аккаунт разблокирован.");

            await page.click('[data-workspace] a[href="/admin#eventsSection"]');
            await page.waitForSelector("#eventRows tr", { visible: true });
            await page.select("#eventFilter", "ACCOUNT_BLOCKED");
            await page.waitForFunction(() => document.getElementById("eventRows").textContent.includes("Аккаунт заблокирован"));
            for (const width of [1440, 390, 320]) await assertLayout(page, width);
        });

        await t.test("owner can grant and revoke an object in Edge", async () => {
            const context = await browser.createBrowserContext();
            try {
                const ownerPage = await context.newPage();
                await ownerPage.setRequestInterception(true);
                ownerPage.on("request", request => new URL(request.url()).origin === base ? request.continue() : request.abort());
                await ownerPage.setViewport({ width: 390, height: 844 });
                await uiLogin(ownerPage, base, owner.email);
                await ownerPage.goto(base + "/pages/properties.html", { waitUntil: "domcontentloaded" });
                await ownerPage.waitForSelector("[data-property-manager]", { visible: true });
                await ownerPage.click("[data-property-manager]");
                await ownerPage.waitForFunction(() => !document.getElementById("assignPropertyManager").disabled);
                await ownerPage.type("#propertyManagerEmail", manager.email);
                await ownerPage.click("#assignPropertyManager");
                await ownerPage.waitForFunction(email => document.getElementById("currentPropertyManager").textContent.includes(email), {}, manager.email);
                assert.equal(await db.property.count({ where: { ownerId: owner.id, managerId: manager.id } }), 1);
                ownerPage.once("dialog", dialog => dialog.accept());
                await ownerPage.click("#clearPropertyManager");
                await ownerPage.waitForFunction(() => document.getElementById("currentPropertyManager").textContent === "Управляющий не назначен.");
                assert.equal(await db.property.count({ where: { ownerId: owner.id, managerId: manager.id } }), 0);
            } finally {
                await context.close();
            }
        });

        const managerPage = await browser.newPage();
        managerPage.setDefaultTimeout(7500);
        await managerPage.setViewport({ width: 1440, height: 900 });
        await managerPage.setRequestInterception(true);
        managerPage.on("request", request => {
            const url = new URL(request.url());
            if (url.origin !== base) return request.abort();
            if (url.pathname.startsWith("/api/")) calls.add(url.pathname);
            if (url.pathname === "/api/company/metrics" && failures.delete("GET /api/company/metrics")) {
                return request.respond({ status: 500, contentType: "application/json", body: "{}" });
            }
            return request.continue();
        });
        await uiLogin(managerPage, base, manager.email);
        assert.match(managerPage.url(), /\/company$/);
        assert.equal(await managerPage.title(), "Кабинет управляющей компании — Rental Manager");
        await managerPage.waitForSelector("#companyMetrics [data-block-retry]", { visible: true });
        await managerPage.waitForSelector("#portfolioRows a", { visible: true });
        await managerPage.click("#companyMetrics [data-block-retry]");
        await managerPage.waitForSelector("#companyMetrics [data-block-content]:not([hidden])", { visible: true });
        assert.deepEqual(await workspaceAppearance(managerPage), adminAppearance);

        await Promise.all([managerPage.waitForNavigation({ waitUntil: "domcontentloaded" }), managerPage.click("#portfolioRows a")]);
        await managerPage.waitForSelector("#propertyAddress", { visible: true });
        assert.equal(new URL(managerPage.url()).pathname, propertyPage);
        assert.equal(await managerPage.$eval("#propertyTitle", heading => heading.textContent), propertyBody.name);
        assert.equal(await managerPage.$eval("#propertyRent", value => value.textContent.replace(/\s/g, "")), "35000₽");
        for (const width of [1440, 1024, 768, 390, 320]) await assertLayout(managerPage, width);
        await managerPage.setViewport({ width: 390, height: 844 });
        await Promise.all([managerPage.waitForNavigation({ waitUntil: "domcontentloaded" }), managerPage.click("#editCompanyProperty")]);
        await managerPage.waitForSelector("#propertyModal.active", { visible: true });
        assert.equal(await managerPage.$eval("#propertyName", input => input.value), propertyBody.name);
        await managerPage.$eval("#propertyRent", input => { input.value = "36500"; });
        const [saveProperty] = await Promise.all([
            managerPage.waitForResponse(response => response.request().method() === "PUT" && response.url() === base + `/api/properties/${property.id}`),
            managerPage.click("#savePropertyButton")
        ]);
        assert.equal(saveProperty.status(), 200);
        await managerPage.waitForSelector("#propertyModal.active", { hidden: true });
        assert.equal(Number((await db.property.findUniqueOrThrow({ where: { id: property.id } })).rent), 36500);
        assert.equal((await managerPage.goto(base + "/admin", { waitUntil: "domcontentloaded" })).status(), 403);
        assert.equal(await managerPage.$eval("main h1", heading => heading.textContent), "Нет доступа к разделу");
        assert.equal(await managerPage.$("#userRows"), null);
        await Promise.all([managerPage.waitForNavigation({ waitUntil: "domcontentloaded" }), managerPage.click("#workspace .workspace-message a")]);
        await managerPage.waitForSelector("#portfolioRows a", { visible: true });
        assert.equal(new URL(managerPage.url()).pathname, "/company");
        for (const width of [390, 320]) await assertLayout(managerPage, width);
        await managerPage.click(menuToggle);
        assert.equal(await managerPage.$eval(menuToggle, button => button.getAttribute("aria-expanded")), "true");
        assert.equal(await managerPage.$eval('[data-workspace] a[href="/pages/properties.html"]', link => link.checkVisibility()), true);
        assert.deepEqual([...calls].filter(path => ![
            "/api/admin/users", "/api/admin/companies", "/api/admin/events", companyAssignments, companyAssignment,
            `/api/admin/users/${colleague.id}`, `/api/admin/users/${colleague.id}/block`,
            `/api/admin/companies/${generated.id}`, "/api/auth/login", "/api/company/metrics",
            "/api/company/properties", "/api/properties", `/api/properties/${property.id}`
        ].includes(path)), []);

        await t.test("new finance, support and monitoring workflows work in Edge", async () => {
            await managerPage.setViewport({ width: 390, height: 844 });
            await managerPage.goto(base + "/expenses", { waitUntil: "domcontentloaded" });
            await managerPage.waitForFunction(() => !document.getElementById("newExpense").disabled);
            await managerPage.click("#newExpense");
            await managerPage.type('#expenseForm [name="amount"]', "480.35");
            await managerPage.click('#expenseForm [type="submit"]');
            await managerPage.waitForSelector("#expenseDescriptionError:not(:empty)", { visible: true });
            await managerPage.type('#expenseForm [name="description"]', "Замена лампы");
            await managerPage.click('#expenseForm [type="submit"]');
            await managerPage.waitForFunction(() => document.getElementById("expenseRows").textContent.includes("Замена лампы"));
            await assertLayout(managerPage, 320);

            await managerPage.goto(base + "/pages/payments.html", { waitUntil: "domcontentloaded" });
            const paymentButton = `[data-payment="${receiptPayment.id}"]`;
            await managerPage.waitForSelector(paymentButton);
            await managerPage.click(paymentButton);
            await managerPage.$eval('#receiptForm [name="amount"]', field => { field.value = "100.45"; });
            await managerPage.click('#receiptForm [type="submit"]');
            await managerPage.waitForFunction(() => document.getElementById("receiptNotice").textContent === "Оплата записана.");
            assert.match(await managerPage.$eval("#receiptBalance", item => item.textContent.replace(/\s/g, "")), /30100,7/);

            await managerPage.goto(base + "/support", { waitUntil: "domcontentloaded" });
            for (const width of [1440, 390, 320]) {
                await assertLayout(managerPage, width);
                const [subject, message, send] = await managerPage.$$eval(
                    '#submitSupport [name="subject"], #submitSupport [name="description"], #submitSupport button[type="submit"]',
                    fields => fields.map(field => {
                        const { left, top, bottom, width, height } = field.getBoundingClientRect();
                        return { left, top, bottom, width, height };
                    })
                );
                assert.ok(subject.bottom < message.top && message.bottom < send.top, `Form order at ${width}px`);
                assert.equal(subject.left, message.left);
                assert.equal(subject.width, message.width);
                assert.ok(message.width >= (width > 640 ? 680 : 200) && message.height >= 240);
                if (width <= 640) assert.equal(send.width, message.width);
            }
            const subject = `Вопрос по оплатам ${prefix}`;
            await managerPage.type('#submitSupport [name="subject"]', subject);
            await managerPage.type('#submitSupport [name="description"]', "Как посмотреть остаток?");
            await managerPage.click('#submitSupport [type="submit"]');
            const ticket = await managerPage.waitForFunction(() => document.getElementById("supportNotice").textContent.includes("отправлено"))
                .then(() => db.supportTicket.findFirstOrThrow({ where: { subject, authorId: manager.id } }));
            await assertLayout(managerPage, 320);

            const context = await browser.createBrowserContext();
            try {
                const adminPage = await context.newPage();
                await adminPage.setRequestInterception(true);
                adminPage.on("request", request => new URL(request.url()).origin === base ? request.continue() : request.abort());
                await adminPage.setViewport({ width: 390, height: 844 });
                await uiLogin(adminPage, base, admin.email);
                await adminPage.goto(base + "/admin#supportSection", { waitUntil: "domcontentloaded" });
                await adminPage.waitForSelector(`[data-admin-ticket="${ticket.id}"]`, { visible: true });
                await adminPage.click(`[data-admin-ticket="${ticket.id}"]`);
                await adminPage.select('#adminTicketForm [name="status"]', "RESOLVED");
                await adminPage.type('#adminTicketForm [name="response"]', "Остаток указан в реестре платежей.");
                await adminPage.click('#adminTicketForm [type="submit"]');
                await adminPage.waitForFunction(() => document.getElementById("ticketNotice").textContent === "Обращение обновлено.");
                await assertLayout(adminPage, 320);
                await adminPage.goto(base + "/admin#monitorSection", { waitUntil: "domcontentloaded" });
                await adminPage.waitForFunction(() => document.getElementById("monitorDatabase").textContent === "Доступна");
                await assertLayout(adminPage, 320);
            } finally {
                await context.close();
            }
            await managerPage.click("#refreshMySupport");
            await managerPage.waitForFunction(id => document.querySelector(`[data-ticket="${id}"]`)?.closest("tr").textContent.includes("Закрыто"), {}, ticket.id);
            await managerPage.click(`[data-ticket="${ticket.id}"]`);
            assert.equal(await managerPage.$eval("#myTicketResponse", item => item.textContent), "Остаток указан в реестре платежей.");
        });

        await t.test("company navigation keeps the same visual scale and brand", async () => {
            const paths = ["/company", propertyPage, "/pages/properties.html", "/pages/tenants.html",
                "/pages/contracts.html", "/pages/payments.html", "/pages/requests.html", "/pages/settings.html", "/rentals/manage"];
            for (const width of [1440, 390, 320]) {
                await assertLayout(managerPage, width);
                await managerPage.goto(base + "/company", { waitUntil: "domcontentloaded" });
                const baseline = await workspaceAppearance(managerPage);
                for (const path of paths.slice(1)) {
                    const response = await managerPage.goto(base + path, { waitUntil: "domcontentloaded" });
                    assert.ok([200, 304].includes(response.status()), `${path}: HTTP ${response.status()}`);
                    assert.deepEqual(await workspaceAppearance(managerPage), baseline, `${path} at ${width}px`);
                    assert.ok(await managerPage.$('head link[href="/css/workspace-layout.css"]'));
                    await assertLayout(managerPage, width);
                    if (path === "/pages/contracts.html" && width < 640) {
                        assert.ok(await managerPage.$eval(".contracts-search input", input =>
                            parseInt(getComputedStyle(input).paddingInlineStart, 10) >= 34
                            && getComputedStyle(input).fontSize === "16px"));
                    }
                }
            }

            for (const zoom of [.8, 1, 1.25]) {
                const viewport = { width: Math.round(1440 / zoom), height: Math.round(900 / zoom), deviceScaleFactor: zoom };
                await managerPage.setViewport(viewport);
                await managerPage.goto(base + "/company", { waitUntil: "domcontentloaded" });
                const baseline = await workspaceAppearance(managerPage);
                await managerPage.goto(base + "/pages/contracts.html", { waitUntil: "domcontentloaded" });
                assert.deepEqual(await workspaceAppearance(managerPage), baseline);
                assert.ok(Math.abs(await managerPage.evaluate(() => devicePixelRatio) - zoom) < .001);
            }

            await managerPage.setViewport({ width: 1440, height: 900 });
            await managerPage.click("#themeToggle");
            await managerPage.waitForFunction(() => document.documentElement.dataset.theme === "dark");
            const darkTheme = await workspaceAppearance(managerPage);
            assert.equal(adminAppearance.accent, "#b54b1e");
            assert.equal(darkTheme.accent, "#f99e6d");
            await managerPage.goto(base + "/company", { waitUntil: "domcontentloaded" });
            assert.deepEqual(await workspaceAppearance(managerPage), darkTheme);
            await managerPage.click("#themeToggle");
            await managerPage.waitForFunction(() => document.documentElement.dataset.theme === "light");
        });

        await t.test("workspace chrome is present before scripts run", async () => {
            await managerPage.setJavaScriptEnabled(false);
            try {
                for (const path of ["/company", propertyPage, "/pages/contracts.html", "/pages/settings.html", "/rentals/manage"]) {
                    await managerPage.goto(base + path, { waitUntil: "load" });
                    assert.equal(await managerPage.$$eval(".workspace-sidebar, .topbar", elements => elements.length), 2);
                    assert.equal(await managerPage.$('aside.sidebar'), null);
                    assert.ok(await managerPage.$('nav.workspace-nav [aria-current]') || await managerPage.$('.workspace-account [aria-current]'));
                    assert.equal(await managerPage.$eval('.workspace-nav a[href="/pages/analytics.html"] svg', svg => svg.firstElementChild?.localName), "path");
                    assert.equal((await workspaceAppearance(managerPage)).accent, "#b54b1e");
                }
                await managerPage.goto(base + "/company", { waitUntil: "load" });
                assert.equal(await managerPage.$eval("#companyTitle", element => element.textContent), company.name);
            } finally {
                await managerPage.setJavaScriptEnabled(true);
            }
        });

        await t.test("motion respects reduced motion and keeps the mobile content in place", async () => {
            await managerPage.setViewport({ width: 390, height: 844 });
            await managerPage.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
            await managerPage.goto(base + "/company", { waitUntil: "domcontentloaded" });
            const heroAnimation = () => managerPage.$eval(".workspace-company-intro", element => getComputedStyle(element, "::before").animationName);
            assert.equal(await heroAnimation(), "workspace-photo-in");
            const top = () => managerPage.$eval("#workspace", element => element.getBoundingClientRect().top);
            const position = await top();
            await managerPage.click(menuToggle);
            assert.equal(await top(), position);
            assert.equal(await managerPage.$eval("#workspaceMenu", element => getComputedStyle(element).animationName), "workspace-rise");
            await managerPage.keyboard.press("Escape");
            assert.equal(await managerPage.$eval(menuToggle, button => button.getAttribute("aria-expanded")), "false");
            await managerPage.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
            assert.equal(await heroAnimation(), "none");
            await managerPage.click(menuToggle);
            assert.equal(await managerPage.$eval("#workspaceMenu", element => getComputedStyle(element).animationName), "none");
            assert.equal(await top(), position);
        });

        await t.test("owner and tenant keep their existing appearance", async () => {
            for (const user of [owner, tenant]) {
                const separate = await browser.createBrowserContext();
                try {
                    const rolePage = await separate.newPage();
                    await rolePage.setRequestInterception(true);
                    rolePage.on("request", request => new URL(request.url()).origin === base ? request.continue() : request.abort());
                    await uiLogin(rolePage, base, user.email);
                    assert.equal(await rolePage.$(".workspace-theme"), null);
                    assert.equal(await rolePage.$("img.brand-mark"), null);
                } finally {
                    await separate.close();
                }
            }
        });
    } else {
        t.diagnostic("BROWSER_PATH is unset. Browser scenarios were skipped.");
    }

    expectStatus(await assign(manager, other.id), 200);
    expectStatus(await client(base, "/api/company/metrics", { session: managerSession }), 401);
    expectStatus(await client(base, propertyPage, { session: managerSession }), 302);
    const updatedManagerSession = await login(base, manager.email);
    expectStatus(await client(base, propertyPage, { session: updatedManagerSession }), 404);
    expectStatus(await client(base, "/api/properties", { session: updatedManagerSession }), 200);

    expectStatus(await assign(owner, null), 200);
    expectStatus(await client(base, "/api/auth/me", { session: ownerSession }), 401);
    const updatedOwnerSession = await login(base, owner.email);
    assert.equal(expectStatus(await client(base, "/api/auth/me", { session: updatedOwnerSession }), 200).user.role, "MANAGER");
});
