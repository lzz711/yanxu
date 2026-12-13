import http from "node:http";
import next from "next";

const hostname = "127.0.0.1";
const port = Number(process.env.PORT || 8868);
const apiPort = Number(process.env.YANXU_API_PORT || 8866);
if (port === apiPort) throw new Error("Choose different UI and API ports");
const dev = process.argv.includes("--dev");
const app = next({ hostname, port, dev, webpack: true });
await app.prepare();
const handle = app.getRequestHandler();
const server = http.createServer((req, res) => {
  if (!req.url.startsWith("/api/")) return handle(req, res);
  // Preserve the browser Host and Origin for FastAPI's local settings checks.
  if (![hostname, "localhost"].includes(req.headers.host?.split(":")[0]) ||
      (req.headers.origin && req.headers.origin !== "http://" + req.headers.host)) {
    res.writeHead(403).end();
    return;
  }
  const headers = { ...req.headers };
  for (const name of Object.keys(headers)) {
    if (name.startsWith("x-forwarded-") || name === "forwarded") delete headers[name];
  }
  const upstream = http.request({ hostname, port: apiPort, path: req.url,
    method: req.method, headers }, response => {
    res.writeHead(response.statusCode, response.headers);
    response.on("error", () => res.destroy());
    response.pipe(res);
  });
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ detail: "研序后端暂时无法连接，请检查 FastAPI 服务。" }));
  });
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
});
server.listen(port, hostname, () => console.log("Yanxu http://" + hostname + ":" + port));
