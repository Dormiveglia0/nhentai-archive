import { expect, test, type Page, type Request } from "@playwright/test";
import { DEFAULT_PREFS, PREFS_KEY } from "../src/components/reader/readerHelpers";

const workId = process.env.E2E_WORK_ID ?? "1";
const progressWrites = new Set<Request>();
test.skip(!process.env.E2E_READER_PANELS_ROOT?.startsWith("/tmp/"), "Requires an isolated actual archive copy with at least 40 pages.");

test.beforeEach(async ({ page, request }) => {
  progressWrites.clear();
  page.on("request", request => {
    if (request.method() === "PATCH" && request.url().includes(`/api/works/${workId}/reader-state`)) progressWrites.add(request);
  });
  page.on("requestfinished", request => progressWrites.delete(request));
  page.on("requestfailed", request => progressWrites.delete(request));
  await request.patch(`/api/works/${workId}/reader-state`, { data: { page_index: 40, completed: false } });
  await page.addInitScript(({ key, prefs }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(prefs));
  }, { key: PREFS_KEY, prefs: DEFAULT_PREFS });
  await page.goto(`/#reader/${workId}`);
  await expect(page.locator(".reader-counter")).toHaveText(/^40\s*\//);
  await page.locator(".reader-single img").evaluate((image: HTMLImageElement) => image.decode());
});

test.afterEach(async ({ page }) => {
  await page.evaluate(() => { window.location.hash = "library?group_by=none"; });
  await expect(page.locator(".reader-shell")).toHaveCount(0);
  await expect.poll(() => progressWrites.size).toBe(0);
});

for (const width of [1365, 390]) test(`${width}px 信息和设置居中且切换时只有一个面板`, async ({ page }) => {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 768 });
  await openSettings(page);
  await expect(page.getByRole("dialog", { name: "阅读设置", exact: true })).toBeVisible();
  await page.evaluate(() => {
    (window as Window & { panelCounts?: number[] }).panelCounts = [];
    const observer = new MutationObserver(() => {
      (window as Window & { panelCounts?: number[] }).panelCounts!.push(document.querySelectorAll(".reader-panel").length);
    });
    observer.observe(document.querySelector(".reader-shell")!, { childList: true, subtree: true });
  });
  for (const name of ["作品信息", "阅读设置", "作品信息", "阅读设置"]) {
    await page.getByRole("button", { name, exact: true }).click();
    const panel = page.getByRole("dialog", { name, exact: true });
    await expect(panel).toBeVisible();
    const box = (await panel.boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(1);
    const dock = (await page.locator(".reader-toolbar-controls").boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(dock.y + 1);
    expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
  const counts = await page.evaluate(() => (window as Window & { panelCounts?: number[] }).panelCounts!);
  expect(Math.max(...counts)).toBe(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".reader-panel")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "阅读设置", exact: true })).toBeFocused();
  const before = await page.locator(".reader-counter").textContent();
  await openSettings(page);
  await page.locator(".reader-zone-left").click({ position: { x: 10, y: 20 } });
  await expect(page.locator(".reader-panel")).toHaveCount(0);
  await expect(page.locator(".reader-counter")).toHaveText(before!);
});

test("连续阅读修改宽度和间距保留第40页并在刷新后记住选择", async ({ page, request }) => {
  await page.setViewportSize({ width: 1365, height: 768 });
  await openSettings(page);
  await choose(page, "阅读模式", "连续");
  await choose(page, "页面适配", "适宽");
  await choose(page, "显示宽度", "窄");
  await choose(page, "图片间距", "大");
  await page.keyboard.press("Escape");
  const target = page.locator('.reader-webtoon img[data-page-index="40"]');
  await target.evaluate((image: HTMLImageElement) => image.decode());
  await expect.poll(async () => Math.round((await target.boundingBox())!.width)).toBe(640);
  expect(await page.locator(".reader-webtoon").evaluate(node => getComputedStyle(node).gap)).toBe("24px");
  await page.waitForTimeout(750);
  expect((await (await request.get(`/api/works/${workId}/reader-state`)).json()).page_index).toBe(40);
  await page.reload();
  await expect(page.locator(".reader-webtoon")).toBeVisible();
  await target.evaluate((image: HTMLImageElement) => image.decode());
  await expect.poll(async () => Math.round((await target.boundingBox())!.width)).toBe(640);
  await expect(page.locator(".reader-counter")).toHaveText(/^40\s*\//);
  const box = (await target.boundingBox())!;
  expect(box.y).toBeLessThan(100);
  expect(box.y + box.height).toBeGreaterThan(0);
});

test("桌面双页按阅读方向排列并成组翻页，手机回到单页", async ({ page }) => {
  await page.setViewportSize({ width: 1365, height: 768 });
  await openSettings(page);
  await choose(page, "双页显示", "开启");
  await page.keyboard.press("Escape");
  await expect(page.locator(".reader-single img")).toHaveCount(2);
  const images = page.locator(".reader-single img");
  expect(await images.evaluateAll(nodes => nodes.map(node => node.getAttribute("data-page-index")))).toEqual(["39", "40"]);
  expect((await images.nth(0).boundingBox())!.x).toBeGreaterThan((await images.nth(1).boundingBox())!.x);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(page.locator(".reader-counter")).toHaveText(/^42\s*\//);
  await openSettings(page);
  await choose(page, "阅读方向", "左 → 右");
  await page.getByRole("button", { name: "放大", exact: true }).click();
  await page.keyboard.press("Escape");
  expect((await images.nth(0).boundingBox())!.x).toBeLessThan((await images.nth(1).boundingBox())!.x);
  const first = (await images.nth(0).boundingBox())!, second = (await images.nth(1).boundingBox())!;
  expect(second.x).toBeGreaterThan(first.x + first.width);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".reader-single img")).toHaveCount(1);
  await expect(images).toHaveAttribute("data-page-index", "42");
  await openSettings(page);
  await expect(page.getByRole("group", { name: "双页显示", exact: true }).getByRole("button", { name: "开启", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "恢复默认", exact: true }).click();
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), PREFS_KEY)).toEqual(DEFAULT_PREFS);
});

test("滚轮、触摸和拖动滚动条下滚立即隐藏控件，弹窗内滚动不隐藏", async ({ page }) => {
  await openSettings(page);
  await choose(page, "阅读模式", "连续");
  await choose(page, "页面适配", "适宽");
  await page.keyboard.press("Escape");
  await reveal(page);
  await page.locator(".reader-viewport").hover({ position: { x: 80, y: 300 } });
  await page.mouse.wheel(0, 180);
  await expect(page.locator(".reader-toolbar")).toHaveCount(0, { timeout: 1000 });
  await reveal(page);
  await page.locator(".reader-viewport").evaluate(node => {
    const touch = (y: number) => new Touch({ identifier: 1, target: node, clientX: 100, clientY: y });
    node.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [touch(500)] }));
    node.dispatchEvent(new TouchEvent("touchmove", { bubbles: true, touches: [touch(499)] }));
    node.dispatchEvent(new TouchEvent("touchend", { bubbles: true, touches: [] }));
  });
  await expect(page.locator(".reader-toolbar")).toHaveCount(0, { timeout: 1000 });
  await reveal(page);
  const viewport = page.locator(".reader-viewport");
  await viewport.dispatchEvent("pointerdown", { pointerId: 1, pointerType: "mouse", isPrimary: true });
  await viewport.evaluate(node => { node.scrollTop += 150; });
  await expect(page.locator(".reader-toolbar")).toHaveCount(0, { timeout: 1000 });
  await reveal(page);
  await page.getByRole("button", { name: "作品信息", exact: true }).click();
  await page.locator(".reader-info-meta").dispatchEvent("wheel", { deltaY: 180 });
  await expect(page.getByRole("dialog", { name: "作品信息", exact: true })).toBeVisible();
  await expect(page.locator(".reader-toolbar")).toBeVisible();
});

async function reveal(page: Page) {
  if (await page.locator(".reader-toolbar").count()) return;
  const webtoon = page.locator(".reader-webtoon");
  if (await webtoon.count()) await webtoon.click({ position: { x: 10, y: 300 } });
  else await page.locator(".reader-zone-center").click({ position: { x: 10, y: 300 } });
  await expect(page.locator(".reader-toolbar")).toBeVisible();
}

async function openSettings(page: Page) {
  await reveal(page);
  await page.getByRole("button", { name: "阅读设置", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "阅读设置", exact: true })).toBeVisible();
}

async function choose(page: Page, group: string, label: string) {
  const choice = page.getByRole("dialog", { name: "阅读设置", exact: true }).getByRole("group", { name: group, exact: true }).getByRole("button", { name: label, exact: true });
  await choice.click();
  await expect(choice).toHaveAttribute("aria-pressed", "true");
}

for (const width of [1365, 390]) test(`${width}px 连续缩放保持阅读位置并支持横向滚动`, async ({ page }) => {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 768 });
  await openSettings(page);
  await choose(page, "阅读模式", "连续");
  const image = page.locator('.reader-webtoon img[data-page-index="40"]');
  await image.evaluate((node: HTMLImageElement) => node.decode());
  const reset = page.getByRole("button", { name: "重置缩放" });
  const increase = page.getByRole("button", { name: "放大", exact: true });
  const decrease = page.getByRole("button", { name: "缩小", exact: true });
  const measure = () => image.evaluate(node => {
    const rect = node.getBoundingClientRect();
    const view = node.closest(".reader-viewport")!;
    return { width: rect.width, height: rect.height, x: (view.clientWidth / 2 - rect.x) / rect.width,
      y: (view.clientHeight / 2 - rect.y) / rect.height, left: view.scrollLeft };
  });
  for (const fit of ["适高", "原图", "适宽"]) {
    await choose(page, "页面适配", fit);
    const initial = await measure();
    await increase.click();
    await expect(reset).toHaveText("125%");
    const larger = await measure();
    expect(larger.width / initial.width).toBeCloseTo(1.25, 2);
    expect(larger.height / initial.height).toBeCloseTo(1.25, 2);
    expect(larger.y).toBeCloseTo(initial.y, 2);
    expect(larger.x).toBeCloseTo(initial.x, 2);
    if (fit === "适宽") expect(larger.left).toBeGreaterThan(0);
    await increase.click();
    await reset.click();
    expect((await measure()).y).toBeCloseTo(initial.y, 2);
    await decrease.click();
    await decrease.click();
    await expect(decrease).toBeDisabled();
    await expect(reset).toHaveText("50%");
    expect((await measure()).width / initial.width).toBeCloseTo(.5, 2);
    await reset.click();
    await expect(page.locator(".reader-counter")).toHaveText(/^40\s*\//);
  }
});

test("连续阅读快捷键限制缩放上限，重置后滚动可更新页码", async ({ page, request }) => {
  await openSettings(page);
  await choose(page, "阅读模式", "连续");
  await choose(page, "页面适配", "适宽");
  await page.keyboard.press("Escape");
  await expect(page.locator(".reader-panel")).toHaveCount(0);
  const target = page.locator('.reader-webtoon img[data-page-index="40"]');
  await target.evaluate((node: HTMLImageElement) => node.decode());
  const base = (await target.boundingBox())!.width;
  for (let i = 0; i < 13; i++) await page.keyboard.press("=");
  await expect.poll(async () => (await target.boundingBox())!.width / base).toBeCloseTo(4);
  await page.keyboard.press("-");
  await expect.poll(async () => (await target.boundingBox())!.width / base).toBeCloseTo(3.75);
  await page.keyboard.press("0");
  await expect.poll(async () => (await target.boundingBox())!.width).toBeCloseTo(base);
  await expect(page.locator(".reader-counter")).toHaveText(/^40\s*\//);
  const next = page.locator('.reader-webtoon img[data-page-index="41"]');
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, (await next.boundingBox())!.y);
  await expect.poll(async () => (await (await request.get(`/api/works/${workId}/reader-state`)).json()).page_index).toBe(41);
});
