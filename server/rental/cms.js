import { createHash, webcrypto, X509Certificate } from "node:crypto";
import { BitString, fromDER } from "asn1js";
import { Certificate, ContentInfo, CryptoEngine, SignedData } from "pkijs";

export const maxCmsBytes = 48 * 1024;
const parserLimits = { maxDepth: 32, maxNodes: 2048, maxContentLength: maxCmsBytes };
const engine = new CryptoEngine({ name: "Node.js", crypto: webcrypto });
const hashes = new Set(["2.16.840.1.101.3.4.2.1", "2.16.840.1.101.3.4.2.2", "2.16.840.1.101.3.4.2.3"]);
const signatureAlgorithms = new Set([
    "1.2.840.113549.1.1.1", "1.2.840.113549.1.1.11", "1.2.840.113549.1.1.12", "1.2.840.113549.1.1.13",
    "1.2.840.10045.4.3.2", "1.2.840.10045.4.3.3", "1.2.840.10045.4.3.4"
]);

export const fingerprint = bytes => createHash("sha256").update(bytes).digest("hex");

export function decodeCms(value) {
    if (typeof value !== "string" || !value.length || value.length > 4 * Math.ceil(maxCmsBytes / 3)) return null;
    const bytes = Buffer.from(value, "base64");
    return bytes.length && bytes.length <= maxCmsBytes && bytes.toString("base64") === value ? bytes : null;
}

export function certificateFingerprint(input, at = new Date()) {
    const certificate = new X509Certificate(input);
    const key = certificate.publicKey;
    const details = key.asymmetricKeyDetails ?? {};
    const keySupported = (key.asymmetricKeyType === "rsa" && details.modulusLength >= 2048 && details.modulusLength <= 4096) ||
        (key.asymmetricKeyType === "ec" && ["prime256v1", "secp384r1", "secp521r1"].includes(details.namedCurve));
    if (!keySupported || certificate.ca) {
        throw new Error("Нужен действующий личный сертификат RSA или ECDSA");
    }
    const parsed = fromDER(certificate.raw, parserLimits);
    if (parsed.offset === -1) throw new Error("Некорректный сертификат X.509");
    const x509 = new Certificate({ schema: parsed.result });
    if (!(at >= x509.notBefore.value && at <= x509.notAfter.value)) throw new Error("Срок действия сертификата истёк или ещё не начался");
    const keyUsage = x509.extensions?.find(item => item.extnID === "2.5.29.15");
    if (keyUsage) {
        const usage = fromDER(keyUsage.extnValue.getValue(), parserLimits);
        if (!(usage.result instanceof BitString) || !(usage.result.valueBlock.valueHexView[0] & 0xc0)) {
            throw new Error("Сертификат не предназначен для создания подписи");
        }
    }
    return fingerprint(certificate.raw);
}

export async function verifyDetachedCms(pdf, bytes, expectedFingerprint, at = new Date()) {
    if (!bytes?.length || bytes.length > maxCmsBytes) throw new Error("Некорректный размер файла CMS");
    const decoded = fromDER(bytes, parserLimits);
    if (decoded.offset === -1) throw new Error("Файл должен содержать подпись CMS в формате DER");
    const container = new ContentInfo({ schema: decoded.result });
    if (container.contentType !== ContentInfo.SIGNED_DATA) throw new Error("Файл не содержит подпись CMS");
    const signed = new SignedData({ schema: container.content });
    const { encapContentInfo, signerInfos } = signed;
    const [signer] = signerInfos;
    if (encapContentInfo.eContentType !== ContentInfo.DATA || encapContentInfo.eContent !== undefined || signerInfos.length !== 1 ||
        !hashes.has(signer.digestAlgorithm.algorithmId) || !signatureAlgorithms.has(signer.signatureAlgorithm.algorithmId)) {
        throw new Error("Нужна отсоединённая подпись одного лица с SHA-256, SHA-384 или SHA-512");
    }
    const result = await signed.verify({ signer: 0, data: Uint8Array.from(pdf).buffer, extendedMode: true, checkChain: false }, engine);
    if (!result.signatureVerified || !result.signerCertificate) throw new Error("Не удалось проверить подпись PDF");
    const certificate = certificateFingerprint(Buffer.from(result.signerCertificate.toSchema().toBER()), at);
    if (certificate !== expectedFingerprint) throw new Error("Сертификат подписи не совпадает с привязанным к учётной записи");
    return certificate;
}
