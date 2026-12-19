import { resolve, sep } from "node:path";

const dashboard = new URL("http://localhost:5187");
const frame = new URL("http://127.0.0.1:5188");
const stage1 = new URL("http://localhost:8088");
const dashboardBuild = resolve(import.meta.dir, "../dist");
const frameBuild = resolve(import.meta.dir, "../dist-frame");
const readMethods = new Set(["GET", "HEAD"]);

const dashboardHeaders = {
  "Content-Security-Policy": `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; font-src 'self' data:; frame-src ${frame.origin}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};
// Match deploy/web/Caddyfile's restrictions for the opaque-origin Studio iframe.
const frameHeaders = {
  "Content-Security-Policy": `default-src 'none'; script-src 'self' blob:; style-src 'self'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src blob:; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors ${dashboard.origin}`,
  "Access-Control-Allow-Origin": "*",
  "Referrer-Policy": "no-referrer",
  "X-DNS-Prefetch-Control": "off",
  "X-Content-Type-Options": "nosniff",
};

async function staticFile(
  request: Request,
  path: string,
  root: string,
  security: Record<string, string>,
) {
  if (!readMethods.has(request.method)) return new Response(null, { status: 405, headers: security });
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return new Response(null, { status: 400, headers: security });
  }
  if (decoded.includes("\0")) return new Response(null, { status: 400, headers: security });
  const filename = resolve(root, "." + decoded);
  if (filename !== root && !filename.startsWith(root + sep)) {
    return new Response(null, { status: 404, headers: security });
  }
  let file = Bun.file(filename);
  if (filename === root || !(await file.exists())) {
    if (path.startsWith("/assets/")) return new Response(null, { status: 404, headers: security });
    file = Bun.file(resolve(root, "index.html"));
  }
  return new Response(request.method === "HEAD" ? null : file, {
    headers: {
      ...security,
      "Content-Type": file.type,
      "Content-Length": String(file.size),
      "Cache-Control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-store",
    },
  });
}

async function backend(request: Request, url: URL) {
  const origin = request.headers.get("origin");
  // Preserve the same-origin check for session requests across the loopback proxy.
  if ((origin && origin !== dashboard.origin) || (!readMethods.has(request.method) && !origin)) {
    return new Response(null, { status: 403, headers: dashboardHeaders });
  }
  const target = new URL(stage1);
  target.pathname = url.pathname;
  target.search = url.search;
  const headers = new Headers(request.headers);
  for (const name of ["host", "connection", "forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto"]) {
    headers.delete(name);
  }
  headers.set("accept-encoding", "identity");
  if (origin === dashboard.origin) headers.set("origin", stage1.origin);
  try {
    const response = await fetch(target, {
      method: request.method,
      headers,
      body: readMethods.has(request.method) ? null : request.body,
      redirect: "manual",
      signal: request.signal,
    });
    const responseHeaders = new Headers(response.headers);
    for (const [key, value] of Object.entries(dashboardHeaders)) responseHeaders.set(key, value);
    return new Response(response.body, { status: response.status, headers: responseHeaders });
  } catch {
    return new Response("The local Adrie gateway is unavailable.", { status: 502, headers: dashboardHeaders });
  }
}

const index = Bun.file(resolve(dashboardBuild, "index.html"));
if (!(await index.exists()) || !(await Bun.file(resolve(frameBuild, "index.html")).exists())) {
  throw new Error("Build the dashboard and the Studio frame before starting the preview.");
}

Bun.serve({
  hostname: "127.0.0.1",
  port: Number(dashboard.port),
  idleTimeout: 0,
  fetch(request) {
    const url = new URL(request.url);
    const host = request.headers.get("host");
    if (host === `127.0.0.1:${dashboard.port}` && readMethods.has(request.method)) {
      const canonical = new URL(dashboard);
      canonical.pathname = url.pathname;
      canonical.search = url.search;
      return Response.redirect(canonical, 307);
    }
    if (host !== dashboard.host) return new Response(null, { status: 421 });
    if (url.pathname.startsWith("/api/v1/") || url.pathname.startsWith("/auth/") || url.pathname === "/healthz") {
      return backend(request, url);
    }
    return staticFile(request, url.pathname, dashboardBuild, dashboardHeaders);
  },
});

Bun.serve({
  hostname: "127.0.0.1",
  port: Number(frame.port),
  fetch(request) {
    if (request.headers.get("host") !== frame.host) return new Response(null, { status: 421 });
    return staticFile(request, new URL(request.url).pathname, frameBuild, frameHeaders);
  },
});

console.log(`Dashboard preview at ${dashboard.origin} using Adrie at ${stage1.origin}`);
