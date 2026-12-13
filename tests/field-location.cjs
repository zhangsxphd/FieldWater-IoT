const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { chromium } = require("../frontend/node_modules/playwright");

// This test double exposes only the JS API surface the map uses. All coordinates
// are isolated test inputs. No real credentials, remote script, tiles or GPS.
const fixture = `
class LngLat {
  constructor(lng,lat){this.lng=lng;this.lat=lat}
  getLng(){return this.lng}
  getLat(){return this.lat}
  offset(dx,dy){return new LngLat(this.lng+dx/100000,this.lat+dy/100000)}
}
class TestMap {
  constructor(el,opts) {
    this.el=el;this.events={};this.zoom=opts.zoom;this.center=opts.center||[0,0];
    this.click=()=>this.events.click?.({lnglat:new LngLat(110,31)});
    el.addEventListener('click',this.click);
    setTimeout(()=>this.events.complete?.(),20);
  }
  on(name,cb){this.events[name]=cb}
  setZoomAndCenter(z,c){this.zoom=z;this.center=c;this.events.zoomchange?.()}
  zoomOut(){this.setZoomAndCenter(this.zoom-1,this.center)}
  zoomIn(){this.setZoomAndCenter(this.zoom+1,this.center)}
  lngLatToContainer(p) {
    const scale=10*2**(this.zoom-20);
    return {x:this.el.clientWidth/2+(p.lng-this.center[0])*100000*scale,
      y:this.el.clientHeight/2+(this.center[1]-p.lat)*100000*scale};
  }
  destroy(){this.el.removeEventListener('click',this.click)}
}
window.AMap={Map:TestMap,LngLat,convertFrom:(coords,system,cb)=>cb("complete",{locations:[new LngLat(coords[0],coords[1])]})};`;

async function run() {
  const { startLocalPreview } = await import("../frontend/scripts/local-preview.mjs");
  const { createDemoApp } = await import("../backend/demo/workspace.js");
  const server = await startLocalPreview(
    createDemoApp({
      jsKey: randomBytes(16).toString("hex"),
      securityCode: randomBytes(16).toString("hex"),
    }),
  );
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
    const page = await browser.newPage({ viewport: { width: 1280, height: 832 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    let requests = 0,
      fail = false;
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      if (url.origin === "https://webapi.amap.com" && url.pathname === "/maps") {
        requests++;
        return route.fulfill({
          contentType: "text/javascript",
          body: fail ? "/* SDK unavailable */" : fixture,
        });
      }
      errors.push(url.origin);
      return route.abort();
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const site = async () =>
      (await (await page.request.get(origin + "/api/dashboard/field")).json()).map.site;
    await page.goto(origin);
    await button("标位置").waitFor();
    assert.equal(requests, 0);
    await button("高德底图").click();
    await page.getByText("等待设备上报位置").waitFor();
    assert.equal(await page.locator(".amap-point, .geo-overlay, .amap-reported").count(), 0);
    await button("田块示意").click();
    await page.locator(".fm-canvas").waitFor();
    await button("标位置").click();
    await page.locator(".site-picker .amap-loading").waitFor({ state: "detached" });
    await page.locator(".site-picker .amap-host").click();
    assert.equal(await page.getByLabel("高德坐标（GCJ-02）").inputValue(), "110,31");
    await page.getByLabel("场地名称").fill("Isolated station");
    await button("保存位置").click();
    await button("查看周边").click();
    await page.locator(".amap-point").waitFor();
    assert.equal(await page.locator(".geo-overlay").count(), 0);
    await button("修改场地位置").click();
    await page.getByLabel("按实地尺寸叠加田块").check();
    await page.getByLabel(/图上方朝向/).fill("90");
    await button("保存位置").click();
    await page.locator(".geo-overlay").waitFor();
    assert.deepEqual((await site()).anchor, [17.5, 11.5]);
    // Project the geometry itself, independent of the outline stroke or selected style.
    const box = await page
      .locator('.geo-overlay [data-feature="A03"] polygon')
      .first()
      .evaluate((el) => {
        const { width, height } = el.getBBox();
        const transform = el.getScreenCTM();
        return { width: width * transform.a, height: height * transform.d };
      });
    assert.ok(
      Math.abs(box.width - 100) < 0.01 && Math.abs(box.height - 60) < 0.01,
      "rotate the 6 x 10 metre plot 90 degrees",
    );
    await page.locator(".geo-overlay .station-pin.water_level").click();
    assert.match(await button("清除选择").innerText(), /A03/);
    assert.equal(await page.locator(".site-rain").count(), 1);
    await button("缩小底图").click();
    await page.waitForFunction(
      () =>
        Math.abs(document.querySelector('.geo-overlay [data-feature="A03"]').getScreenCTM().a - 5) < 0.01,
    );
    await button("田块对照").click();
    await button("定位田块 B01").click();
    await page.waitForFunction(() => {
      const plot = document.querySelector('.geo-overlay [data-feature="B01"]')?.getBoundingClientRect();
      const map = document.querySelector(".amap-host")?.getBoundingClientRect();
      return (
        plot &&
        map &&
        Math.abs(plot.left + plot.right - map.left - map.right) < 1 &&
        Math.abs(plot.top + plot.bottom - map.top - map.bottom) < 1
      );
    });
    await button("田块示意").click();
    await page.locator(".fm-canvas").waitFor();
    await button("高德底图").click();
    await page.locator(".geo-overlay").waitFor();
    assert.equal(requests, 1, "SDK reused across the picker and dashboard");
    fail = true;
    await page.reload();
    await page.locator(".site-failed").waitFor();
    assert.equal(await page.locator(".fm-canvas .station-pin").count(), 2);
    fail=false;
    await page.route("**/api/dashboard/field*",async route=>{
      const response=await route.fetch();
      const data=await response.json();
      delete data.map.site;
      data.stations[0].reported_position={lng:110,lat:31,crs:"WGS84",raw_id:1,observed_at:data.at};
      await route.fulfill({json:data});
    });
    await page.reload();
    await page.getByRole("button",{name:"上报位置 田面水位计"}).waitFor();
    assert.equal(await page.locator(".geo-overlay").count(),0);
    assert.match(await page.locator(".site-button").innerText(),/设备上报位置/);
    assert.deepEqual(errors, []);
    console.log(
      "PASS: isolated AMap adapter, click to locate, center only, oriented overlay, zoom and SDK failure fallback",
    );
  } finally {
    await browser?.close();
    await server.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
