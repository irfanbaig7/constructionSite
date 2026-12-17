
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import sharp from "sharp";
import ImageKit, { APIConnectionError, APIConnectionTimeoutError, APIError, toFile } from "@imagekit/nodejs";
import { env } from "./env.js";
import { HttpError } from "../utils/errors.js";

export const uploadRoot = path.resolve("uploads");
const imageKit = env.IMAGEKIT_URL_ENDPOINT && env.IMAGEKIT_PRIVATE_KEY
    ? new ImageKit({ privateKey: env.IMAGEKIT_PRIVATE_KEY, timeout: 15_000, maxRetries: 0 })
    : null;
const fileIdPrefix = "imagekit:";
const base = (env.PUBLIC_API_URL || `http://localhost:${env.PORT}`).replace(/\/$/, "");

export function photoDownloadUrl(projectId, filename) {
    if (!imageKit) throw new HttpError(503, "Photo storage is unavailable.");
    return imageKit.helper.buildSrc({
        urlEndpoint: env.IMAGEKIT_URL_ENDPOINT,
        src: "/siteproof/" + projectId + "/" + filename,
        signed: true,
        expiresIn: 60,
    });
}

const rejectionReasons = [
    [/storage limit|upload limit|quota|limit exceeded/i, "quota", "Photo upload is blocked by the ImageKit upload or storage limit."],
    [/account.{0,32}(?:disabled|suspended|blocked|inactive|restricted)|(?:disabled|suspended|blocked).{0,32}account/i,
        "account", "ImageKit has restricted uploads for this account."],
    [/path policy|upload policy|folder policy/i, "policy", "ImageKit policy blocked this photo upload."],
    [/permission|read.only|not allowed to upload|not authorized to perform/i, "permissions", "The ImageKit key needs permission to upload photos."],
    [/api key|private key|credentials|authenticat/i, "credentials", "ImageKit rejected the configured upload key."],
];

function imageKitUploadError(error) {
    const fallback = "Photo upload failed. Please try again.";
    if (error instanceof APIError && error.status) {
        const details = typeof error.error?.message === "string" ? error.error.message : "";
        const reason = rejectionReasons.find(([pattern]) => pattern.test(details));
        const failure = new HttpError(502, reason?.[2] ?? fallback);
        failure.code = "IMAGEKIT_UPLOAD_HTTP_" + error.status;
        failure.providerReason = reason?.[1] ?? (details ? "unclassified" : "no-json-message");
        const requestId = error.headers?.get("x-ik-requestid");
        if (requestId && /^[\w-]{1,128}$/.test(requestId)) failure.providerRequestId = requestId;
        return failure;
    }

    const failure = new HttpError(502, fallback);
    failure.code = error instanceof APIConnectionTimeoutError ? "IMAGEKIT_UPLOAD_TIMEOUT"
        : error instanceof APIConnectionError ? "IMAGEKIT_UPLOAD_CONNECTION_ERROR" : "IMAGEKIT_UPLOAD_FAILED";
    return failure;
}

export async function saveImage(buffer, folder) {
    let out;
    try {
        const image = sharp(buffer, { limitInputPixels: 24_000_000 });
        const { format } = await image.metadata();
        if (!["jpeg", "png", "webp", "heif"].includes(format)) throw new Error("Unsupported image");
        out = await image.rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    } catch {
        throw new HttpError(400, "Invalid photo. Please try uploading a different one.");
    }
    const name = crypto.randomUUID() + ".jpg";
    if (imageKit) {
        try {
            const { fileId } = await imageKit.files.upload({
                file: await toFile(out, name, { type: "image/jpeg" }),
                fileName: name,
                folder: "/siteproof/" + folder,
                isPrivateFile: true,
                useUniqueFileName: false,
                overwriteFile: false,
            });
            if (!fileId) throw new Error("ImageKit response did not include a file ID");
            return { url: base + "/media/" + folder + "/" + name, publicId: fileIdPrefix + fileId };
        } catch (error) {
            throw imageKitUploadError(error);
        }
    }
    if (env.NODE_ENV === "production") throw new HttpError(503, "Persistent photo storage is unavailable.");
    const dir = path.join(uploadRoot, folder);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, name), out);
    return { url: `${base}/uploads/${folder}/${name}`, publicId: `${folder}/${name}` };
}

export const deleteUploadedPhoto = ({ publicId }) => publicId.startsWith(fileIdPrefix)
    ? imageKit.files.delete(publicId.slice(fileIdPrefix.length))
    : fs.unlink(path.join(uploadRoot, publicId));
