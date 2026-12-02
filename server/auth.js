import jwt from "jsonwebtoken";

const sessionCookie = "rm_page_session";
const sessionAge = 7 * 24 * 60 * 60 * 1000;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const bearerToken = req => /^Bearer (\S+)$/.exec(req.get("Authorization") ?? "")?.[1];
const pageToken = req => req.get("Cookie")?.split(";").map(value => value.trim())
    .find(value => value.startsWith(`${sessionCookie}=`))?.slice(sessionCookie.length + 1);

export const accountSelect = {
    id: true,
    name: true,
    email: true,
    role: true,
    createdAt: true,
    blockedAt: true,
    company: { select: { id: true, name: true } }
};

export function publicAccount(account) {
    const { company, ...profile } = account;
    return { ...profile, company: company && { id: company.id, name: company.name } };
}

export function requireRole(...roles) {
    return (req, res, next) => {
        if (!roles.includes(req.user.role)) return res.status(403).json({ message: "Недостаточно прав" });
        next();
    };
}

export function requireCompany(req, res, next) {
    if (req.user.role !== "MANAGER" || !req.user.company) {
        return res.status(403).json({ message: "Доступен сотрудникам управляющей компании" });
    }
    next();
}

export function createAuth(prisma, secret) {
    const cookieOptions = req => ({ httpOnly: true, sameSite: "lax", secure: req.secure, path: "/" });
    const matchesAccount = (account, claims) => account && !account.blockedAt
        && account.role === claims.role && (account.company?.id ?? null) === (claims.companyId ?? null);

    function sessionClaims(token) {
        if (!token) return null;
        try {
            const claims = jwt.verify(token, secret, { algorithms: ["HS256"] });
            if (Number.isInteger(claims?.userId) && claims.userId > 0 && claims.userId <= 2147483647
                && typeof claims.jti === "string" && uuid.test(claims.jti)) return claims;
        } catch {
        }
        return null;
    }

    async function readAccount(token) {
        const claims = sessionClaims(token);
        if (!claims) return null;
        const session = await prisma.authSession.findUnique({
            where: { id: claims.jti, userId: claims.userId, expiresAt: { gt: new Date() }, user: { workspace: null } },
            select: { user: { select: accountSelect } }
        });
        const account = session?.user;
        return matchesAccount(account, claims) ? account : null;
    }

    return {
        async createSession(account, login = false) {
            const now = new Date();
            const expiresAt = new Date(+now + sessionAge);
            const session = await prisma.$transaction(async tx => {
                await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${account.id} FOR SHARE`;
                const current = await tx.user.findFirst({ where: { id: account.id, workspace: null }, select: accountSelect });
                if (!matchesAccount(current, { role: account.role, companyId: account.company?.id })) return null;
                await tx.authSession.deleteMany({ where: { userId: account.id, expiresAt: { lte: now } } });
                const created = await tx.authSession.create({ data: { userId: account.id, expiresAt }, select: { id: true } });
                if (login) await tx.securityEvent.create({ data: { type: "LOGIN_SUCCEEDED", actorId: account.id } });
                return created;
            });
            if (!session) return null;
            return jwt.sign({
                userId: account.id,
                role: account.role,
                companyId: account.company?.id ?? null
            }, secret, { algorithm: "HS256", jwtid: session.id, expiresIn: sessionAge / 1000 });
        },
        async authenticateToken(req, res, next) {
            res.set("Cache-Control", "no-store");
            const account = await readAccount(bearerToken(req));
            if (!account) return res.status(401).json({ message: "Выполните вход в систему" });
            req.user = { ...account, userId: account.id };
            next();
        },
        async lockSession(req, tx) {
            const claims = sessionClaims(bearerToken(req));
            if (!claims || claims.userId !== req.user.id) return null;
            await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${claims.userId} FOR SHARE`;
            const sessions = await tx.$queryRaw`
                SELECT "id" FROM "AuthSession" WHERE "id" = ${claims.jti}::uuid AND "userId" = ${claims.userId} FOR SHARE
            `;
            if (!sessions.length) return null;
            const session = await tx.authSession.findUnique({
                where: { id: claims.jti, expiresAt: { gt: new Date() }, user: { workspace: null } },
                select: { user: { select: { ...accountSelect, passwordHash: true, rentalSigningFingerprint: true } } }
            });
            const account = session?.user;
            return matchesAccount(account, claims) ? account : null;
        },
        pageAccount(req) {
            return readAccount(pageToken(req));
        },
        setPageSession(req, res, token) {
            res.cookie(sessionCookie, token, { ...cookieOptions(req), maxAge: sessionAge });
        },
        async revokeSession(req, res) {
            const claims = sessionClaims(bearerToken(req)) ?? sessionClaims(pageToken(req));
            if (claims) await prisma.authSession.deleteMany({ where: { id: claims.jti, userId: claims.userId } });
            res.clearCookie(sessionCookie, cookieOptions(req));
        }
    };
}
