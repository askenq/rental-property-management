import bcrypt from "bcryptjs";
import { Router } from "express";
import { accountSelect, publicAccount } from "../auth.js";
import { rateKey } from "../rate-limit.js";

const roles = new Set(["OWNER", "MANAGER", "TENANT"]);
const windowMs = 10 * 60 * 1000;
const dummyHash = bcrypt.hashSync("unused-account-password", 10);
const invalidLogin = { message: "Неверный email или пароль" };

export function normalizeEmail(value) {
    if (typeof value !== "string") return null;
    const email = value.trim().toLowerCase();
    return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

export function validNewPassword(value) {
    return typeof value === "string" && value.length >= 6 && Buffer.byteLength(value, "utf8") <= 72;
}

export default function createAccountsRouter(prisma, auth, limiter) {
    const router = Router();
    router.use((req, res, next) => {
        res.set("Cache-Control", "no-store");
        next();
    });

    async function startSession(req, res, account, status, message) {
        const token = await auth.createSession(account);
        auth.setPageSession(req, res, token);
        res.status(status).json({ message, user: publicAccount(account), token });
    }

    function limitResponse(res) {
        return res.set("Retry-After", String(windowMs / 1000)).status(429).json({ message: "Слишком много попыток. Повторите через 10 минут." });
    }

    router.post("/register", async (req, res) => {
        const { name, email, password, role } = req.body ?? {};
        const normalizedEmail = normalizeEmail(email);
        const trimmedName = typeof name === "string" ? name.trim() : "";
        if (!trimmedName || trimmedName.length > 180 || !normalizedEmail || !roles.has(role)) {
            return res.status(400).json({ message: "Проверьте имя, адрес электронной почты и роль" });
        }
        if (!validNewPassword(password)) return res.status(400).json({ message: "Пароль должен содержать минимум 6 символов и занимать не более 72 байт" });
        await limiter.cleanup();
        if (!await limiter.take(rateKey("register-ip", req.ip), 20, windowMs)) return limitResponse(res);
        try {
            const account = await prisma.user.create({ data: { name: trimmedName, email: normalizedEmail, role,
                passwordHash: await bcrypt.hash(password, 10) }, select: accountSelect });
            await startSession(req, res, account, 201, "Регистрация выполнена успешно");
        } catch (error) {
            if (error?.code === "P2002") return res.status(409).json({ message: "Пользователь с таким email уже существует" });
            throw error;
        }
    });

    router.post("/login", async (req, res) => {
        const { email, password } = req.body ?? {};
        const normalizedEmail = normalizeEmail(email);
        if (!normalizedEmail || typeof password !== "string" || !password || Buffer.byteLength(password, "utf8") > 1024) {
            return res.status(400).json({ message: "Введите действительные email и пароль" });
        }
        await limiter.cleanup();
        const ipSlot = await limiter.take(rateKey("login-ip", req.ip), 60, windowMs);
        if (!ipSlot) return limitResponse(res);
        const accountSlot = await limiter.take(rateKey("login-account", normalizedEmail), 12, windowMs);
        if (!accountSlot) return limitResponse(res);
        const account = await prisma.user.findUnique({ where: { email: normalizedEmail, workspace: null },
            select: { ...accountSelect, passwordHash: true } });
        const matched = await bcrypt.compare(password, account?.passwordHash || dummyHash);
        if (!account?.passwordHash || !matched) return res.status(401).json(invalidLogin);
        await Promise.all([limiter.release(ipSlot), limiter.release(accountSlot)]);
        const { passwordHash, ...profile } = account;
        await startSession(req, res, profile, 200, "Вход выполнен успешно");
    });

    router.post("/logout", async (req, res) => {
        await auth.revokeSession(req, res);
        res.sendStatus(204);
    });

    router.get("/me", auth.authenticateToken, (req, res) => {
        const { userId, ...account } = req.user;
        res.json({ user: publicAccount(account) });
    });

    return router;
}
