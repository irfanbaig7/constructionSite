import { roleForPath } from "@/lib/session";

// Cloudinary URLs get resized on the fly; any other URL (local disk etc.) is used as is.
const isCloudinary = (url) => url.includes("res.cloudinary.com") && url.includes("/upload/");
const t = (url, tr) => {
    if (isCloudinary(url)) return url.replace("/upload/", `/upload/${tr}/`);
    const role = roleForPath();
    if (role && /^\/(media|uploads)\//.test(new URL(url, window.location.origin).pathname)) {
        const media = new URL(url, window.location.origin);
        media.searchParams.set("role", role);
        return media.href;
    }
    return url;
};

export const thumb = (url) => t(url, "c_fill,w_240,h_240,q_auto,f_auto");
export const large = (url) => t(url, "c_limit,w_1600,q_auto,f_auto");