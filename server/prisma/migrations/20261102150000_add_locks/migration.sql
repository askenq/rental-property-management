CREATE TABLE "LockDevice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "propertyId" INTEGER NOT NULL UNIQUE REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "tokenHash" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3),
    "doorClosed" BOOLEAN,
    "unlocked" BOOLEAN,
    "rssi" INTEGER,
    "bootId" TEXT,
    "hardwareReady" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "LockCommand" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "deviceId" TEXT NOT NULL REFERENCES "LockDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "requestedById" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "action" TEXT NOT NULL CHECK ("action" IN ('LOCK', 'UNLOCK')),
    "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'SENT', 'APPLIED', 'FAILED', 'EXPIRED')),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "acknowledgedAt" TIMESTAMP(3)
);
CREATE INDEX "LockCommand_deviceId_createdAt_idx" ON "LockCommand"("deviceId", "createdAt");
CREATE UNIQUE INDEX "LockCommand_one_active_per_device" ON "LockCommand"("deviceId") WHERE "status" IN ('PENDING', 'SENT');
