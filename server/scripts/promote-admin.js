import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { cancelPendingCommands } from "../locks/queue.js";

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !process.env.DATABASE_URL) {
    console.error("Укажите email существующего аккаунта и настройте DATABASE_URL.");
    process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
try {
    const account = await prisma.$transaction(async tx => {
        const user = await tx.user.findFirst({ where: { email, passwordHash: { not: null }, workspace: null }, select: { id: true, role: true } });
        if (!user) return null;
        if (user.role === "ADMIN") return user;
        await tx.user.update({ where: { id: user.id }, data: { role: "ADMIN", companyId: null } });
        await tx.authSession.deleteMany({ where: { userId: user.id } });
        await cancelPendingCommands(tx, { requestedById: user.id });
        await tx.request.updateMany({ where: { assignedToId: user.id }, data: { assignedToId: null } });
        return user;
    });
    if (account) {
        console.log("Роль назначена. Войдите в приложение снова.");
    } else {
        console.error("Аккаунт с паролем не найден.");
        process.exitCode = 1;
    }
} finally {
    await prisma.$disconnect();
}
