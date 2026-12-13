const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { chromium } = require("../frontend/node_modules/playwright");
const { join, resolve } = require("node:path");
const { mkdirSync } = require("node:fs");

async function run() {
  const { createLogin } = await import("../backend/src/access.js");
  const { openDatabase } = await import("../backend/src/db.js");
  const { buildApp } = await import("../backend/src/app.js");
  const { startLocalPreview } = await import("../frontend/scripts/local-preview.mjs");
  const db = openDatabase(":memory:");
  const password = randomBytes(24).toString("hex");
  const origin = "https://field.lansensecloud.cn";
  const app = buildApp(db, { publicOrigin: origin, login: await createLogin(password, "operator-test"), logger: false });
  app.addHook("onClose", async () => db.close());
  const server = await startLocalPreview(app);
  const base = "http://127.0.0.1:" + server.httpServer.address().port;
  let browser;
  try {
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH }
      : process.env.CI ? {} : { channel: "chrome" });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (["error", "warning"].includes(m.type())) errors.push(m.text()); });
    // Supply an HTTPS origin to the browser while every request is handled by this test's loopback server.
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      assert.equal(url.origin, origin);
      const response = await route.fetch({ url: base + url.pathname + url.search });
      await route.fulfill({ response });
    });
    const shot = async name => {
      const dir = process.env.FIELDWATER_QA_OUTPUT;
      if (!dir) return;
      const repo = resolve(__dirname, "..");
      assert.ok(resolve(dir) !== repo && !resolve(dir).startsWith(repo + "/"));
      mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: join(dir, name + ".png") });
    };
    await page.goto(origin + "/diagnostics", { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "登录监测平台" }).waitFor();
    assert.equal(await page.locator("nav").count(), 0);
    await shot("field-sign-in");
    await page.getByLabel("账号").fill("operator-test");
    await page.getByLabel("密码").fill(password);
    await page.getByRole("button", { name: "登录" }).click();
    await page.getByRole("heading", { name: "MQTT 接收通道" }).waitFor();
    await page.getByText("未启用", { exact: true }).waitFor();
    assert.equal(await page.getByText("打开演示平台", { exact: false }).count(), 0);
    await page.locator(".mqtt-summary").getByText("尚无报文").waitFor();
    await page.getByRole("link", { name: "管理网关 →" }).click();
    await page.getByRole("button", { name: "登记网关" }).click();
    await page.locator("[name=id]").fill("water-gw");
    await page.locator("[name=name]").fill("隔离测试网关");
    await page.locator("[name=transport]").fill("MQTT");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await page.getByText(/登记成功/).waitFor();
    await page.locator("nav").getByRole("link", { name: "接收诊断" }).click();
    await page.getByText("查看网关上行主题").click();
    await page.getByText("fieldwater/v1/gateways/water-gw/telemetry", { exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
    await page.getByRole("button", { name: "退出登录" }).click();
    await page.getByRole("heading", { name: "登录监测平台" }).waitFor();
    await shot("field-sign-in-mobile");
    assert.deepEqual(errors, []);
    console.log("PASS: hosted sign-in, protected deep link, gateway setup, MQTT topics, mobile and logout");
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
