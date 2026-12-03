BEGIN;

CREATE TABLE "AuthSession" (
    "id" UUID NOT NULL PRIMARY KEY,
    "userId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "expiresAt" TIMESTAMP(3) NOT NULL
);

CREATE INDEX "AuthSession_userId_expiresAt_idx" ON "AuthSession"("userId", "expiresAt");

ALTER TABLE "LockCommand"
    ADD COLUMN "propertyId" INTEGER,
    ADD COLUMN "propertyName" TEXT,
    ADD COLUMN "workspaceOwnerId" INTEGER,
    ADD COLUMN "requestedByName" TEXT;

UPDATE "LockCommand" AS command
SET "propertyId" = property."id",
    "propertyName" = property."name",
    "workspaceOwnerId" = property."ownerId",
    "requestedByName" = actor."name"
FROM "LockDevice" AS device, "Property" AS property, "User" AS actor
WHERE command."deviceId" = device."id" AND device."propertyId" = property."id"
    AND command."requestedById" = actor."id";

ALTER TABLE "LockCommand"
    ALTER COLUMN "propertyId" SET NOT NULL,
    ALTER COLUMN "propertyName" SET NOT NULL,
    ALTER COLUMN "workspaceOwnerId" SET NOT NULL,
    ALTER COLUMN "requestedByName" SET NOT NULL,
    DROP CONSTRAINT "LockCommand_requestedById_fkey",
    DROP CONSTRAINT "LockCommand_deviceId_fkey",
    ALTER COLUMN "deviceId" DROP NOT NULL,
    ADD CONSTRAINT "LockCommand_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "LockDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "LockCommand_detached_terminal_check" CHECK ("deviceId" IS NOT NULL OR "status" NOT IN ('PENDING', 'SENT'));

CREATE INDEX "LockCommand_workspaceOwnerId_deviceId_createdAt_id_idx"
    ON "LockCommand"("workspaceOwnerId", "deviceId", "createdAt", "id");

CREATE INDEX "LockCommand_pending_actor_idx" ON "LockCommand"("requestedById") WHERE "status" = 'PENDING';
CREATE INDEX "LockCommand_pending_lease_idx" ON "LockCommand"("leaseContractId") WHERE "status" = 'PENDING';

CREATE FUNCTION archive_lock_commands() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    UPDATE "LockCommand"
    SET "status" = CASE WHEN "status" = 'SENT' THEN 'EXPIRED' ELSE 'FAILED' END,
        "failureReason" = CASE WHEN "status" = 'PENDING' THEN 'device_removed' ELSE NULL END
    WHERE "deviceId" = OLD."id" AND "status" IN ('PENDING', 'SENT');
    RETURN OLD;
END;
$$;

CREATE TRIGGER "LockDevice_archive_commands"
    BEFORE DELETE ON "LockDevice"
    FOR EACH ROW EXECUTE FUNCTION archive_lock_commands();

COMMIT;
