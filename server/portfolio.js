export function propertyScope(account) {
    return account.role === "MANAGER" ? { managerId: account.id } : { ownerId: account.id };
}

export function contractScope(account) {
    return account.role === "MANAGER" ? { property: propertyScope(account) } : { ownerId: account.id };
}

export const requestScope = contractScope;

export function paymentScope(account) {
    return account.role === "MANAGER" ? { contract: contractScope(account) } : { ownerId: account.id };
}

export function tenantScope(account, writable = false) {
    if (account.role !== "MANAGER") return { ownerId: account.id };
    const assigned = propertyScope(account);
    const visible = { OR: [{ properties: { some: assigned } }, { contracts: { some: { property: assigned } } }] };
    if (!writable) return visible;
    const unassigned = { OR: [{ managerId: null }, { managerId: { not: account.id } }] };
    return {
        ...visible,
        properties: { none: unassigned },
        contracts: { none: { property: unassigned } },
        requests: { none: { property: unassigned } }
    };
}

export function writePortfolio(prisma, auth, action) {
    return async (req, res) => {
        let status = 200;
        let rollback = false;
        let body;
        try {
            await prisma.$transaction(async tx => {
                if (!await auth.lockSession(req, tx)) {
                    status = 401;
                    body = { message: "Выполните вход в систему" };
                    return;
                }
                const response = {
                    status(code) {
                        status = code;
                        return response;
                    },
                    json(value) {
                        body = value;
                    }
                };
                await action(req, response, tx);
                if (status >= 400) {
                    rollback = true;
                    throw new Error("Операция отменена");
                }
            });
        } catch (error) {
            if (!rollback) {
                if (error?.code === "P2034") return res.status(409).json({ message: "Данные изменились. Повторите действие" });
                throw error;
            }
        }
        return res.status(status).json(body);
    };
}
