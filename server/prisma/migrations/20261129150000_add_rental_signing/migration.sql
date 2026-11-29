DROP INDEX "Tenant_userId_key";
CREATE UNIQUE INDEX "Tenant_ownerId_userId_key" ON "Tenant"("ownerId", "userId");
CREATE INDEX "Tenant_userId_idx" ON "Tenant"("userId");

CREATE TYPE "RentalApplicationStatus" AS ENUM ('AWAITING_TENANT', 'AWAITING_OWNER', 'SIGNED', 'CANCELLED');

CREATE TABLE "RentalWallet" (
    "userId" INTEGER PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "balanceCents" BIGINT NOT NULL DEFAULT 0 CHECK ("balanceCents" >= 0)
);

CREATE TABLE "RentalSigningLimit" (
    "userId" INTEGER PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "openedAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL CHECK ("attempts" >= 1)
);

CREATE TABLE "RentalListing" (
    "propertyId" INTEGER PRIMARY KEY REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "revision" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "publisher" TEXT NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE NOT NULL CHECK ("endsOn" > "startsOn"),
    "rentCents" BIGINT NOT NULL CHECK ("rentCents" > 0),
    "depositCents" BIGINT NOT NULL CHECK ("depositCents" >= 0),
    "paymentDay" INTEGER NOT NULL CHECK ("paymentDay" BETWEEN 1 AND 28),
    "terms" TEXT NOT NULL
);

CREATE TABLE "RentalApplication" (
    "id" UUID PRIMARY KEY,
    "status" "RentalApplicationStatus" NOT NULL DEFAULT 'AWAITING_TENANT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "workspaceId" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "propertyName" TEXT NOT NULL,
    "listingRevision" UUID NOT NULL,
    "tenantUserId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE NOT NULL CHECK ("endsOn" > "startsOn"),
    "rentCents" BIGINT NOT NULL CHECK ("rentCents" > 0),
    "depositCents" BIGINT NOT NULL CHECK ("depositCents" >= 0),
    "paymentDay" INTEGER NOT NULL CHECK ("paymentDay" BETWEEN 1 AND 28),
    "digest" TEXT NOT NULL,
    "encryptedPdf" BYTEA NOT NULL,
    "tenantSignature" JSONB,
    "ownerSignature" JSONB,
    "contractId" INTEGER REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CHECK ("status" <> 'AWAITING_OWNER' OR "tenantSignature" IS NOT NULL),
    CHECK (("status" = 'SIGNED') = ("contractId" IS NOT NULL AND "tenantSignature" IS NOT NULL AND "ownerSignature" IS NOT NULL))
);

CREATE UNIQUE INDEX "RentalApplication_contractId_key" ON "RentalApplication"("contractId");
CREATE UNIQUE INDEX "RentalApplication_open_property_tenant_key" ON "RentalApplication"("propertyId", "tenantUserId")
    WHERE "status" IN ('AWAITING_TENANT', 'AWAITING_OWNER');
CREATE INDEX "RentalApplication_tenantUserId_createdAt_idx" ON "RentalApplication"("tenantUserId", "createdAt");
CREATE INDEX "RentalApplication_workspaceId_createdAt_idx" ON "RentalApplication"("workspaceId", "createdAt");
CREATE INDEX "RentalApplication_propertyId_status_idx" ON "RentalApplication"("propertyId", "status");
