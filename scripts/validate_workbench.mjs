import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

const url = process.env.TRICKTRACE_URL || "http://127.0.0.1:5173/";
const widths = [1440, 1366, 1024, 900, 768, 480, 390, 360, 320];
const errors = [],
  resources = [];
const extended = process.env.OCR_EXTENDED === "1";
await fs.mkdir("artifacts", { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => resources.push(new URL(r.url()).pathname));
  await page.goto(url);
  const ready = () => page.waitForSelector(".move-list button:enabled", { timeout: 30000 });
  const project = () => page.evaluate(() => localStorage.getItem("tricktrace.v1"));
  const screenshot = (name) =>
    page.screenshot({
      path: "artifacts/workbench-" + name + ".png",
      fullPage: true,
      animations: "disabled",
    });
  await ready();
  assert.deepEqual(
    resources.filter(
      (path) => /^\/(models|ocr)\//.test(path) || /\/(LeadConstraints|SimulationPanel|Editor)[.-]/.test(path),
    ),
    [],
  );
  for (const lang of ["zh-CN", "en"]) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: width > 900 ? 960 : 844 });
      const layout = await page.evaluate(async () => {
        await document.fonts.ready;
        const ranks = [...document.querySelectorAll(".card-rank")];
        return {
          overflow: document.documentElement.scrollWidth - innerWidth,
          editHeight: document.querySelector(".edit-action").getBoundingClientRect().height,
          cards: ranks.length,
          language: document.documentElement.lang,
        };
      });
      assert.equal(layout.overflow, 0, JSON.stringify({ width, layout }));
      assert.equal(layout.cards, 52);
      assert.equal(layout.language, lang);
      assert.ok(layout.editHeight > 0 && layout.editHeight <= 50, JSON.stringify({ width, layout }));
      if (lang === "zh-CN" && (width === 1440 || width === 390))
        await screenshot(width === 1440 ? "desktop" : "mobile");
    }
    await page.locator(".language-toggle").click();
  }
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.locator(".theme-toggle").click();
  await page.waitForSelector('html[data-theme="dark"]');
  await screenshot("dark");
  await page.locator(".theme-toggle").click();

  await page.locator(".move-list button").first().click();
  await page.locator('button[title="上一步"]').click();
  await ready();
  await page.locator(".move-list button").nth(1).click();
  await page.waitForFunction(
    () =>
      Object.values(JSON.parse(localStorage.getItem("tricktrace.v1")).sessions)[0]?.branches.length === 2,
  );
  const saved = await project();
  await page.reload();
  await ready();
  assert.equal(await project(), saved);
  assert.match(await page.locator(".playback>span").innerText(), /^1 \/ 52/);
  const upload = page.locator("input[type=file]");
  await upload.setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"version":1,"boards":[]}'),
  });
  await page.locator('[role="alert"]').waitFor();
  assert.equal(await project(), saved);
  if (extended) {
    const progress = page.locator(".import-progress");
    await upload.setInputFiles("images/双明手2.jpg");
    await progress.locator("button").click();
    assert.equal(await page.locator(".editor").count(), 0);
    await upload.setInputFiles("images/双明手3.jpg");
    await progress.waitFor();
    await upload.setInputFiles("images/双明手4.jpg");
    const fixtures = JSON.parse(await fs.readFile("tests/fixtures/recognition.json", "utf8"));
    const expected = fixtures.find((f) => f.file === "双明手4.jpg").hands;
    await page.locator(".with-image").waitFor({ timeout: 180000 });
    for (const [i, s] of [..."NESW"].entries()) {
      assert.equal(await page.getByLabel(s + " 手牌文本", { exact: true }).inputValue(), expected[i]);
    }
    const number = page.getByLabel("第几副牌");
    const name = page.getByLabel("牌局名称");
    assert.equal(await number.inputValue(), "5");
    assert.equal(await name.inputValue(), "牌局 5");
    await number.fill("15");
    assert.equal(await name.inputValue(), "牌局 15");
    await name.fill("牌局 88");
    await number.fill("9");
    assert.equal(await name.inputValue(), "牌局 88");
    await page.locator(".ocr-box").first().click();
    assert.equal(await page.locator('[data-review="true"][aria-pressed="true"]').count(), 1);
    await page.locator(".editor .close").click();
    assert.equal(await project(), saved);
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "清空全部", exact: true }).click();
    await page.getByRole("button", { name: "首攻", exact: true }).click();
    await upload.setInputFiles("images/双明手4.jpg");
    await progress.waitFor();
    await page.locator(".lead-setup button").click();
    await page.getByLabel("牌局名称").fill("manual edits");
    assert.equal(await progress.count(), 0);
    assert.equal(await page.getByLabel("牌局名称").inputValue(), "manual edits");
    assert.equal(await page.locator(".with-image").count(), 0);
  }
  await page.evaluate(() => {
    localStorage.setItem("tricktrace.v1", "bad data");
    localStorage.setItem("tricktrace.v1.recovery", "older copy");
  });
  await page.reload();
  await ready();
  assert.equal(await project(), "bad data");
  await page.locator(".move-list button").first().click();
  await page.waitForFunction(() => localStorage.getItem("tricktrace.v1") !== "bad data");
  const recovery = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith("tricktrace.v1.recovery"))
      .map((k) => localStorage.getItem(k))
      .sort(),
  );
  assert.deepEqual(recovery, ["bad data", "older copy"]);
  assert.deepEqual(errors, []);
  const report = {
    passed: true,
    url,
    widths,
    languages: ["zh-CN", "en"],
    branchRoundTrip: true,
    recovery: true,
    extended,
    errors,
  };
  await fs.writeFile("artifacts/workbench-report.json", JSON.stringify(report, null, 2) + "\n");
  console.log(report);
} finally {
  await browser.close();
}
