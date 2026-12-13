import test from "node:test";
import assert from "node:assert/strict";
import { wgs84ToGcj02 } from "./coordinates.js";

test("coordinate display transform matches the published Beijing reference and leaves overseas points unchanged", () => {
  const p = wgs84ToGcj02(116.404, 39.915);
  assert.ok(Math.abs(p.longitude - 116.4102445) < 0.0000001);
  assert.ok(Math.abs(p.latitude - 39.9164043) < 0.0000001);
  assert.deepEqual(wgs84ToGcj02(-73.98, 40.75), { longitude: -73.98, latitude: 40.75 });
  for (const p of [
    [null, null],
    ["110", "31"],
    [190, 0],
    [0, NaN],
    [0, 91],
  ])
    assert.equal(wgs84ToGcj02(...p), null);
});
