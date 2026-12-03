import "dotenv/config";
import { readFile } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { certificateFingerprint } from "../rental/cms.js";

const [email, file] = process.argv.slice(2);
if (!email || !file || !process.env.DATABASE_URL) {
    console.error("Укажите DATABASE_URL, email и файл публичного сертификата PEM/DER или --remove.");
    process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
try {
    const fingerprint = file === "--remove" ? null : certificateFingerprint(await readFile(file));
    const account = await prisma.user.updateMany({ where: { email: email.trim().toLowerCase(), workspace: null,
        role: { in: ["OWNER", "MANAGER", "TENANT"] } }, data: { rentalSigningFingerprint: fingerprint } });
    if (!account.count) throw new Error("Учётная запись стороны договора не найдена");
    console.log(fingerprint ? `Сертификат привязан. SHA-256 ${fingerprint}` : "Привязка сертификата снята.");
} catch (error) {
    console.error(error.code === "P2002" ? "Сертификат уже привязан к другой учётной записи" : error.message);
    process.exitCode = 1;
} finally {
    await prisma.$disconnect();
}
