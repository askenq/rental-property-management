import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const ONLINE_MS = 12000;
export const COMMAND_MS = 15000;
export const UNLOCK_MS = 3000;
export const hashToken = token => createHash("sha256").update(token).digest("hex");
export const newToken = () => randomBytes(32).toString("hex");
export const online = (device, now = Date.now()) => Boolean(device.lastSeenAt && now - new Date(device.lastSeenAt).getTime() < ONLINE_MS);

export function tokenMatches(token, expected) {
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return false;
    return timingSafeEqual(Buffer.from(hashToken(token), "hex"), Buffer.from(expected, "hex"));
}

export function validReport(body) {
    return body && typeof body.doorClosed === "boolean" && typeof body.unlocked === "boolean"
        && typeof body.hardwareReady === "boolean"
        && Number.isInteger(body.rssi) && body.rssi >= -127 && body.rssi <= 0
        && typeof body.bootId === "string" && /^[a-f0-9]{16}$/.test(body.bootId)
        && (body.lastCommandId === null || (typeof body.lastCommandId === "string" && /^[a-f0-9-]{36}$/.test(body.lastCommandId)))
        && ["none", "applied", "rejected", "uncertain"].includes(body.lastCommandResult);
}

export function publicDevice(device) {
    const connected = online(device);
    return {
        id: device.id, name: device.name, propertyId: device.propertyId,
        property: device.property, online: connected, lastSeenAt: device.lastSeenAt,
        doorClosed: connected ? device.doorClosed : null,
        unlocked: connected && device.hardwareReady ? device.unlocked : null,
        hardwareReady: device.hardwareReady,
        rssi: connected ? device.rssi : null, commands: device.commands || []
    };
}
