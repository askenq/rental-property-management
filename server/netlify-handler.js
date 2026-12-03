import serverless from "serverless-http";
import app from "./server.js";

export const handler = serverless(app, {
    binary: [
        "application/pdf",
        "application/pkcs7-signature",
        "application/octet-stream",
        "image/*"
    ]
});
