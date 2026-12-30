// With Vite running, execute node scripts/validate_stability.mjs.
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const url = process.env.TRICKTRACE_URL || "http://127.0.0.1:5173/";
const scenarios = [
  { width: 1440, height: 960, control: ".card-rank.best" },
  { width: 1366, height: 768, control: ".move-list button", bottom: true },
  { width: 1024, height: 768, control: ".play-button", bottom: true, english: true },
  { width: 900, height: 844, control: ".card-rank", bottom: true, rotate: true },
  { width: 390, height: 844, control: ".card-rank.best" },
  { width: 320, height: 640, control: ".move-list button", bottom: true, english: true },
];

// Watch animation frames too. Waiting for the next solver result alone misses
// jumps while the previous result is cleared and the spinner appears.
async function monitor(bottom) {
  await document.fonts.ready;
  if (bottom) window.scrollTo(0, document.documentElement.scrollHeight);
  await new Promise(requestAnimationFrame);
  const selectors = [".bridge-table", ".north", ".east", ".south", ".west", ".played-cards", ".playback"];
  const read = () => {
    const values = { scrollY, pageHeight: document.documentElement.scrollHeight };
    for (const selector of selectors) {
      const rect = document.querySelector(selector).getBoundingClientRect();
      values[selector + ".top"] = rect.top;
      values[selector + ".height"] = rect.height;
    }
    return values;
  };
  const initial = read();
  if (bottom && !initial.scrollY) throw new Error("Expected a scrolled page");
  window.stability = { initial, maxShift: 0, frames: 0 };
  function sample() {
    const state = window.stability;
    state.frames++;
    for (const [key, value] of Object.entries(read())) {
      const shift = Math.abs(value - initial[key]);
      if (shift > state.maxShift) {
        state.maxShift = shift;
        state.worst = { key, value, step: document.querySelector(".playback progress").value };
      }
    }
    requestAnimationFrame(sample);
  }
  sample();
}

function checkCards(step) {
  if (document.documentElement.scrollWidth > innerWidth) throw new Error("Horizontal page overflow");
  const cards = [...document.querySelectorAll(".card-rank")];
  if (cards.length !== 52 - step) throw new Error("Unexpected number of cards at step " + step);
  const rects = cards.map((card) => card.getBoundingClientRect());
  const overlaps = (a, b) =>
    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const range = document.createRange();
  for (const [i, card] of cards.entries()) {
    const box = rects[i];
    const hand = card.closest(".hand").getBoundingClientRect();
    range.selectNodeContents(card.firstChild);
    const rank = range.getBoundingClientRect();
    const score = card.querySelector("i")?.getBoundingClientRect();
    if (
      !box.width || !box.height || box.left < hand.left || box.right > hand.right ||
      box.top < hand.top || box.bottom > hand.bottom || rank.width > box.width + 0.5 ||
      !card.getAttribute("aria-label") ||
      (score && overlaps(rank, score)) ||
      rects.some((other, j) => j < i && overlaps(box, other))
    ) {
      throw new Error("Overlapping or clipped card at step " + step + " / " + card.title);
    }
  }
}

async function verify(browser, { width, height, control, bottom = false, english = false, rotate = false }) {
  const page = await browser.newPage({
    viewport: { width, height },
    isMobile: width <= 800,
    hasTouch: width <= 800,
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(url);
    await page.waitForSelector(".move-list button:enabled");
    if (english) await page.locator(".language-toggle").click();
    if (rotate) await page.locator(".contract-bar button").last().click();
    await page.evaluate(monitor, bottom);
    await page.evaluate(checkCards, 0);
    for (let step = 1; step <= 52; step++) {
      // Locator clicks can scroll before dispatching the event. Use the visible
      // control's current coordinates so any scrolling comes from the app.
      const box = await page.locator(control + ":enabled").first().boundingBox();
      assert.ok(box, "Missing control " + control);
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      assert.ok(x >= 0 && x < width && y >= 0 && y < height, JSON.stringify({ width, control, step, x, y }));
      if (width <= 800) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
      await page.waitForFunction(
        (expected) =>
          document.querySelector(".playback progress")?.value === expected &&
          !document.querySelector(".computing") &&
          (expected === 52 || !!document.querySelector(".move-list button:enabled")),
        step,
      );
      await page.evaluate(checkCards, step);
    }
    const result = await page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      return window.stability;
    });
    assert.deepEqual(errors, []);
    assert.ok(result.maxShift <= 0.5, JSON.stringify({ width, height, control, ...result }));
    console.log({ width, height, control, bottom, steps: 52, frames: result.frames, maxShift: result.maxShift });
  } finally {
    await page.close();
  }
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const scenario of scenarios) await verify(browser, scenario);
} finally {
  await browser.close();
}
