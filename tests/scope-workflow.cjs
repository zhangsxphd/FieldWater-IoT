// Self-contained local server and database. No broker, production files or hardware.
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync, mkdirSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { chromium } = require("../frontend/node_modules/playwright");

(async () => {
  const { startLocalPreview } = await import("../frontend/scripts/local-preview.mjs");
  const { buildApp } = await import("../backend/src/app.js");
  const { openDatabase } = await import("../backend/src/db.js");
  const { createInstallation, createPlot, createExperiment } = await import("../backend/src/research.js");
  const { createSite } = await import("../backend/src/scope.js");
  const { ingest } = await import("../backend/src/ingest.js");
  const root = mkdtempSync(join(tmpdir(), "fieldwater-scope-"));
  const db = openDatabase(join(root, "isolated.sqlite"));
  let browser, server;
  try {
    // Include a fractional second with a trailing zero to exercise HTML normalization.
    const time = Math.floor(Date.now()/1000)*1000 - 680;
    const iso = offset => new Date(time + offset * 1000).toISOString();
    db.exec(`INSERT INTO gateways(id,name,timeout_seconds) VALUES ('test','test',300);
      INSERT INTO sensors(id,gateway_id,type,name,freshness_seconds) VALUES
      ('meter-a','test','water_level','隔离仪器甲',300),('meter-b','test','water_level','隔离仪器乙',300)`);
    createSite(db, { id:"b", name:"测试乙" });
    for (const id of ["a", "b"]) {
      createExperiment(db, { id, site_id: id === "a" ? null : "b", name:"隔离试验" + id });
      createPlot(db, { id, experiment_id:id, name:"隔离小区" + id });
      const sensorId = "meter-" + id;
      createInstallation(db, { sensor_id:sensorId, plot_id:id, start_at:iso(-120) });
      for (const n of [1,2]) ingest(db, {
        gatewayId:"test", sensorId, transport:"test", source:"test", rawPayload:Buffer.from("isolated"),
        receivedAt:iso(-n), deviceTimestamp:iso(-n), communicationVerified:true,
        parse: () => ({ measurement_code:"qa", unit:"test", value:n, value_quality:"valid" }),
      });
    }
    const app = buildApp(db, { logger:false, developmentUi:false });
    server = await startLocalPreview(app);
    const origin = "http://127.0.0.1:" + server.httpServer.address().port;
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath:process.env.CHROME_PATH }
      : process.env.CI ? {} : { channel:"chrome" });
    const page = await browser.newPage({ viewport:{ width:1440,height:900 } });
    page.setDefaultTimeout(10000);
    const errors = [], commands = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (["warning","error"].includes(m.type())) errors.push(m.text()); });
    page.on("request", r => { if (/\/instruments\/.*\/(read|dtu)/.test(r.url())) commands.push(r.url()); });
    const nav = name => page.locator("nav").getByRole("link", { name, exact:true });
    const button = name => page.getByRole("button",{name,exact:true});
    const select = name => page.getByLabel("监测范围" + name,{exact:true});
    const rows = page.locator(".live-row");
    await page.goto(origin + "/research");
    await button("新建基地").click();
    await page.locator("[name=id]").fill("a");
    await page.locator("[name=name]").fill("测试甲");
    await button("保存记录").click();
    await page.locator("select[aria-label=试验基地] option[value=a]").waitFor({state:"attached"});
    await button("关联基地").click();
    await page.locator("[name=experiment_id]").selectOption("a");
    await page.locator("[name=site_id]").selectOption("a");
    await button("保存记录").click();
    await page.getByText(/a · 测试甲/).waitFor();
    await nav("首页总览").click();
    await page.getByLabel("选择田块图").waitFor();
    assert.equal(await rows.count(),2);
    const tools = page.locator(".workspace-tools .page-tools");
    await tools.getByRole("button",{name:"刷新",exact:true}).waitFor();
    assert.equal(await page.locator(".overview .heading-actions").count(),0);
    await button("收起导航").click();
    await button("展开导航").click();
    await page.locator(".kpi").nth(1).click();
    await page.getByRole("dialog").getByText(/1 \/ 1/).waitFor();
    await button("关闭详情").click();

    assert.equal(await page.locator("header select").count(),0);
    await page.getByLabel("选择田块图").selectOption("b");
    await page.getByText(/尚未绘制田块图/).waitFor();
    await nav("监测数据").click();
    await page.locator(".live-row[aria-label=meter-a]").waitFor();
    await page.locator(".panel-head").getByRole("button",{name:"刷新列表"}).waitFor();
    assert.equal(await rows.count(),2);
    // Hold a complete earlier response until the later scope has rendered.
    let release, seen, completed;
    const gate = new Promise(r => { release=r; });
    const sent = new Promise(r => { seen=r; });
    const done = new Promise(r => { completed=r; });
    await page.route("**/api/dashboard/readings*site_id=a*", async route => {
      const response = await route.fetch();
      seen();
      await gate;
      try { await route.fulfill({response}); } finally { completed(); }
    }, {times:1});
    await select("基地").selectOption("a");
    await sent;
    await select("基地").selectOption("b");
    await page.locator(".live-row[aria-label=meter-b]").waitFor();
    release();
    await done;
    assert.equal(await rows.count(),1);
    assert.equal(await rows.getAttribute("aria-label"),"meter-b");
    await select("试验").selectOption("b");
    await select("小区").selectOption("b");
    await page.reload();
    await rows.waitFor();
    assert.equal(await select("小区").inputValue(),"b");
    assert.match(await page.locator(".kpi strong").first().innerText(),/^1/);
    await button("刷新列表").click();
    for (const [width,height] of [[1920,1080],[1440,900],[1366,768],[768,1024],[390,844]]) {
      await page.setViewportSize({width,height});
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "overflow at " + width);
      const output = process.env.FIELDWATER_QA_OUTPUT;
      if (output) {
        const repo = resolve(__dirname,"..");
        assert.ok(resolve(output) !== repo && !resolve(output).startsWith(repo + "/"));
        mkdirSync(output,{recursive:true});
        await page.screenshot({path:join(output,"scope-test-" + width + ".png")});
      }
    }
    await nav("设备管理").click();
    await page.locator(".instrument-list").getByRole("button",{name:"选择 meter-b"}).waitFor();
    await tools.getByRole("button",{name:"添加仪器"}).waitFor();
    await tools.getByRole("button",{name:"刷新",exact:true}).waitFor();
    assert.equal(await page.locator("main .heading-actions").count(),0);
    assert.ok(await page.locator(".workspace-tools").evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(new URL(page.url()).search,"");
    assert.equal(await page.locator("tbody tr").count(),2);
    await button("选择 meter-b").click();
    const drawer = page.getByRole("dialog", { name:"设备详情" });
    await drawer.getByText("隔离仪器乙", {exact:true}).waitFor();
    assert.equal(await drawer.evaluate(el => el.scrollWidth <= el.clientWidth),true);
    await button("关闭详情").click();
    await drawer.waitFor({state:"detached"});
    await page.setViewportSize({width:1440,height:900});
    assert.deepEqual(await page.locator(".instrument-list th").allTextContents(),["站点名称","设备编号","坐标所在地","安装位置/田块","监测配置","通信状态","电池电压","最近上线时间","操作"]);
    await button("选择 meter-a").dblclick();
    const edit = page.getByRole("dialog",{name:"修改仪器"});
    await edit.getByLabel("仪器编号").fill("EDIT-A");
    await edit.getByRole("button",{name:"保存"}).click();
    await button("选择 EDIT-A").waitFor();
    await button("选择 EDIT-A").dblclick();
    await edit.getByLabel("仪器编号").fill("meter-a");
    await edit.getByRole("button",{name:"保存"}).click();
    await button("选择 meter-a").waitFor();
    await page.locator("main").click({position:{x:4,y:4}});
    await page.locator(".instrument-panel").waitFor({state:"detached"});
    await button("选择 meter-a").click();
    const inspector = page.locator(".instrument-panel");
    await inspector.getByText("隔离仪器甲", {exact:true}).waitFor();
    assert.ok((await inspector.boundingBox()).width <= 420);
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.locator("tbody tr").filter({hasText:"隔离仪器乙"}).locator("td").nth(1).click();
    await inspector.getByText("隔离仪器乙", {exact:true}).waitFor();
    assert.equal(await inspector.locator(".instrument-body").evaluate(el => getComputedStyle(el).animationName),"none");
    await page.emulateMedia({reducedMotion:"no-preference"});
    await inspector.locator(".chart circle").nth(1).waitFor();
    assert.equal(await button("立即读取").count(),0);
    assert.match(await inspector.getByText("历史趋势").getAttribute("href"),/sensor_id=meter-b/);
    await button("关闭设备详情").click();
    await inspector.waitFor({state:"detached"});
    await button("选择 meter-a").click();
    await inspector.getByText("隔离仪器甲", {exact:true}).waitFor();
    await page.getByLabel("设备归属").selectOption("site_id:b");
    await page.locator("tbody tr").filter({hasText:"隔离仪器乙"}).waitFor();
    assert.equal(await page.locator("tbody tr").count(),1);
    await page.getByLabel("设备状态").selectOption("offline");
    await page.getByText("没有匹配的设备").waitFor();
    await button("重置").click();
    await page.getByRole("button",{name:/电磁流量计/}).click();
    await page.getByText("没有匹配的设备").waitFor();
    await button("重置").click();
    await page.getByLabel("搜索设备").fill("not-found");
    await page.getByText("没有匹配的设备").waitFor();
    await nav("监测数据").click();
    await page.locator(".live-row[aria-label=meter-a]").waitFor();
    assert.equal(await select("小区").inputValue(),"");
    await select("基地").selectOption("b");
    await select("小区").selectOption("b");
    await rows.waitFor();
    await page.getByLabel("选择仪器",{exact:true}).selectOption("meter-b");
    await page.getByLabel("选择指标",{exact:true}).selectOption(JSON.stringify(["qa","test"]));
    await page.getByRole("link",{name:"历史趋势",exact:true}).click();
    await page.getByRole("heading",{ name:"有效测量记录" }).waitFor();
    await page.locator("tbody tr").nth(1).waitFor();
    assert.equal(await page.locator("tbody tr").count(),2);
    assert.equal(new URL(page.url()).searchParams.get("site_id"),"b");
    // Use a sub-minute boundary so truncating the URL or the input selects two records.
    const local = date => {
      const d = new Date(date);
      // Playwright requires the normalized HTML value, including trimmed fractional zeros.
      return new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,23)
        .replace(/0+$/, "").replace(/\.$/, "").replace(/:00$/, "");
    };
    const start = iso(-1.5), end = iso(1);
    await page.locator('[name=time_basis]').selectOption("measured_at");
    await page.locator('[name=order]').selectOption("asc");
    await page.locator('[name=from]').fill(local(start));
    await page.locator('[name=to]').fill(local(end));
    const view = name => page.locator(".context-tabs").getByRole("link",{name,exact:true});
    for (const name of ["数据分析","实时监测","导出预览","历史趋势"]) {
      await view(name).click();
      await page.locator(".context-tabs a[aria-current=page]").filter({hasText:name}).waitFor();
      await page.locator("tbody tr").first().waitFor();
      assert.equal(await page.locator("tbody tr").count(),1);
      assert.equal(await select("小区").inputValue(),"b");
      assert.equal(await page.getByLabel("选择仪器",{exact:true}).inputValue(),"meter-b");
      assert.equal(await page.getByLabel("选择指标",{exact:true}).inputValue(),JSON.stringify(["qa","test"]));
      const params = new URL(page.url()).searchParams;
      assert.equal(params.get("time_basis"),"measured_at");
      assert.equal(params.get("from"),start);
      assert.equal(params.get("to"),end);
      assert.equal(params.get("order"),"asc");
    }
    const response = page.waitForResponse("**/api/telemetry/export.json?**");
    const file = page.waitForEvent("download");
    await button("导出数据与查询说明").click();
    const json = JSON.parse(require("node:fs").readFileSync(await (await file).path(),"utf8"));
    assert.equal((await response).ok(),true);
    assert.deepEqual(json.manifest.filters, { sensor_id:"meter-b", measurement_code:"qa", unit:"test",
      site_id:"b",experiment_id:"b",plot_id:"b",time_basis:"measured_at",order:"asc",from:start,to:end });
    assert.deepEqual(json.rows.map(r=>r.value),[1]);
    await page.locator('[name=from]').fill(local(iso(3)));
    await page.getByRole("alert").filter({hasText:"开始时间不能晚于结束时间。"}).waitFor();
    assert.equal(await button("导出此范围 CSV").count(),0);
    await button("近 7 天").click();
    await page.locator("tbody tr").nth(1).waitFor();
    await nav("告警管理").click();
    assert.equal(new URL(page.url()).search,"");
    assert.equal(await page.getByLabel("告警状态").inputValue(),"open");
    await page.getByLabel("告警状态").selectOption("all");
    await page.waitForURL("**/alarms?status=all");
    assert.equal(new URL(page.url()).searchParams.has("experiment_id"),false);
    await page.goto(origin+"/research?experiment_id=a");
    const siteFilter = page.getByLabel("试验基地",{exact:true});
    await siteFilter.selectOption("b");
    await page.waitForURL(url => url.searchParams.get("site_id") === "b");
    await page.getByLabel("当前小区", {exact:true}).selectOption("b");
    await page.locator(".plot-inspector").getByText(/隔离仪器乙/).waitFor();
    await page.reload();
    await page.locator(".plot-inspector").getByText(/隔离仪器乙/).waitFor();
    assert.equal(await siteFilter.inputValue(),"b");
    await siteFilter.selectOption("");
    await page.getByRole("button", {name:/隔离试验a/}).click();
    await page.getByLabel("当前小区", {exact:true}).selectOption("a");
    await page.locator(".plot-inspector").getByText("隔离仪器甲", {exact:false}).waitFor();
    await button("分配至此小区").click();
    const assignment = page.locator("dialog");
    assert.match(await assignment.locator(".assignment-context").innerText(), /测试甲.*隔离试验a/);
    assert.equal(await assignment.locator("[name=plot_id]").inputValue(),"a");
    await assignment.locator("[name=sensor_id]").selectOption("meter-b");
    assert.equal(await assignment.getByRole("checkbox").isChecked(), false);
    await assignment.getByRole("checkbox").check();
    await button("保存分配").click();
    await page.getByText("分配成功，已自动生成安装履历。").waitFor();
    const history = db.prepare("SELECT * FROM sensor_installations WHERE sensor_id='meter-b' ORDER BY start_at").all();
    assert.deepEqual(history.map(r=>r.plot_id),["b","a"]);
    assert.equal(history[0].end_at, history[1].start_at);
    const moved = page.locator(".plot-device").filter({hasText:"隔离仪器乙"});
    await moved.waitFor();
    assert.doesNotMatch(await moved.innerText(),/1 test|2 test/);
    assert.equal(await page.getByLabel("当前小区", {exact:true}).inputValue(),"a");
    // The old plot has no current installations, but still owns both earlier observations.
    await page.getByRole("button", {name:/隔离试验b/}).click();
    await page.getByLabel("当前小区", {exact:true}).selectOption("b");
    await page.getByText("当前小区还没有安装仪器。").waitFor();
    await page.getByRole("link", {name:"小区历史"}).click();
    await page.locator("tbody tr").nth(1).waitFor();
    assert.equal(await page.locator("tbody tr").count(),2);
    assert.equal(new URL(page.url()).searchParams.get("time_basis"),"measured_at");
    assert.match(await page.locator("tbody").innerText(),/隔离小区b/);
    await nav("设备管理").click();
    await page.locator("tbody tr").filter({hasText:"隔离仪器乙"}).getByText("隔离小区a").waitFor();
    await nav("系统设置").click();
    await page.getByLabel("设备表行距").selectOption("compact");
    await page.getByLabel("每页设备数").selectOption("10");
    await page.getByLabel("实时监测刷新间隔").selectOption("15");
    await button("保存设置").click();
    await page.getByText("已保存在此浏览器").waitFor();
    await page.reload();
    await page.getByLabel("设备表行距").waitFor();
    assert.equal(await page.getByLabel("设备表行距").inputValue(),"compact");
    assert.equal(await page.getByLabel("每页设备数").inputValue(),"10");
    await button("告警阈值").click();
    await page.getByLabel("选择仪器").selectOption("meter-b");
    await page.getByLabel("仪器默认时效").fill("480");
    await button("保存时效").click();
    await page.getByText("仪器默认时效已保存").waitFor();
    assert.equal(db.prepare("SELECT freshness_seconds FROM sensors WHERE id='meter-b'").pluck().get(),480);
    assert.equal(db.prepare("SELECT freshness_seconds FROM sensors WHERE id='meter-a'").pluck().get(),300);
    await button("区域与田块").click();
    await button("新建基地").click();
    await page.getByLabel("基地名称").fill("隔离基地丙");
    await page.getByLabel("基地编号").fill("site-c");
    await button("保存").click();
    await page.getByText(/隔离基地丙/).waitFor();
    await button("报表设置").click();
    await page.getByLabel("查询时间依据").selectOption("measured_at");
    await page.getByLabel("明细顺序").selectOption("asc");
    await button("保存设置").click();
    await page.locator(".settings-body").getByRole("link",{name:"数据导出"}).click();
    await page.locator("[name=time_basis]").waitFor();
    assert.equal(await page.locator("[name=time_basis]").inputValue(),"measured_at");
    assert.equal(await page.locator("[name=order]").inputValue(),"asc");
    await nav("系统设置").click();
    for (const name of ["数据采集参数","网关与通信","运行与安全","操作日志"]) {
      await button(name).click();
      await page.locator(".settings-body>h2").getByText(name).or(page.locator(".settings-body>h2").filter({hasText:name})).first().waitFor();
      await page.setViewportSize({width:390,height:844});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,name);
    }
    assert.deepEqual(commands,[]);
    assert.deepEqual(errors,[]);
    console.log("PASS: site creation, attribution, late response isolation, 5 viewports, shared time range, exact JSON download, page-local scope and no hardware calls");
  } finally {
    if (browser) await browser.close();
    if (server) await server.close();
    db.close();
    rmSync(root,{force:true,recursive:true});
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
