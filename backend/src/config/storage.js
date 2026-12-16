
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
            const failure = new HttpError(502, "Photo upload failed. Please try again.");
            failure.code = "IMAGEKIT_UPLOAD_FAILED";
            if (error instanceof APIError && error.status) {
                failure.code = "IMAGEKIT_UPLOAD_HTTP_" + error.status;
            } else if (error instanceof APIConnectionTimeoutError) {
                failure.code = "IMAGEKIT_UPLOAD_TIMEOUT";
            } else if (error instanceof APIConnectionError) {
                failure.code = "IMAGEKIT_UPLOAD_CONNECTION_ERROR";
            }
            throw failure;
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
