import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify } from "node:crypto";
import { decodeCms, fingerprint, verifyDetachedCms } from "./cms.js";

export { renderRentalPdf } from "./contract-pdf.js";

export const rentalConsent = "Я прочитал(а) этот PDF и подписываю его простой электронной подписью с помощью пароля своей учётной записи. Я обязуюсь хранить пароль в тайне.";
export const cmsConsent = "Я прочитал(а) этот PDF и подтверждаю его подписание своим сертификатом.";
export const pdfDigest = buffer => createHash("sha256").update(buffer).digest("hex");
const documentIdentity = ({ id, workspaceId, tenantUserId }) => Buffer.from(`rental-pdf-v1:${id}:${workspaceId}:${tenantUserId}`);

function sealData(evidence) {
    const values = [evidence.version, evidence.documentId, evidence.digest, evidence.workspaceId, evidence.actorId,
        evidence.role, evidence.signedAt, evidence.consent];
    if (evidence.version === 2) values.push(evidence.certificateFingerprint, evidence.cmsDigest);
    return Buffer.from(JSON.stringify(values));
}

export function verifyRentalSeal(evidence, seal, publicKey) {
    return [1, 2].includes(evidence?.version) && typeof seal === "string" &&
        verify(null, sealData(evidence), publicKey, Buffer.from(seal, "base64"));
}

export function validCmsPayload(evidence, cms) {
    if (evidence.version === 1) return cms === undefined;
    const bytes = decodeCms(cms);
    return Boolean(evidence.version === 2 && bytes && fingerprint(bytes) === evidence.cmsDigest && /^[\da-f]{64}$/.test(evidence.certificateFingerprint));
}

export async function verifyRentalCms(pdf, receipt) {
    if (!validCmsPayload(receipt.evidence, receipt.cms)) return false;
    if (receipt.evidence.version === 1) return true;
    await verifyDetachedCms(pdf, decodeCms(receipt.cms), receipt.evidence.certificateFingerprint, new Date(receipt.evidence.signedAt));
    return true;
}

function encryptPayload(key, identity, bytes) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(identity);
    const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

function decryptPayload(key, identity, bytes) {
    const data = Buffer.from(bytes);
    const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
    cipher.setAAD(identity);
    cipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]);
}

const cmsIdentity = (application, evidence) => Buffer.from(`rental-cms-v1:${application.id}:${application.workspaceId}:${evidence.role}:${evidence.actorId}`);

export function createRentalDocuments({ RENTAL_DOCUMENT_KEY, RENTAL_SIGNING_PRIVATE_KEY }) {
    if (!RENTAL_DOCUMENT_KEY && !RENTAL_SIGNING_PRIVATE_KEY) return null;
    if (!/^[\da-f]{64}$/i.test(RENTAL_DOCUMENT_KEY ?? "") || !RENTAL_SIGNING_PRIVATE_KEY) {
        throw new Error("Задайте оба ключа договоров в .env");
    }
    const encryptionKey = Buffer.from(RENTAL_DOCUMENT_KEY, "hex");
    const signingKey = createPrivateKey({ key: Buffer.from(RENTAL_SIGNING_PRIVATE_KEY, "base64"), format: "der", type: "pkcs8" });
    if (signingKey.asymmetricKeyType !== "ed25519") throw new Error("Для договоров нужен ключ Ed25519");
    const verificationKey = createPublicKey(signingKey);
    const publicKey = verificationKey.export({ type: "spki", format: "pem" });

    return {
        publicKey,
        encrypt(application, pdf) {
            return encryptPayload(encryptionKey, documentIdentity(application), pdf);
        },
        decrypt(application) {
            const pdf = decryptPayload(encryptionKey, documentIdentity(application), application.encryptedPdf);
            if (pdfDigest(pdf) !== application.digest) throw new Error("Нарушена целостность PDF договора");
            return pdf;
        },
        attest(application, actorId, role, cms = null) {
            const evidence = { version: 1, documentId: application.id, digest: application.digest,
                workspaceId: application.workspaceId, actorId, role, signedAt: new Date().toISOString(), consent: rentalConsent };
            if (cms) Object.assign(evidence, { version: 2, consent: cmsConsent, signedAt: cms.signedAt.toISOString(),
                certificateFingerprint: cms.certificateFingerprint, cmsDigest: fingerprint(cms.bytes) });
            const seal = sign(null, sealData(evidence), signingKey).toString("base64");
            const encryptedCms = cms && encryptPayload(encryptionKey, cmsIdentity(application, evidence), cms.bytes).toString("base64");
            return { evidence, seal, ...(encryptedCms && { encryptedCms }) };
        },
        openReceipt(application, receipt, role) {
            const evidence = receipt?.evidence;
            const valid = evidence?.role === role && evidence.documentId === application.id &&
                evidence.digest === application.digest && evidence.workspaceId === application.workspaceId &&
                (role !== "TENANT" || evidence.actorId === application.tenantUserId) &&
                verifyRentalSeal(evidence, receipt.seal, verificationKey);
            if (!valid) throw new Error("Нарушена целостность подписи договора");
            const cms = evidence.version === 2 ? decryptPayload(encryptionKey, cmsIdentity(application, evidence),
                Buffer.from(receipt.encryptedCms, "base64")).toString("base64") : undefined;
            if (!validCmsPayload(evidence, cms)) throw new Error("Нарушена целостность файла CMS");
            return { evidence, seal: receipt.seal, ...(cms && { cms }) };
        }
    };
}
