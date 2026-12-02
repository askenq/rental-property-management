
import { Router } from "express";
import { paymentBalance, rubles, sumCents, utcDay } from "../finance.js";
import { contractScope, paymentScope, propertyScope, requestScope, tenantScope } from "../portfolio.js";

export default function createAnalyticsRouter(prisma) {
    const router = Router();


    router.get("/", async (req, res) => {
        try {
            const allowedPeriods = [3, 6, 12];
            const requestedPeriod = Number(req.query.period);
            const period = allowedPeriods.includes(requestedPeriod)
                ? requestedPeriod
                : 12;

            const now = new Date();
            const monthAt = offset => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
            const startDate = monthAt(1 - period);
            const endDate = monthAt(1);
            const today = utcDay(now);
            const [
                properties,
                contracts,
                paymentRows,
                tenants,
                requests,
                expenses
            ] = await Promise.all([
                prisma.property.findMany({
                    where: propertyScope(req.user),
                    select: {
                        id: true,
                        name: true,
                        address: true,
                        rent: true,
                        status: true,
                        type: true,
                        area: true
                    }
                }),
                prisma.contract.findMany({
                    where: contractScope(req.user),
                    select: {
                        id: true,
                        number: true,
                        startDate: true,
                        endDate: true,
                        rent: true,
                        status: true,
                        propertyId: true,
                        tenantId: true,
                        property: {
                            select: {
                                id: true,
                                name: true,
                                address: true
                            }
                        },
                        tenant: {
                            select: {
                                id: true,
                                fullName: true
                            }
                        }
                    }
                }),
                prisma.payment.findMany({
                    where: {
                        ...paymentScope(req.user),
                        OR: [
                            { dueDate: { gte: startDate, lt: endDate } },
                            { receipts: { some: { receivedOn: { gte: startDate, lt: endDate }, voidedAt: null } } }
                        ]
                    },
                    select: {
                        id: true,
                        amount: true,
                        dueDate: true,
                        status: true,
                        receipts: { where: { voidedAt: null }, select: { amountCents: true, receivedOn: true } },
                        contractId: true,
                        contract: {
                            select: {
                                number: true,
                                property: {
                                    select: {
                                        id: true,
                                        name: true
                                    }
                                },
                                tenant: {
                                    select: {
                                        id: true,
                                        fullName: true
                                    }
                                }
                            }
                        }
                    },
                    orderBy: {
                        dueDate: "asc"
                    }
                }),
                prisma.tenant.findMany({
                    where: tenantScope(req.user),
                    select: {
                        id: true,
                        status: true
                    }
                }),
                prisma.request.findMany({
                    where: requestScope(req.user),
                    select: {
                        id: true,
                        title: true,
                        status: true,
                        priority: true,
                        type: true,
                        createdAt: true,
                        completedAt: true
                    }
                }),
                prisma.propertyExpense.findMany({
                    where: { deletedAt: null, incurredOn: { gte: startDate, lt: endDate }, property: propertyScope(req.user) },
                    select: { amountCents: true, incurredOn: true, propertyId: true }
                })
            ]);

            const payments = paymentRows.map(payment => ({ ...payment, ...paymentBalance(payment, today) }));
            const receipts = payments.flatMap(payment => payment.receipts.map(receipt => ({ ...receipt, propertyId: payment.contract.property.id })));
            const inPeriod = (date, start, end) => date >= start && date < end;
            const receivedInPeriod = (items, start, end) => items.filter(receipt => inPeriod(receipt.receivedOn, start, end));
            const totalReceived = sumCents(receivedInPeriod(receipts, startDate, endDate));
            const totalExpenses = sumCents(expenses);
            const balanceTotal = (items, key) => rubles(items.reduce((total, item) => total + item[key], 0n));

            const money = (value) =>
                Math.round((Number(value) + Number.EPSILON) * 100) / 100;

            const currentMonthStart = monthAt(0);
            const nextMonthStart = endDate;

            const activeContracts = contracts.filter(
                (item) => item.status === "ACTIVE"
            );

            const occupiedProperties = properties.filter(
                (item) => item.status === "RENTED"
            );

            const availableProperties = properties.filter(
                (item) => item.status === "AVAILABLE"
            );

            const maintenanceProperties = properties.filter(
                (item) => item.status === "MAINTENANCE"
            );

            const paidPayments = payments.filter(
                (item) => item.status === "PAID"
            );

            const pendingPayments = payments.filter(
                (item) => item.debt > 0n && !item.isOverdue
            );

            const overduePayments = payments.filter(
                (item) => item.isOverdue
            );

            const currentMonthPayments = payments.filter(payment => inPeriod(payment.dueDate, currentMonthStart, nextMonthStart));
            const currentMonthPaid = receivedInPeriod(receipts, currentMonthStart, nextMonthStart);
            const currentMonthExpenses = expenses.filter(expense => inPeriod(expense.incurredOn, currentMonthStart, nextMonthStart));

            const monthly = [];

            for (let i = 0; i < period; i++) {
                const monthStart = monthAt(1 - period + i);
                const monthEnd = monthAt(2 - period + i);

                const monthPayments = payments.filter(payment => inPeriod(payment.dueDate, monthStart, monthEnd));
                const paidInMonth = receivedInPeriod(receipts, monthStart, monthEnd);
                const expensesInMonth = expenses.filter(expense => inPeriod(expense.incurredOn, monthStart, monthEnd));
                const pendingInMonth = monthPayments.filter(payment => payment.debt > 0n && !payment.isOverdue);
                const overdueInMonth = monthPayments.filter(payment => payment.isOverdue);
                const spent = sumCents(expensesInMonth);
                const received = sumCents(paidInMonth);

                monthly.push({
                    key: `${monthStart.getUTCFullYear()}-${String(
                        monthStart.getUTCMonth() + 1
                    ).padStart(2, "0")}`,
                    label: monthStart.toLocaleDateString("ru-RU", {
                        month: "short",
                        year: "2-digit",
                        timeZone: "UTC"
                    }),
                    accrued: balanceTotal(monthPayments, "accrued"),
                    paid: rubles(received),
                    pending: balanceTotal(pendingInMonth, "debt"),
                    overdue: balanceTotal(overdueInMonth, "debt"),
                    expenses: rubles(spent),
                    financialResult: rubles(received - spent),
                    accruedCount: monthPayments.length,
                    paidCount: paidInMonth.length
                });
            }

            const propertyStats = properties.map((property) => {
                const propertyPayments = payments.filter(
                    (payment) =>
                        payment.contract?.property?.id === property.id
                );

                const propertyContracts = activeContracts.filter(
                    (contract) => contract.propertyId === property.id
                );

                const propertyExpenses = sumCents(expenses.filter(expense => expense.propertyId === property.id));
                const propertyReceipts = receivedInPeriod(receipts.filter(receipt => receipt.propertyId === property.id), startDate, endDate);
                const received = sumCents(propertyReceipts);
                return {
                    id: property.id,
                    name: property.name,
                    address: property.address,
                    type: property.type,
                    status: property.status,
                    rent: money(property.rent),
                    activeContracts: propertyContracts.length,
                    accrued: balanceTotal(propertyPayments.filter(payment => inPeriod(payment.dueDate, startDate, endDate)), "accrued"),
                    received: rubles(received),
                    debt: balanceTotal(propertyPayments, "debt"),
                    expenses: rubles(propertyExpenses),
                    financialResult: rubles(received - propertyExpenses)
                };
            }).sort((a, b) => b.received - a.received);

            const expiringSoon = activeContracts
                .filter((contract) => {
                    const end = new Date(contract.endDate);
                    const days = (end - now) / (1000 * 60 * 60 * 24);

                    return days >= 0 && days <= 30;
                })
                .map((contract) => ({
                    id: contract.id,
                    number: contract.number,
                    endDate: contract.endDate,
                    rent: money(contract.rent),
                    property: contract.property?.name ?? "Объект",
                    tenant: contract.tenant?.fullName ?? "Арендатор"
                }))
                .sort(
                    (a, b) =>
                        new Date(a.endDate) - new Date(b.endDate)
                );

            const requestStatuses = [
                "NEW",
                "IN_PROGRESS",
                "WAITING",
                "COMPLETED",
                "CANCELLED"
            ].map((status) => ({
                status,
                count: requests.filter(
                    (request) => request.status === status
                ).length
            }));

            const requestPriorities = [
                "LOW",
                "NORMAL",
                "HIGH",
                "URGENT"
            ].map((priority) => ({
                priority,
                count: requests.filter(
                    (request) => request.priority === priority
                ).length
            }));

            const completedRequests = requests.filter(
                (request) => request.status === "COMPLETED"
            );

            const occupancyRate = properties.length
                ? money(
                    occupiedProperties.length /
                    properties.length * 100
                )
                : 0;

            res.json({
                period,
                generatedAt: now.toISOString(),
                summary: {
                    propertiesTotal: properties.length,
                    propertiesOccupied: occupiedProperties.length,
                    propertiesAvailable: availableProperties.length,
                    propertiesMaintenance: maintenanceProperties.length,
                    occupancyRate,
                    tenantsTotal: tenants.length,
                    tenantsActive: tenants.filter(
                        (tenant) => tenant.status === "ACTIVE"
                    ).length,
                    contractsTotal: contracts.length,
                    contractsActive: activeContracts.length,
                    contractsExpiringSoon: expiringSoon.length,
                    paymentsTotal: payments.length,
                    paidCount: paidPayments.length,
                    pendingCount: pendingPayments.length,
                    overdueCount: overduePayments.length,
                    paidAmount: rubles(totalReceived),
                    pendingAmount: balanceTotal(pendingPayments, "debt"),
                    overdueAmount: balanceTotal(overduePayments, "debt"),
                    expenses: rubles(totalExpenses),
                    financialResult: rubles(totalReceived - totalExpenses),
                    currentMonthAccrued: balanceTotal(currentMonthPayments, "accrued"),
                    currentMonthReceived: rubles(sumCents(currentMonthPaid)),
                    currentMonthExpenses: rubles(sumCents(currentMonthExpenses)),
                    requestsTotal: requests.length,
                    requestsOpen: requests.filter(
                        (request) =>
                            !["COMPLETED", "CANCELLED"].includes(
                                request.status
                            )
                    ).length,
                    requestsCompleted: completedRequests.length
                },
                monthly,
                properties: propertyStats,
                expiringSoon,
                requests: {
                    byStatus: requestStatuses,
                    byPriority: requestPriorities
                }
            });
        } catch (error) {
            console.error("Ошибка аналитики:", error);

            res.status(500).json({
                message: "Не удалось загрузить аналитику"
            });
        }
    });

    return router;
}