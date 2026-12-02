import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !process.env.DATABASE_URL) {
    console.error("Укажите email существующего аккаунта и настройте DATABASE_URL.");
    process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
try {
    const account = await prisma.$transaction(async tx => {
        const [user] = await tx.$queryRaw`
            SELECT "id", "role" FROM "User"
            WHERE "email" = ${email} AND "passwordHash" IS NOT NULL AND "blockedAt" IS NULL
            AND NOT EXISTS (SELECT 1 FROM "ManagementCompany" WHERE "workspaceOwnerId" = "User"."id")
            FOR UPDATE
        `;
        if (!user) return null;
        if (user.role === "ADMIN") return user;
        await tx.user.update({ where: { id: user.id }, data: { role: "ADMIN", companyId: null } });
        await tx.authSession.deleteMany({ where: { userId: user.id } });
        await tx.property.updateMany({ where: { managerId: user.id }, data: { managerId: null } });
        await tx.request.updateMany({ where: { assignedToId: user.id }, data: { assignedToId: null } });
        await tx.securityEvent.create({
            data: { type: "ROLE_CHANGED", targetId: user.id, operation: `${user.role}_TO_ADMIN` }
        });
        return user;
    });
    if (account) {
        console.log("Роль назначена. Войдите в приложение снова.");
    } else {
        console.error("Активный аккаунт с паролем не найден.");
        process.exitCode = 1;
    }
} finally {
    await prisma.$disconnect();
}
