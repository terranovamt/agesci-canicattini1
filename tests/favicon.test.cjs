const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

test("all site pages use the home favicon", () => {
  const docs = path.join(__dirname, "..");
  const pages = [
    "404.html",
    "index.html",
    "area-riservata/index.html",
    "area-riservata/assemblea/index.html",
    "area-riservata/assemblea/setup.html",
    "area-riservata/assemblea/regia.html",
    "area-riservata/assemblea/guida.html",
  ];
  const icons = pages.map((page) => {
    const html = fs.readFileSync(path.join(docs, page), "utf8");
    const icon = html.match(/<link rel="icon" href="([^"]+)"[^>]*\/?>/);
    assert.ok(icon, page + " has a favicon");
    return path.resolve(docs, path.dirname(page), icon[1]);
  });
  icons.forEach((icon) => assert.equal(icon, icons[0]));
  assert.equal(icons[0], path.join(docs, "assets", "img", "emblema-2colori-noname.svg"));
  assert.ok(fs.existsSync(icons[0]));
});

test("installable apps declare valid Apple Touch and raster manifest icons", () => {
  const docs = path.join(__dirname, "..");
  const apps = [
    ["index.html", "manifest.webmanifest"],
    ["area-riservata/assemblea/index.html", "area-riservata/assemblea/manifest.webmanifest"],
  ];
  for (const [page, manifestFile] of apps) {
    const html = fs.readFileSync(path.join(docs, page), "utf8");
    const appleIcon = html.match(/<link rel="apple-touch-icon" href="([^"]+)"[^>]*\/?>/);
    assert.ok(appleIcon, page + " declares an Apple Touch icon");
    const applePath = path.resolve(docs, path.dirname(page), appleIcon[1]);
    assert.deepEqual(pngDimensions(applePath), [180, 180]);

    const manifest = JSON.parse(fs.readFileSync(path.join(docs, manifestFile), "utf8"));
    for (const [size, expected] of [["180x180", 180], ["512x512", 512]]) {
      const icon = manifest.icons.find((entry) => entry.sizes === size && entry.type === "image/png");
      assert.ok(icon, manifestFile + " declares a " + size + " PNG");
      const iconPath = path.resolve(docs, path.dirname(manifestFile), icon.src);
      assert.deepEqual(pngDimensions(iconPath), [expected, expected]);
    }
  }
});

function pngDimensions(file) {
  const png = fs.readFileSync(file);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], file + " is a PNG");
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}
