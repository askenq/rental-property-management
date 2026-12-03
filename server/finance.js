export function parseCents(value) {
    if (typeof value !== "string" && typeof value !== "number") return null;
    const match = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(String(value).trim());
    if (!match) return null;
    return BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
}

export function parseDateOnly(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "1900-01-01") return null;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isNaN(+date) || date.toISOString().slice(0, 10) !== value ? null : date;
}

export const utcDay = (date = new Date()) => parseDateOnly(date.toISOString().slice(0, 10));
export const rubles = cents => Number(cents) / 100;
export const sumCents = items => items.reduce((total, item) => total + item.amountCents, 0n);
export const billedCents = payment => Number.isFinite(payment.amount) ? BigInt(Math.max(0, Math.round(payment.amount * 100))) : 0n;

export function paymentBalance(payment, today = utcDay()) {
    const accrued = billedCents(payment);
    const active = payment.receipts.filter(receipt => !receipt.voidedAt);
    const received = sumCents(active);
    const debt = accrued > received ? accrued - received : 0n;
    const isOverdue = debt > 0n && payment.dueDate < today;
    const paid = debt === 0n && (received > 0n || payment.status === "PAID");
    const status = paid ? "PAID" : received > 0n ? "PARTIAL" : isOverdue ? "OVERDUE" : "PENDING";
    return { accrued, received, debt, isOverdue, status };
}
