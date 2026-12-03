const windowMinutes = 15;

export function createMonitor(prisma) {
    const buckets = Array.from({ length: windowMinutes }, () => ({ minute: -1, requests: 0, failures: 0 }));
    let lastFailure = null;
    return {
        record(status) {
            const now = new Date();
            const minute = Math.floor(+now / 60000);
            const index = minute % windowMinutes;
            if (buckets[index].minute !== minute) buckets[index] = { minute, requests: 0, failures: 0 };
            buckets[index].requests++;
            if (status >= 500) {
                buckets[index].failures++;
                lastFailure = now;
            }
        },
        async snapshot() {
            const now = new Date();
            const started = performance.now();
            await prisma.$queryRaw`SELECT 1`;
            const databaseLatencyMs = Math.round(performance.now() - started);
            const [sessions, openTickets, blockedAccounts] = await Promise.all([
                prisma.authSession.count({ where: { expiresAt: { gt: now }, user: { blockedAt: null } } }),
                prisma.supportTicket.count({ where: { status: { not: "RESOLVED" } } }),
                prisma.user.count({ where: { blockedAt: { not: null }, workspace: null } })
            ]);
            const currentMinute = Math.floor(+now / 60000);
            const current = buckets.filter(bucket => bucket.minute > currentMinute - windowMinutes);
            return {
                checkedAt: now, databaseLatencyMs, uptimeSeconds: Math.floor(process.uptime()), sessions, openTickets, blockedAccounts,
                windowMinutes, requests: current.reduce((sum, item) => sum + item.requests, 0),
                failures: current.reduce((sum, item) => sum + item.failures, 0), lastFailure
            };
        }
    };
}
