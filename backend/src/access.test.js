import { test } from "node:test";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { createLogin, installAccess } from "./access.js";

test("a configured account replaces the default and legacy files still load", async t => {
  const password = randomBytes(24).toString("hex");
  const login = await createLogin(password, "test-operator");
  const { hash, salt } = login;
  for (const [file, allowed] of [[login, login.username], [{ hash, salt }, "admin"]]) {
    const app = Fastify();
    t.after(() => app.close());
    installAccess(app, file, Date.now);
    for (const username of ["admin", login.username]) {
      const result = await app.inject({ method: "POST", url: "/api/login", payload: { username, password } });
      assert.equal(result.statusCode, username === allowed ? 200 : 401);
    }
  }
  assert.throws(() => installAccess(null, { hash, salt, username: "" }, Date.now), /account name/);
  await assert.rejects(createLogin(password, "not valid"), /account name/);
});
