// Only non-sensitive user info lives here. Authentication uses HttpOnly cookies.
const KEY = "siteproof_session";
const EVENT = "siteproof:session";
const cache = new Map();

export function roleForPath(pathname = typeof window === "undefined" ? "" : window.location.pathname) {
    const role = pathname.split("/")[1];
    return ["contractor", "homeowner"].includes(role) ? role : undefined;
}

const keyFor = (role) => `${KEY}_${role}`;

export function getSession(role = roleForPath()) {
    if (!role) return null;
    try {
        const raw = localStorage.getItem(keyFor(role));
        const previous = cache.get(role);
        if (previous?.raw === raw) return previous.user;
        const user = raw ? JSON.parse(raw) : null;
        const session = user?.role === role ? user : null;
        cache.set(role, { raw, user: session });
        return session;
    } catch {
        return null;
    }
}

export function setSession(user) {
    try {
        const raw = JSON.stringify(user);
        localStorage.setItem(keyFor(user.role), raw);
        cache.set(user.role, { raw, user });
        window.dispatchEvent(new Event(EVENT));
    } catch { }
}

export function clearSession(role = roleForPath()) {
    if (!role) return;
    try {
        localStorage.removeItem(keyFor(role));
        cache.delete(role);
        window.dispatchEvent(new Event(EVENT));
    } catch { }
}

export const subscribeSession = (onChange) => {
    const onStorage = (event) => {
        if (event.key === null || event.key.startsWith(KEY + "_")) onChange();
    };
    window.addEventListener(EVENT, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
        window.removeEventListener(EVENT, onChange);
        window.removeEventListener("storage", onStorage);
    };
};
