CREATE TABLE "LockLeaseGrant" (
    "contractId" INTEGER PRIMARY KEY REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "userId" INTEGER REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "tenantId" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "inviteHash" TEXT UNIQUE,
    "inviteExpiresAt" TIMESTAMP(3)
);
CREATE INDEX "LockLeaseGrant_userId_propertyId_idx" ON "LockLeaseGrant"("userId", "propertyId");
ALTER TABLE "LockCommand" ADD COLUMN "leaseContractId" INTEGER;
