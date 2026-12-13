import "dotenv/config";

import express from "express";
import cors from "cors";
import bcrypt from "bcryptjs";
import path from "path";
import { readFile } from "node:fs/promises";
import createPaymentsRouter from "./routes/payments.js";
import createRequestsRouter from "./routes/requests.js";
import createMessagesRouter from "./routes/messages.js";
import createAnalyticsRouter from "./routes/analytics.js";
import createRentalsRouter from "./routes/rentals.js";
import { fileURLToPath } from "url";
import { createAuth, requireRole } from "./auth.js";
import createAccountsRouter, { normalizeEmail, validNewPassword } from "./routes/accounts.js";
import { renderContractPdf } from "./rental/contract-pdf.js";
import { createRateLimiter } from "./rate-limit.js";
import { createAdminRouter, createCompanyRouter } from "./routes/workspaces.js";
import { createPropertyManagementRouter } from "./routes/property-management.js";
import createExpensesRouter from "./routes/expenses.js";
import { createSupportRouter } from "./routes/support.js";
import { createMonitor } from "./monitor.js";
import { paymentBalance, rubles, utcDay } from "./finance.js";
import { contractScope, propertyScope, tenantScope, writePortfolio } from "./portfolio.js";
import { sendWorkspace, sendWorkspaceMessage, sendWorkspaceSection } from "./workspace-views.js";

import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const app = express();

const PORT = Number(process.env.PORT || 3000);

const JWT_SECRET = process.env.JWT_SECRET;

const __filename = import.meta.url
    ? fileURLToPath(import.meta.url)
    : path.join(process.cwd(), "server", "server.js");

const __dirname =
    path.dirname(__filename);

const clientPath =
    path.join(__dirname, "..", "client");

if (!JWT_SECRET || JWT_SECRET.length < 32 || JWT_SECRET === "replace-with-a-random-secret-at-least-32-characters") {

    console.error(
        "Ошибка: укажите случайный JWT_SECRET длиной не менее 32 символов в .env"
    );

    process.exit(1);

}

if (!process.env.DATABASE_URL) {

    console.error(
        "Ошибка: DATABASE_URL не найден в .env"
    );

    process.exit(1);

}

const adapter = new PrismaPg({

    connectionString:
        process.env.DATABASE_URL

});

const prisma = new PrismaClient({

    adapter

});

const auth = createAuth(prisma, JWT_SECRET);
const { authenticateToken, pageAccount } = auth;
const limiter = createRateLimiter(prisma);
const monitor = createMonitor(prisma);
const requirePortfolio = requireRole("OWNER", "MANAGER");
const auditedApiAreas = new Set(["admin", "company", "properties", "tenants", "contracts", "payments", "requests",
    "analytics", "rentals", "messages", "tenant", "users", "expenses", "support"]);
const portfolioApiAreas = new Set(["admin", "company", "properties", "tenants", "contracts", "payments", "requests", "rentals", "expenses"]);

if (process.env.TRUST_PROXY) {
    app.set("trust proxy", process.env.TRUST_PROXY);
} else if (process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    app.set("trust proxy", 1);
}

app.disable("x-powered-by");
app.use((req, res, next) => {
    res.set({
        "Content-Security-Policy": "frame-ancestors 'none'", "X-Frame-Options": "DENY",
        "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin"
    });
    const [, prefix, area] = req.path.toLowerCase().split("/");
    const operation = prefix === "api" && auditedApiAreas.has(area) ? area : ["admin", "company"].includes(prefix) ? prefix : null;
    res.on("finish", () => {
        monitor.record(res.statusCode);
        const scopedMissing = res.statusCode === 404 && (req.user || operation === "company") && portfolioApiAreas.has(operation);
        if (res.statusCode !== 403 && !scopedMissing && !(operation && res.statusCode === 401)) return;
        prisma.securityEvent.create({
            data: { type: "ACCESS_DENIED", actorId: req.user?.id, operation: `${req.method}:${operation ?? "protected"}:${res.statusCode}` }
        }).catch(error => console.error("Не удалось записать событие безопасности", error?.code ?? ""));
    });
    next();
});

const sendView = (res, file) => res.sendFile(path.join(__dirname, "views", file));
const protectedPage = (roles, render, { company = false, property: scopedProperty = false } = {}) => async (req, res) => {
    res.set("Cache-Control", "no-store");
    const account = await pageAccount(req);
    if (!account) return res.redirect("/pages/login.html?next=" + encodeURIComponent(req.path));
    req.user = account;
    if (!roles.includes(account.role) || (company && !account.company)) {
        return sendWorkspaceMessage(res, account, 403);
    }
    if (scopedProperty) {
        const id = Number(req.params.id);
        const property = Number.isInteger(id) && id > 0 && id <= 2147483647 && await prisma.property.findFirst({
            where: { id, ...propertyScope(account) }, select: { id: true }
        });
        if (!property) return sendWorkspaceMessage(res, account, 404);
    }
    return render(res, req, account);
};

const portfolioRoles = ["OWNER", "MANAGER"];
const isCompanyMember = account => account?.role === "MANAGER" && Boolean(account.company);
const showRentals = res => sendView(res, "rentals.html");
const showWorkspace = page => (res, req, account) => sendWorkspace(res, page, account, req.path);
async function showPortfolio(res, req, account, file) {
    if (!isCompanyMember(account) && account.role !== "ADMIN") return res.sendFile(file);
    return sendWorkspaceSection(res, await readFile(file, "utf8"), account, req.path);
}
app.get("/admin", protectedPage(["ADMIN"], showWorkspace("admin")));
app.get("/company", protectedPage(["MANAGER"], showWorkspace("company"), { company: true }));
app.get("/company/properties/:id", protectedPage(["MANAGER"], showWorkspace("company-property"),
    { company: true, property: true }));
app.get("/expenses", protectedPage(portfolioRoles, showWorkspace("expenses")));
app.get("/support", protectedPage(["OWNER", "MANAGER", "TENANT"], showWorkspace("support")));
app.get("/tenant/rentals", protectedPage(["TENANT"], showRentals));
app.get("/rentals/manage", protectedPage(portfolioRoles, (res, req, account) =>
    showPortfolio(res, req, account, path.join(__dirname, "views", "rentals.html"))));
app.get(["properties", "tenants", "contracts", "payments", "requests", "analytics"].map(page => `/pages/${page}.html`),
    protectedPage(portfolioRoles, (res, req, account) =>
        showPortfolio(res, req, account, path.join(clientPath, "pages", path.basename(req.path).toLowerCase()))));
app.get("/pages/settings.html", async (req, res, next) => {
    const account = await pageAccount(req);
    res.set("Cache-Control", "private, no-store");
    if (!isCompanyMember(account) && account?.role !== "ADMIN") return next();
    return showPortfolio(res, req, account, path.join(clientPath, "pages", "settings.html"));
});
app.get(["/", "/index.html"], async (req, res, next) => {
    const account = await pageAccount(req);
    if (account?.role === "ADMIN") return res.redirect("/admin");
    if (account?.role === "MANAGER" && account.company) return res.redirect("/company");
    if (account?.role === "TENANT") return res.redirect("/pages/tenantDashboard.html");
    next();
});

app.use(cors());

app.use(express.json({ limit: "6mb" }));

app.get("/assets/rental-pdf/:file", (req, res) => {
    const file = req.params.file;
    if (file !== "pdf.mjs" && file !== "pdf.worker.mjs") return res.sendStatus(404);
    if (typeof import.meta.resolve === "function") {
        return res.sendFile(fileURLToPath(import.meta.resolve(`pdfjs-dist/build/${file}`)));
    }
    return res.sendFile(path.join(__dirname, "node_modules", "pdfjs-dist", "build", file));
});

app.use(
    express.static(clientPath)
);

app.get(
    "/",
    (req, res) => {

        res.sendFile(
            path.join(
                clientPath,
                "index.html"
            )
        );

    }
);

app.use("/api/auth", createAccountsRouter(prisma, auth, limiter));
app.use("/api/properties", createPropertyManagementRouter(prisma, auth));

app.get(
    "/api/users",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res) => {

        try {

            const users =
                await prisma.user.findMany({
                    where: { workspace: null },

                    orderBy: {

                        id:
                            "asc"

                    },

                    select: {

                        id: true,
                        name: true,
                        email: true,
                        role: true,
                        createdAt: true

                    }

                });

            res.json(users);

        } catch (error) {

            console.error(
                "Ошибка получения пользователей:",
                error
            );

            res.status(500).json({

                message:
                    "Ошибка при получении пользователей"

            });

        }

    }
);

app.get(
    "/api/properties",
    authenticateToken,
    requirePortfolio,
    async (req, res) => {

        try {

            const properties =
                await prisma.property.findMany({

                    where: {

                        ...propertyScope(req.user)

                    },

                    orderBy: {

                        id:
                            "asc"

                    },

                    include: {

                        tenant: {

                            select: {

                                id: true,

                                fullName: true,

                                email: true,

                                phone: true,

                                status: true

                            }

                        }

                    }

                });

            res.json(properties);

        } catch (error) {

            console.error(
                "Ошибка получения объектов:",
                error
            );

            res.status(500).json({

                message:
                    "Ошибка при получении объектов"

            });

        }

    }
);

app.get(
    "/api/properties/:id",
    authenticateToken,
    requirePortfolio,
    async (req, res) => {

        try {

            const id =
                Number(
                    req.params.id
                );

            if (
                Number.isNaN(id)
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный ID объекта"

                });

            }

            const property =
                await prisma.property.findFirst({

                    where: {

                        id,

                        ...propertyScope(req.user)

                    },

                    include: {

                        tenant: {

                            select: {

                                id: true,

                                fullName: true,

                                email: true,

                                phone: true,

                                passportSeries: true,

                                passportNumber: true,

                                passportIssuedAt: true,

                                status: true,

                                notes: true

                            }

                        }

                    }

                });

            if (!property) {

                return res.status(404).json({

                    message:
                        "Объект не найден"

                });

            }

            res.json(property);

        } catch (error) {

            console.error(
                "Ошибка получения объекта:",
                error
            );

            res.status(500).json({

                message:
                    "Ошибка сервера"

            });

        }

    }
);

app.post(
    "/api/properties",
    authenticateToken,
    requireRole("OWNER"),
    writePortfolio(prisma, auth, async (req, res, db) => {

        try {

            const {

                name,
                address,
                type,
                area,
                rooms,
                floor,
                rent,
                status,
                tenantName

            } = req.body;

            if (
                !name ||
                !address ||
                !type ||
                area === undefined ||
                rooms === undefined ||
                floor === undefined ||
                rent === undefined ||
                !status
            ) {

                return res.status(400).json({

                    message:
                        "Заполните все обязательные поля"

                });

            }

            const allowedTypes = [

                "APARTMENT",
                "HOUSE",
                "COMMERCIAL"

            ];

            const allowedStatuses = [

                "RENTED",
                "AVAILABLE",
                "MAINTENANCE"

            ];

            if (
                !allowedTypes.includes(type)
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный тип недвижимости"

                });

            }

            if (
                !allowedStatuses.includes(status)
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный статус объекта"

                });

            }

            const property =
                await db.property.create({

                    data: {

                        name:
                            name.trim(),

                        address:
                            address.trim(),

                        type,

                        area:
                            Number(area),

                        rooms:
                            Number(rooms),

                        floor:
                            Number(floor),

                        rent:
                            Number(rent),

                        status,

                        tenantName:
                            tenantName
                                ? tenantName.trim()
                                : null,

                        ownerId: req.user.id

                    }

                });

            res.status(201).json({

                message:
                    "Объект успешно добавлен",

                property

            });

        } catch (error) {

            console.error(
                "Ошибка создания объекта:",
                error
            );

            res.status(500).json({

                message:
                    "Ошибка при создании объекта"

            });

        }

    })
);

app.put(
    "/api/properties/:id",
    authenticateToken,
    requirePortfolio,
    writePortfolio(prisma, auth, async (req, res, db) => {

        try {

            const id =
                Number(
                    req.params.id
                );

            if (
                Number.isNaN(id)
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный ID объекта"

                });

            }

            const existingProperty =
                await db.property.findFirst({

                    where: {

                        id,

                        ...propertyScope(req.user)

                    }

                });

            if (!existingProperty) {

                return res.status(404).json({

                    message:
                        "Объект не найден"

                });

            }

            const {

                name,
                address,
                type,
                area,
                rooms,
                floor,
                rent,
                status,
                tenantName

            } = req.body;

            const allowedTypes = [

                "APARTMENT",
                "HOUSE",
                "COMMERCIAL"

            ];

            const allowedStatuses = [

                "RENTED",
                "AVAILABLE",
                "MAINTENANCE"

            ];

            if (
                type &&
                !allowedTypes.includes(type)
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный тип недвижимости"

                });

            }

            if (
                status &&
                !allowedStatuses.includes(status)
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный статус объекта"

                });

            }

            const property =
                await db.property.update({

                    where: {

                        id

                    },

                    data: {

                        ...(name !== undefined && {

                            name:
                                name.trim()

                        }),

                        ...(address !== undefined && {

                            address:
                                address.trim()

                        }),

                        ...(type !== undefined && {

                            type

                        }),

                        ...(area !== undefined && {

                            area:
                                Number(area)

                        }),

                        ...(rooms !== undefined && {

                            rooms:
                                Number(rooms)

                        }),

                        ...(floor !== undefined && {

                            floor:
                                Number(floor)

                        }),

                        ...(rent !== undefined && {

                            rent:
                                Number(rent)

                        }),

                        ...(status !== undefined && {

                            status

                        }),

                        ...(tenantName !== undefined && {

                            tenantName:
                                tenantName
                                    ? tenantName.trim()
                                    : null

                        })

                    }

                });

            res.json({

                message:
                    "Объект успешно обновлён",

                property

            });

        } catch (error) {

            if (rentalConstraint(error)) return res.status(409).json({ message: "Изменение противоречит действующему электронному договору" });
            console.error(
                "Ошибка изменения объекта:",
                error
            );

            res.status(500).json({

                message:
                    "Ошибка при изменении объекта"

            });

        }

    })
);

app.delete(
    "/api/properties/:id",
    authenticateToken,
    requireRole("OWNER"),
    writePortfolio(prisma, auth, async (req, res, db) => {

        try {

            const id =
                Number(
                    req.params.id
                );

            if (
                Number.isNaN(id)
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный ID объекта"

                });

            }

            const existingProperty =
                await db.property.findFirst({

                    where: {

                        id,

                        ...propertyScope(req.user)

                    }

                });

            if (!existingProperty) {

                return res.status(404).json({

                    message:
                        "Объект не найден"

                });

            }

            await db.property.delete({

                where: {

                    id

                }

            });

            res.json({

                message:
                    "Объект успешно удалён"

            });

        } catch (error) {

            if (rentalConstraint(error)) return res.status(409).json({ message: "Нельзя удалить объект, пока с ним связан электронный договор" });
            console.error(
                "Ошибка удаления объекта:",
                error
            );

            res.status(500).json({

                message:
                    "Ошибка при удалении объекта"

            });

        }

    })
);

app.get(
    "/api/tenants",
    authenticateToken,
    requirePortfolio,
    async (req, res) => {

        try {

            const tenants =
                await prisma.tenant.findMany({

                    where: {

                        ...tenantScope(req.user)

                    },

                    orderBy: {

                        id:
                            "desc"

                    },

                    include: {

                        properties: {
                            where: propertyScope(req.user),

                            select: {

                                id: true,

                                name: true,

                                address: true,

                                type: true,

                                rent: true,

                                status: true

                            }

                        }

                    }

                });

            if (req.query.includeUsers === "1") {
                const linkedUserIds = new Set(
                    tenants.map((t) => t.userId).filter(Boolean)
                );
                const registeredUsers = await prisma.user.findMany({
                    where: {
                        role: "TENANT",
                        workspace: null,
                        blockedAt: null,
                        ...(linkedUserIds.size ? { id: { notIn: [...linkedUserIds] } } : {})
                    },
                    orderBy: { name: "asc" },
                    select: { id: true, name: true, email: true }
                });
                const combined = [
                    ...tenants,
                    ...registeredUsers.map((u) => ({
                        id: `user:${u.id}`,
                        userId: u.id,
                        fullName: u.name,
                        email: u.email,
                        status: "ACTIVE",
                        isRegisteredUser: true
                    }))
                ];
                return res.json(combined);
            }

            res.json(tenants);

        } catch (error) {

            console.error(
                "Ошибка получения арендаторов:",
                error
            );

            res.status(500).json({

                message:
                    "Ошибка при получении арендаторов"

            });

        }

    }
);

app.get(
    "/api/tenants/:id",
    authenticateToken,
    requirePortfolio,
    async (req, res) => {

        try {

            const id =
                Number(
                    req.params.id
                );

            if (
                Number.isNaN(id)
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный ID арендатора"

                });

            }

            const tenant =
                await prisma.tenant.findFirst({

                    where: {

                        id,

                        ...tenantScope(req.user)

                    },

                    include: {

                        properties: {
                            where: propertyScope(req.user),

                            select: {

                                id: true,

                                name: true,

                                address: true,

                                type: true,

                                rent: true,

                                status: true

                            }

                        }

                    }

                });

            if (!tenant) {

                return res.status(404).json({

                    message:
                        "Арендатор не найден"

                });

            }

            res.json(tenant);

        } catch (error) {

            console.error(
                "Ошибка получения арендатора:",
                error
            );

            res.status(500).json({

                message:
                    "Ошибка сервера"

            });

        }

    }
);

app.post(
    "/api/tenants/:id/account",
    authenticateToken,
    requirePortfolio,
    writePortfolio(prisma, auth, async (req, res, db) => {
        try {
            const tenantId = Number(req.params.id);
            const { password } = req.body;

            if (!["OWNER", "MANAGER"].includes(req.user.role)) {
                return res.status(403).json({
                    message: "Недостаточно прав для создания аккаунта"
                });
            }

            if (!Number.isInteger(tenantId) || tenantId <= 0) {
                return res.status(400).json({
                    message: "Некорректный ID арендатора"
                });
            }

            if (!validNewPassword(password)) {
                return res.status(400).json({
                    message: "Пароль должен содержать минимум 6 символов и занимать не более 72 байт"
                });
            }

            const tenant = await db.tenant.findFirst({
                where: {
                    id: tenantId,
                    ...tenantScope(req.user, true)
                }
            });

            if (!tenant) {
                return res.status(404).json({
                    message: "Арендатор не найден"
                });
            }

            if (tenant.userId) {
                return res.status(409).json({
                    message: "У арендатора уже есть аккаунт"
                });
            }

            const email = normalizeEmail(tenant.email);
            if (!email) return res.status(400).json({ message: "Сначала укажите действительный email арендатора" });

            const existingUser = await db.user.findUnique({
                where: {
                    email
                }
            });

            if (existingUser) {
                return res.status(409).json({
                    message: "Пользователь с таким email уже существует"
                });
            }

            const passwordHash = await bcrypt.hash(password, 10);

            const user = await (async tx => {
                const createdUser = await tx.user.create({
                    data: {
                        name: tenant.fullName,
                        email,
                        passwordHash,
                        role: "TENANT"
                    },
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        role: true
                    }
                });

                await tx.tenant.update({
                    where: {
                        id: tenantId
                    },
                    data: {
                        userId: createdUser.id
                    }
                });

                return createdUser;
            })(db);

            return res.status(201).json({
                message: "Аккаунт арендатора успешно создан",
                user
            });
        } catch (error) {
            console.error("Ошибка создания аккаунта арендатора:", error);

            if (error?.code === "P2002") {
                return res.status(409).json({
                    message: "Аккаунт с таким email уже существует"
                });
            }

            return res.status(500).json({
                message: "Не удалось создать аккаунт арендатора"
            });
        }
    })
);

app.post(
    "/api/tenants/:id/reset-password",
    authenticateToken,
    requirePortfolio,
    writePortfolio(prisma, auth, async (req, res, db) => {
        try {
            const tenantId = Number(req.params.id);
            const { password } = req.body ?? {};
            if (!["OWNER", "MANAGER"].includes(req.user.role)) {
                return res.status(403).json({ message: "Недостаточно прав" });
            }
            if (!Number.isInteger(tenantId) || tenantId <= 0) {
                return res.status(400).json({ message: "Некорректный ID арендатора" });
            }
            if (!validNewPassword(password)) {
                return res.status(400).json({
                    message: "Пароль должен содержать минимум 6 символов и занимать не более 72 байт"
                });
            }
            const tenant = await db.tenant.findFirst({
                where: { id: tenantId, ...tenantScope(req.user, true) },
                select: { id: true, userId: true }
            });
            if (!tenant) {
                return res.status(404).json({ message: "Арендатор не найден" });
            }
            if (!tenant.userId) {
                return res.status(400).json({ message: "У арендатора ещё нет учётной записи" });
            }
            const passwordHash = await bcrypt.hash(password, 10);
            await db.user.update({
                where: { id: tenant.userId },
                data: { passwordHash }
            });
            return res.json({ message: "Пароль арендатора обновлён" });
        } catch (error) {
            console.error("Ошибка сброса пароля арендатора:", error);
            return res.status(500).json({ message: "Не удалось сбросить пароль" });
        }
    })
);

app.post(
    "/api/tenants",
    authenticateToken,
    requirePortfolio,
    writePortfolio(prisma, auth, async (req, res, db) => {

        try {

            const {

                fullName,
                email,
                phone,
                passportSeries,
                passportNumber,
                passportIssuedAt,
                status,
                notes,
                propertyId,
                password

            } = req.body;

            if (
                !fullName ||
                !fullName.trim()
            ) {

                return res.status(400).json({

                    message:
                        "Введите ФИО арендатора"

                });

            }

            if (
                email &&
                !/^[^\s@]+@[^\s@]+\.[^\s@]+$/
                    .test(email.trim())
            ) {

                return res.status(400).json({

                    message:
                        "Введите корректный email"

                });

            }

            const allowedStatuses = [

                "ACTIVE",
                "INACTIVE"

            ];

            const tenantStatus =
                status ||
                "ACTIVE";

            if (
                !allowedStatuses.includes(
                    tenantStatus
                )
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный статус арендатора"

                });

            }

            let parsedPassportDate =
                null;

            if (
                passportIssuedAt
            ) {

                const date =
                    new Date(
                        `${passportIssuedAt}T00:00:00`
                    );

                if (
                    Number.isNaN(
                        date.getTime()
                    )
                ) {

                    return res.status(400).json({

                        message:
                            "Некорректная дата выдачи паспорта"

                    });

                }

                const currentYear =
                    new Date().getFullYear();

                const year =
                    date.getFullYear();

                if (
                    year < 1900 ||
                    year > currentYear
                ) {

                    return res.status(400).json({

                        message:
                            "Некорректный год выдачи паспорта"

                    });

                }

                parsedPassportDate =
                    date;

            }

            let property =
                null;

            if (
                propertyId !== undefined &&
                propertyId !== null &&
                propertyId !== ""
            ) {

                const numericPropertyId =
                    Number(
                        propertyId
                    );

                if (
                    Number.isNaN(
                        numericPropertyId
                    )
                ) {

                    return res.status(400).json({

                        message:
                            "Некорректный ID объекта"

                    });

                }

                property =
                    await db.property.findFirst({

                        where: {

                            id:
                                numericPropertyId,

                            ...propertyScope(req.user)

                        }

                    });

                if (!property) {

                    return res.status(404).json({

                        message:
                            "Объект не найден"

                    });

                }

                if (
                    property.tenantId
                ) {

                    return res.status(409).json({

                        message:
                            "Этот объект уже закреплён за другим арендатором"

                    });

                }

            }

            if (!property && req.user.role === "MANAGER") {
                return res.status(400).json({ message: "Выберите назначенный вам объект" });
            }

            const trimmedPassword = typeof password === "string" ? password : "";
            const normalizedEmail = email ? email.trim().toLowerCase() : null;

            if (trimmedPassword) {
                if (!normalizedEmail) {
                    return res.status(400).json({
                        message: "Для создания учётной записи укажите email арендатора"
                    });
                }
                if (!validNewPassword(trimmedPassword)) {
                    return res.status(400).json({
                        message: "Пароль должен содержать минимум 6 символов и занимать не более 72 байт"
                    });
                }
                const existingUser = await db.user.findUnique({
                    where: { email: normalizedEmail }
                });
                if (existingUser) {
                    return res.status(409).json({
                        message: "Пользователь с таким email уже существует"
                    });
                }
            }

            const tenant =
                await (async (tx) => {
                    let createdUserId = null;
                    if (trimmedPassword && normalizedEmail) {
                        const passwordHash = await bcrypt.hash(trimmedPassword, 10);
                        const createdUser = await tx.user.create({
                            data: {
                                name: fullName.trim(),
                                email: normalizedEmail,
                                passwordHash,
                                role: "TENANT"
                            },
                            select: { id: true }
                        });
                        createdUserId = createdUser.id;
                    }

                    const createdTenant =
                        await tx.tenant.create({

                            data: {

                                fullName:
                                    fullName.trim(),

                                email: normalizedEmail,

                                phone:
                                    phone
                                        ? phone.trim()
                                        : null,

                                passportSeries:
                                    passportSeries
                                        ? passportSeries.trim()
                                        : null,

                                passportNumber:
                                    passportNumber
                                        ? passportNumber.trim()
                                        : null,

                                passportIssuedAt:
                                    parsedPassportDate,

                                status:
                                    tenantStatus,

                                notes:
                                    notes
                                        ? notes.trim()
                                        : null,

                                ownerId: property?.ownerId ?? req.user.id,
                                userId: createdUserId

                            }

                        });

                    if (property) {

                        await tx.property.update({

                            where: {

                                id:
                                    property.id

                            },

                            data: {

                                tenantId:
                                    createdTenant.id,

                                tenantName:
                                    createdTenant.fullName,

                                status:
                                    "RENTED"

                            }

                        });

                    }

                    return createdTenant;

                })(db);

            res.status(201).json({

                message:
                    "Арендатор успешно добавлен",

                tenant

            });

        } catch (error) {

            console.error(
                "Ошибка создания арендатора:",
                error
            );

            res.status(500).json({

                message:
                    "Ошибка при создании арендатора"

            });

        }

    })
);

app.put(
    "/api/tenants/:id",
    authenticateToken,
    requirePortfolio,
    writePortfolio(prisma, auth, async (req, res, db) => {

        try {

            const id =
                Number(
                    req.params.id
                );

            if (
                Number.isNaN(id)
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный ID арендатора"

                });

            }

            const existingTenant =
                await db.tenant.findFirst({

                    where: {

                        id,

                        ...tenantScope(req.user, true)

                    },

                    include: {

                        properties: true

                    }

                });

            if (!existingTenant) {

                return res.status(404).json({

                    message:
                        "Арендатор не найден"

                });

            }

            const {

                fullName,
                email,
                phone,
                passportSeries,
                passportNumber,
                passportIssuedAt,
                status,
                notes,
                propertyId,
                password

            } = req.body;

            if (
                fullName !== undefined &&
                !fullName.trim()
            ) {

                return res.status(400).json({

                    message:
                        "ФИО не может быть пустым"

                });

            }

            if (
                email &&
                !/^[^\s@]+@[^\s@]+\.[^\s@]+$/
                    .test(email.trim())
            ) {

                return res.status(400).json({

                    message:
                        "Введите корректный email"

                });

            }

            const allowedStatuses = [

                "ACTIVE",
                "INACTIVE"

            ];

            if (
                status !== undefined &&
                !allowedStatuses.includes(
                    status
                )
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный статус арендатора"

                });

            }

            let parsedPassportDate =
                undefined;

            if (
                passportIssuedAt !== undefined
            ) {

                if (
                    passportIssuedAt === null ||
                    passportIssuedAt === ""
                ) {

                    parsedPassportDate =
                        null;

                } else {

                    const date =
                        new Date(
                            `${passportIssuedAt}T00:00:00`
                        );

                    if (
                        Number.isNaN(
                            date.getTime()
                        )
                    ) {

                        return res.status(400).json({

                            message:
                                "Некорректная дата выдачи паспорта"

                        });

                    }

                    const currentYear =
                        new Date().getFullYear();

                    const year =
                        date.getFullYear();

                    if (
                        year < 1900 ||
                        year > currentYear
                    ) {

                        return res.status(400).json({

                            message:
                                "Некорректный год выдачи паспорта"

                        });

                    }

                    parsedPassportDate =
                        date;

                }

            }

            let newProperty =
                undefined;

            if (
                propertyId !== undefined
            ) {

                if (
                    propertyId !== null &&
                    propertyId !== ""
                ) {

                    const numericPropertyId =
                        Number(
                            propertyId
                        );

                    if (
                        Number.isNaN(
                            numericPropertyId
                        )
                    ) {

                        return res.status(400).json({

                            message:
                                "Некорректный ID объекта"

                        });

                    }

                    newProperty =
                        await db.property.findFirst({

                            where: {

                                id:
                                    numericPropertyId,

                                ...propertyScope(req.user),
                                ownerId: existingTenant.ownerId

                            }

                        });

                    if (!newProperty) {

                        return res.status(404).json({

                            message:
                                "Объект не найден"

                        });

                    }

                    if (
                        newProperty.tenantId &&
                        newProperty.tenantId !== id
                    ) {

                        return res.status(409).json({

                            message:
                                "Этот объект уже закреплён за другим арендатором"

                        });

                    }

                } else {

                    newProperty =
                        null;

                }

            }

            const updatedTenant =
                await (async (tx) => {

                    if (
                        propertyId !== undefined
                    ) {

                        for (
                            const oldProperty
                            of existingTenant.properties
                        ) {

                            await tx.property.update({

                                where: {

                                    id:
                                        oldProperty.id

                                },

                                data: {

                                    tenantId:
                                        null,

                                    tenantName:
                                        null,

                                    status:
                                        "AVAILABLE"

                                }

                            });

                        }

                        if (
                            newProperty
                        ) {

                            await tx.property.update({

                                where: {

                                    id:
                                        newProperty.id

                                },

                                data: {

                                    tenantId:
                                        id,

                                    tenantName:
                                        fullName !== undefined
                                            ? fullName.trim()
                                            : existingTenant.fullName,

                                    status:
                                        "RENTED"

                                }

                            });

                        }

                    }

                    const tenant =
                        await tx.tenant.update({

                            where: {

                                id

                            },

                            data: {

                                ...(fullName !== undefined && {

                                    fullName:
                                        fullName.trim()

                                }),

                                ...(email !== undefined && {

                                    email:
                                        email
                                            ? email
                                                .trim()
                                                .toLowerCase()
                                            : null

                                }),

                                ...(phone !== undefined && {

                                    phone:
                                        phone
                                            ? phone.trim()
                                            : null

                                }),

                                ...(passportSeries !== undefined && {

                                    passportSeries:
                                        passportSeries
                                            ? passportSeries.trim()
                                            : null

                                }),

                                ...(passportNumber !== undefined && {

                                    passportNumber:
                                        passportNumber
                                            ? passportNumber.trim()
                                            : null

                                }),

                                ...(passportIssuedAt !== undefined && {

                                    passportIssuedAt:
                                        parsedPassportDate

                                }),

                                ...(status !== undefined && {

                                    status

                                }),

                                ...(notes !== undefined && {

                                    notes:
                                        notes
                                            ? notes.trim()
                                            : null

                                })

                            }

                        });

                    if (
                        fullName !== undefined
                    ) {

                        await tx.property.updateMany({

                            where: {

                                tenantId: id,
                                ...propertyScope(req.user)

                            },

                            data: {

                                tenantName:
                                    fullName.trim()

                            }

                        });

                    }

                    return tenant;

                })(db);

            res.json({

                message:
                    "Арендатор успешно обновлён",

                tenant:
                    updatedTenant

            });

        } catch (error) {

            console.error(
                "Ошибка изменения арендатора:",
                error
            );

            res.status(500).json({

                message:
                    "Ошибка при изменении арендатора"

            });

        }

    })
);

app.delete(
    "/api/tenants/:id",
    authenticateToken,
    requireRole("OWNER"),
    writePortfolio(prisma, auth, async (req, res, db) => {

        try {

            const id =
                Number(
                    req.params.id
                );

            if (
                Number.isNaN(id)
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный ID арендатора"

                });

            }

            const tenant =
                await db.tenant.findFirst({

                    where: {

                        id,

                        ...tenantScope(req.user)

                    },

                    include: {

                        properties: true

                    }

                });

            if (!tenant) {

                return res.status(404).json({

                    message:
                        "Арендатор не найден"

                });

            }

            await (async (tx) => {

                for (
                    const property
                    of tenant.properties
                ) {

                    await tx.property.update({

                        where: {

                            id:
                                property.id

                        },

                        data: {

                            tenantId:
                                null,

                            tenantName:
                                null,

                            status:
                                "AVAILABLE"

                        }

                    });

                }

                await tx.tenant.delete({

                    where: {

                        id

                    }

                });

            })(db);

            res.json({

                message:
                    "Арендатор успешно удалён"

            });

        } catch (error) {

            if (rentalConstraint(error)) return res.status(409).json({ message: "Нельзя удалить арендатора, пока с ним связан электронный договор" });
            console.error(
                "Ошибка удаления арендатора:",
                error
            );

            res.status(500).json({

                message:
                    "Ошибка при удалении арендатора"

            });

        }

    })
);

app.get(
    "/api/contracts",
    authenticateToken,
    requirePortfolio,
    async (req, res) => {

        try {

            const contracts =
                await prisma.contract.findMany({

                    where: {

                        ...contractScope(req.user)

                    },

                    orderBy: {

                        id:
                            "desc"

                    },

                    include: {

                        property: {

                            select: {

                                id: true,

                                name: true,

                                address: true,

                                type: true,

                                rent: true,

                                status: true

                            }

                        },

                        tenant: {

                            select: {

                                id: true,

                                fullName: true,

                                email: true,

                                phone: true,

                                status: true

                            }

                        }

                    }

                });

            res.json(contracts);

        } catch (error) {

            console.error(
                "Ошибка получения договоров:",
                error
            );

            res.status(500).json({

                message:
                    "Ошибка при получении договоров"

            });

        }

    }
);

app.get(
    "/api/contracts/:id",
    authenticateToken,
    requirePortfolio,
    async (req, res) => {

        try {

            const id =
                Number(
                    req.params.id
                );

            if (
                Number.isNaN(id)
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный ID договора"

                });

            }

            const contract =
                await prisma.contract.findFirst({

                    where: {

                        id,

                        ...contractScope(req.user)

                    },

                    include: {

                        property: {

                            select: {

                                id: true,

                                name: true,

                                address: true,

                                type: true,

                                area: true,

                                rooms: true,

                                floor: true,

                                rent: true,

                                status: true

                            }

                        },

                        tenant: {

                            select: {

                                id: true,

                                fullName: true,

                                email: true,

                                phone: true,

                                passportSeries: true,

                                passportNumber: true,

                                passportIssuedAt: true,

                                status: true,

                                notes: true

                            }

                        }

                    }

                });

            if (!contract) {

                return res.status(404).json({

                    message:
                        "Договор не найден"

                });

            }

            res.json(contract);

        } catch (error) {

            console.error(
                "Ошибка получения договора:",
                error
            );

            res.status(500).json({

                message:
                    "Ошибка сервера"

            });

        }

    }
);

app.get(
    "/api/tenant/dashboard",
    authenticateToken,
    async (req, res) => {
        try {
            if (req.user.role !== "TENANT") {
                return res.status(403).json({
                    message: "Доступ разрешён только арендаторам"
                });
            }

            const tenants = await prisma.tenant.findMany({
                where: { userId: req.user.id },
                orderBy: { id: "asc" },
                include: {
                    properties: true,
                    contracts: {
                        include: {
                            property: true,
                            payments: {
                                include: { receipts: { where: { voidedAt: null }, select: { amountCents: true } } },
                                orderBy: {
                                    dueDate: "asc"
                                }
                            }
                        }
                    }
                }
            });

            const today = utcDay();
            const balances = new Map();
            const contracts = tenants.flatMap(tenant => tenant.contracts).map(contract => ({
                ...contract, payments: contract.payments.map(payment => {
                    const balance = paymentBalance(payment, today);
                    balances.set(payment.id, balance);
                    const { receipts, ...fields } = payment;
                    return { ...fields, status: balance.status, received: rubles(balance.received), debt: rubles(balance.debt) };
                })
            }));
            const activeContracts = contracts.filter(
                contract => contract.status === "ACTIVE"
            );

            const payments = contracts.flatMap(
                contract => contract.payments
            );

            const unpaidPayments = payments.filter(payment => payment.status !== "PAID").sort((left, right) => left.dueDate - right.dueDate);
            const nextPayment = unpaidPayments.find(payment => payment.dueDate >= today) || null;
            const totalDebt = rubles([...balances.values()].reduce((sum, balance) => balance.isOverdue ? sum + balance.debt : sum, 0n));

            const totalRent = activeContracts.reduce(
                (sum, contract) => sum + Number(contract.rent),
                0
            );

            const [
                activeRequestsCount,
                recentRequests,
                participantRows
            ] = await Promise.all([
                prisma.request.count({
                    where: {
                        tenant: { userId: req.user.id },
                        status: { in: ["NEW", "IN_PROGRESS", "WAITING"] }
                    }
                }),
                prisma.request.findMany({
                    where: { tenant: { userId: req.user.id } },
                    orderBy: { createdAt: "desc" },
                    take: 3,
                    include: {
                        property: { select: { id: true, name: true, address: true } }
                    }
                }),
                prisma.conversationParticipant.findMany({
                    where: { userId: req.user.id },
                    select: { conversationId: true }
                })
            ]);

            const convIds = participantRows.map((p) => p.conversationId);
            const recentMessages = convIds.length
                ? await prisma.message.findMany({
                    where: { conversationId: { in: convIds } },
                    orderBy: { createdAt: "desc" },
                    take: 3,
                    include: {
                        sender: { select: { id: true, name: true, role: true } }
                    }
                })
                : [];

            return res.json({
                tenant: {
                    id: tenants[0]?.id ?? null,
                    fullName: tenants[0]?.fullName ?? req.user.name,
                    email: tenants[0]?.email ?? req.user.email,
                    phone: tenants[0]?.phone ?? null
                },
                properties: tenants.flatMap(tenant => tenant.properties),
                contracts: activeContracts,
                allContractsCount: contracts.length,
                totalRent,
                nextPayment: nextPayment && { ...nextPayment, amount: nextPayment.debt },
                totalDebt,
                paymentsCount: payments.length,
                paidPaymentsCount: payments.filter(
                    payment => payment.status === "PAID"
                ).length,
                activeRequestsCount,
                recentRequests,
                recentMessages
            });
        } catch (error) {
            console.error(
                "Ошибка загрузки кабинета арендатора:",
                error
            );

            return res.status(500).json({
                message: "Не удалось загрузить данные личного кабинета"
            });
        }
    }
);

app.get("/api/tenant/contracts", authenticateToken, async (req, res) => {
    try {
        if (req.user.role !== "TENANT") {
            return res.status(403).json({ message: "Доступ разрешён только арендаторам" });
        }
        const tenantFilter = {
            OR: [
                { userId: req.user.id },
                ...(req.user.email ? [{ email: req.user.email }] : [])
            ]
        };
        const contracts = await prisma.contract.findMany({
            where: { tenant: tenantFilter },
            orderBy: [{ status: "asc" }, { createdAt: "desc" }],
            include: {
                property: {
                    include: {
                        manager: { select: { id: true, name: true, email: true } }
                    }
                },
                owner: { select: { id: true, name: true, email: true } },
                tenant: { select: { id: true, fullName: true, email: true, phone: true } },
                rentalApplication: { select: { id: true, status: true } }
            }
        });
        return res.json({ contracts });
    } catch (error) {
        console.error("Ошибка загрузки договоров арендатора:", error);
        return res.status(500).json({ message: "Не удалось загрузить договоры" });
    }
});

app.get("/api/tenant/contracts/:id/pdf", authenticateToken, async (req, res) => {
    try {
        if (req.user.role !== "TENANT") {
            return res.status(403).json({ message: "Доступ разрешён только арендаторам" });
        }
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ message: "Некорректный ID договора" });
        }
        const contract = await prisma.contract.findFirst({
            where: { id, tenant: { userId: req.user.id } },
            include: {
                property: true,
                owner: { select: { id: true, name: true, email: true } },
                tenant: { select: { id: true, fullName: true, email: true, phone: true } }
            }
        });
        if (!contract) {
            return res.status(404).json({ message: "Договор не найден" });
        }
        const buffer = await renderContractPdf(contract);
        const safeNum = String(contract.number || contract.id).replace(/[^a-zA-Z0-9_-]/g, "_");
        res.set("Content-Type", "application/pdf");
        res.set("Content-Disposition", `attachment; filename="contract-${safeNum}.pdf"`);
        res.set("Cache-Control", "private, no-store");
        return res.send(buffer);
    } catch (error) {
        console.error("Ошибка формирования PDF договора:", error);
        return res.status(500).json({ message: "Не удалось сформировать файл договора" });
    }
});

app.get("/api/notifications", authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const [notifications, unreadCount] = await Promise.all([
            prisma.notification.findMany({
                where: { userId, isRead: false },
                orderBy: { createdAt: "desc" },
                take: 25
            }),
            prisma.notification.count({
                where: { userId, isRead: false }
            })
        ]);
        return res.json({ notifications, unreadCount });
    } catch (error) {
        console.error("Ошибка получения уведомлений:", error);
        return res.status(500).json({ message: "Не удалось загрузить уведомления" });
    }
});

app.post("/api/notifications/read", authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const notificationId = Number(req.body?.notificationId);
        if (Number.isInteger(notificationId) && notificationId > 0) {
            await prisma.notification.updateMany({
                where: { id: notificationId, userId },
                data: { isRead: true }
            });
        } else {
            await prisma.notification.updateMany({
                where: { userId, isRead: false },
                data: { isRead: true }
            });
        }
        return res.json({ ok: true });
    } catch (error) {
        console.error("Ошибка отметки уведомлений:", error);
        return res.status(500).json({ message: "Не удалось обновить уведомления" });
    }
});

app.post("/api/tenant/change-password", authenticateToken, async (req, res) => {
    try {
        if (req.user.role !== "TENANT") {
            return res.status(403).json({ message: "Доступ только для арендаторов" });
        }
        const { currentPassword, newPassword } = req.body ?? {};
        if (typeof currentPassword !== "string" || !currentPassword) {
            return res.status(400).json({ message: "Введите текущий пароль" });
        }
        if (!validNewPassword(newPassword)) {
            return res.status(400).json({
                message: "Новый пароль должен содержать минимум 6 символов и занимать не более 72 байт"
            });
        }
        const user = await prisma.user.findUnique({
            where: { id: req.user.id },
            select: { id: true, passwordHash: true }
        });
        if (!user) {
            return res.status(404).json({ message: "Пользователь не найден" });
        }
        const isValid = await bcrypt.compare(currentPassword, user.passwordHash);
        if (!isValid) {
            return res.status(400).json({ message: "Неверный текущий пароль" });
        }
        const passwordHash = await bcrypt.hash(newPassword, 10);
        await prisma.user.update({
            where: { id: req.user.id },
            data: { passwordHash }
        });
        return res.json({ message: "Пароль успешно изменён" });
    } catch (error) {
        console.error("Ошибка смены пароля арендатора:", error);
        return res.status(500).json({ message: "Не удалось изменить пароль" });
    }
});

app.get("/api/tenant/profile", authenticateToken, async (req, res) => {
    try {
        if (req.user.role !== "TENANT") {
            return res.status(403).json({ message: "Доступ разрешён только арендаторам" });
        }
        const [user, tenant] = await Promise.all([
            prisma.user.findUnique({
                where: { id: req.user.id },
                select: { id: true, name: true, email: true, role: true, createdAt: true }
            }),
            prisma.tenant.findFirst({
                where: { userId: req.user.id },
                orderBy: { id: "asc" },
                select: { id: true, fullName: true, phone: true, email: true }
            })
        ]);
        if (!user) {
            return res.status(404).json({ message: "Пользователь не найден" });
        }
        return res.json({
            profile: {
                id: user.id,
                name: tenant?.fullName || user.name,
                email: user.email,
                phone: tenant?.phone || "",
                role: user.role,
                createdAt: user.createdAt
            }
        });
    } catch (error) {
        console.error("Ошибка загрузки профиля арендатора:", error);
        return res.status(500).json({ message: "Не удалось загрузить профиль" });
    }
});

app.patch("/api/tenant/profile", authenticateToken, async (req, res) => {
    try {
        if (req.user.role !== "TENANT") {
            return res.status(403).json({ message: "Доступ разрешён только арендаторам" });
        }
        const rawName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
        const rawPhone = typeof req.body?.phone === "string" ? req.body.phone.trim() : "";
        const rawEmail = req.body?.email !== undefined ? normalizeEmail(req.body.email) : undefined;

        if (rawName.length < 2 || rawName.length > 180) {
            return res.status(400).json({ message: "Имя должно содержать от 2 до 180 символов" });
        }
        if (rawPhone.length > 40) {
            return res.status(400).json({ message: "Телефон не должен превышать 40 символов" });
        }
        if (req.body?.email !== undefined && !rawEmail) {
            return res.status(400).json({ message: "Укажите корректный email" });
        }

        const updated = await prisma.$transaction(async (tx) => {
            const userData = { name: rawName };
            if (rawEmail && rawEmail !== req.user.email) {
                const existing = await tx.user.findUnique({ where: { email: rawEmail }, select: { id: true } });
                if (existing && existing.id !== req.user.id) {
                    const err = new Error("Пользователь с таким email уже существует");
                    err.statusCode = 409;
                    throw err;
                }
                userData.email = rawEmail;
            }
            const user = await tx.user.update({
                where: { id: req.user.id },
                data: userData,
                select: { id: true, name: true, email: true, role: true }
            });
            await tx.tenant.updateMany({
                where: { userId: req.user.id },
                data: {
                    fullName: rawName,
                    phone: rawPhone || null,
                    ...(userData.email ? { email: userData.email } : {})
                }
            });
            return { ...user, phone: rawPhone };
        });

        return res.json({
            message: "Профиль обновлён",
            profile: updated
        });
    } catch (error) {
        if (error?.statusCode === 409) {
            return res.status(409).json({ message: error.message });
        }
        console.error("Ошибка обновления профиля арендатора:", error);
        return res.status(500).json({ message: "Не удалось сохранить профиль" });
    }
});

async function resolveContractTenant(db, ownerId, rawTenantId) {
    if (typeof rawTenantId === "string" && rawTenantId.startsWith("user:")) {
        const userId = Number(rawTenantId.slice(5));
        if (!Number.isInteger(userId) || userId <= 0) {
            return { errorStatus: 400, message: "Некорректный ID арендатора" };
        }
        const user = await db.user.findFirst({
            where: { id: userId, role: "TENANT", workspace: null, blockedAt: null },
            select: { id: true, name: true, email: true }
        });
        if (!user) {
            return { errorStatus: 404, message: "Арендатор не найден" };
        }
        const tenant = await db.tenant.upsert({
            where: { ownerId_userId: { ownerId, userId: user.id } },
            create: {
                ownerId,
                userId: user.id,
                fullName: user.name,
                email: user.email,
                status: "ACTIVE"
            },
            update: {}
        });
        return { tenant };
    }

    const numericId = Number(rawTenantId);
    if (!Number.isInteger(numericId) || numericId <= 0) {
        return { errorStatus: 400, message: "Некорректный ID арендатора" };
    }
    let tenant = await db.tenant.findFirst({
        where: { id: numericId, ownerId }
    });
    if (!tenant) {
        return { errorStatus: 404, message: "Арендатор не найден" };
    }
    if (!tenant.userId && tenant.email) {
        const matchedUser = await db.user.findFirst({
            where: {
                email: tenant.email.toLowerCase(),
                role: "TENANT",
                workspace: null,
                blockedAt: null
            },
            select: { id: true }
        });
        if (matchedUser) {
            const alreadyLinked = await db.tenant.findFirst({
                where: { ownerId, userId: matchedUser.id },
                select: { id: true }
            });
            if (!alreadyLinked) {
                tenant = await db.tenant.update({
                    where: { id: tenant.id },
                    data: { userId: matchedUser.id }
                });
            }
        }
    }
    return { tenant };
}

app.post(
    "/api/contracts",
    authenticateToken,
    requirePortfolio,
    writePortfolio(prisma, auth, async (req, res, db) => {

        try {

            const {

                number,
                startDate,
                endDate,
                rent,
                deposit,
                paymentDay,
                status,
                notes,
                propertyId,
                tenantId

            } = req.body;

            if (
                !number ||
                !number.trim()
            ) {

                return res.status(400).json({

                    message:
                        "Введите номер договора"

                });

            }

            if (!startDate) {

                return res.status(400).json({

                    message:
                        "Укажите дату начала договора"

                });

            }

            if (!endDate) {

                return res.status(400).json({

                    message:
                        "Укажите дату окончания договора"

                });

            }

            if (
                rent === undefined ||
                rent === null ||
                rent === ""
            ) {

                return res.status(400).json({

                    message:
                        "Укажите стоимость аренды"

                });

            }

            if (
                propertyId === undefined ||
                propertyId === null ||
                propertyId === ""
            ) {

                return res.status(400).json({

                    message:
                        "Выберите объект"

                });

            }

            if (
                tenantId === undefined ||
                tenantId === null ||
                tenantId === ""
            ) {

                return res.status(400).json({

                    message:
                        "Выберите арендатора"

                });

            }

            const contractNumber =
                number.trim();

            const parsedStartDate =
                new Date(
                    `${startDate}T00:00:00`
                );

            const parsedEndDate =
                new Date(
                    `${endDate}T00:00:00`
                );

            if (
                Number.isNaN(
                    parsedStartDate.getTime()
                ) ||
                Number.isNaN(
                    parsedEndDate.getTime()
                )
            ) {

                return res.status(400).json({

                    message:
                        "Некорректная дата договора"

                });

            }

            if (
                parsedEndDate <
                parsedStartDate
            ) {

                return res.status(400).json({

                    message:
                        "Дата окончания не может быть раньше даты начала"

                });

            }

            const numericRent =
                Number(rent);

            const numericDeposit =
                deposit === undefined ||
                    deposit === null ||
                    deposit === ""
                    ? null
                    : Number(deposit);

            if (
                !Number.isFinite(
                    numericRent
                ) ||
                numericRent < 0
            ) {

                return res.status(400).json({

                    message:
                        "Некорректная стоимость аренды"

                });

            }

            if (
                numericDeposit !== null &&
                (
                    !Number.isFinite(
                        numericDeposit
                    ) ||
                    numericDeposit < 0
                )
            ) {

                return res.status(400).json({

                    message:
                        "Некорректная сумма депозита"

                });

            }

            let numericPaymentDay =
                null;

            if (
                paymentDay !== undefined &&
                paymentDay !== null &&
                paymentDay !== ""
            ) {

                numericPaymentDay =
                    Number(paymentDay);

                if (
                    !Number.isInteger(
                        numericPaymentDay
                    ) ||
                    numericPaymentDay < 1 ||
                    numericPaymentDay > 31
                ) {

                    return res.status(400).json({

                        message:
                            "День оплаты должен быть от 1 до 31"

                    });

                }

            }

            const allowedStatuses = [

                "DRAFT",
                "ACTIVE",
                "EXPIRED",
                "TERMINATED"

            ];

            const contractStatus =
                status ||
                "DRAFT";

            if (
                !allowedStatuses.includes(
                    contractStatus
                )
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный статус договора"

                });

            }

            const property =
                await db.property.findFirst({

                    where: {

                        id:
                            Number(propertyId),

                        ...propertyScope(req.user)

                    }

                });

            if (!property) {

                return res.status(404).json({

                    message:
                        "Объект не найден"

                });

            }

            const resolvedTenant = await resolveContractTenant(db, property.ownerId, tenantId);
            if (resolvedTenant.errorStatus) {
                return res.status(resolvedTenant.errorStatus).json({
                    message: resolvedTenant.message
                });
            }
            const tenant = resolvedTenant.tenant;
            const resolvedTenantId = tenant.id;

            const contract =
                await (async (tx) => {

                    const createdContract =
                        await tx.contract.create({

                            data: {

                                number:
                                    contractNumber,

                                startDate:
                                    parsedStartDate,

                                endDate:
                                    parsedEndDate,

                                rent:
                                    numericRent,

                                deposit:
                                    numericDeposit,

                                paymentDay:
                                    numericPaymentDay,

                                status:
                                    contractStatus,

                                notes:
                                    notes
                                        ? notes.trim()
                                        : null,

                                ownerId: property.ownerId,

                                propertyId:
                                    Number(propertyId),

                                tenantId:
                                    resolvedTenantId

                            },

                            include: {

                                property: true,

                                tenant: true

                            }

                        });

                    if (
                        contractStatus === "ACTIVE"
                    ) {

                        await tx.property.update({

                            where: {

                                id:
                                    Number(propertyId)

                            },

                            data: {

                                status:
                                    "RENTED",

                                tenantId:
                                    resolvedTenantId,

                                tenantName:
                                    tenant.fullName

                            }

                        });

                    }

                    return createdContract;

                })(db);

            res.status(201).json({

                message:
                    "Договор успешно создан",

                contract

            });

        } catch (error) {

            if (rentalConstraint(error)) return res.status(409).json({ message: "Для квартиры уже действует электронный договор" });
            console.error(
                "Ошибка создания договора:",
                error
            );

            if (
                error?.code ===
                "P2002"
            ) {

                return res.status(409).json({

                    message:
                        "Договор с таким номером уже существует"

                });

            }

            res.status(500).json({

                message:
                    "Ошибка при создании договора"

            });

        }

    })
);

app.put(
    "/api/contracts/:id",
    authenticateToken,
    requirePortfolio,
    writePortfolio(prisma, auth, async (req, res, db) => {

        try {

            const id =
                Number(
                    req.params.id
                );

            if (
                Number.isNaN(id)
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный ID договора"

                });

            }

            const existingContract =
                await db.contract.findFirst({

                    where: {

                        id,

                        ...contractScope(req.user)

                    },
                    include: { rentalApplication: { select: { id: true } } }

                });

            if (!existingContract) {

                return res.status(404).json({

                    message:
                        "Договор не найден"

                });

            }

            const {

                number,
                startDate,
                endDate,
                rent,
                deposit,
                paymentDay,
                status,
                notes,
                propertyId,
                tenantId

            } = req.body;

            if (
                number !== undefined &&
                !number.trim()
            ) {

                return res.status(400).json({

                    message:
                        "Номер договора не может быть пустым"

                });

            }

            const newNumber =
                number !== undefined
                    ? number.trim()
                    : existingContract.number;

            if (
                number !== undefined
            ) {

                const duplicate =
                    await db.contract.findFirst({

                        where: {

                            ownerId:
                                existingContract.ownerId,

                            number:
                                newNumber,

                            NOT: {

                                id

                            }

                        }

                    });

                if (duplicate) {

                    return res.status(409).json({

                        message:
                            "Договор с таким номером уже существует"

                    });

                }

            }

            let newStartDate =
                existingContract.startDate;

            let newEndDate =
                existingContract.endDate;

            if (
                startDate !== undefined
            ) {

                newStartDate =
                    new Date(
                        `${startDate}T00:00:00${existingContract.rentalApplication ? "Z" : ""}`
                    );

            }

            if (
                endDate !== undefined
            ) {

                newEndDate =
                    new Date(
                        `${endDate}T00:00:00${existingContract.rentalApplication ? "Z" : ""}`
                    );

            }

            if (
                Number.isNaN(
                    newStartDate.getTime()
                ) ||
                Number.isNaN(
                    newEndDate.getTime()
                )
            ) {

                return res.status(400).json({

                    message:
                        "Некорректная дата договора"

                });

            }

            if (
                newEndDate <
                newStartDate
            ) {

                return res.status(400).json({

                    message:
                        "Дата окончания не может быть раньше даты начала"

                });

            }

            let newRent =
                existingContract.rent;

            if (
                rent !== undefined
            ) {

                newRent =
                    Number(rent);

                if (
                    !Number.isFinite(
                        newRent
                    ) ||
                    newRent < 0
                ) {

                    return res.status(400).json({

                        message:
                            "Некорректная стоимость аренды"

                    });

                }

            }

            let newDeposit =
                existingContract.deposit;

            if (
                deposit !== undefined
            ) {

                newDeposit =
                    deposit === null ||
                        deposit === ""
                        ? null
                        : Number(deposit);

                if (
                    newDeposit !== null &&
                    (
                        !Number.isFinite(
                            newDeposit
                        ) ||
                        newDeposit < 0
                    )
                ) {

                    return res.status(400).json({

                        message:
                            "Некорректная сумма депозита"

                    });

                }

            }

            let newPaymentDay =
                existingContract.paymentDay;

            if (
                paymentDay !== undefined
            ) {

                newPaymentDay =
                    paymentDay === null ||
                        paymentDay === ""
                        ? null
                        : Number(paymentDay);

                if (
                    newPaymentDay !== null &&
                    (
                        !Number.isInteger(
                            newPaymentDay
                        ) ||
                        newPaymentDay < 1 ||
                        newPaymentDay > 31
                    )
                ) {

                    return res.status(400).json({

                        message:
                            "День оплаты должен быть от 1 до 31"

                    });

                }

            }

            const allowedStatuses = [

                "DRAFT",
                "ACTIVE",
                "EXPIRED",
                "TERMINATED"

            ];

            const newStatus =
                status !== undefined
                    ? status
                    : existingContract.status;

            if (
                !allowedStatuses.includes(
                    newStatus
                )
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный статус договора"

                });

            }

            let newPropertyId =
                existingContract.propertyId;

            let property =
                await db.property.findFirst({

                    where: {

                        id:
                            newPropertyId,

                        ...propertyScope(req.user),
                        ownerId: existingContract.ownerId

                    }

                });

            if (
                propertyId !== undefined
            ) {

                newPropertyId =
                    Number(propertyId);

                if (
                    Number.isNaN(
                        newPropertyId
                    )
                ) {

                    return res.status(400).json({

                        message:
                            "Некорректный ID объекта"

                    });

                }

                property =
                    await db.property.findFirst({

                        where: {

                            id:
                                newPropertyId,

                            ...propertyScope(req.user),
                            ownerId: existingContract.ownerId

                        }

                    });

                if (!property) {

                    return res.status(404).json({

                        message:
                            "Объект не найден"

                    });

                }

            }

            let newTenantId =
                existingContract.tenantId;

            let tenant =
                await db.tenant.findFirst({

                    where: {

                        id:
                            newTenantId,
                        ownerId: existingContract.ownerId

                    }

                });

            if (
                tenantId !== undefined
            ) {

                const resolvedTenant = await resolveContractTenant(db, existingContract.ownerId, tenantId);
                if (resolvedTenant.errorStatus) {
                    return res.status(resolvedTenant.errorStatus).json({
                        message: resolvedTenant.message
                    });
                }
                tenant = resolvedTenant.tenant;
                newTenantId = tenant.id;

            }

            const updatedContract =
                await (async (tx) => {

                    if (
                        newPropertyId !==
                        existingContract.propertyId
                    ) {

                        const otherContract =
                            await tx.contract.findFirst({

                                where: {

                                    propertyId:
                                        existingContract.propertyId,

                                    status:
                                        "ACTIVE",

                                    NOT: {

                                        id

                                    }

                                }

                            });

                        if (!otherContract) {

                            await tx.property.update({

                                where: {

                                    id:
                                        existingContract.propertyId

                                },

                                data: {

                                    tenantId:
                                        null,

                                    tenantName:
                                        null,

                                    status:
                                        "AVAILABLE"

                                }

                            });

                        }

                    }

                    const contract =
                        await tx.contract.update({

                            where: {

                                id

                            },

                            data: {

                                number:
                                    newNumber,

                                startDate:
                                    newStartDate,

                                endDate:
                                    newEndDate,

                                rent:
                                    newRent,

                                deposit:
                                    newDeposit,

                                paymentDay:
                                    newPaymentDay,

                                status:
                                    newStatus,

                                notes:
                                    notes !== undefined
                                        ? (
                                            notes
                                                ? notes.trim()
                                                : null
                                        )
                                        : existingContract.notes,

                                propertyId:
                                    newPropertyId,

                                tenantId:
                                    newTenantId

                            },

                            include: {

                                property: true,

                                tenant: true

                            }

                        });

                    if (
                        newStatus ===
                        "ACTIVE"
                    ) {

                        await tx.property.update({

                            where: {

                                id:
                                    newPropertyId

                            },

                            data: {

                                status:
                                    "RENTED",

                                tenantId:
                                    newTenantId,

                                tenantName:
                                    tenant.fullName

                            }

                        });

                    } else {

                        const anotherActiveContract =
                            await tx.contract.findFirst({

                                where: {

                                    propertyId:
                                        newPropertyId,

                                    status:
                                        "ACTIVE"

                                }

                            });

                        if (
                            !anotherActiveContract
                        ) {

                            await tx.property.update({

                                where: {

                                    id:
                                        newPropertyId

                                },

                                data: {

                                    status:
                                        "AVAILABLE",

                                    tenantId:
                                        null,

                                    tenantName:
                                        null

                                }

                            });

                        }

                    }

                    return contract;

                })(db);

            res.json({

                message:
                    "Договор успешно обновлён",

                contract:
                    updatedContract

            });

        } catch (error) {

            if (rentalConstraint(error)) return res.status(409).json({ message: "Условия подписанного договора менять нельзя" });
            console.error(
                "Ошибка изменения договора:",
                error
            );

            if (
                error?.code ===
                "P2002"
            ) {

                return res.status(409).json({

                    message:
                        "Договор с таким номером уже существует"

                });

            }

            res.status(500).json({

                message:
                    "Ошибка при изменении договора"

            });

        }

    })
);

app.delete(
    "/api/contracts/:id",
    authenticateToken,
    requirePortfolio,
    writePortfolio(prisma, auth, async (req, res, db) => {

        try {

            const id =
                Number(
                    req.params.id
                );

            if (
                Number.isNaN(id)
            ) {

                return res.status(400).json({

                    message:
                        "Некорректный ID договора"

                });

            }

            const contract =
                await db.contract.findFirst({

                    where: {

                        id,

                        ...contractScope(req.user)

                    }

                });

            if (!contract) {

                return res.status(404).json({

                    message:
                        "Договор не найден"

                });

            }

            await (async (tx) => {

                await tx.contract.delete({

                    where: {

                        id

                    }

                });

                const activeContract =
                    await tx.contract.findFirst({

                        where: {

                            propertyId:
                                contract.propertyId,

                            status:
                                "ACTIVE"

                        }

                    });

                if (!activeContract) {

                    await tx.property.update({

                        where: {

                            id:
                                contract.propertyId

                        },

                        data: {

                            tenantId:
                                null,

                            tenantName:
                                null,

                            status:
                                "AVAILABLE"

                        }

                    });

                }

            })(db);

            res.json({

                message:
                    "Договор успешно удалён"

            });

        } catch (error) {

            if (rentalConstraint(error)) return res.status(409).json({ message: "Подписанный электронный договор удалить нельзя" });
            console.error(
                "Ошибка удаления договора:",
                error
            );

            res.status(500).json({

                message:
                    "Ошибка при удалении договора"

            });

        }

    })
);

app.use(
    "/api/payments",
    createPaymentsRouter(
        prisma,
        auth
    )
);

app.use(
    "/api/requests",
    authenticateToken, createRequestsRouter(prisma, auth, requirePortfolio)
);

app.use(
    "/api/messages",
    createMessagesRouter(prisma, authenticateToken)
);

app.use(
    "/api/analytics",
    authenticateToken, requirePortfolio, createAnalyticsRouter(prisma)
);

app.use("/api/admin", createAdminRouter(prisma, auth, monitor));
app.use("/api/company", createCompanyRouter(prisma, authenticateToken));
app.use("/api/expenses", createExpensesRouter(prisma, auth));
app.use("/api/support", createSupportRouter(prisma, auth, limiter));
app.use("/api/rentals", createRentalsRouter(prisma, auth, process.env, limiter));

function rentalConstraint(error) {
    return ["P2003", "P2004"].includes(error?.code) || error?.meta?.driverAdapterError?.cause?.originalCode === "23514";
}

app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status === 400) return res.status(400).json({ message: "Некорректный запрос" });
    if (error.status === 413) return res.status(413).json({ message: "Запрос слишком большой" });
    console.error("Ошибка сервера", error?.name, error?.code || "");
    res.status(500).json({ message: "Ошибка сервера" });
});

app.use(
    "/api",
    (req, res) => {

        res.status(404).json({

            message:
                `API маршрут не найден: ${req.method} ${req.originalUrl}`

        });

    }
);

const isServerless = Boolean(process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);

if (!isServerless) {
    const HOST = process.env.HOST || "127.0.0.1";
    const server = app.listen(
        PORT,
        HOST,
        () => {
            const address = server.address();
            const boundPort = typeof address === "object" && address ? address.port : PORT;
            console.log(
                `Server started: http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${boundPort}`
            );
        }
    );

    server.on("error", (error) => {
        if (error?.code === "EADDRINUSE") {
            console.error(`Порт ${PORT} уже занят. Остановите предыдущий процесс или укажите другой PORT.`);
        } else {
            console.error("Ошибка запуска сервера:", error?.message || error);
        }
        process.exit(1);
    });

    process.on(
        "SIGINT",
        async () => {

            await prisma.$disconnect();

            process.exit(0);

        }
    );
}

export default app;
