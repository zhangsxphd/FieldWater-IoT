import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(scrypt);
const cookieName = "__Host-field_session";
const ttl = 8 * 3600;
const attributes = "; Secure; HttpOnly; Path=/; SameSite=Strict";
const cookie = req => req.headers.cookie?.split(/;\s*/).find(c => c.startsWith(cookieName + "="))?.slice(cookieName.length + 1);

function accountName(value) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_.-]{1,64}$/.test(value))
    throw Error("Invalid FieldWater account name");
  return value;
}

export async function createLogin(password, username = "admin") {
  if (typeof password !== "string" || password.length < 20 || password.length > 256) throw Error("FieldWater needs an independent login password");
  const salt = randomBytes(16).toString("hex");
  return { username: accountName(username), salt, hash: (await derive(password, salt, 64)).toString("hex") };
}

export function installAccess(app, { salt, hash, username: configuredName = "admin" }, now) {
  const account = accountName(configuredName);
  if (!/^[0-9a-f]{32}$/.test(salt) || !/^[0-9a-f]{128}$/.test(hash)) throw Error("Invalid FieldWater login file");
  const sessions = new Map();
  const signedIn = req => (sessions.get(cookie(req)) || 0) > now();
  app.addHook("onRequest", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const path = req.routeOptions.url;
    if (path === "/api/health" || path === "/api/login") return;
    if (path === "/api/public/plates/:id" && ["GET", "HEAD"].includes(req.method)) return;
    if (!signedIn(req)) return reply.code(401).send({ error: "请登录田水智联" });
  });
  app.get("/api/health", async req => ({ status: "ok", mode: "hosted", authenticated: signedIn(req) }));
  app.post("/api/login", async (req, reply) => {
    const { username, password } = req.body || {};
    const validInput = typeof password === "string" && password.length <= 256;
    const candidate = await derive(validInput ? password : "", salt, 64);
    if (!timingSafeEqual(candidate, Buffer.from(hash, "hex")) || username !== account)
      return reply.code(401).send({ error: "账号或密码有误" });
    for (const [token, expiry] of sessions) if (expiry <= now()) sessions.delete(token);
    sessions.delete(cookie(req));
    if (sessions.size >= 64) sessions.delete(sessions.keys().next().value);
    const token = randomBytes(32).toString("hex");
    sessions.set(token, now() + ttl * 1000);
    reply.header("Set-Cookie", cookieName + "=" + token + "; Max-Age=" + ttl + attributes);
    return { authenticated: true };
  });
  app.post("/api/logout", async (req, reply) => {
    sessions.delete(cookie(req));
    reply.header("Set-Cookie", cookieName + "=; Max-Age=0" + attributes);
    return { authenticated: false };
  });
}
