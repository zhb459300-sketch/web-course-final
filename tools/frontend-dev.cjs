// Independent static view server + same-origin API proxy. No framework dependencies.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../frontend");
const backend = new URL(process.env.BACKEND_URL || "http://127.0.0.1:8080");
if (backend.protocol !== "http:")
  throw new Error("Development backend must use http");
const routes = new Set([
  "/",
  "/index.html",
  "/login/user",
  "/login/logistics",
  "/workspace",
]);
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};
http
  .createServer((req, res) => {
    if (req.url.startsWith("/api/")) {
      const upstream = http.request(
        {
          hostname: backend.hostname,
          port: backend.port || 80,
          path: req.url,
          method: req.method,
          headers: { ...req.headers, host: backend.host },
        },
        (reply) => {
          res.writeHead(reply.statusCode, reply.headers);
          reply.pipe(res);
        },
      );
      upstream.setTimeout(60000, () => upstream.destroy());
      upstream.on("error", () => {
        if (!res.headersSent)
          res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: "后端服务不可用" }));
      });
      req.on("aborted", () => upstream.destroy());
      req.pipe(upstream);
      return;
    }
    const pathname = new URL(req.url, "http://localhost").pathname;
    if (!["GET", "HEAD"].includes(req.method)) {
      res.writeHead(405);
      res.end();
      return;
    }
    const filename = routes.has(pathname)
      ? "index.html"
      : { "/app.js": "app.js", "/style.css": "style.css" }[pathname];
    if (!filename) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": types[path.extname(filename)],
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(path.join(root, filename)).pipe(res);
  })
  .listen(Number(process.env.FRONTEND_PORT || 5173), "127.0.0.1", () =>
    console.log("Frontend ready"),
  );
