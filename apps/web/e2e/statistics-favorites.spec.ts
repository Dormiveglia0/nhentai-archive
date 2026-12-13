import { expect, test } from "@playwright/test";

test("收藏可从作品卡、详情弹窗和阅读器统一操作并快速筛选", async ({ page, request }) => {
  await page.addInitScript(() => {
    Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: undefined });
  });
  const payload = await (await request.get("/api/library/search?page=1&per_page=1")).json();
  const work = payload.result[0] as { id: number; favorite: boolean };
  let sessionStarts = 0;
  page.on("request", (outgoing) => {
    if (outgoing.method() === "POST" && new URL(outgoing.url()).pathname === `/api/works/${work.id}/reading-sessions`) {
      sessionStarts += 1;
    }
  });
  await request.patch(`/api/works/${work.id}/favorite`, { data: { favorite: false } });

  await page.goto("/#library");
  const card = page.locator(".folio-library-card").filter({ has: page.locator(`a[href='#reader/${work.id}']`) }).first();
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.getByRole("button", { name: /^收藏/ }).click();
  await expect(card.locator(".folio-library-favorite")).toHaveAttribute("aria-pressed", "true");
  await card.screenshot({ path: "/tmp/nh-archive-favorite-card-desktop.png" });

  const favoriteFilter = page.getByRole("group", { name: "按阅读状态和收藏筛选" }).getByRole("button", { name: /^收藏/ });
  const filtered = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === "/api/library/search" && url.searchParams.get("favorite_only") === "true";
  });
  await favoriteFilter.click();
  await filtered;
  await expect(favoriteFilter).toHaveAttribute("aria-pressed", "true");
  await expect(card).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "/tmp/nh-archive-favorites-mobile.png" });
  await page.setViewportSize({ width: 1280, height: 720 });
  await favoriteFilter.click();

  await card.locator(".folio-library-card-title").click();
  const inspector = page.locator(".folio-work-dialog");
  await expect(inspector).toBeVisible();
  await inspector.getByRole("button", { name: "已收藏" }).click();
  await expect(inspector.getByRole("button", { name: "收藏", exact: true })).toBeVisible();
  const favoriteBox = await inspector.getByRole("button", { name: "收藏", exact: true }).boundingBox();
  const deleteBox = await inspector.getByRole("button", { name: "删除", exact: true }).boundingBox();
  expect(favoriteBox).not.toBeNull();
  expect(deleteBox).not.toBeNull();
  expect(favoriteBox!.y + favoriteBox!.height <= deleteBox!.y || favoriteBox!.x + favoriteBox!.width <= deleteBox!.x).toBe(true);
  await inspector.locator(".folio-work-detail-actions").screenshot({ path: "/tmp/nh-archive-inspector-actions.png" });

  await inspector.locator(`a[href='#reader/${work.id}']`).click();
  await expect(page.locator(".reader-shell")).toBeVisible();
  await expect(page.locator(".reader-counter")).toHaveText(/\d+\s*\/\s*\d+/);
  await page.screenshot({ path: "/tmp/nh-archive-reader-from-library.png" });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("i");
  const info = page.locator(".reader-info-panel");
  await expect(info).toBeVisible();
  await info.getByRole("button", { name: "收藏作品" }).click();
  await expect(info.getByRole("button", { name: "已收藏" })).toBeVisible();
  await page.waitForTimeout(1_100);
  await page.goto("/#library");
  await expect.poll(() => sessionStarts).toBe(1);
  await expect.poll(async () => {
    const statistics = await (await request.get("/api/library/statistics?days=30")).json();
    return statistics.top_by_time.find((row: { id: number }) => row.id === work.id)?.reading_seconds ?? 0;
  }).toBeGreaterThan(0);
  await request.patch(`/api/works/${work.id}/favorite`, { data: { favorite: work.favorite } });
});

test("阅读图谱支持周期、节奏、馆藏分布和本地钻取并适配移动端", async ({ page, request, context }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  const payload = await (await request.get("/api/library/search?page=1&per_page=2")).json();
  const works = payload.result as Array<{ id: number }>;
  expect(works.length).toBeGreaterThan(0);
  const work = works[0];
  await request.patch(`/api/works/${work.id}/favorite`, { data: { favorite: true } });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/#settings");
  await page.getByRole("button", { name: /统计/ }).click();
  const report = page.locator(".folio-reading-atlas");
  await expect(report).toBeVisible();
  await expect(report.getByRole("heading", { name: "阅读图谱" })).toBeVisible();
  await expect(report.getByText("作品深读榜")).toBeVisible();
  await expect(report.getByText("最近足迹")).toBeVisible();
  await expect(report.locator(".folio-reading-work-ranking a").first()).toHaveAttribute("href", /^#reader\/(?:remote\/)?\d+$/);
  await expect(report.locator(".folio-reading-calendar-grid i")).toHaveCount(30);
  const durationSamples = await report.locator(".folio-reading-pulse-total > strong").evaluate(async (node) => {
    const samples: string[] = [];
    for (let index = 0; index < 20; index += 1) {
      samples.push(node.textContent ?? "");
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    return samples;
  });
  expect(durationSamples.some((value) => /\d+\.\d{2,}/.test(value))).toBeFalsy();
  const pulseStyle = await report.locator(".folio-reading-pulse").evaluate((node) => {
    const style = getComputedStyle(node);
    return { background: style.backgroundColor, borderLeft: style.borderLeftWidth, shadow: style.boxShadow };
  });
  expect(pulseStyle).toEqual({ background: "rgba(0, 0, 0, 0)", borderLeft: "0px", shadow: "none" });
  await expect(report.locator(".folio-reading-pulse-total > strong")).toHaveCSS("white-space", "nowrap");
  await report.getByRole("button", { name: "7 天" }).click();
  await expect(report.locator(".folio-reading-calendar-grid i")).toHaveCount(7);
  await report.getByRole("button", { name: "30 天" }).click();
  await expect(report.locator(".folio-reading-calendar-grid i")).toHaveCount(30);
  const chart = report.getByRole("slider", { name: "查看阅读时长" });
  await report.getByRole("button", { name: "星期", exact: true }).click();
  await expect(chart.locator("i")).toHaveCount(7);
  await chart.press("Home");
  await expect(chart).toHaveAttribute("aria-valuetext", /^周一/);
  await chart.press("ArrowRight");
  await expect(chart).toHaveAttribute("aria-valuetext", /^周二/);
  await report.getByRole("button", { name: "时段", exact: true }).click();
  await expect(chart.locator("i")).toHaveCount(24);
  await chart.press("End");
  await expect(chart).toHaveAttribute("aria-valuetext", /^23:00/);
  await report.getByRole("button", { name: "每日", exact: true }).click();
  await expect(chart.locator("i")).toHaveCount(30);
  await expect(page.locator(".report-ratio a").first()).toHaveAttribute("href", "#library?read_status=completed");
  const collection = page.locator(".folio-collection-map");
  await expect(collection.getByText("作者作品分布")).toBeVisible();
  await expect(collection.getByText("作品 Tag 占比")).toBeVisible();
  await expect(page.locator(".folio-settings-language-map article").first()).toBeVisible();
  const authorLink = collection.locator(".folio-reading-distribution").first().locator("a").first();
  await expect(authorLink).toHaveAttribute("href", /^#library(?:\?|$)/);
  const libraryPagePromise = context.waitForEvent("page");
  await authorLink.click({ button: "middle" });
  const libraryPage = await libraryPagePromise;
  await libraryPage.waitForLoadState("domcontentloaded");
  await expect(libraryPage).toHaveURL(/#library(?:\?|$)/);
  await expect(libraryPage.locator(".folio-library-page")).toBeVisible();
  await libraryPage.close();
  await expect(page.locator(".folio-settings-actions")).toHaveCount(0);
  await positionReportBelowStickyNav(report);
  await page.waitForTimeout(900);
  const rankCover = report.locator(".folio-reading-rank-cover .folio-ambient-cover-artwork").first();
  await rankCover.scrollIntoViewIfNeeded();
  await expect.poll(() => rankCover.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBeTruthy();
  await page.screenshot({ path: "/tmp/nh-archive-statistics-desktop.png" });
  await report.locator(".folio-reading-deep-dive").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "/tmp/nh-archive-statistics-desktop-lower.png" });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(report).toBeVisible();
  const rankingBoxes = await report.locator(".folio-reading-deep-dive > section").evaluateAll((items) => items.map((item) => {
    const box = item.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom };
  }));
  expect(rankingBoxes[1].top).toBeGreaterThanOrEqual(rankingBoxes[0].bottom);
  const distributionBoxes = await collection.locator(".folio-reading-distribution").evaluateAll((items) => items.map((item) => {
    const box = item.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom };
  }));
  expect(distributionBoxes[1].top).toBeGreaterThanOrEqual(distributionBoxes[0].bottom);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const countSize = await collection.locator(".folio-reading-distribution li > span").first().evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));
  expect(countSize).toBeGreaterThanOrEqual(11);
  await positionReportBelowStickyNav(report);
  await page.screenshot({ path: "/tmp/nh-archive-statistics-mobile.png" });
  await collection.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "/tmp/nh-archive-statistics-mobile-lower.png" });
  expect(browserErrors).toEqual([]);
  await request.patch(`/api/works/${work.id}/favorite`, { data: { favorite: work.favorite } });
});

async function positionReportBelowStickyNav(report: import("@playwright/test").Locator) {
  await report.evaluate((node) => {
    const scroll = node.closest<HTMLElement>(".folio-scroll");
    const nav = document.querySelector<HTMLElement>(".folio-settings-nav");
    if (!scroll || !nav) return;
    scroll.scrollTop += node.getBoundingClientRect().top - scroll.getBoundingClientRect().top - nav.getBoundingClientRect().height - 12;
  });
}
