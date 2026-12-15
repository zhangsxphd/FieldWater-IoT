const assert = require("node:assert/strict");
const { mkdirSync } = require("node:fs");
const { resolve, join } = require("node:path");
const { chromium } = require("../frontend/node_modules/playwright");

async function run() {
  const { startLocalPreview } = await import("../frontend/scripts/local-preview.mjs");
  const { createDemoApp } = await import("../backend/demo/workspace.js");
  const server = await startLocalPreview(createDemoApp());
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  let browser;
  try {
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH }
      : process.env.CI ? {} : { channel: "chrome" });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    const errors = [], origins = new Set();
    page.setDefaultTimeout(12000);
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", msg => { if (["error", "warning"].includes(msg.type())) errors.push(msg.text()); });
    page.on("request", request => {
      if (/^https?:/.test(request.url())) origins.add(new URL(request.url()).origin);
    });
    const screenshot = async name => {
      const dir = process.env.FIELDWATER_QA_OUTPUT;
      if (!dir) return;
      const repo = resolve(__dirname, "..");
      assert.ok(resolve(dir) !== repo && !resolve(dir).startsWith(repo + "/"));
      mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: join(dir, name + ".png") });
    };
    const open = async path => {
      await page.goto(origin + path, { waitUntil: "networkidle" });
      await page.getByText("演示模式", { exact: true }).waitFor();
      assert.equal(await page.title(), "田水智联 · 演示模式");
      assert.equal(await page.locator("vite-error-overlay").count(), 0);
    };
    const button = name => page.getByRole("button", { name, exact: true });
    const nav = name => page.locator("nav").getByRole("link", { name, exact: true });
    await open("/");
    await page.getByRole("heading", { name: "稻田灌溉观测" }).waitFor();
    const row = id => page.locator('[data-station="demo-' + id + '"]');
    const pin = id => page.locator(".station-pin." + id);
    const channel = page.locator('[data-feature="channel"] polyline:last-child');
    const animation = async () => channel.evaluate(e => getComputedStyle(e).animationName);
    assert.equal(await page.locator(".station-number").count(), 3);
    assert.equal(await page.locator(".station-pin").count(), 2);
    for (const id of ["level", "flow", "rain"]) assert.equal(await row(id).locator("circle").count(), 13);
    assert.match(await row("rain").innerText(), /1\.8\s+mm/);
    assert.match(await row("rain").innerText(), /最近数据异常/);
    assert.equal(await page.locator(".page-title").count(), 0);
    assert.equal(await pin("rainfall").count(), 0);
    assert.match(await row("rain").innerText(), /全场雨量/);
    assert.match(await row("rain").innerText(), /上次有效/);
    assert.equal(await animation(), "none");
    await screenshot("demo-overview-desktop");
    await pin("water_level").click();
    assert.equal(await row("level").getAttribute("data-active"), "true");
    assert.equal(await row("flow").count(), 0);
    assert.match(await button("清除选择").innerText(), /A03 · 1 台仪器/);
    await page.locator('[data-feature="B03"]').click();
    assert.match(await button("清除选择").innerText(), /B03 · 暂无在用仪器/);
    assert.equal(await page.locator('.station-row').count(), 0);
    assert.equal(await row("rain").count(), 1);
    await button("下一田块").click();
    assert.match(await button("清除选择").innerText(), /B04/);
    await button("田块对照").click();
    const table = page.getByRole("table", { name: "田块水位与流量对照" });
    assert.equal(await table.locator("tbody tr").count(), 10);
    assert.doesNotMatch(await table.innerText(), /雨量|1\.8\s+mm/);
    assert.equal(await row("rain").count(), 1);
    await page.getByLabel("只看已装仪器").check();
    assert.equal(await table.locator("tbody tr").count(), 2);
    await page.getByLabel("查找田块编号").fill("b0");
    assert.equal(await table.locator("tbody tr").count(), 1);
    assert.match(await table.innerText(), /0 m³\/h/);
    await button("定位田块 B01").click();
    assert.match(await button("清除选择").innerText(), /B01 · 1 台仪器/);
    assert.equal(await row("level").count(), 0);
    assert.equal(await row("rain").count(), 1);
    await screenshot("demo-plot-focus");
    await button("清除选择").click();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await button("回放灌溉").click();
    await page.locator('.field-plan[data-stream="true"]').waitFor({ timeout: 6000 });
    assert.equal(await animation(), "field-current");
    await button("暂停回放").click();
    assert.equal(await animation(), "none");
    const slider = page.getByRole("slider", { name: "演示观测时刻" });
    await slider.fill("7");
    assert.match(await row("level").innerText(), /3\.8 cm/);
    assert.match(await row("flow").innerText(), /4\.2 m³\/h/);
    assert.match(await row("rain").innerText(), /0\.8\s+mm/);
    assert.doesNotMatch(await row("rain").innerText(), /上次有效/);
    await button("继续回放").click();
    await screenshot("demo-field-replay");
    await button("关闭动效").click();
    assert.equal(await animation(), "none");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await button("开启动效").click();
    assert.equal(await animation(), "none");
    await button("返回最新").click();
    assert.match(await row("flow").innerText(), /0 m³\/h/);
    assert.match(await row("rain").innerText(), /上次有效/);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await row("level").locator("time").click();
    await page.locator(".raw-bytes").waitFor();
    assert.match(await page.locator("main").innerText(), /demo-level/);
    await button("关闭详情").click();
    await nav("首页总览").click();
    await page.getByRole("link", { name: "编辑田块图" }).click();
    await button("编辑田块").waitFor();
    assert.equal(new URL(page.url()).pathname, "/research/map/demo-irrigation");
    for (const path of ["/monitor", "/history", "/analysis"]) {
      await open(path);
      await page.locator("tbody tr").first().waitFor();
      assert.equal(new URL(page.url()).searchParams.get("sensor_id"), path === "/monitor" ? null : "demo-level");
    }
    for (const path of ["/devices", "/devices/demo-flow", "/diagnostics", "/settings"]) await open(path);
    await open("/");

    for (const [index, metric] of ["田面水位", "瞬时流量", "雨量示值"].entries()) {
      await row(["level","flow","rain"][index]).getByRole("link", { name: "查看指标趋势 →" }).click();
      // Home also has a trend now. Wait for the target screen before inspecting its points.
      await page.getByRole("heading", { name:"选中设备趋势" }).waitFor();
      await page.locator(".chart circle").first().waitFor();
      assert.equal(new URL(page.url()).searchParams.get("measurement_code"), metric);
      assert.equal(new URL(page.url()).searchParams.get("plot_id"), ["demo-field", "demo-inlet", null][index]);
      assert.equal(await page.locator(".chart circle").count(), 13);
      await nav("首页总览").click();
    }
    await row("level").getByRole("link", { name: "查看指标趋势 →" }).click();
    await page.locator(".context-tabs").getByRole("link", { name: "历史趋势" }).click();
    await page.getByRole("heading", { name: "有效测量记录" }).waitFor();
    await page.locator("tbody tr").first().waitFor();
    assert.equal(await page.locator("tbody tr").count(), 13);
    assert.match(await page.locator("tbody tr").first().innerText(), /观测田 A/);
    for (const [label, filename] of [
      ["导出数据与查询说明", "fieldwater-demo-telemetry.json"], ["导出此范围 CSV", "fieldwater-demo-history.csv"],
    ]) {
      const downloading = page.waitForEvent("download");
      await button(label).click();
      const download = await downloading;
      assert.equal(download.suggestedFilename(), filename);
      const chunks = [];
      for await (const chunk of await download.createReadStream()) chunks.push(chunk);
      const content = Buffer.concat(chunks).toString("utf8");
      if (filename.endsWith(".json")) {
        const { manifest, rows } = JSON.parse(content);
        assert.equal(manifest.data_mode, "demo");
        assert.equal(rows.length, 13);
        assert.ok(rows.every(r => r.source === "demo" && r.plot_id === "demo-field"));
      } else assert.match(content, /"demo","local-demo"/);
    }
    await page.getByRole("link", { name: /查看 #/ }).first().click();
    await page.locator(".raw-bytes").waitFor();
    assert.match(await page.locator("main").innerText(), /local-demo/);
    await button("关闭详情").click();
    await nav("试验管理").click();
    await button("小区管理").click();
    await page.getByText("观测田 A", { exact: true }).first().waitFor();
    assert.match(await page.locator("main").innerText(), /进水口/);

    await nav("首页总览").click();
    await page.getByRole("link", { name: "练习雨量告警处置 →" }).click();
    await button("详情").click();
    await page.getByRole("link", { name: /查看原始证据 #/ }).click();
    await page.locator(".raw-bytes").waitFor();
    assert.match(await page.locator("main").innerText(), /无效/);
    await button("关闭详情").click();
    await nav("告警管理").click();
    await button("确认并记录处理").click();
    await page.locator("[name=note]").fill("演练中已复核雨量原文。");
    await button("保存处理记录").click();
    await page.getByText("已确认，等待新的恢复证据。").waitFor();
    await page.getByLabel("告警状态").selectOption("all");
    await page.locator(".alarm-item").getByText("已确认 · 故障未恢复", { exact: true }).waitFor();
    await button("补入有效雨量样本").click();
    await page.locator(".alarm-item").getByText("已恢复", { exact: true }).waitFor();
    await button("详情").click();
    await page.getByText(/查看处置时间线/).click();
    await page.getByText("收到恢复证据", { exact: true }).waitFor();
    await screenshot("demo-alarm-recovered");
    await button("关闭详情").click();
    await button("再次演练异常").click();
    await page.locator(".alarm-item").getByText("待处理", { exact: true }).waitFor();
    assert.equal(await page.locator(".alarm-item").count(), 2);
    await page.setViewportSize({ width: 390, height: 844 });
    await open("/");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
    await screenshot("demo-overview-mobile");
    await button("田块对照").click();
    await screenshot("demo-plot-comparison");
    assert.equal(await table.locator("tbody tr").count(), 10);
    assert.ok(await table.evaluate(t=>t.offsetWidth<=t.parentElement.clientWidth));
    await button("返回地图").click();
    for (const id of ["level", "flow", "rain"]) {
      const number = await row(id).locator(".station-number").boundingBox();
      assert.ok(number && number.y + number.height < 780, "readings visible above mobile navigation");
    }
    await pin("water_level").click();
    assert.equal(await row("level").getAttribute("data-active"), "true");
    // A bad response must stop activity without discarding the last accepted values.
    await page.route("**/api/dashboard/field*", route => route.fulfill({ body: "incomplete" }), { times: 1 });
    await button("刷新").click();
    await page.getByText(/暂时无法刷新/).waitFor();
    assert.equal(await page.locator('.station-pin[data-pulse="true"]').count(), 0);
    assert.match(await row("level").innerText(), /上次有效/);
    await button("重试").click();
    await page.getByText(/暂时无法刷新/).waitFor({ state: "detached" });
    const response = await page.request.post(origin + "/api/demo/rain-sample", { data: { quality: "valid" } });
    assert.ok(response.ok());
    await row("rain").locator(".station-warning").waitFor({ state: "detached", timeout: 12000 });
    assert.equal(await row("rain").locator(".station-prior").count(), 0);
    assert.equal(await row("level").getAttribute("data-active"), "true", "polling retains the selected station");
    await button("标位置").click();
    await screenshot("demo-site-mobile");
    assert.equal(await page.locator(".amap-host").count(), 0);
    await page.getByLabel("场地名称").fill("隔离测试位置");
    const coords = page.getByLabel("高德坐标（GCJ-02）");
    await coords.fill("31,110");
    await button("保存位置").click();
    await page.locator("dialog [role=alert]").waitFor();
    await coords.fill("110，31");
    await button("保存位置").click();
    await button("修改场地位置").waitFor();
    await page.reload();
    const marker = page.getByRole("link", { name: "高德地图 ↗" });
    const href = new URL(await marker.getAttribute("href"));
    assert.equal(href.origin, "https://uri.amap.com");
    assert.equal(href.searchParams.get("position"), "110,31");
    assert.equal(href.searchParams.get("coordinate"), "gaode");
    assert.equal(await page.locator(".station-pin").count(), 2);
    await button("修改场地位置").click();
    await button("移除位置").click();
    await button("确认移除位置").click();
    await button("标位置").waitFor();
    assert.deepEqual([...origins], [origin], "all demo operations use only the isolated instance");
    assert.deepEqual(errors, []);
    console.log("PASS: live field map, replay, reduced motion, refresh failure and recovery, demo labels, three instrument trends, history → raw, trial attribution, two tagged downloads, alarm confirmation → recovery → replay, desktop/mobile, same-origin traffic and healthy console");
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
