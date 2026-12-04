import app from "./worker.js";

export default {
  fetch(request, env, context) {
    const url = new URL(request.url);
    if (url.pathname !== "/socket.io" && url.pathname !== "/socket.io/") {
      return app.fetch(request, env, context);
    }

    const target = new URL("/socket.io/", env.API_PROXY_TARGET);
    target.search = url.search;
    return fetch(new Request(target, request), { redirect: "manual" });
  },
};
