import { Router } from "express";
import { requireRole } from "../auth.js";
import { billedCents, parseCents, parseDateOnly, paymentBalance, rubles, utcDay } from "../finance.js";
import { contractScope, paymentScope, writePortfolio } from "../portfolio.js";
import { validId } from "./property-management.js";

const requestKey = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dateKey = date => date.toISOString().slice(0, 10);
const paymentDetails = {
    receipts: { orderBy: [{ receivedOn: "desc" }, { id: "desc" }] },
    contract: { select: {
        id: true, number: true, startDate: true, endDate: true, rent: true, status: true,
        tenant: { select: { id: true, fullName: true } }, property: { select: { id: true, name: true, address: true } }
    } }
};

function getDueDate(year, month, paymentDay) {
    const lastDay = new Date(
        Date.UTC(year, month + 1, 0)
    ).getUTCDate();

    return new Date(Date.UTC(
        year,
        month,
        Math.min(paymentDay, lastDay)
    ));
}

function getContractSchedule(contract) {
    const start = new Date(contract.startDate);
    const end = new Date(contract.endDate);

    if (
        !Number.isFinite(contract.rent) ||
        contract.rent < 0 ||
        Number.isNaN(start.getTime()) ||
        Number.isNaN(end.getTime()) ||
        end < start
    ) {
        return null;
    }

    const paymentDay = Number(contract.paymentDay || 1);

    if (
        !Number.isInteger(paymentDay) ||
        paymentDay < 1 ||
        paymentDay > 31
    ) {
        return null;
    }

    const startDay = utcDay(start);
    const endDay = utcDay(end);
    const months = (endDay.getUTCFullYear() - startDay.getUTCFullYear()) * 12 + endDay.getUTCMonth() - startDay.getUTCMonth();
    if (months > 61) return null;
    const dates = contract.rentalApplication ? [startDay] : [];
    const firstScheduledMonth = new Date(Date.UTC(startDay.getUTCFullYear(), startDay.getUTCMonth() + dates.length, 1));
    let year = firstScheduledMonth.getUTCFullYear();
    let month = firstScheduledMonth.getUTCMonth();

    const lastYear = endDay.getUTCFullYear();
    const lastMonth = endDay.getUTCMonth();

    while (
        year < lastYear ||
        (year === lastYear && month <= lastMonth)
    ) {
        const dueDate = getDueDate(
            year,
            month,
            paymentDay
        );

        if (
            dueDate >= startDay &&
            dueDate <= endDay
        ) {
            dates.push(dueDate);
        }

        month++;

        if (month > 11) {
            month = 0;
            year++;
        }
    }

    return dates;
}

function publicPayment(payment, balance = paymentBalance(payment)) {
    const { receipts, ...fields } = payment;
    return {
        ...fields, status: balance.status, amount: rubles(balance.accrued), received: rubles(balance.received),
        debt: rubles(balance.debt), isOverdue: balance.isOverdue,
        receipts: receipts.map(receipt => ({
            id: receipt.id, amount: rubles(receipt.amountCents), receivedOn: receipt.receivedOn, voidedAt: receipt.voidedAt
        }))
    };
}

async function lockPayment(db, account, id) {
    const where = { id, ...paymentScope(account) };
    if (!await db.payment.findFirst({ where, select: { id: true } })) return null;
    await db.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${id} FOR UPDATE`;
    return db.payment.findFirst({ where, include: paymentDetails });
}

async function saveBalance(db, payment) {
    const current = await db.payment.findUniqueOrThrow({ where: { id: payment.id }, include: paymentDetails });
    const balance = paymentBalance(current);
    const paidAt = balance.status === "PAID" ? current.receipts.find(receipt => !receipt.voidedAt)?.receivedOn ?? current.paidAt : null;
    await db.payment.update({ where: { id: payment.id }, data: { status: balance.status, paidAt } });
    return publicPayment({ ...current, paidAt }, balance);
}

export default function createPaymentsRouter(prisma, auth) {
    const router = Router();
    const portfolio = requireRole("OWNER", "MANAGER");
    router.use(auth.authenticateToken);

    router.get("/", requireRole("OWNER", "MANAGER", "TENANT"), async (req, res) => {
        const { user } = req;
        const where = user.role === "TENANT" ? { contract: { tenant: { userId: user.id } } } : paymentScope(user);
        const payments = await prisma.payment.findMany({ where, include: paymentDetails, orderBy: [{ dueDate: "desc" }, { id: "desc" }] });
        const today = utcDay();
        let paid = 0n;
        let debt = 0n;
        let overdue = 0n;
        const summary = { paidCount: 0, pendingCount: 0, overdueCount: 0, partialCount: 0, totalCount: payments.length };
        const items = payments.map(payment => {
            const balance = paymentBalance(payment, today);
            paid += balance.received;
            debt += balance.debt;
            if (balance.status === "PAID") summary.paidCount++;
            else if (balance.isOverdue) {
                overdue += balance.debt;
                summary.overdueCount++;
            } else summary.pendingCount++;
            if (balance.status === "PARTIAL") summary.partialCount++;
            return publicPayment(payment, balance);
        });
        return res.json({ payments: items, summary: { ...summary, paid: rubles(paid), debt: rubles(debt), overdue: rubles(overdue) } });
    });

    router.post("/generate", portfolio, writePortfolio(prisma, auth, async (req, res, db) => {
        const contracts = await db.contract.findMany({
            where: { ...contractScope(req.user), status: "ACTIVE" },
            select: { id: true, ownerId: true, rent: true, startDate: true, endDate: true, paymentDay: true,
                rentalApplication: { select: { id: true } } }
        });
        let createdCount = 0;
        let skippedCount = 0;
        let removedCount = 0;
        let preservedPaidCount = 0;
        let invalidContracts = 0;
        const today = utcDay();
        for (const contract of contracts) {
            const schedule = getContractSchedule(contract);
            if (!schedule) {
                invalidContracts++;
                continue;
            }

            const existing = await db.payment.findMany({
                where: { ownerId: contract.ownerId, contractId: contract.id },
                select: { id: true, status: true, dueDate: true, _count: { select: { receipts: true } } }
            });
            const existingKeys = new Set(existing.map(payment => dateKey(payment.dueDate)));
            const desiredDates = new Set(schedule.map(dateKey));
            const missing = schedule.filter(dueDate => !existingKeys.has(dateKey(dueDate)));
            const created = await db.payment.createMany({ data: missing.map(dueDate => ({
                amount: contract.rent, dueDate, status: dueDate < today ? "OVERDUE" : "PENDING", ownerId: contract.ownerId, contractId: contract.id
            })), skipDuplicates: true });
            createdCount += created.count;
            skippedCount += schedule.length - created.count;

            for (const payment of existing) {
                if (desiredDates.has(dateKey(payment.dueDate))) continue;
                if (payment.status === "PAID" || payment._count.receipts) {
                    preservedPaidCount++;
                    continue;
                }
                const deleted = await db.payment.deleteMany({
                    where: { id: payment.id, status: { notIn: ["PAID", "PARTIAL"] }, receipts: { none: {} } }
                });
                removedCount += deleted.count;
            }
        }

        return res.json({
            message: "Синхронизация графика завершена", contractsProcessed: contracts.length,
            paymentsTotal: await db.payment.count({ where: paymentScope(req.user) }),
            createdCount, skippedCount, removedCount, preservedPaidCount, invalidContracts
        });
    }));

    router.post("/:id/receipts", portfolio, writePortfolio(prisma, auth, async (req, res, db) => {
        const id = Number(req.params.id);
        const { amount, receivedOn, requestId } = req.body ?? {};
        if (!validId(id) || typeof requestId !== "string" || !requestKey.test(requestId)) {
            return res.status(400).json({ message: "Некорректный запрос оплаты" });
        }
        const amountCents = parseCents(amount);
        if (!amountCents) return res.status(400).json({ field: "amount", message: "Укажите положительную сумму с точностью до копейки" });
        const date = parseDateOnly(receivedOn);
        if (!date || date > utcDay()) return res.status(400).json({ field: "receivedOn", message: "Укажите дату получения без будущей даты" });

        const payment = await lockPayment(db, req.user, id);
        if (!payment) return res.status(404).json({ message: "Платёж не найден" });
        const previous = payment.receipts.find(receipt => receipt.requestId === requestId.toLowerCase());
        if (previous) {
            if (previous.amountCents !== amountCents || +previous.receivedOn !== +date) {
                return res.status(409).json({ message: "Повторный запрос содержит другую сумму или дату" });
            }
            return res.json({ payment: publicPayment(payment) });
        }
        if (amountCents > paymentBalance(payment).debt) {
            return res.status(400).json({ field: "amount", message: "Сумма превышает остаток по начислению" });
        }
        await db.paymentReceipt.create({ data: { paymentId: id, amountCents, receivedOn: date, requestId, recordedById: req.user.id } });
        return res.status(201).json({ payment: await saveBalance(db, payment) });
    }));

    router.delete("/:id/receipts/:receiptId", portfolio, writePortfolio(prisma, auth, async (req, res, db) => {
        const id = Number(req.params.id);
        const receiptId = Number(req.params.receiptId);
        if (!validId(id) || !validId(receiptId)) return res.status(400).json({ message: "Некорректный номер оплаты" });
        const payment = await lockPayment(db, req.user, id);
        if (!payment?.receipts.some(receipt => receipt.id === receiptId)) return res.status(404).json({ message: "Оплата не найдена" });
        await db.paymentReceipt.updateMany({
            where: { id: receiptId, paymentId: id, voidedAt: null },
            data: { voidedAt: new Date(), voidedById: req.user.id }
        });
        return res.json({ payment: await saveBalance(db, payment) });
    }));

    router.patch("/:id/status", portfolio, writePortfolio(prisma, auth, async (req, res, db) => {
        const id = Number(req.params.id);
        const { status } = req.body ?? {};
        if (!validId(id) || !["PAID", "PENDING"].includes(status)) return res.status(400).json({ message: "Некорректный платёж или статус" });
        const payment = await lockPayment(db, req.user, id);
        if (!payment) return res.status(404).json({ message: "Платёж не найден" });
        if (status === "PAID") {
            const { debt } = paymentBalance(payment);
            if (debt > 0n) await db.paymentReceipt.create({ data: {
                paymentId: id, amountCents: debt, receivedOn: utcDay(), recordedById: req.user.id
            } });
            if (billedCents(payment) === 0n) await db.payment.update({ where: { id }, data: { status: "PAID", paidAt: new Date() } });
        } else {
            await db.paymentReceipt.updateMany({
                where: { paymentId: id, voidedAt: null }, data: { voidedAt: new Date(), voidedById: req.user.id }
            });
            await db.payment.update({ where: { id }, data: { status: "PENDING", paidAt: null } });
        }
        return res.json({ message: "Статус платежа обновлён", payment: await saveBalance(db, payment) });
    }));
    return router;
}
