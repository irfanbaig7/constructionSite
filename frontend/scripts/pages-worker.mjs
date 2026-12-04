import app from "./worker.js";

const backendPaths = ["/api", "/media", "/uploads", "/socket.io"];

export default {
  fetch(request, env, context) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/_next/static/")) {
      return env.ASSETS.fetch(request);
    }

    const isBackendRequest = backendPaths.some(
      (path) => url.pathname === path || url.pathname.startsWith(path + "/"),
    );
    if (!isBackendRequest) return app.fetch(request, env, context);

    if (!env.API_PROXY_TARGET) {
      return new Response("Backend unavailable", { status: 503 });
    }

    const target = new URL(env.API_PROXY_TARGET);
    target.pathname = url.pathname === "/socket.io" ? "/socket.io/" : url.pathname;
    target.search = url.search;
    return fetch(new Request(target, request), { redirect: "manual" });
  },
};
