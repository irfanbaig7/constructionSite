import jwt from "jsonwebtoken";
import { createHash, randomUUID } from "node:crypto";
import User from "../models/User.js";
import RevokedSession from "../models/RevokedSession.js";
import { env } from "../config/env.js";
import { HttpError } from "../utils/errors.js";

const LEGACY_COOKIE = "sp_token";
const roles = ["contractor", "homeowner"];
const cookieFor = (role) => `sp_token_${role}`;

function selectCookie(cookies = {}, role) {
    if (role !== undefined && !roles.includes(role))
        throw new HttpError(401, "Invalid session role.");
    const active = roles.filter((value) => cookies[cookieFor(value)]);
    if (role) {
        const name = cookieFor(role);
        if (cookies[name] || active.length) return name;
    } else {
        if (active.length > 1) throw new HttpError(401, "Select a session role.");
        if (active.length === 1) return cookieFor(active[0]);
    }
    return LEGACY_COOKIE;
}

function requestRole(req) {
    return req.get("X-SiteProof-Role") ??
        (/^\/(media|uploads)\//.test(req.path) ? req.query.role : undefined);
}

export async function authenticateCookies(cookies, role) {
    const name = selectCookie(cookies, role);
    const session = await authenticateSession(cookies?.[name]);
    const expected = role ?? (name === LEGACY_COOKIE ? undefined : name.slice("sp_token_".length));
    if (expected && session.user.role !== expected) throw new HttpError(401, "Login required.");
    return session;
}
const WEEK = 7 * 24 * 60 * 60 * 1000;
const base = { httpOnly: true, sameSite: "lax", secure: env.NODE_ENV === "production" };

export function startSession(res, user) {
    const token = jwt.sign({ id: user.id, v: user.tokenVersion }, env.JWT_SECRET, { expiresIn: "7d", jwtid: randomUUID() });
    res.cookie(cookieFor(user.role), token, { ...base, maxAge: WEEK });
    // Retire the old shared cookie when a new role-specific session starts.
    res.clearCookie(LEGACY_COOKIE, base);
}

export function endSession(req, res) {
    const role = requestRole(req);
    const name = selectCookie(req.cookies, role);
    if (role && name === LEGACY_COOKIE) {
        // The legacy cookie may belong to the other workspace.
        res.clearCookie(cookieFor(role), base);
    } else {
        res.clearCookie(name, base);
    }
}

const sessionId = (token) => createHash("sha256").update(token).digest("hex");

function readClaims(token) {
    try {
        return jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"] });
    } catch {
        return null;
    }
}

export async function authenticateSession(token) {
    if (!token) throw new HttpError(401, "Login required.");
    const payload = readClaims(token);
    if (!payload) throw new HttpError(401, "Session expired. Please login again.");
    const id = sessionId(token);
    const [user, revoked] = await Promise.all([User.findById(payload.id), RevokedSession.exists({ _id: id })]);
    if (!user || revoked || user.tokenVersion !== payload.v) throw new HttpError(401, "Session expired. Please login again.");
    return { user, id, expiresAt: payload.exp * 1000 };
}

export async function revokeSession(req) {
    const role = requestRole(req);
    const name = selectCookie(req.cookies, role);
    const token = req.cookies?.[name];
    if (role && token) {
        try {
            await authenticateCookies(req.cookies, role);
        } catch (error) {
            if (error.status === 401) return null;
            throw error;
        }
    }
    const payload = token && readClaims(token);
    if (!payload) return null;
    const id = sessionId(token);
    await RevokedSession.updateOne({ _id: id }, { $setOnInsert: { expiresAt: new Date(payload.exp * 1000) } }, { upsert: true });
    return id;
}

export async function requireAuth(req, _res, next) {
    const session = await authenticateCookies(req.cookies, requestRole(req));
    req.user = session.user;
    next();
}

export const requireRole = (role) => (req, _res, next) => {
    if (req.user.role !== role) throw new HttpError(403, "Not allowed.");
    next();
};
