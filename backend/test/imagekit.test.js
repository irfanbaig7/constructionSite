import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";

test("ImageKit stores a private JPEG and signs the matching path", async (t) => {
    Object.assign(process.env, {
        NODE_ENV: "test",
        MONGODB_URI: "mongodb://127.0.0.1:27017/unused",
        JWT_SECRET: "non-secret-test-string-for-unit-tests",
        PUBLIC_API_URL: "https://api.example.test",
        IMAGEKIT_URL_ENDPOINT: "https://ik.imagekit.io/siteproof-test",
        IMAGEKIT_PRIVATE_KEY: "synthetic-private-key",
    });

    const requests = [];
    let uploadStatus = 200;
    let providerMessage = "Synthetic provider error";
    t.mock.method(globalThis, "fetch", async (input, options) => {
        const request = new Request(input, options);
        if (request.url === "data:,") return new Response();
        requests.push(request);
        if (request.method === "POST") {
            return uploadStatus === 200
                ? Response.json({ fileId: "test-file-id" })
                : Response.json({ message: providerMessage }, {
                    status: uploadStatus, headers: { "x-ik-requestId": "synthetic-request-id" },
                });
        }
        return new Response(null, { status: 204 });
    });

    const { saveImage, photoDownloadUrl, deleteUploadedPhoto } = await import("../src/config/storage.js");
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).png().toBuffer();
    const projectId = "000000000000000000000000";
    const photo = await saveImage(png, projectId);
    const filename = new URL(photo.url).pathname.split("/").at(-1);
    assert.equal(photo.url, "https://api.example.test/media/" + projectId + "/" + filename);

    const upload = requests[0];
    assert.equal(upload.url, "https://upload.imagekit.io/api/v1/files/upload");
    const authorization = upload.headers.get("authorization");
    assert.ok(authorization?.startsWith("Basic "));
    assert.equal(Buffer.from(authorization.slice(6), "base64").toString().split(":")[0], "synthetic-private-key");
    const form = await upload.formData();
    assert.equal(form.get("folder"), "/siteproof/" + projectId);
    assert.equal(form.get("fileName"), filename);
    assert.equal(form.get("isPrivateFile"), "true");
    assert.equal(form.get("useUniqueFileName"), "false");
    const image = await sharp(Buffer.from(await form.get("file").arrayBuffer())).metadata();
    assert.equal(image.format, "jpeg");

    const signed = new URL(photoDownloadUrl(projectId, filename));
    assert.equal(signed.pathname, "/siteproof-test/siteproof/" + projectId + "/" + filename);
    const remaining = Number(signed.searchParams.get("ik-t")) - Math.floor(Date.now() / 1000);
    assert.ok(remaining > 0 && remaining <= 60);
    assert.ok(signed.searchParams.get("ik-s"));

    await deleteUploadedPhoto(photo);
    assert.equal(requests[1].method, "DELETE");
    assert.equal(requests[1].url, "https://api.imagekit.io/v1/files/test-file-id");

    uploadStatus = 401;
    await assert.rejects(saveImage(png, projectId), {
        status: 502,
        code: "IMAGEKIT_UPLOAD_HTTP_401",
        message: "Photo upload failed. Please try again.",
        providerReason: "unclassified",
    });

    uploadStatus = 403;
    providerMessage = "Upload limit exceeded. Sensitive provider context.";
    await assert.rejects(saveImage(png, projectId), {
        status: 502,
        code: "IMAGEKIT_UPLOAD_HTTP_403",
        message: "Photo upload is blocked by the ImageKit upload or storage limit.",
        providerReason: "quota",
        providerRequestId: "synthetic-request-id",
    });
});
