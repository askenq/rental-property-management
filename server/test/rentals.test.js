import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes, randomUUID, webcrypto } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Integer, ObjectIdentifier, OctetString, Utf8String } from "asn1js";
import bcrypt from "bcryptjs";
import { Attribute, AttributeTypeAndValue, Certificate, ContentInfo, CryptoEngine, EncapsulatedContentInfo,
    IssuerAndSerialNumber, RelativeDistinguishedNames, SignedAndUnsignedAttributes, SignedData, SignerInfo } from "pkijs";
import puppeteer from "puppeteer";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import test from "node:test";
import { certificateFingerprint, verifyDetachedCms } from "../rental/cms.js";
import { pdfDigest, verifyRentalSeal } from "../rental/documents.js";
import { rateKey } from "../rate-limit.js";

const connectionString = process.env.TEST_DATABASE_URL;
const password = "Rental-signing-demo-7840";
const serverDir = fileURLToPath(new URL("../", import.meta.url));
const engine = new CryptoEngine({ crypto: webcrypto });
const visibleDemo = process.env.RENTAL_DEMO_VISIBLE === "1";

async function showDemoStep(page, step, heading, detail) {
    if (!visibleDemo) return;
    await page.bringToFront();
    await page.evaluate(({ step, heading, detail }) => {
        document.title = `Демонстрация аренды · ${step}/8`;
        const container = document.querySelector("dialog[open]") ?? document.body;
        document.querySelector("[data-test-progress]")?.remove();
        const message = document.createElement("aside");
        message.dataset.testProgress = "";
        message.setAttribute("role", "status");
        Object.assign(message.style, { position: "fixed", bottom: "12px",
            right: "18px", zIndex: 90000, padding: "14px 18px", maxWidth: "min(390px, calc(100vw - 36px))", pointerEvents: "none",
            background: "#152630", color: "#fff", borderRadius: "8px", boxShadow: "0 4px 18px #0005", font: "14px/1.45 system-ui" });
        const title = document.createElement("strong");
        const description = document.createElement("div");
        title.textContent = `${step}/8 · ${heading}`;
        description.textContent = detail;
        message.append(title, description);
        container.append(message);
    }, { step, heading, detail });
    process.stdout.write(`${step}/8 · ${heading} — ${detail}\n`);
    if (step === 8 && process.env.RENTAL_DEMO_RESULT_PNG) await page.screenshot({ path: process.env.RENTAL_DEMO_RESULT_PNG });
    await delay(step === 8 ? 5000 : 2500);
}

async function personalCertificate(name, algorithm) {
    const keyPair = await webcrypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
    const subject = new RelativeDistinguishedNames({ typesAndValues: [new AttributeTypeAndValue({
        type: "2.5.4.3", value: new Utf8String({ value: name })
    })] });
    const serialNumber = new Integer({ value: randomBytes(4).readUInt32BE() });
    const certificate = new Certificate({ version: 2, serialNumber, issuer: subject, subject });
    certificate.notBefore.value = new Date(Date.now() - 60000);
    certificate.notAfter.value = new Date(Date.now() + 3600000);
    await certificate.subjectPublicKeyInfo.importKey(keyPair.publicKey, engine);
    await certificate.sign(keyPair.privateKey, "SHA-256", engine);
    const der = Buffer.from(certificate.toSchema().toBER());
    return {
        der,
        fingerprint: certificateFingerprint(der),
        async sign(pdf) {
            const digest = await webcrypto.subtle.digest("SHA-256", pdf);
            const attributes = [new Attribute({ type: "1.2.840.113549.1.9.3", values: [new ObjectIdentifier({ value: ContentInfo.DATA })] }),
                new Attribute({ type: "1.2.840.113549.1.9.4", values: [new OctetString({ valueHex: digest })] })];
            const data = new SignedData({ encapContentInfo: new EncapsulatedContentInfo({ eContentType: ContentInfo.DATA }), certificates: [certificate],
                signerInfos: [new SignerInfo({ version: 1, sid: new IssuerAndSerialNumber({ issuer: certificate.issuer, serialNumber: certificate.serialNumber }),
                    signedAttrs: new SignedAndUnsignedAttributes({ type: 0, attributes }) })] });
            await data.sign(keyPair.privateKey, 0, "SHA-256", Uint8Array.from(pdf).buffer, engine);
            return Buffer.from(new ContentInfo({ contentType: ContentInfo.SIGNED_DATA, content: data.toSchema(true) }).toSchema().toBER());
        }
    };
}

test("rental publication, wallet, encrypted PDF and two signatures", { timeout: visibleDemo ? 90000 : 50000 }, async t => {
    assert.ok(connectionString, "Set TEST_DATABASE_URL to an isolated migrated test database");
    const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    const privateKey = generateKeyPairSync("ed25519").privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
    const app = spawn(process.execPath, ["server.js"], {
        cwd: serverDir, windowsHide: true,
        env: { ...process.env, DATABASE_URL: connectionString, JWT_SECRET: randomBytes(32).toString("hex"), PORT: "0", HOST: "127.0.0.1",
            RENTAL_DOCUMENT_KEY: randomBytes(32).toString("hex"), RENTAL_SIGNING_PRIVATE_KEY: privateKey, RENTAL_DEMO_BALANCE_KOPECKS: "1200000" },
        stdio: ["ignore", "pipe", "pipe"]
    });
    let errors = "";
    app.stderr.on("data", chunk => { errors += chunk; });
    const users = [];
    const companies = [];
    const rateKeys = [];
    t.after(async () => {
        if (app.exitCode === null && app.signalCode === null) {
            const exited = once(app, "exit");
            app.kill();
            await exited;
        }
        try {
            await db.requestRateLimit.deleteMany({ where: { key: { in: rateKeys } } });
            await db.rentalApplication.deleteMany({ where: { tenantUserId: { in: users } } });
            await db.user.updateMany({ where: { companyId: { in: companies } }, data: { companyId: null } });
            await db.managementCompany.deleteMany({ where: { id: { in: companies } } });
            await db.user.deleteMany({ where: { id: { in: users } } });
        } finally {
            await db.$disconnect();
        }
    });
    const port = await new Promise((resolve, reject) => {
        let output = "";
        app.stdout.on("data", chunk => {
            output += chunk;
            const match = /localhost:(\d+)/.exec(output);
            if (match) resolve(match[1]);
        });
        app.once("exit", code => reject(new Error(`Stopped with code ${code}\n${errors}`)));
    });
    const base = `http://127.0.0.1:${port}`;
    const testId = randomUUID();
    const passwordHash = await bcrypt.hash(password, 4);
    async function createAccount(label, role, companyId) {
        const account = await db.user.create({ data: { name: label, role, companyId, email: `${role.toLowerCase()}.${users.length}.${testId}@test.invalid`, passwordHash } });
        users.push(account.id);
        const response = await fetch(base + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: account.email, password }) });
        assert.equal(response.status, 200);
        return { ...account, token: (await response.json()).token };
    }

    async function call(account, path, { expect = 200, method = "GET", body } = {}) {
        const response = await fetch(base + path, { method, redirect: "manual", headers: {
            ...(account && { Authorization: `Bearer ${account.token}` }), ...(body && { "Content-Type": "application/json" })
        }, body: body && JSON.stringify(body) });
        const type = response.headers.get("Content-Type") ?? "";
        const detail = type.includes("application/json") ? await response.json() : ["application/pdf", "application/pkcs7-signature"].some(value => type.includes(value)) ?
            Buffer.from(await response.arrayBuffer()) : await response.text();
        if (expect !== null) assert.equal(response.status, expect, `${path} ${JSON.stringify(detail)}\n${errors}`);
        return { status: response.status, detail, headers: response.headers };
    }

    const api = "/api/rentals";
    const owner = await createAccount("Иван Петров", "OWNER");
    const otherOwner = await createAccount("Другой владелец", "OWNER");
    const tenant = await createAccount("Анна Иванова", "TENANT");
    const rival = await createAccount("Павел Сидоров", "TENANT");
    const observer = await createAccount("Другой арендатор", "TENANT");
    const workspace = await db.user.create({ data: { name: "Портфель УК", email: `workspace.${testId}@test.invalid`, role: "MANAGER" } });
    users.push(workspace.id);
    const company = await db.managementCompany.create({ data: { name: `УК Север ${testId}`, workspaceOwnerId: workspace.id } });
    companies.push(company.id);
    const manager = await createAccount("Сотрудник УК", "MANAGER", company.id);
    const authPage = await call(null, "/pages/login.html");
    assert.equal(authPage.headers.get("x-frame-options"), "DENY");
    assert.match(authPage.detail, /id="loginForm" method="post"/);
    assert.match((await call(null, "/pages/register.html")).detail, /id="registerForm" method="post"/);
    await call(null, "/api/auth/login", { expect: 400, method: "POST", body: { email: owner.email, password: [] } });
    const blocked = `${testId}@blocked.test.invalid`;
    const keyForBlocked = rateKey("login-account", blocked);
    rateKeys.push(keyForBlocked);
    await db.requestRateLimit.create({ data: { key: keyForBlocked, attempts: 12, expiresAt: new Date(Date.now() + 60000) } });
    const limited = await call(null, "/api/auth/login", { expect: 429, method: "POST", body: { email: blocked, password } });
    assert.equal(limited.headers.get("retry-after"), "900");
    const directory = await call(tenant, "/api/messages/users");
    assert.ok(directory.detail.users.some(user => user.id === owner.id));
    assert.ok(directory.detail.users.every(user => !Object.hasOwn(user, "email")));
    const makeApartment = (account, name) => db.property.create({ data: { ownerId: account.id, name, type: "APARTMENT", status: "AVAILABLE",
        address: "Новосибирск, улица Щетинкина, 12", area: 40, floor: 2, rooms: 1, rent: 40000 } });
    const apartment = await makeApartment(owner, "Квартира у парка");
    const hidden = await makeApartment(otherOwner, "Неопубликованная квартира");
    const day = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
    const terms = { startsOn: day(2), endsOn: day(120), depositCents: "1000050", paymentDay: 5, terms: "Передача ключей по акту." };

    await call(null, `${api}/catalog`, { expect: 401 });
    await call(owner, `${api}/catalog`, { expect: 403 });
    await call(tenant, `${api}/portfolio`, { expect: 403 });
    assert.deepEqual((await call(tenant, `${api}/catalog`)).detail, { balanceCents: "1200000", listings: [] });
    assert.equal((await call(tenant, "/api/tenant/dashboard")).detail.tenant.fullName, "Анна Иванова");
    await call(otherOwner, `${api}/listings/${apartment.id}`, { expect: 404, method: "PUT", body: terms });
    await call(owner, `${api}/listings/${apartment.id}`, { expect: 400, method: "PUT", body: { ...terms, depositCents: "10.5" } });
    const firstListing = (await call(owner, `${api}/listings/${apartment.id}`, { method: "PUT", body: terms })).detail;
    const listing = (await call(owner, `${api}/listings/${apartment.id}`, { method: "PUT", body: terms })).detail;
    assert.equal(listing.requiredCents, "5000050");
    const available = (await call(tenant, `${api}/catalog`)).detail.listings;
    assert.equal(available.find(item => item.propertyId === apartment.id).revision, listing.revision);
    assert.equal(available.some(item => item.propertyId === hidden.id), false);

    const draft = `${api}/listings/${apartment.id}/applications`;
    await call(tenant, draft, { expect: 409, method: "POST", body: { revision: firstListing.revision } });
    const select = account => call(account, draft, { expect: 201, method: "POST", body: { revision: listing.revision } });
    const [application, alternate] = (await Promise.all([select(tenant), select(rival)])).map(response => response.detail);
    assert.equal((await select(tenant)).detail.id, application.id);
    const documentPath = application => `${api}/applications/${application.id}`;
    const document = documentPath(application);
    await call(owner, `${document}/pdf`, { expect: 404 });
    await call(observer, `${document}/pdf`, { expect: 404 });
    const preview = await call(tenant, `${document}/pdf`);
    assert.match(preview.headers.get("Cache-Control"), /no-store/);
    assert.equal(preview.detail.subarray(0, 5).toString(), "%PDF-");
    const pdfSource = preview.detail.toString("latin1");
    assert.match(pdfSource, /\/BaseFont \/[\w+]*TimesNewRomanPSMT\b/);
    assert.match(pdfSource, /\/BaseFont \/[\w+]*TimesNewRomanPS-BoldMT\b/);
    assert.ok([...pdfSource.matchAll(/\/Type \/Page\b/g)].length >= 3);
    assert.equal(pdfDigest(preview.detail), application.digest);
    const stored = await db.rentalApplication.findUniqueOrThrow({ where: { id: application.id } });
    assert.equal(Buffer.from(stored.encryptedPdf).includes(Buffer.from("%PDF-")), false);
    assert.equal(stored.encryptedPdf.length, preview.detail.length + 28);
    const altered = Buffer.from(stored.encryptedPdf);
    altered[altered.length - 1] ^= 1;
    await db.rentalApplication.update({ where: { id: application.id }, data: { encryptedPdf: altered } });
    await call(tenant, `${document}/pdf`, { expect: 500 });
    await db.rentalApplication.update({ where: { id: application.id }, data: { encryptedPdf: stored.encryptedPdf } });

    const sign = (account, item, expect, values) => call(account, `${documentPath(item)}/sign`, { expect, method: "POST",
        body: { password, consent: true, digest: item.digest, ...values } });
    await sign(tenant, application, 400, { consent: false });
    await sign(tenant, application, 403, { password: "incorrect" });
    await sign(tenant, application, 409, { digest: "0".repeat(64) });
    await sign(tenant, application, 422);
    const balance = (userId, balanceCents) => db.rentalWallet.upsert({ where: { userId }, update: { balanceCents }, create: { userId, balanceCents } });
    await balance(tenant.id, 5000050n);
    await balance(rival.id, 6000000n);
    assert.equal((await sign(tenant, application, 200)).detail.status, "AWAITING_OWNER");
    await sign(rival, alternate, 200);
    await sign(otherOwner, application, 404);
    await balance(tenant.id, 5000049n);
    await sign(owner, application, 422);
    await balance(tenant.id, 5000050n);

    const results = await Promise.all([sign(owner, application, null), sign(owner, alternate, null)]);
    assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
    const winner = results.find(result => result.status === 200).detail;
    const winnerAccount = winner.id === application.id ? tenant : rival;
    const winnerDraft = winner.id === application.id ? application : alternate;
    const loser = winner.id === application.id ? alternate : application;
    assert.equal(winner.status, "SIGNED");
    await call(owner, `${documentPath(winner)}/cancel`, { expect: 409, method: "POST" });
    await Promise.all([call(owner, "/api/payments/generate", { method: "POST" }), call(owner, "/api/payments/generate", { method: "POST" })]);
    assert.equal((await call(winnerAccount, "/api/tenant/dashboard")).detail.totalDebt, 0);
    assert.equal(await db.contract.count({ where: { propertyId: apartment.id, status: "ACTIVE" } }), 1);
    assert.equal((await db.rentalApplication.findUniqueOrThrow({ where: { id: loser.id } })).status, "CANCELLED");
    assert.equal((await db.rentalWallet.findUniqueOrThrow({ where: { userId: winnerAccount.id } })).balanceCents,
        winnerAccount.id === tenant.id ? 5000050n : 6000000n);

    const signedPdf = (await call(winnerAccount, `${documentPath(winner)}/pdf`)).detail;
    assert.equal(pdfDigest(signedPdf), winnerDraft.digest);
    const receipts = (await call(owner, `${documentPath(winner)}/signatures`)).detail;
    const key = (await call(owner, `${api}/verification-key`)).detail;
    assert.equal(key, receipts.publicKey);
    assert.equal(receipts.pdfSha256, pdfDigest(signedPdf));
    assert.deepEqual(receipts.signatures.map(item => item.evidence.actorId), [winnerAccount.id, owner.id]);
    assert.ok(receipts.signatures.every(({ evidence, seal }) => verifyRentalSeal(evidence, seal, key)));
    const [{ evidence, seal }] = receipts.signatures;
    assert.equal(verifyRentalSeal({ ...evidence, digest: "0".repeat(64) }, seal, key), false);
    await call(otherOwner, `${documentPath(winner)}/signatures`, { expect: 404 });
    await call(observer, `${documentPath(winner)}/signatures`, { expect: 404 });
    assert.equal((await call(winnerAccount, "/api/tenant/dashboard")).detail.contracts[0].id, winner.contractId);
    assert.equal((await db.payment.findFirstOrThrow({ where: { contractId: winner.contractId } })).dueDate.toISOString().slice(0, 10), terms.startsOn);
    await call(owner, `/api/contracts/${winner.contractId}`, { expect: 409, method: "PUT", body: { rent: 10 } });
    await call(owner, `/api/contracts/${winner.contractId}`, { expect: 409, method: "DELETE" });
    await call(owner, `/api/properties/${apartment.id}`, { expect: 409, method: "PUT", body: { status: "AVAILABLE" } });
    assert.equal((await call(winnerAccount, `${api}/catalog`)).detail.listings.some(item => item.propertyId === apartment.id), false);
    const profile = await db.tenant.findUniqueOrThrow({ where: { ownerId_userId: { ownerId: owner.id, userId: winnerAccount.id } } });
    await call(owner, "/api/contracts", { expect: 409, method: "POST", body: { number: "Legacy duplicate", status: "ACTIVE",
        startDate: terms.startsOn, endDate: terms.endsOn, propertyId: apartment.id, tenantId: profile.id, rent: 40000 } });
    await call(owner, `/api/contracts/${winner.contractId}`, { method: "PUT", body: { status: "TERMINATED" } });
    assert.equal((await db.property.findUniqueOrThrow({ where: { id: apartment.id } })).status, "AVAILABLE");
    assert.equal(pdfDigest((await call(winnerAccount, `${documentPath(winner)}/pdf`)).detail), winnerDraft.digest);

    const managedApartment = await makeApartment(workspace, "Квартира в управлении УК");
    await db.property.update({ where: { id: managedApartment.id }, data: { managerId: manager.id } });
    const managedListing = (await call(manager, `${api}/listings/${managedApartment.id}`, { method: "PUT", body: terms })).detail;
    assert.equal(managedListing.publisher, company.name);
    const managedApplication = (await call(winnerAccount, `${api}/listings/${managedApartment.id}/applications`, { expect: 201,
        method: "POST", body: { revision: managedListing.revision } })).detail;
    await sign(winnerAccount, managedApplication, 200);
    await call(owner, `${documentPath(managedApplication)}/pdf`, { expect: 404 });
    await db.property.update({ where: { id: managedApartment.id }, data: { managerId: null } });
    await call(manager, `${documentPath(managedApplication)}/pdf`, { expect: 404 });
    await sign(manager, managedApplication, 404);
    await db.property.update({ where: { id: managedApartment.id }, data: { managerId: manager.id } });
    await sign(manager, managedApplication, 200);
    assert.equal(await db.tenant.count({ where: { userId: winnerAccount.id, ownerId: { in: [owner.id, workspace.id] } } }), 2);

    if (!process.env.BROWSER_PATH) return;
    const cmsRenter = await createAccount("Наниматель с сертификатом", "TENANT");
    const ownerCertificate = await personalCertificate("Rental Owner", { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
        publicExponent: Uint8Array.of(1, 0, 1), hash: "SHA-256" });
    const renterCertificate = await personalCertificate("Rental Tenant", { name: "ECDSA", namedCurve: "P-256" });
    const scratch = await mkdtemp(join(tmpdir(), "rental-cms-"));
    const ownerCer = join(scratch, "owner.cer");
    const renterCer = join(scratch, "tenant.cer");
    const renterP7s = join(scratch, "tenant-upload.p7s");
    const ownerP7s = join(scratch, "owner-upload.p7s");
    const keyPath = join(scratch, "attestation.pem");
    let browser;
    t.after(async () => {
        await browser?.close();
        await Promise.all((await readdir(scratch)).map(name => unlink(join(scratch, name))));
        await rmdir(scratch);
    });
    const enroll = (account, filename) => execFileSync(process.execPath, ["scripts/rental-certificate.js", account.email, filename], {
        env: { ...process.env, DATABASE_URL: connectionString }, cwd: serverDir, windowsHide: true, encoding: "utf8" });
    await Promise.all([writeFile(ownerCer, ownerCertificate.der), writeFile(renterCer, renterCertificate.der), writeFile(keyPath, key)]);
    assert.match(enroll(owner, ownerCer), new RegExp(ownerCertificate.fingerprint));
    await balance(cmsRenter.id, 5000050n);
    assert.equal((await call(cmsRenter, `${api}/applications`)).detail.certificateLinked, false);

    browser = await puppeteer.launch({ executablePath: process.env.BROWSER_PATH, headless: !visibleDemo, pipe: true,
        defaultViewport: visibleDemo ? null : undefined, args: visibleDemo ? ["--start-maximized", "--force-renderer-accessibility"] : ["--no-sandbox"] });
    const browserApartment = await makeApartment(owner, "Квартира для браузерной проверки");
    const loginPage = async (page, account, destination) => {
        await page.setRequestInterception(true);
        page.on("request", request => /^(?:blob|data):/.test(request.url()) || request.url().startsWith(`${base}/`) ? request.continue() : request.abort());
        await page.goto(base + destination, { waitUntil: "domcontentloaded" });
        if (!visibleDemo) {
            for (const viewport of [{ width: 320, height: 430 }, { width: 667, height: 375 }, { width: 1440, height: 900 }]) {
                await page.setViewport(viewport);
                const layout = await page.evaluate(() => {
                    const field = document.querySelector("#password");
                    const button = document.querySelector("#loginButton");
                    return document.documentElement.scrollWidth <= innerWidth && parseFloat(getComputedStyle(field).fontSize) >= 16 &&
                        button.getBoundingClientRect().height >= 44 && document.querySelector(".auth-wrap").getBoundingClientRect().top >= 0;
                });
                assert.equal(layout, true, JSON.stringify(viewport));
            }
        }
        await page.type("#email", account.email);
        await page.type("#password", password);
        await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click('#loginForm button[type="submit"]')]);
        assert.equal(new URL(page.url()).pathname, destination);
    };
    const ownerPage = await browser.newPage();
    await loginPage(ownerPage, owner, "/rentals/manage");
    await ownerPage.waitForSelector('#rentalListingForm:not([hidden])');
    await ownerPage.select('#rentalListingForm select', String(browserApartment.id));
    await ownerPage.$eval("#rentalListingForm", (form, terms) => {
        form.elements.startsOn.value = terms.startsOn;
        form.elements.endsOn.value = terms.endsOn;
    }, terms);
    await ownerPage.click("#rentalPublish");
    await ownerPage.waitForFunction(() => document.querySelector("#rentalPropertyStatus").textContent.includes("Опубликована"));
    await showDemoStep(ownerPage, 1, "Объявление опубликовано", "Владелец задал объект, даты и порядок оплаты.");

    const renterContext = await browser.createBrowserContext({ downloadBehavior: { policy: "allow", downloadPath: scratch } });
    const renterPage = await renterContext.newPage();
    await loginPage(renterPage, cmsRenter, "/tenant/rentals");
    await renterPage.setViewport({ width: 320, height: 850 });
    await renterPage.waitForSelector(`[data-choose="${browserApartment.id}"]`);
    assert.equal(await renterPage.evaluate(() => document.body.scrollWidth), 320);
    if (visibleDemo) await renterPage.setViewport(null);
    await showDemoStep(renterPage, 2, "Квартира в каталоге", "Арендатор видит доступный объект, плату и тестовый баланс.");
    await renterPage.click(`[data-choose="${browserApartment.id}"]`);
    await renterPage.waitForSelector("#rentalSignForm:not([hidden])");
    await renterPage.waitForSelector("#rentalPdfCanvas", { visible: true });
    assert.match(await renterPage.$eval("#rentalOpenPreview", link => link.href), /^blob:.*#view=Fit&zoom=page-fit$/);
    if (!visibleDemo) await renterPage.setViewport({ width: 1366, height: 900 });
    const desktopPreview = await renterPage.evaluate(() => {
        const dialog = document.querySelector("#rentalDialog");
        const frame = document.querySelector("#rentalPdfPreview").getBoundingClientRect();
        const actions = document.querySelector(".rental-document-actions").getBoundingClientRect();
        return { frameWidth: frame.width, frameHeight: frame.height, sameRow: frame.top === actions.top,
            dialogFits: dialog.scrollWidth <= dialog.clientWidth };
    });
    assert.ok(desktopPreview.sameRow && desktopPreview.dialogFits && desktopPreview.frameWidth > desktopPreview.frameHeight * 0.72, JSON.stringify(desktopPreview));
    const pageFits = () => {
        const page = document.querySelector("#rentalPdfPage");
        const canvas = document.querySelector("#rentalPdfCanvas");
        return !canvas.hidden && page.scrollHeight <= page.clientHeight + 1 && page.scrollWidth <= page.clientWidth + 1;
    };
    await renterPage.waitForFunction(pageFits);
    const fittedWidth = await renterPage.$eval("#rentalPdfCanvas", canvas => canvas.clientWidth);
    await renterPage.click("#rentalPdfFitWidth");
    await renterPage.waitForFunction(width => document.querySelector("#rentalPdfCanvas").clientWidth > width, {}, fittedWidth);
    await renterPage.click("#rentalPdfFitWidth");
    await renterPage.waitForFunction(pageFits);
    if (!visibleDemo) {
        await renterPage.setViewport({ width: 320, height: 850 });
        const mobileFits = await renterPage.evaluate(() => {
            const dialog = document.querySelector("#rentalDialog");
            const frame = document.querySelector("#rentalPdfPreview").getBoundingClientRect();
            const actions = document.querySelector(".rental-document-actions").getBoundingClientRect();
            return dialog.scrollWidth <= dialog.clientWidth && actions.top >= frame.bottom;
        });
        assert.equal(mobileFits, true);
    }
    await renterPage.waitForFunction(pageFits);
    await renterPage.click("#rentalPdfNext");
    await renterPage.waitForFunction(() => document.querySelector("#rentalPdfPageStatus").textContent === "2 из 3");
    await renterPage.click("#rentalPdfPrevious");
    await renterPage.waitForFunction(() => document.querySelector("#rentalPdfPageStatus").textContent === "1 из 3");

    const cmsApplication = (await call(cmsRenter, `${api}/applications`)).detail.applications[0];
    const cmsPdf = (await call(cmsRenter, `${documentPath(cmsApplication)}/pdf`)).detail;
    await showDemoStep(renterPage, 3, "Открыт новый договор", "PDF содержит условия найма и форму акта приёма-передачи.");
    const [ownerCms, renterCms] = await Promise.all([ownerCertificate.sign(cmsPdf), renterCertificate.sign(cmsPdf)]);
    const cmsSign = (account, payload, expect) => call(account, `${documentPath(cmsApplication)}/sign`, { expect, method: "POST",
        body: { method: "CMS", consent: true, digest: cmsApplication.digest, cms: payload.toString("base64") } });
    await cmsSign(cmsRenter, renterCms, 403);
    assert.match(enroll(cmsRenter, renterCer), new RegExp(renterCertificate.fingerprint));
    await cmsSign(cmsRenter, ownerCms, 422);
    await cmsSign(cmsRenter, await renterCertificate.sign(Buffer.concat([cmsPdf, Buffer.of(0)])), 422);
    await cmsSign(cmsRenter, Buffer.concat([renterCms, Buffer.of(0)]), 422);
    await Promise.all([writeFile(renterP7s, renterCms), writeFile(ownerP7s, ownerCms)]);

    async function signInBrowser(page, signatureFile, expectedError = "") {
        await page.select('#rentalSignForm select', "CMS");
        const fileInput = await page.waitForSelector('#rentalCmsField:not([hidden]) input');
        await fileInput.uploadFile(signatureFile);
        await page.click('#rentalSignForm input[type="checkbox"]');
        await page.click('#rentalSignForm button[type="submit"]');
        await page.waitForFunction(() => !document.querySelector("#rentalDialog").open || document.querySelector("#rentalSignStatus").dataset.kind === "error");
        const observedError = await page.$eval("#rentalDialog", element => element.open ? document.querySelector("#rentalSignStatus").textContent : "");
        if (expectedError) assert.ok(observedError.includes(expectedError), observedError);
        else assert.equal(observedError, "", errors);
    }
    await renterPage.reload({ waitUntil: "domcontentloaded" });
    await renterPage.waitForSelector(`[data-review="${cmsApplication.id}"]`);
    await renterPage.click(`[data-review="${cmsApplication.id}"]`);
    await renterPage.waitForSelector("#rentalSignForm:not([hidden])");
    if (visibleDemo) {
        await balance(cmsRenter.id, 1n);
        await signInBrowser(renterPage, renterP7s, "недостаточно средств");
        await showDemoStep(renterPage, 4, "Сработали проверки", "Сервер отклонил недостаточный баланс и попытку использовать чужой сертификат.");
        await balance(cmsRenter.id, 5000050n);
    }
    await signInBrowser(renterPage, renterP7s);
    await renterPage.waitForFunction(() => document.querySelector("#rentalApplicationCards").textContent.includes("Ожидает второй подписи"));
    await showDemoStep(renterPage, 5, "Наниматель подписал", "Файл CMS проверен. Договор ждёт подписи наймодателя.");
    await ownerPage.reload({ waitUntil: "domcontentloaded" });
    await ownerPage.waitForSelector("#rentalApplicationCards [data-cancel]");
    await ownerPage.click("#rentalApplicationCards article:has([data-cancel]) [data-review]");
    await ownerPage.waitForSelector("#rentalSignForm:not([hidden])");
    await signInBrowser(ownerPage, ownerP7s);
    await ownerPage.waitForFunction(() => [...document.querySelectorAll("#rentalApplicationCards article")]
        .some(card => card.textContent.includes("Квартира для браузерной проверки") && card.textContent.includes("Подписан обеими сторонами")));
    await showDemoStep(ownerPage, 6, "Наймодатель подписал", "В кабинете договор отмечен как подписанный обеими сторонами.");
    await renterPage.reload({ waitUntil: "domcontentloaded" });
    await renterPage.waitForSelector(`[data-signatures="${cmsApplication.id}"]`);
    await renterPage.click(`[data-signatures="${cmsApplication.id}"]`);
    await renterPage.click(`[data-review="${cmsApplication.id}"]`);
    await renterPage.waitForSelector("#rentalDownloadPreview", { visible: true });
    await renterPage.click("#rentalDownloadPreview");
    for (const role of ["tenant", "owner"]) {
        await renterPage.waitForSelector(`[data-cms="${role}"]`);
        await renterPage.click(`[data-cms="${role}"]`);
    }

    async function downloaded(suffix) {
        const file = join(scratch, `rental-${cmsApplication.id}${suffix}`);
        for (let attempt = 0; attempt < 50; attempt++) {
            const data = await readFile(file).catch(error => { if (error.code !== "ENOENT") throw error; });
            if (data?.length) return { file, data };
            await delay(100);
        }
        throw new Error(`Download did not finish: ${suffix}`);
    }
    const [downloadedPdf, downloadedTenant, downloadedOwner, downloadedProof] =
        await Promise.all([downloaded(".pdf"), downloaded("-tenant.p7s"), downloaded("-owner.p7s"), downloaded("-signatures.json")]);
    await showDemoStep(renterPage, 7, "Файлы скачаны", "Скачаны PDF, две подписи .p7s и подтверждение подписания.");
    assert.deepEqual(downloadedPdf.data, cmsPdf);
    assert.deepEqual(downloadedTenant.data, renterCms);
    assert.deepEqual(downloadedOwner.data, ownerCms);
    assert.equal(await verifyDetachedCms(downloadedPdf.data, downloadedTenant.data, renterCertificate.fingerprint), renterCertificate.fingerprint);
    assert.equal(await verifyDetachedCms(downloadedPdf.data, downloadedOwner.data, ownerCertificate.fingerprint), ownerCertificate.fingerprint);
    const verify = (...paths) => execFileSync(process.execPath, ["scripts/verify-rental.js", ...paths], { cwd: serverDir, windowsHide: true, encoding: "utf8" });
    assert.match(verify(downloadedPdf.file, downloadedProof.file, keyPath), /обе подписи проверены/);
    assert.match(verify("--cms", downloadedPdf.file, downloadedTenant.file, renterCer), /CMS и PDF проверены/);
    const signedRow = await db.rentalApplication.findUniqueOrThrow({ where: { id: cmsApplication.id } });
    assert.equal(signedRow.tenantSignature.cms, undefined);
    assert.notEqual(signedRow.tenantSignature.encryptedCms, renterCms.toString("base64"));
    await call(otherOwner, `${documentPath(cmsApplication)}/cms/tenant`, { expect: 404 });
    assert.match(enroll(cmsRenter, "--remove"), /снята/);
    assert.equal((await call(cmsRenter, `${api}/applications`)).detail.certificateLinked, false);
    assert.deepEqual((await call(cmsRenter, `${documentPath(cmsApplication)}/cms/tenant`)).detail, renterCms);
    await showDemoStep(renterPage, 8, "Договор проверен", "Скачанный PDF совпал с подписанным экземпляром. Обе подписи CMS действительны.");
});
