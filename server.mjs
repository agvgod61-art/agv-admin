import { createStore } from "./store.mjs";

function parseFirebaseWebConfig() {
  const raw = String(process.env.FIREBASE_WEB_CONFIG || "").trim();
  try { return JSON.parse(raw); } catch {}
  const source = raw.replace(/^\\s*(?:const|let|var)\\s+firebaseConfig\\s*=\\s*/, "").replace(/;\\s*$/, "").trim();
  const match = source.match(/^\\{([\\s\\S]*)\\}$/);
  if (!match) throw new Error("FIREBASE_WEB_CONFIG must contain a Firebase config object.");
  const result = {};
  const pair = /([\\w$]+|"[^"]+"|'[^']+')\\s*:\\s*("[^"]*"|'[^']*')\\s*,?/g;
  let item;
  while ((item = pair.exec(match[1]))) result[item[1].replace(/^['"]|['"]$/g, "")] = item[2].slice(1, -1);
  if (!result.apiKey || !result.authDomain || !result.projectId || !result.appId) throw new Error("FIREBASE_WEB_CONFIG is incomplete.");
  return result;
}

const json = (res, status, body) => {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
};

export async function makeServer({ mode = process.env.APP_MODE || "production", dataDir = "/tmp/agvgod-admin" } = {}) {
  let store;
  let auth;
  let initError;
  try {
    store = await createStore(mode, dataDir + "/admin.sqlite");
    auth = store.auth;
  } catch (error) {
    initError = error;
    console.error("AGVGOD store initialization failed:", error);
  }

  const server = {
    async emit(event, req, res) {
      if (event !== "request") return;
      const url = new URL(req.url || "/", "https://admin.local");
      const path = url.pathname.replace(/^\/api\/v1\/?/, "").replace(/\/$/, "");
      if (!url.pathname.startsWith("/api/v1/")) {
        return json(res, 404, { error: "Not found" });
      }
      if (req.method === "OPTIONS") {
        res.statusCode = 204;
        res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
        return res.end();
      }
      if (path === "health") return json(res, 200, { ok: true, mode });
      if (path === "config") {
        let firebase = null;
        if (mode === "production") {
          try { firebase = parseFirebaseWebConfig(); }
          catch { return json(res, 503, { error: "FIREBASE_WEB_CONFIG is not valid JSON." }); }
          if (!firebase) return json(res, 503, { error: "FIREBASE_WEB_CONFIG is missing in Vercel Production environment." });
        }
        return json(res, 200, { mode, firebase });
      }
      if (initError || !store) return json(res, 503, { error: "Admin data store is unavailable. Check Firebase service account configuration." });

      const header = req.headers?.authorization || "";
      const token = header.startsWith("Bearer ") ? header.slice(7) : "";
      let decoded = null;
      if (mode === "production") {
        if (!token) return json(res, 401, { error: "Please sign in first." });
        try { decoded = await auth.verifyIdToken(token); }
        catch { return json(res, 401, { error: "Your sign-in session is invalid. Please sign in again." }); }
        const allowed = (process.env.SUPER_ADMIN_EMAILS || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
        if (allowed.length && !allowed.includes(String(decoded.email || "").toLowerCase())) return json(res, 403, { error: "This Google account is not an authorized store administrator." });
      }
      if (path === "me") return json(res, 200, { uid: decoded?.uid || "demo-admin", email: decoded?.email || "admin@agvgod.in" });

      const segments = path.split("/");
      if (segments[0] !== "admin") return json(res, 404, { error: "API endpoint not found." });
      const section = segments[1] || "dashboard";
      const collections = { products: "products", categories: "categories", orders: "orders", customers: "customers", media: "media", settings: "settings" };
      if (section === "dashboard") {
        const [orders, products, customers] = await Promise.all([
          store.list("orders"), store.list("products"), store.list("customers")
        ]);
        const grossSales = orders.reduce((sum, o) => sum + Number(o.total || o.totalAmount || 0), 0);
        return json(res, 200, { grossSales, orders: orders.length, products: products.length, customers: customers.length, recent: orders.slice(0, 10) });
      }
      const collection = collections[section];
      if (!collection) return json(res, 404, { error: "Unknown admin section." });
      if (req.method === "GET") return json(res, 200, await store.list(collection));
      if (req.method === "POST") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        let body;
        try { body = JSON.parse(raw || "{}"); } catch { return json(res, 400, { error: "Request body must be valid JSON." }); }
        const id = String(body.id || body.productId || body.orderId || crypto.randomUUID());
        await store.put(collection, id, { ...body, id, updatedAt: new Date().toISOString() });
        return json(res, 201, { ok: true, id });
      }
      return json(res, 405, { error: "Method not allowed." });
    }
  };
  return { server, store, mode };
}

import crypto from "node:crypto";
