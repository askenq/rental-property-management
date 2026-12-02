import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { Router } from "express";
import { Prisma } from "@prisma/client";
import { rateKey } from "../rate-limit.js";
import { requireRole } from "../auth.js";
import { propertyScope } from "../portfolio.js";
import { decodeCms, verifyDetachedCms } from "../rental/cms.js";
import { cmsConsent, createRentalDocuments, pdfDigest, rentalConsent, renderRentalPdf } from "../rental/documents.js";

class RentalError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

const reject = (status, message) => { throw new RentalError(status, message); };
const apartmentUnavailable = () => reject(409, "Квартира больше недоступна для оформления. Обновите список.");
const pending = ["AWAITING_TENANT", "AWAITING_OWNER"];
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const maxCents = 100_000_000_000n;
const today = () => new Date(new Date().toISOString().slice(0, 10));
const amount = value => typeof value === "string" && /^\d{1,12}$/.test(value) && BigInt(value) <= maxCents ? BigInt(value) : null;
const rentAmount = value => Number.isFinite(value) && value >= 0.01 && value <= Number(maxCents) / 100 ? BigInt(Math.round(value * 100)) : null;
const propertyNumber = value => /^\d{1,10}$/.test(value) && Number(value) > 0 && Number(value) <= 2147483647 ? Number(value) : reject(400, "Некорректный номер объекта");
const documentId = value => uuid.test(value) ? value : reject(404, "Договор не найден");
const propertyTerms = { type: "APARTMENT", status: "AVAILABLE", tenantId: null, contracts: { none: { status: "ACTIVE" } } };
const applicationFields = { id: true, status: true, propertyName: true, startsOn: true, endsOn: true,
    rentCents: true, depositCents: true, digest: true, contractId: true, createdAt: true };

function parseDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value ? parsed : null;
}

function listingMatches(listing, property) {
    return listing && listing.startsOn >= today() && listing.rentCents === rentAmount(property.rent) &&
        listing.address === property.address && listing.name === property.name && listing.area === property.area && listing.rooms === property.rooms;
}

function amounts({ rentCents, depositCents }) {
    return { rentCents: rentCents.toString(), depositCents: depositCents.toString(), requiredCents: (rentCents + depositCents).toString() };
}

function publicListing(listing) {
    const { propertyId, name, address, area, rooms, publisher, startsOn, endsOn, paymentDay, revision } = listing;
    return { propertyId, name, address, area, rooms, publisher, startsOn, endsOn, paymentDay, revision, ...amounts(listing) };
}

function publicApplication(application) {
    const { id, status, propertyName, startsOn, endsOn, digest, contractId, createdAt } = application;
    return { id, status, propertyName, startsOn, endsOn, digest, contractId, createdAt, ...amounts(application) };
}

async function applicationScope(req, db) {
    if (req.user.role === "TENANT") return { tenantUserId: req.user.id };
    const visible = { status: { not: "AWAITING_TENANT" }, tenantSignature: { not: Prisma.DbNull } };
    if (req.user.role === "OWNER") return { ...visible, workspaceId: req.user.id };
    const properties = await db.property.findMany({ where: propertyScope(req.user), select: { id: true } });
    return { ...visible, propertyId: { in: properties.map(property => property.id) } };
}

async function lockProperty(tx, id) {
    await tx.$queryRaw`SELECT "id" FROM "Property" WHERE "id" = ${id} FOR UPDATE`;
}

async function rentableProperty(tx, id) {
    const property = await tx.property.findFirst({ where: { id, ...propertyTerms }, include: { rentalListing: true } });
    if (!property || !listingMatches(property.rentalListing, property)) apartmentUnavailable();
    return property;
}

export default function createRentalsRouter(prisma, { authenticateToken, lockSession }, env, limiter) {
    const router = Router();
    const documents = createRentalDocuments(env);
    const demoBalance = amount(env.RENTAL_DEMO_BALANCE_KOPECKS || "0");
    if (demoBalance === null) throw new Error("RENTAL_DEMO_BALANCE_KOPECKS должен содержать целое число копеек");

    const handler = action => async (req, res) => {
        if (!documents) return res.status(503).json({ message: "Оформление аренды недоступно: ключи договоров ещё не настроены" });
        try {
            await action(req, res);
        } catch (error) {
            if (error instanceof RentalError) return res.status(error.status).json({ message: error.message });
            if (["P2002", "P2003", "P2034"].includes(error?.code)) {
                return res.status(409).json({ message: "Данные изменились. Обновите страницу и повторите действие." });
            }
            console.error("Ошибка оформления аренды", error?.constructor?.name, error?.code || "");
            return res.status(500).json({ message: "Не удалось обработать договор" });
        }
    };

    async function activeAccount(req, tx) {
        const account = await lockSession(req, tx);
        if (!account) reject(401, "Сессия завершена. Войдите снова.");
        return account;
    }

    async function wallet(db, userId) {
        await db.$executeRaw`
            INSERT INTO "RentalWallet" ("userId", "balanceCents") VALUES (${userId}, ${demoBalance})
            ON CONFLICT ("userId") DO NOTHING
        `;
        return db.rentalWallet.findUniqueOrThrow({ where: { userId } });
    }

    async function checkFunds(tx, userId, requiredCents) {
        const [{ balanceCents }] = await tx.$queryRaw`
            SELECT "balanceCents" FROM "RentalWallet" WHERE "userId" = ${userId} FOR SHARE
        `;
        if (balanceCents < requiredCents) reject(422, "На тестовом кошельке недостаточно средств для первого месяца и депозита");
    }

    async function limitSigningAttempts(userId) {
        const result = await prisma.$queryRaw`
            INSERT INTO "RentalSigningLimit" ("userId", "openedAt", "attempts") VALUES (${userId}, NOW(), 1)
            ON CONFLICT ("userId") DO UPDATE SET
                "attempts" = CASE WHEN "RentalSigningLimit"."openedAt" <= NOW() - INTERVAL '10 minutes' THEN 1
                    ELSE "RentalSigningLimit"."attempts" + 1 END,
                "openedAt" = CASE WHEN "RentalSigningLimit"."openedAt" <= NOW() - INTERVAL '10 minutes' THEN NOW()
                    ELSE "RentalSigningLimit"."openedAt" END
            WHERE "RentalSigningLimit"."openedAt" <= NOW() - INTERVAL '10 minutes' OR "RentalSigningLimit"."attempts" < 8
            RETURNING "attempts"
        `;
        if (!result.length) reject(429, "Слишком много попыток подписания. Повторите через 10 минут.");
    }

    async function verifyPassword(userId, password) {
        const account = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
        if (!account?.passwordHash || !await bcrypt.compare(password, account.passwordHash)) reject(403, "Неверный пароль учётной записи");
        return account.passwordHash;
    }

    async function findApplication(req, db, extra = {}) {
        const application = await db.rentalApplication.findFirst({
            where: { id: documentId(req.params.id), ...await applicationScope(req, db) }, select: { ...applicationFields, ...extra }
        });
        if (!application) reject(404, "Договор не найден");
        return application;
    }

    const tenant = requireRole("TENANT");
    const portfolio = requireRole("OWNER", "MANAGER");
    router.use(authenticateToken, requireRole("TENANT", "OWNER", "MANAGER"));

    router.get("/catalog", tenant, handler(async (req, res) => {
        const [listings, account] = await Promise.all([
            prisma.rentalListing.findMany({ where: { startsOn: { gte: today() }, property: propertyTerms },
                include: { property: { select: { name: true, address: true, rent: true, rooms: true, area: true } } },
                orderBy: { propertyId: "asc" } }),
            wallet(prisma, req.user.id)
        ]);
        res.json({ balanceCents: account.balanceCents.toString(), listings: listings.filter(listing => listingMatches(listing, listing.property)).map(publicListing) });
    }));

    router.get("/portfolio", portfolio, handler(async (req, res) => {
        const properties = await prisma.property.findMany({ where: { ...propertyScope(req.user), type: "APARTMENT" },
            select: { id: true, name: true, address: true, area: true, rooms: true, rent: true, status: true, tenantId: true, rentalListing: true,
                contracts: { where: { status: "ACTIVE" }, select: { id: true }, take: 1 } }, orderBy: { name: "asc" } });
        res.json(properties.map(property => ({ id: property.id, name: property.name, address: property.address,
            rentCents: rentAmount(property.rent)?.toString(), canPublish: property.status === "AVAILABLE" && !property.tenantId &&
                !property.contracts.length && rentAmount(property.rent) !== null,
            listing: property.rentalListing ? { ...publicListing(property.rentalListing), terms: property.rentalListing.terms,
                current: listingMatches(property.rentalListing, property) } : null })));
    }));

    router.put("/listings/:id", portfolio, handler(async (req, res) => {
        const id = propertyNumber(req.params.id);
        const { startsOn, endsOn, depositCents, paymentDay, terms } = req.body ?? {};
        const start = parseDate(startsOn);
        const end = parseDate(endsOn);
        const deposit = amount(depositCents);
        if (!start || !end || start < today() || end <= start || +end - +start > 366 * 5 * 86400000 || deposit === null || !Number.isInteger(paymentDay) ||
            paymentDay < 1 || paymentDay > 28 || typeof terms !== "string" || terms.length > 2400) {
            reject(400, "Укажите срок аренды до пяти лет, депозит, день оплаты с 1 по 28 и до 2400 знаков дополнительных условий");
        }
        const listing = await prisma.$transaction(async tx => {
            await activeAccount(req, tx);
            await lockProperty(tx, id);
            const property = await tx.property.findFirst({ where: { id, ...propertyScope(req.user) },
                include: { owner: { select: { name: true, workspace: { select: { name: true } } } } } });
            if (!property) reject(404, "Квартира не найдена");
            const rentable = await tx.property.count({ where: { id, ...propertyTerms } });
            const rentCents = rentAmount(property.rent);
            if (!rentable || rentCents === null) apartmentUnavailable();
            const publisher = property.owner.workspace?.name ?? property.owner.name;
            if (property.name.length > 180 || property.address.length > 450 || publisher.length > 180) {
                reject(422, "Сократите название квартиры, адрес или имя наймодателя перед публикацией");
            }
            const data = { revision: randomUUID(), name: property.name, address: property.address, publisher,
                startsOn: start, endsOn: end, depositCents: deposit, rentCents, paymentDay, terms: terms.trim(), area: property.area, rooms: property.rooms };
            const published = await tx.rentalListing.upsert({ where: { propertyId: id }, create: { propertyId: id, ...data }, update: data });
            await tx.rentalApplication.updateMany({ where: { propertyId: id, status: { in: pending } }, data: { status: "CANCELLED" } });
            return published;
        });
        res.json(publicListing(listing));
    }));

    router.delete("/listings/:id", portfolio, handler(async (req, res) => {
        const id = propertyNumber(req.params.id);
        await prisma.$transaction(async tx => {
            await activeAccount(req, tx);
            await lockProperty(tx, id);
            const result = await tx.rentalListing.deleteMany({ where: { propertyId: id, property: propertyScope(req.user) } });
            if (!result.count) reject(404, "Объявление не найдено");
            await tx.rentalApplication.updateMany({ where: { propertyId: id, status: { in: pending } }, data: { status: "CANCELLED" } });
        });
        res.sendStatus(204);
    }));

    router.get("/applications", handler(async (req, res) => {
        const [applications, account] = await Promise.all([
            applicationScope(req, prisma).then(where => prisma.rentalApplication.findMany({ where, select: applicationFields, orderBy: { createdAt: "desc" } })),
            prisma.user.findUnique({ where: { id: req.user.id }, select: { rentalSigningFingerprint: true } })
        ]);
        res.json({ consent: rentalConsent, cmsConsent, certificateLinked: Boolean(account?.rentalSigningFingerprint), applications: applications.map(publicApplication) });
    }));

    router.post("/listings/:id/applications", tenant, handler(async (req, res) => {
        const id = propertyNumber(req.params.id);
        await limiter.cleanup();
        const application = await prisma.$transaction(async tx => {
            const account = await activeAccount(req, tx);
            if (!account.name.trim() || account.name.length > 180) reject(422, "Укажите имя арендатора длиной до 180 знаков");
            await lockProperty(tx, id);
            const property = await rentableProperty(tx, id);
            const listing = property.rentalListing;
            if (listing.revision !== req.body?.revision) reject(409, "Условия изменились. Выберите квартиру заново.");
            const previous = await tx.rentalApplication.findFirst({ where: { propertyId: id, tenantUserId: account.id,
                status: { in: pending } }, select: { ...applicationFields, listingRevision: true } });
            if (previous?.listingRevision === listing.revision) return previous;
            if (!await limiter.take(rateKey("rental-draft", String(account.id)), 12, 600000, tx)) {
                reject(429, "Слишком много черновиков. Повторите через 10 минут.");
            }
            if (previous) await tx.rentalApplication.update({ where: { id: previous.id }, data: { status: "CANCELLED" } });
            const document = randomUUID();
            const pdf = await renderRentalPdf(document, listing, account.name);
            const { startsOn, endsOn, rentCents, depositCents, paymentDay } = listing;
            const identity = { id: document, workspaceId: property.ownerId, tenantUserId: account.id };
            return tx.rentalApplication.create({ data: { ...identity, propertyId: id, propertyName: listing.name, listingRevision: listing.revision,
                startsOn, endsOn, rentCents, depositCents, paymentDay, digest: pdfDigest(pdf), encryptedPdf: documents.encrypt(identity, pdf) },
            select: applicationFields });
        });
        res.status(201).json(publicApplication(application));
    }));

    router.get("/applications/:id/pdf", handler(async (req, res) => {
        const application = await findApplication(req, prisma, { encryptedPdf: true, workspaceId: true, tenantUserId: true,
            tenantSignature: true, ownerSignature: true });
        openReceipts(application);
        const pdf = documents.decrypt(application);
        res.set("X-Content-Type-Options", "nosniff").type("application/pdf").attachment(`rental-${application.id}.pdf`);
        res.send(pdf);
    }));

    function openReceipts(application) {
        const { tenantSignature, ownerSignature } = application;
        return [tenantSignature && documents.openReceipt(application, tenantSignature, "TENANT"),
            ownerSignature && documents.openReceipt(application, ownerSignature, "OWNER")].filter(Boolean);
    }

    const receiptFields = { workspaceId: true, tenantUserId: true, tenantSignature: true, ownerSignature: true };

    router.get("/applications/:id/signatures", handler(async (req, res) => {
        const application = await findApplication(req, prisma, receiptFields);
        if (!application.tenantSignature) reject(409, "У договора пока нет подписей");
        const signatures = openReceipts(application);
        res.attachment(`rental-${application.id}-signatures.json`).json({ algorithm: "Ed25519", documentId: application.id,
            pdfSha256: application.digest, publicKey: documents.publicKey, signatures });
    }));

    router.get("/applications/:id/cms", handler(async (req, res) => {
        const application = await findApplication(req, prisma, receiptFields);
        res.json(openReceipts(application).filter(receipt => receipt.cms).map(receipt => receipt.evidence.role.toLowerCase()));
    }));

    router.get("/applications/:id/cms/:role", handler(async (req, res) => {
        const application = await findApplication(req, prisma, receiptFields);
        const receipt = openReceipts(application).find(item => item.cms && item.evidence.role.toLowerCase() === req.params.role);
        if (!receipt) reject(404, "Файл CMS не найден");
        res.set("X-Content-Type-Options", "nosniff").attachment(`rental-${application.id}-${req.params.role}.p7s`)
            .type("application/pkcs7-signature").send(Buffer.from(receipt.cms, "base64"));
    }));

    router.get("/verification-key", handler(async (req, res) => {
        res.type("text/plain").send(documents.publicKey);
    }));

    router.post("/applications/:id/sign", handler(async (req, res) => {
        const initial = await findApplication(req, prisma, { tenantUserId: true, propertyId: true });
        const isTenant = req.user.role === "TENANT";
        const expected = isTenant ? "AWAITING_TENANT" : "AWAITING_OWNER";
        if (initial.status !== expected) reject(409, "Договор уже обработан. Обновите список.");
        const { consent, digest, method = "PASSWORD", password, cms } = req.body ?? {};
        if (consent !== true || typeof digest !== "string" || !/^[\da-f]{64}$/.test(digest)) {
            reject(400, "Откройте PDF и подтвердите согласие с его подписанием");
        }
        if (!["PASSWORD", "CMS"].includes(method)) reject(400, "Выберите способ подписания");
        const cmsBytes = method === "CMS" ? decodeCms(cms) : null;
        if (method === "CMS" && !cmsBytes) reject(400, "Выберите файл CMS размером до 48 КБ");
        if (method === "PASSWORD" && (typeof password !== "string" || !password.length || password.length > 1024)) {
            reject(400, "Введите пароль учётной записи");
        }
        await limitSigningAttempts(req.user.id);
        const verifiedHash = method === "PASSWORD" ? await verifyPassword(req.user.id, password) : null;
        if (isTenant) await wallet(prisma, req.user.id);
        const signed = await prisma.$transaction(async tx => {
            const account = await activeAccount(req, tx);
            if (method === "PASSWORD" && account.passwordHash !== verifiedHash) reject(403, "Пароль учётной записи изменился. Повторите подписание.");
            if (method === "CMS" && !account.rentalSigningFingerprint) reject(403, "Личный сертификат не привязан к учётной записи");
            await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${initial.tenantUserId} FOR SHARE`;
            const applicant = await tx.user.findUnique({ where: { id: initial.tenantUserId }, select: { id: true, name: true, email: true, role: true } });
            if (applicant?.role !== "TENANT") reject(409, "Учётная запись нанимателя больше не имеет роли арендатора");
            await lockProperty(tx, initial.propertyId);
            await tx.$queryRaw`SELECT "id" FROM "RentalApplication" WHERE "id" = ${initial.id}::uuid FOR UPDATE`;
            const application = await findApplication(req, tx, { workspaceId: true, tenantUserId: true, propertyId: true,
                listingRevision: true, paymentDay: true, tenantSignature: true, encryptedPdf: true });
            if (application.status !== expected) reject(409, "Договор уже обработан. Обновите список.");
            if (application.digest !== digest) reject(409, "Откройте текущую версию PDF перед подписанием");
            const property = await rentableProperty(tx, application.propertyId);
            if (property.ownerId !== application.workspaceId || property.rentalListing.revision !== application.listingRevision) {
                reject(409, "Условия объявления изменились. Потребуется новый договор.");
            }
            await checkFunds(tx, applicant.id, application.rentCents + application.depositCents);
            const pdf = documents.decrypt(application);
            openReceipts(application);
            const certificate = cmsBytes ? await verifyPersonalSignature(pdf, cmsBytes, account.rentalSigningFingerprint) : null;
            const signature = documents.attest(application, account.id, isTenant ? "TENANT" : "OWNER", certificate);
            const data = isTenant ? { status: "AWAITING_OWNER", tenantSignature: signature } :
                await finalize(tx, application, applicant, signature);
            return tx.rentalApplication.update({ where: { id: application.id }, data, select: applicationFields });
        });
        res.json(publicApplication(signed));
    }));

    router.post("/applications/:id/cancel", handler(async (req, res) => {
        const id = documentId(req.params.id);
        await prisma.$transaction(async tx => {
            await activeAccount(req, tx);
            const application = await findApplication(req, tx);
            const result = await tx.rentalApplication.updateMany({ where: { id, status: { in: pending },
                AND: [await applicationScope(req, tx), { status: application.status }] }, data: { status: "CANCELLED" } });
            if (!result.count) reject(409, "Договор уже обработан. Обновите список.");
        });
        res.sendStatus(204);
    }));

    return router;
}

async function verifyPersonalSignature(pdf, bytes, expectedFingerprint) {
    const signedAt = new Date();
    try {
        const certificateFingerprint = await verifyDetachedCms(pdf, bytes, expectedFingerprint, signedAt);
        return { bytes, certificateFingerprint, signedAt };
    } catch {
        reject(422, "Проверьте, что файл CMS подписывает именно этот PDF и создан вашим действующим сертификатом");
    }
}

async function finalize(tx, application, applicant, ownerSignature) {
    const ownerId = application.workspaceId;
    const profile = await tx.tenant.upsert({ where: { ownerId_userId: { ownerId, userId: applicant.id } },
        create: { ownerId, userId: applicant.id, fullName: applicant.name, email: applicant.email }, update: { status: "ACTIVE" } });
    const contract = await tx.contract.create({ data: { ownerId, number: `ЭД-${application.id}`, propertyId: application.propertyId,
        tenantId: profile.id, status: "ACTIVE", startDate: application.startsOn, endDate: application.endsOn,
        rent: Number(application.rentCents) / 100, deposit: Number(application.depositCents) / 100, paymentDay: application.paymentDay,
        payments: { create: { ownerId, dueDate: application.startsOn, amount: Number(application.rentCents) / 100 } } },
    select: { id: true } });
    await tx.property.update({ where: { id: application.propertyId }, data: { status: "RENTED", tenantId: profile.id, tenantName: profile.fullName } });
    await tx.rentalListing.delete({ where: { propertyId: application.propertyId } });
    await tx.rentalApplication.updateMany({ where: { propertyId: application.propertyId, id: { not: application.id }, status: { in: pending } },
        data: { status: "CANCELLED" } });
    return { status: "SIGNED", ownerSignature, contractId: contract.id };
}
