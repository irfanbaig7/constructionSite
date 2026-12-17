import assert from "node:assert/strict";
import { Writable } from "node:stream";
import test from "node:test";
import { v2 as cloudinary } from "cloudinary";
import sharp from "sharp";

test("Cloudinary receives a private JPEG and exposes a sanitized rejection", async (t) => {
    Object.assign(process.env, {
        NODE_ENV: "test",
        MONGODB_URI: "mongodb://127.0.0.1:27017/unused",
        JWT_SECRET: "non-secret-test-string-for-unit-tests",
        PUBLIC_API_URL: "https://api.example.test",
        CLOUDINARY_CLOUD_NAME: "synthetic-cloud",
        CLOUDINARY_API_KEY: "synthetic-cloud-key",
        CLOUDINARY_API_SECRET: "synthetic-cloud-secret",
    });

    let failure;
    const upload = t.mock.method(cloudinary.uploader, "upload_stream", (options, callback) =>
        new Writable({
            write(bytes, _encoding, done) {
                sharp(bytes).metadata().then(({ format }) => {
                    assert.equal(format, "jpeg");
                    callback(failure, { public_id: options.public_id });
                    done();
                }).catch(done);
            },
        }),
    );
    const { saveImage } = await import("../src/config/storage.js");
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).png().toBuffer();

    const folder = "000000000000000000000000";
    const photo = await saveImage(png, folder);
    assert.match(photo.url, /^https:\/\/api\.example\.test\/media\/[a-f0-9]{24}\/[a-f0-9-]{36}\.jpg$/);
    assert.equal(upload.mock.calls[0].arguments[0].type, "authenticated");
    assert.equal(upload.mock.calls[0].arguments[0].public_id, photo.publicId);

    failure = { http_code: 403, message: "Missing create permission for synthetic-cloud-key" };
    await assert.rejects(saveImage(png, folder), {
        status: 502,
        code: "CLOUDINARY_UPLOAD_HTTP_403",
        message: "Cloudinary denied permission to create photos.",
        providerMessage: "Missing create permission for [REDACTED]",
    });
});
