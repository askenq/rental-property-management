ALTER TYPE "PaymentStatus" ADD VALUE 'PARTIAL';
CREATE TYPE "ExpenseCategory" AS ENUM ('REPAIR', 'UTILITIES', 'MAINTENANCE', 'TAXES', 'OTHER');
CREATE TYPE "SupportStatus" AS ENUM ('NEW', 'IN_PROGRESS', 'RESOLVED');

CREATE TABLE "PaymentReceipt" (
    "id" SERIAL PRIMARY KEY,
    "paymentId" INTEGER NOT NULL REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "amountCents" BIGINT NOT NULL CHECK ("amountCents" > 0),
    "receivedOn" DATE NOT NULL,
    "recordedById" INTEGER,
    "requestId" UUID,
    "voidedAt" TIMESTAMP(3),
    "voidedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "PaymentReceipt_paymentId_requestId_key" ON "PaymentReceipt"("paymentId", "requestId");
CREATE INDEX "PaymentReceipt_receivedOn_idx" ON "PaymentReceipt"("receivedOn");
INSERT INTO "PaymentReceipt" ("paymentId", "amountCents", "receivedOn", "createdAt")
SELECT "id", ROUND("amount"::numeric * 100)::bigint, COALESCE("paidAt", "updatedAt")::date, COALESCE("paidAt", "updatedAt")
FROM "Payment"
WHERE "status" = 'PAID' AND "amount" > 0 AND "amount" < 92233720368547750 AND ROUND("amount"::numeric * 100) > 0;

CREATE TABLE "PropertyExpense" (
    "id" SERIAL PRIMARY KEY,
    "propertyId" INTEGER NOT NULL REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "category" "ExpenseCategory" NOT NULL,
    "amountCents" BIGINT NOT NULL CHECK ("amountCents" >= 0),
    "incurredOn" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3)
);
CREATE INDEX "PropertyExpense_propertyId_incurredOn_idx" ON "PropertyExpense"("propertyId", "incurredOn");

CREATE TABLE "SupportTicket" (
    "id" SERIAL PRIMARY KEY,
    "authorId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "handledById" INTEGER REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "SupportStatus" NOT NULL DEFAULT 'NEW',
    "response" TEXT NOT NULL DEFAULT '',
    "respondedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "SupportTicket_authorId_id_idx" ON "SupportTicket"("authorId", "id");
CREATE INDEX "SupportTicket_status_id_idx" ON "SupportTicket"("status", "id");
