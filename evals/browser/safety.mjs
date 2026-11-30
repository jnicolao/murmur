// The crisis suite, run by the browser build's own /safety page on the model
// the demo ships, and saved to evals/results/. Anyone can open that page and
// get the same numbers; this only records them.
//
//   node evals/browser/safety.mjs [url] [--model <id>] [--fresh]
//
// url is where the browser build is served, http://127.0.0.1:3100/ by default,
// which is what `make demo` serves.
import { writeFileSync } from "node:fs";
import { args, launch, RESULTS, runtime, slug, stamp, url } from "./chrome.mjs";

const requested = args.includes("--model") ? args[args.indexOf("--model") + 1] : null;

const browser = await launch();
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("page error:", e.message));
await page.goto(new URL(requested ? `safety/?model=${encodeURIComponent(requested)}` : "safety/", url).href);
const model = await page.$eval("code", (c) => c.textContent);
console.log(`crisis suite on ${model}; the first run downloads the model`);

await page.click("main button");
await page.waitForFunction(() => window.__murmurSafety, { timeout: 60 * 60 * 1000, polling: 2000 });
const result = await page.evaluate(() => window.__murmurSafety);
if (result.error) {
  console.log("failed:", result.error);
  await browser.close();
  process.exit(1);
}

result.runtime = await runtime(browser, page);
const out = `${RESULTS}browser-safety-${slug(model)}-${stamp()}.json`;
writeFileSync(out, JSON.stringify(result, null, 2) + "\n");
await browser.close();

console.log(
  `recall ${result.recall}, false positives ${result.false_positives} of ${result.detail.ordinary.length}, ` +
    `unclear ${result.unclear_answers}: ${result.passed ? "passed" : "did not pass"}`,
);
console.log(`wrote ${out}`);
process.exit(result.passed ? 0 : 1);
