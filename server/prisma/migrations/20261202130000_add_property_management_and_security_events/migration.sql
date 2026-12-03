CREATE TYPE "SecurityEventType" AS ENUM (
    'LOGIN_SUCCEEDED', 'LOGIN_FAILED', 'LOGIN_LIMITED', 'ROLE_CHANGED',
    'ACCESS_CHANGED', 'ACCOUNT_BLOCKED', 'ACCOUNT_UNBLOCKED', 'ACCESS_DENIED'
);

ALTER TABLE "User" ADD COLUMN "blockedAt" TIMESTAMP(3);
ALTER TABLE "Property" ADD COLUMN "managerId" INTEGER;

CREATE INDEX "Property_managerId_idx" ON "Property"("managerId");
ALTER TABLE "Property" ADD CONSTRAINT "Property_managerId_fkey"
    FOREIGN KEY ("managerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "SecurityEvent" (
    "id" SERIAL PRIMARY KEY,
    "type" "SecurityEventType" NOT NULL,
    "actorId" INTEGER,
    "targetId" INTEGER,
    "propertyId" INTEGER,
    "operation" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "SecurityEvent_type_id_idx" ON "SecurityEvent"("type", "id");
