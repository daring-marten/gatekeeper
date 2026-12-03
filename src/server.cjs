"use strict";
/** GateKeeper dashboard server: static UI + /api/state (reads state.json). */
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT || 4173);
const ROOT = path.join(__dirname, "..");
const STATE = path.join(ROOT, "state.json");

const server = http.createServer((req, res) => {
  if (req.url === "/api/state") {
    try {
      const s = fs.readFileSync(STATE, "utf8");
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(s);
    } catch {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "no state yet — start the agent" }));
    }
    return;
  }
  const file = req.url === "/" ? "public/index.html" : `public${req.url}`;
  const full = path.join(ROOT, file);
  if (!full.startsWith(path.join(ROOT, "public")) || !fs.existsSync(full)) {
    res.writeHead(404); res.end("not found"); return;
  }
  const type = full.endsWith(".html") ? "text/html" : full.endsWith(".css") ? "text/css" : "text/javascript";
  res.writeHead(200, { "Content-Type": type });
  res.end(fs.readFileSync(full));
});

server.listen(PORT, () => console.log(`GateKeeper dashboard on http://localhost:${PORT}`));
