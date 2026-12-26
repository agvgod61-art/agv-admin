import { makeServer } from "../server.mjs";

let serverPromise;

export default async function handler(req, res) {
  try {
    if (!serverPromise) {
      serverPromise = makeServer({
        mode: process.env.APP_MODE || "production",
        dataDir: "/tmp/agvgod-admin"
      }).then(({ server }) => server).catch((error) => {
        serverPromise = undefined;
        throw error;
      });
    }
    const server = await serverPromise;
    server.emit("request", req, res);
  } catch (error) {
    console.error("AGVGOD API initialization failed:", error);
    if (!res.headersSent) {
      res.statusCode = 503;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "API service unavailable. Check production environment configuration." }));
    }
  }
}
