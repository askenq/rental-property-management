import { createPublicKey } from "node:crypto";
import { readFile } from "node:fs/promises";
import { certificateFingerprint, verifyDetachedCms } from "../rental/cms.js";
import { pdfDigest, verifyRentalCms, verifyRentalSeal } from "../rental/documents.js";

const args = process.argv.slice(2);
const cmsMode = args[0] === "--cms";
const [pdfPath, receiptPath, keyPath] = cmsMode ? args.slice(1) : args;
if (!pdfPath || !receiptPath || !keyPath) {
    console.error("Укажите PDF, JSON с подписями и доверенный открытый ключ PEM либо --cms, PDF, .p7s и публичный сертификат.");
    process.exit(1);
}

try {
    const [pdf, signature, trustedKey] = await Promise.all([readFile(pdfPath), readFile(receiptPath), readFile(keyPath)]);
    if (cmsMode) {
        const fingerprint = certificateFingerprint(trustedKey);
        await verifyDetachedCms(pdf, signature, fingerprint);
        console.log(`CMS и PDF проверены. SHA-256 сертификата ${fingerprint}`);
    } else {
        const key = createPublicKey(trustedKey);
        const { documentId, pdfSha256, signatures } = JSON.parse(signature);
        if (key.asymmetricKeyType !== "ed25519" || pdfSha256 !== pdfDigest(pdf) || !Array.isArray(signatures) || signatures.length !== 2 ||
            new Set(signatures.map(item => item.evidence.role)).size !== 2 || !signatures.every(({ evidence, seal }) =>
                ["OWNER", "TENANT"].includes(evidence.role) && evidence.documentId === documentId && evidence.digest === pdfSha256 && verifyRentalSeal(evidence, seal, key))) {
            throw new Error("Проверка PDF или подписей не прошла");
        }
        const cms = await Promise.all(signatures.map(receipt => verifyRentalCms(pdf, receipt)));
        if (cms.includes(false)) throw new Error("Проверка CMS не прошла");
        console.log(`PDF и обе подписи проверены. Документ ${documentId}`);
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
