import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import sharp from "sharp";

const keys = ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"];
const credentials = Object.fromEntries(keys.map((key) => [key, process.env[key]?.trim()]));
const missing = keys.filter((key) => !credentials[key]);

if (missing.length && !process.stdin.isTTY) {
    console.error("Missing Cloudinary settings. Run this command in an interactive terminal, or set the CLOUDINARY_* variables.");
    process.exitCode = 1;
} else {
    const input = process.stdin;
    let hide = false;
    const output = new Writable({
        write(chunk, _encoding, callback) {
            if (!hide) process.stdout.write(chunk);
            callback();
        },
    });
    const prompt = missing.length && createInterface({ input, output, terminal: true, historySize: 0 });
    try {
        for (const key of missing) {
            hide = key !== "CLOUDINARY_CLOUD_NAME";
            if (hide) process.stdout.write(key + " (hidden): ");
            credentials[key] = (await prompt.question(hide ? "" : key + ": ")).trim();
            if (hide) process.stdout.write("\n");
            if (!credentials[key]) throw new Error(key + " was empty.");
        }
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    } finally {
        prompt?.close?.();
    }

    if (!process.exitCode) {
        Object.assign(process.env, credentials, {
            NODE_ENV: "test",
            MONGODB_URI: "mongodb://127.0.0.1:27017/unused",
            JWT_SECRET: "local-only-siteproof-upload-diagnostic",
            CLIENT_ORIGIN: "http://localhost:3000",
            PUBLIC_API_URL: "http://localhost:5000",
        });

        const { saveImage, photoDownloadUrl, deleteUploadedPhoto } = await import("../src/config/storage.js");
        const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#cc5500" } }).jpeg().toBuffer();
        let photo;
        try {
            console.log("Uploading a synthetic private JPEG with SiteProof's storage code...");
            photo = await saveImage(image, "diagnostics");
            console.log("Cloudinary upload passed.");
            const response = await fetch(photoDownloadUrl(photo.publicId), { signal: AbortSignal.timeout(15000) });
            await response.body?.cancel();
            if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) {
                throw new Error("Signed photo download failed with HTTP " + response.status + ".");
            }
            console.log("Signed photo download passed.");
        } catch (error) {
            console.error("FAILED " + (error.code ?? "DELIVERY_OR_CONNECTION"));
            console.error(error.providerMessage ?? error.message);
            process.exitCode = 1;
        } finally {
            if (photo) {
                try {
                    const cleanup = await deleteUploadedPhoto(photo);
                    if (cleanup.result !== "ok" && cleanup.result !== "not found") throw new Error();
                    console.log("Temporary test photo removed.");
                } catch {
                    console.warn("Cloudinary could not remove the synthetic photo from the siteproof/diagnostics folder.");
                    process.exitCode = 1;
                }
            }
        }
    }
}
