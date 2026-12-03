import { createHash } from "node:crypto";

export const rateKey = (scope, value) => `${scope}:${createHash("sha256").update(String(value || "unknown")).digest("hex")}`;

export function createRateLimiter(prisma) {
    let nextCleanupAt = 0;

    return {
        async take(key, maxAttempts, windowMs, db = prisma) {
            const now = new Date();
            const expiresAt = new Date(+now + windowMs);
            const [slot] = await db.$queryRaw`
                INSERT INTO "RequestRateLimit" ("key", "expiresAt", "attempts") VALUES (${key}, ${expiresAt}, 1)
                ON CONFLICT ("key") DO UPDATE SET
                    "attempts" = CASE WHEN "RequestRateLimit"."expiresAt" <= ${now} THEN 1 ELSE "RequestRateLimit"."attempts" + 1 END,
                    "expiresAt" = CASE WHEN "RequestRateLimit"."expiresAt" <= ${now} THEN ${expiresAt} ELSE "RequestRateLimit"."expiresAt" END
                WHERE "RequestRateLimit"."expiresAt" <= ${now} OR "RequestRateLimit"."attempts" < ${maxAttempts}
                RETURNING "key", "expiresAt"
            `;
            return slot;
        },
        release(slot) {
            return prisma.requestRateLimit.updateMany({ where: { ...slot, attempts: { gt: 0 } }, data: { attempts: { decrement: 1 } } });
        },
        async cleanup() {
            const now = new Date();
            if (+now < nextCleanupAt) return;
            nextCleanupAt = +now + 60000;
            await prisma.$executeRaw`
                DELETE FROM "RequestRateLimit" WHERE "key" IN (
                    SELECT "key" FROM "RequestRateLimit" WHERE "expiresAt" <= ${now}
                    ORDER BY "expiresAt" LIMIT 256 FOR UPDATE SKIP LOCKED
                ) AND "expiresAt" <= ${now}
            `;
        }
    };
}
