// Headless Chrome with WebGPU, for driving the browser build. Models are kept
// in a profile under ~/.murmur so they download once. --fresh starts from an
// empty profile instead, the way a first-time visitor arrives.
import puppeteer from "puppeteer-core";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export const RESULTS = fileURLToPath(new URL("../results/", import.meta.url));
export const DATASETS = fileURLToPath(new URL("../datasets/", import.meta.url));

export const args = process.argv.slice(2);
export const url = args.find((a) => a.startsWith("http")) ?? "http://127.0.0.1:3100/";

export async function launch(extra = []) {
  const fresh = args.includes("--fresh");
  const profile = fresh ? mkdtempSync(join(tmpdir(), "murmur-")) : join(homedir(), ".murmur", "browser-profile");
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    userDataDir: profile,
    protocolTimeout: 0,
    args: ["--enable-unsafe-webgpu", "--no-first-run", "--no-default-browser-check", ...extra],
  });
  // A fresh profile ends up holding a full copy of the models, so it goes when
  // the run does. Registered after launch, so Chrome is stopped first.
  if (fresh) process.on("exit", () => rmSync(profile, { recursive: true, force: true }));
  return browser;
}

/** What the run happened on, for the result file. */
export async function runtime(browser, page) {
  const gpu = await page.evaluate(async () => {
    const adapter = await navigator.gpu?.requestAdapter();
    return adapter ? `${adapter.info.vendor} ${adapter.info.architecture}`.trim() : "no adapter";
  });
  return `headless ${await browser.version()}, WebGPU on ${gpu}`;
}

export const stamp = () => new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
export const slug = (s) => s.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-|-$/g, "");
