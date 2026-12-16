const assert = require("node:assert/strict");
const { chromium } = require("../frontend/node_modules/playwright");
const { join, resolve } = require("node:path");
const { mkdirSync } = require("node:fs");

async function run() {
  const { startLocalPreview } = await import("../frontend/scripts/local-preview.mjs");
  const { createDemoApp } = await import("../backend/demo/workspace.js");
  const server = await startLocalPreview(createDemoApp());
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  let browser;
  try {
    browser = await chromium.launch(
      process.env.CHROME_PATH
        ? { executablePath: process.env.CHROME_PATH }
        : process.env.CI
          ? {}
          : { channel: "chrome" },
    );
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (["warning", "error"].includes(m.type())) errors.push(m.text());
    });
    page.setDefaultTimeout(4500);
    const shot = async (file) => {
      const dir = process.env.FIELDWATER_QA_OUTPUT;
      if (!dir) return;
      assert.ok(!resolve(dir).startsWith(resolve(__dirname, "..")));
      mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: join(dir, file + ".png") });
    };
    const btn = (name) => page.getByRole("button", { name, exact: true });
    const click = (name) => btn(name).click();
    const label = (name) => page.getByLabel(name, { exact: true });
    const feature = (name) => page.locator('[data-feature][aria-label="' + name + '"]');
    const drag = async (target, dx, dy, at = 0.5) => {
      const box = await target.boundingBox();
      const x = box.x + box.width * at,
        y = box.y + box.height * at;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 10 });
      await page.mouse.up();
    };
    const count = () => page.locator("[data-feature]").count();
    const noOverflow = async () =>
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const stored = async () =>
      (await page.request.get(origin + "/api/experiments/demo-irrigation/map")).json();
    const saved = async () => {
      await click("保存田块图");
      await page.getByText("田块图已保存", { exact: true }).waitFor();
    };
    try {
      await page.goto(origin + "/research");
      await page.getByRole("link", { name: "编辑田块图", exact: true }).click();
      assert.equal(page.url(), origin + "/research/map/demo-irrigation");
      await page.locator(".fm-observation").first().waitFor();
      assert.match(await page.title(), /演示/);
      assert.equal(await count(), 17);
      assert.match(await page.locator(".fm-inspector").innerText(), /田面水位/);
      await noOverflow();
      await shot("map-view");
      await feature("B01").click();
      await page.getByText("瞬时流量", { exact: true }).waitFor();
      await page.locator(".fm-observation").first().click();
      assert.equal(new URL(page.url()).searchParams.get("plot_id"), "demo-inlet");
      await page.locator("tbody tr").first().waitFor();
      await page.goBack();
      await click("编辑田块");
      await feature("A03").click();
      await shot("map-edit");
      const box = await feature("A03").boundingBox();
      const factor = box.width / 6;
      await drag(feature("A03"), factor * 0.55, 0);
      const moved = await feature("A03").boundingBox();
      assert.ok(moved.x > box.x + 2);
      await click("撤销");
      assert.ok(Math.abs((await feature("A03").boundingBox()).x - box.x) < 1);
      await click("重做");
      await drag(page.locator('[data-vertex="2"]'), -factor, -factor);
      assert.ok((await feature("A03").boundingBox()).width < box.width - 2);
      await drag(feature("A03").locator("[data-pin]").first(), factor * 0.3, factor * 0.5);
      await saved();
      const selected = (await stored()).items.find((i) => i.key === "A03");
      assert.equal(selected.plot_id, "demo-field");
      assert.equal(selected.pins.length, 2);
      assert.notDeepEqual(selected.pins[0].point, [15.5, 2]);
      await page.reload();
      await click("编辑田块");
      await feature("A05").click();
      await drag(page.locator('[data-vertex="1"]'), -factor, 0);
      await click("复制田块");
      assert.equal(await count(), 18);
      await click("从图上移除");
      await click("按米绘制");
      await click("确认转换");
      await click("自由示意");
      await click("确认转换");
      await click("阵列");
      await page.locator("input[name=prefix]").fill("T");
      await click("生成田块");
      await feature("T12").waitFor();
      assert.equal(await count(), 29);
      await label("图上编号").fill("X01");
      await label("图上编号").press("Enter");
      await label("宽（米）").fill("4.25");
      await click("应用尺寸");
      await saved();
      const second = await stored();
      assert.equal(second.mode, "metric");
      const x = second.items.find((i) => i.label === "X01");
      assert.equal(x.points[1][0] - x.points[0][0], 4.25);
      assert.ok(second.items.find((i) => i.key === "A05").points[1][0] < 35);
      await page.reload();
      await feature("X01").waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      await click("编辑田块");
      await noOverflow();
      await shot("map-mobile");
      await click("取消编辑");
      await page.setViewportSize({ width: 1280, height: 820 });
      const create = async (path, data) => {
        const result = await page.request.post(origin + "/api/" + path, { data });
        assert.equal(result.status(), 201);
      };
      await create("experiments", { id: "qa-map", name: "隔离空白试验" });
      await create("plots", { id: "qa-existing", experiment_id: "qa-map", name: "小区甲" });
      await create("gateways", { id: "qa-gate", name: "隔离网关" });
      await create("devices", {
        id: "qa-level",
        name: "隔离水位计",
        gateway_id: "qa-gate",
        type: "water_level",
      });
      await page.goto(origin + "/research/map/qa-map");
      await page.getByText(/尚未绘制田块/).waitFor();
      await click("编辑田块");
      const paper = page.locator(".fm-paper");
      const drawAt = async (x, y) => paper.click({ position: { x, y } });
      const rect = await paper.boundingBox();
      await click("矩形");
      await page.mouse.move(rect.x + 100, rect.y + 115);
      await page.mouse.down();
      await page.mouse.move(rect.x + 235, rect.y + 330, { steps: 5 });
      await page.mouse.up();
      await feature("A01").waitFor();
      await label("保存到").selectOption("qa-existing");
      await label("标记已安装仪器或新装仪器").selectOption("new:qa-level");
      const installedAt = new Date(Date.now() - 24 * 3600000);
      const localTime = new Date(installedAt.getTime() - installedAt.getTimezoneOffset() * 60000);
      await page.locator('.fm-pin-form input[name="time"]').fill(localTime.toISOString().slice(0, 16));
      await click("在图上放置");
      await drawAt(140, 170);
      await page.locator("[data-pin]").waitFor();
      await click("多边形");
      for (const p of [
        [310, 115],
        [535, 115],
        [445, 230],
        [320, 330],
      ])
        await drawAt(...p);
      await click("完成");
      await feature("A02").waitFor();
      await click("放大");
      await click("缩小");
      await label("绘制设施").selectOption("channel");
      await drawAt(62, 70);
      await drawAt(480, 70);
      await click("完成");
      await label("绘制设施").selectOption("pump");
      await drawAt(62, 70);
      await click("自由示意");
      await page.locator("input[name=factor]").fill("2");
      await click("确认转换");
      await saved();
      const qaMap = await (await page.request.get(origin + "/api/experiments/qa-map/map")).json();
      assert.deepEqual(
        qaMap.items.map((i) => i.kind),
        ["rect", "polygon", "channel", "pump"],
      );
      assert.equal(qaMap.items[0].plot_id, "qa-existing");
      assert.ok(qaMap.items[0].pins[0].installation_id);
      assert.equal(qaMap.mode, "metric");
      assert.equal(
        (await page.request.get(origin + "/api/installations?plot_id=qa-existing")).status(),
        200,
      );
      await click("编辑田块");
      await feature("A01").click();
      await click("移除点位");
      await label("标记已安装仪器或新装仪器").selectOption(
        "old:" + qaMap.items[0].pins[0].installation_id,
      );
      await click("在图上放置");
      await feature("A01").click();
      await saved();
      assert.equal(
        (await (await page.request.get(origin + "/api/installations?plot_id=qa-existing")).json()).length,
        1,
      );
      await click("编辑田块");
      await feature("A01").click();
      await drag(feature("A01"), 175, 0);
      await page.getByText(/点位须在田块内/).waitFor();
      await drag(feature("A01"), 195, 0, 0.3);
      await page.getByText(/重叠，可贴边/).waitFor();
      await click("取消编辑");
      await page.goto(origin + "/");
      const chooser = label("选择田块图");
      await chooser.selectOption("qa-map");
      await page.locator('[data-station="qa-level"]').waitFor();
      assert.equal(await page.locator(".field-timeline").count(), 0);
      assert.match(await page.locator('[data-station="qa-level"] .station-number').innerText(), /—/);
      assert.match(await page.locator(".site-rain").innerText(), /未关联雨量计/);
      assert.equal(await page.locator(".station-pin").getAttribute("data-pulse"), "false");
      await chooser.selectOption("demo-irrigation");
      await page.locator(".field-timeline").waitFor();
      assert.equal(await page.locator('[data-station="qa-level"]').count(), 0);
      assert.equal(await page.locator("vite-error-overlay").count(), 0);
      assert.deepEqual(errors, []);
      console.log(
        "PASS: demo plot query, measured geometry, drag, pin, undo/redo, polygon, copy, unit conversion, array, save/reload and mobile",
      );
    } catch (err) {
      await shot("map-failure");
      console.error(
        errors.slice(0, 3),
        await page
          .locator("main")
          .innerText({ timeout: 1000 })
          .catch(() => "no main"),
      );
      throw err;
    }
  } finally {
    await browser?.close();
    await server.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
