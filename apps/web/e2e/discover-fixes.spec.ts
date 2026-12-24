import { expect, test, type Locator } from "@playwright/test";

const LANDSCAPE_WORK_ID = process.env.E2E_LANDSCAPE_WORK_ID ?? "5";

test.describe("界面与封面回归", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("移动端馆藏和发现作品均显示居中的 Tag", async ({ page }) => {
    await page.goto("/#library");
    const libraryTags = page.locator(".folio-library-card-tags:has(a)").first();
    await expect(libraryTags).toBeVisible({ timeout: 15_000 });
    await expectCenteredTag(libraryTags.locator("a").first());

    await page.goto("/#discover");
    const discoverTags = page.locator(".folio-discover-card-tags:has(a)").first();
    await expect(discoverTags).toBeVisible({ timeout: 15_000 });
    await expectCenteredTag(discoverTags.locator("a").first());
    await expect(discoverTags.locator("a").first()).toHaveAttribute("draggable", "false");
    expect(await discoverTags.locator("a").first().evaluate((tag) => !tag.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true })))).toBeTruthy();
    await expect(discoverTags.locator('[aria-label^="另有"]')).toHaveCount(0);
    await discoverTags.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "/tmp/nh-archive-discover-mobile.png" });
  });

  test("作品、Tag 与主导航均可用鼠标中键原生打开新页面", async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto("/#discover");
    await expect(page.locator(".folio-topnav a[href]")).toHaveCount(8);
    await expect.poll(() => new URL(page.url()).hash).toContain("page=1");

    const currentUrl = page.url();
    const workLink = page.locator(".folio-discover-cover[href^='#gallery/']").first();
    await expect(workLink).toBeVisible({ timeout: 15_000 });
    const workPagePromise = context.waitForEvent("page");
    await workLink.click({ button: "middle" });
    const workPage = await workPagePromise;
    await workPage.waitForURL(/#gallery\/\d+/);
    expect(page.url()).toBe(currentUrl);
    await workPage.close();

    await page.getByRole("button", { name: "语言：全部语言" }).click();
    await page.getByRole("group", { name: "语言选项" }).getByRole("button", { name: "中文" }).click();
    await page.getByRole("button", { name: "排序：最新发布" }).click();
    await page.getByRole("group", { name: "排序选项" }).getByRole("button", { name: "总热度" }).click();
    const filteredUrl = page.url();

    const tagLink = page.locator(".folio-discover-card-tags a[href^='#discover?']").first();
    await expect(tagLink).toBeVisible();
    const tagPagePromise = context.waitForEvent("page");
    await tagLink.click({ button: "middle" });
    const tagPage = await tagPagePromise;
    await tagPage.waitForURL(/#discover\?/);
    await expect(tagPage.getByRole("button", { name: "语言：全部语言" })).toBeVisible();
    await expect(tagPage.getByRole("button", { name: "排序：最新发布" })).toBeVisible();
    expect(page.url()).toBe(filteredUrl);
    await tagPage.close();
  });

  test("Tag 横向拖动不导航，短按仍会以默认条件立即检索", async ({ page }) => {
    await page.goto("/#discover");
    await page.getByRole("button", { name: "语言：全部语言" }).click();
    await page.getByRole("group", { name: "语言选项" }).getByRole("button", { name: "中文" }).click();
    await page.getByRole("button", { name: "排序：最新发布" }).click();
    const sorted = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === "/api/discover/feed" && url.searchParams.get("sort") === "popular";
    });
    await page.getByRole("group", { name: "排序选项" }).getByRole("button", { name: "总热度" }).click();
    await sorted;
    const tag = page.locator(".folio-discover-card-tags a").first();
    await expect(tag).toBeVisible({ timeout: 15_000 });
    const box = await tag.boundingBox();
    expect(box).not.toBeNull();
    const beforeDrag = page.url();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width / 2 - 36, box!.y + box!.height / 2, { steps: 4 });
    await page.mouse.up();
    expect(page.url()).toBe(beforeDrag);

    await tag.click();
    await expect(page.getByRole("button", { name: "语言：全部语言" })).toBeVisible();
    await expect(page.getByRole("button", { name: "排序：最新发布" })).toBeVisible();
    await expect(page.locator(".folio-discover-tag-chips > span")).toHaveCount(1);
  });

  test("发现卡片完整渲染超过六个内容 Tag", async ({ page }) => {
    const tags = Array.from({ length: 10 }, (_, index) => ({
      id: index + 1,
      type: index === 9 ? "character" : "tag",
      name: `content-tag-${index + 1}`,
      slug: `content-tag-${index + 1}`,
      display: `标签 ${index + 1}`,
    }));
    await page.route("**/api/discover/feed?**", (route) => route.fulfill({
      json: {
        result: [{
          remote: "nhentai",
          gallery_id: 987654,
          title: "Tag coverage",
          thumbnail: {},
          page_count: 12,
          favorites: 0,
          tag_ids: tags.map((tag) => tag.id),
          tags,
          blacklisted: false,
          imported: false,
          work_id: null,
        }],
        total: 1,
        num_pages: 1,
        per_page: 8,
      },
    }));
    await page.goto("/#discover");
    await expect(page.locator(".folio-discover-card-tags a")).toHaveCount(10);
  });

  test("发现作品可直接进入远端阅读器并计入阅读时长", async ({ page, request }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto("/#discover");
    const card = page.locator(".folio-discover-card").first();
    const read = card.getByRole("link", { name: /^直接阅读/ });
    await expect(read).toBeVisible({ timeout: 15_000 });
    await expect(read).toHaveAttribute("href", /^#reader\/remote\/\d+$/);
    const galleryId = Number((await read.getAttribute("href"))!.split("/").at(-1));
    const started = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === `/api/discover/galleries/${galleryId}/reading-sessions`);
    await read.click();
    await expect(page.locator(".reader-shell")).toBeVisible({ timeout: 15_000 });
    await started;
    await page.waitForTimeout(1_100);
    await page.goBack();
    await expect(page.locator(".folio-discover-page")).toBeVisible();
    await expect.poll(async () => {
      const statistics = await (await request.get("/api/library/statistics?days=30")).json();
      return statistics.recent_sessions.find((row: { source: string; remote_gallery_id: number }) => row.source === "remote" && row.remote_gallery_id === galleryId)?.duration_seconds ?? 0;
    }).toBeGreaterThan(0);
  });

  test("阅读器返回保留原页面与滚动位置，不再触发顶部恢复动画", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/#discover");
    await expect(page.locator(".folio-discover-card").first()).toBeVisible({ timeout: 15_000 });
    const targetScroll = await page.locator(".folio-scroll").evaluate((scroll) => {
      scroll.scrollTop = Math.min(720, scroll.scrollHeight - scroll.clientHeight);
      return scroll.scrollTop;
    });
    expect(targetScroll).toBeGreaterThan(100);
    await page.evaluate(() => {
      const scroll = document.querySelector<HTMLElement>(".folio-scroll")!;
      (window as typeof window & { __returnScrollSamples?: number[] }).__returnScrollSamples = [scroll.scrollTop];
      scroll.addEventListener("scroll", () => {
        (window as typeof window & { __returnScrollSamples?: number[] }).__returnScrollSamples!.push(scroll.scrollTop);
      });
    });
    await page.locator(".folio-discover-card-action.is-read").first().evaluate((link: HTMLElement) => link.click());
    await expect(page.locator(".reader-shell")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".app-route-archive")).toHaveCount(1);
    await page.goBack();
    await expect(page.locator(".reader-shell")).toHaveCount(0);
    await expect.poll(() => page.locator(".folio-scroll").evaluate((scroll) => scroll.scrollTop)).toBe(targetScroll);
    const samples = await page.evaluate(() => (window as typeof window & { __returnScrollSamples?: number[] }).__returnScrollSamples ?? []);
    expect(Math.min(...samples)).toBeGreaterThan(targetScroll - 2);
  });

  test("详情页浏览器返回在入场前恢复发现页位置", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/#discover");
    await expect(page.locator(".folio-discover-cover").first()).toBeVisible({ timeout: 15_000 });
    const targetScroll = await page.locator(".folio-scroll").evaluate((scroll) => {
      scroll.scrollTop = Math.min(640, scroll.scrollHeight - scroll.clientHeight);
      return scroll.scrollTop;
    });
    expect(targetScroll).toBeGreaterThan(100);
    await page.locator(".folio-discover-cover").first().evaluate((link: HTMLElement) => link.click());
    await expect(page.locator(".folio-gallery-page")).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => page.locator(".folio-scroll").evaluate((scroll) => scroll.scrollTop)).toBe(0);
    await page.goBack();
    await expect(page.locator(".folio-discover-page")).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => page.locator(".folio-scroll").evaluate((scroll) => scroll.scrollTop)).toBe(targetScroll);
  });

  test("馆藏标签在组合搜索栏内展示并按内容与元信息分组", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto("/#library");
    const query = page.locator(".folio-library-query");
    await query.getByRole("button", { name: "添加标签" }).click();
    const panel = page.locator(".folio-library-tag-panel");
    const firstTag = panel.locator(".folio-library-tag-options > a").first();
    await expect(firstTag).toBeVisible({ timeout: 15_000 });
    await firstTag.click();
    await expect(query.locator(".folio-library-tag-chips > span")).toHaveCount(1);
    await expect(page.locator(".folio-library-active-tags")).toHaveCount(0);

    await panel.getByRole("button", { name: "作者与作品信息" }).click();
    const firstMeta = panel.locator(".folio-library-tag-options > a").first();
    await expect(firstMeta).toBeVisible();
    await expect(firstMeta.locator("em")).toContainText(/作者|社团|原作|角色|分类/);

    const [panelBox, searchBox, scopeBox, optionsBox] = await Promise.all([
      panel.boundingBox(),
      panel.locator(":scope > label").boundingBox(),
      panel.locator(".folio-library-tag-scope").boundingBox(),
      panel.locator(".folio-library-tag-options").boundingBox(),
    ]);
    expect(panelBox?.width).toBeLessThanOrEqual(460);
    expect(searchBox?.width).toBe(scopeBox?.width);
    expect(scopeBox?.width).toBe(optionsBox?.width);

    await page.setViewportSize({ width: 390, height: 844 });
    const [mobilePanelBox, mobileFilterBox] = await Promise.all([panel.boundingBox(), query.boundingBox()]);
    expect(mobilePanelBox?.width).toBeLessThanOrEqual(mobileFilterBox?.width ?? 0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test("Tag 检索可明确排除条件并发送负向远端查询", async ({ page }) => {
    let excludedQuery = "";
    await page.route("**/api/discover/feed?**", async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get("tag_names")?.startsWith("-")) excludedQuery = url.searchParams.get("tag_names") ?? "";
      await route.continue();
    });
    await page.goto("/#discover");
    await page.getByRole("button", { name: "添加标签" }).click();
    await page.getByRole("button", { name: "− 排除所选" }).click();
    const option = page.locator(".folio-discover-tag-options > a").first();
    await expect(option).toBeVisible({ timeout: 15_000 });
    const label = (await option.locator("strong").textContent())?.trim() ?? "";
    await option.click();

    await expect.poll(() => excludedQuery).toMatch(/^-/);
    await expect(page.locator(".folio-discover-tag-chips .is-excluded")).toContainText(label);
    await expect(page.locator(".folio-discover-message")).toContainText("排除");
  });

  test("横向发现封面保留完整画面并用同图氛围层填满固定卡框", async ({ page, request }) => {
    const settings = await (await request.get("/api/settings")).json();
    const work = await (await request.get(`/api/works/${LANDSCAPE_WORK_ID}`)).json();
    expect(work?.remote_gallery_id).toBeTruthy();
    const galleryResponse = await request.get(`/api/discover/galleries/${work.remote_gallery_id}`);
    expect(galleryResponse.ok()).toBeTruthy();
    const detail = await galleryResponse.json();

    await page.route("**/api/discover/feed?**", (route) => route.fulfill({
      json: {
        result: [{
          remote: "nhentai",
          gallery_id: detail.gallery_id,
          media_id: detail.media_id,
          title: detail.title.english,
          title_japanese: detail.title.japanese,
          pretty_title: detail.title.pretty,
          thumbnail: { url: `/api/works/${work.id}/cover`, width: 1280, height: 960 },
          page_count: detail.page_count,
          favorites: detail.favorites,
          tag_ids: detail.tags.map((tag: { id: number }) => tag.id),
          tags: detail.tags,
          blacklisted: false,
          imported: true,
          work_id: work.id,
        }],
        total: 1,
        num_pages: 1,
        per_page: 8,
      },
    }));
    await page.goto("/#discover");

    const cover = page.locator(".folio-discover-cover.is-landscape");
    const artwork = cover.locator(".folio-ambient-cover-artwork");
    await expect(artwork).toBeVisible({ timeout: 15_000 });
    await cover.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => {
      const image = document.querySelector<HTMLImageElement>(".folio-discover-cover.is-landscape .folio-ambient-cover-artwork");
      return Boolean(image?.complete && image.naturalWidth > 0);
    });
    const metrics = await cover.evaluate((node) => {
      const frame = node.getBoundingClientRect();
      const foreground = node.querySelector<HTMLImageElement>(".folio-ambient-cover-artwork")!;
      const foregroundBox = foreground.getBoundingClientRect();
      const backdrop = node.querySelector<HTMLImageElement>(".folio-ambient-cover-backdrop")!;
      const backdropStyle = getComputedStyle(backdrop);
      return {
        frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
        foreground: { left: foregroundBox.left, top: foregroundBox.top, right: foregroundBox.right, bottom: foregroundBox.bottom, ratio: foregroundBox.width / foregroundBox.height },
        naturalRatio: foreground.naturalWidth / foreground.naturalHeight,
        sameSource: foreground.currentSrc === backdrop.currentSrc,
        backdropFilter: backdropStyle.filter,
        backdropOpacity: Number(backdropStyle.opacity),
      };
    });
    expect(Math.abs(metrics.foreground.ratio - metrics.naturalRatio)).toBeLessThanOrEqual(0.01);
    expect(metrics.foreground.left).toBeGreaterThan(metrics.frame.left);
    expect(metrics.foreground.right).toBeLessThan(metrics.frame.right);
    expect(metrics.foreground.top).toBeGreaterThan(metrics.frame.top);
    expect(metrics.foreground.bottom).toBeLessThan(metrics.frame.bottom);
    expect(metrics.sameSource).toBeTruthy();
    expect(metrics.backdropFilter).toContain(settings.privacy.blur_covers_default ? "blur(24px)" : "blur(7px)");
    expect(metrics.backdropOpacity).toBeGreaterThanOrEqual(settings.privacy.blur_covers_default ? 0.71 : 0.89);
    await cover.screenshot({ path: "/tmp/nh-archive-landscape-discover-card.png" });

    await page.setViewportSize({ width: 1440, height: 900 });
    await cover.scrollIntoViewIfNeeded();
    await cover.screenshot({ path: "/tmp/nh-archive-landscape-discover-card-desktop.png" });
  });

  test("移动端热门作品保留名称与原生横向滚动，库卡只展示内容 Tag", async ({ page }) => {
    await page.goto("/#discover");
    await expect(page.locator(".folio-discover-random")).toHaveCSS("border-left-width", "1px");
    const popular = page.locator(".folio-discover-popular-card");
    await expect(popular).toHaveCount(5, { timeout: 15_000 });
    await page.waitForTimeout(1_200);

    const geometry = await page.locator(".folio-discover-popular-track").evaluate((track) => ({
      clientWidth: track.clientWidth,
      scrollWidth: track.scrollWidth,
      scrollLeft: track.scrollLeft,
      cards: Array.from(track.querySelectorAll<HTMLElement>(".folio-discover-popular-card")).map((card) => {
        const box = card.getBoundingClientRect();
        const center = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
        return { left: box.left, right: box.right, width: box.width, centerVisible: Boolean(center && card.contains(center)) };
      }),
      viewportWidth: window.innerWidth,
    }));
    expect(geometry.scrollWidth).toBeGreaterThan(geometry.clientWidth);
    expect(geometry.scrollLeft).toBeLessThanOrEqual(1);
    expect(geometry.cards[0].centerVisible).toBe(true);
    expect(Math.min(...geometry.cards.map((card) => card.width))).toBeGreaterThanOrEqual(140);
    await expect(popular.first().locator(".folio-discover-popular-copy")).toBeVisible();
    await expect(popular.first().locator("strong")).not.toHaveText("");
    await page.locator(".folio-discover-popular-track").evaluate(node => { node.scrollLeft = node.scrollWidth; });
    await expect(popular.last()).toBeInViewport();
    const media = page.locator(".folio-discover-popular-media");
    await expect(media).toHaveCount(5);
    await expectMobilePopularMedia(media);
    await page.locator(".folio-discover-popular").screenshot({ path: "/tmp/nh-archive-popular-mobile.png" });
    await popular.last().locator("a.folio-discover-popular-open").press("Enter");
    await expect(page).toHaveURL(/#gallery\/\d+/);

    await page.goto("/#library");
    const libraryTags = page.locator(".folio-library-card-tags:has(a)").first();
    await expect(libraryTags).toBeVisible({ timeout: 15_000 });
    await expect(libraryTags).toHaveCSS("display", "flex");
    await expect(libraryTags.locator('[aria-label^="另有"]')).toHaveCount(0);
    expect(await libraryTags.locator("a").evaluateAll((tags) => tags.every((tag) => tag.dataset.tagType === "tag"))).toBeTruthy();
    await expect(page.locator(".folio-library-card-meta em").filter({ hasText: /translat/i })).toHaveCount(0);
    await page.locator(".folio-library-card:has(.folio-library-card-tags a)").first().screenshot({ path: "/tmp/nh-archive-library-card-mobile.png" });
  });

  test("桌面热门榜单按限幅比例组成等高扇形封面墙且左右无裁切", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/#discover");
    const popular = page.locator(".folio-discover-popular-card");
    await expect(popular).toHaveCount(5, { timeout: 15_000 });
    const media = page.locator(".folio-discover-popular-media");
    await expect.poll(() => media.evaluateAll((nodes) => nodes.every((node) => {
      const image = node.querySelector<HTMLImageElement>(".folio-ambient-cover-artwork");
      return Boolean(image && image.complete && image.naturalWidth > 0);
    }))).toBe(true);
    await page.waitForTimeout(1_200);
    await expect(page.locator(".folio-discover-popular")).toHaveCSS("overflow", "visible");
    const sectionBox = (await page.locator(".folio-discover-popular").boundingBox())!;
    const mediaMetrics = await media.evaluateAll((items) => items.map((item) => {
      const box = item.getBoundingClientRect();
      return { width: item.clientWidth, height: item.clientHeight, left: box.left, right: box.right };
    }));
    const cardBoxes = await popular.evaluateAll((items) => items.map((item) => {
      const box = item.getBoundingClientRect();
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
    }));
    expect(mediaMetrics.every((box) => box.width > 120 && box.height > 100)).toBeTruthy();
    expect(Math.max(...mediaMetrics.map((box) => box.height)) - Math.min(...mediaMetrics.map((box) => box.height))).toBeLessThanOrEqual(2);
    expect(cardBoxes[0].left).toBeGreaterThanOrEqual(sectionBox.x - 1);
    expect(cardBoxes.at(-1)!.right).toBeLessThanOrEqual(sectionBox.x + sectionBox.width + 1);
    await expectClampedPopularRatios(media);
    await expect(popular.first()).not.toHaveCSS("animation-name", "none");
    await page.locator(".folio-discover-popular").screenshot({ path: "/tmp/nh-archive-popular-desktop.png" });
  });

  test("移动端按两列四行请求八项并严格等宽等高顺序排列", async ({ page }) => {
    const feed = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/api/discover/feed" && url.searchParams.get("per_page") === "8";
    });
    await page.goto("/#discover");
    await feed;
    const cards = page.locator(".folio-discover-card-cell");
    await expect(cards.first()).toBeVisible({ timeout: 15_000 });
    const geometry = await page.locator(".folio-discover-grid").evaluate((grid) => {
      const items = Array.from(grid.querySelectorAll<HTMLElement>(".folio-discover-card-cell"));
      const boxes = items.map((item) => {
        const box = item.getBoundingClientRect();
        const card = item.querySelector<HTMLElement>(".folio-discover-card")!.getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height, cardHeight: card.height };
      });
      return {
        count: items.length,
        columns: getComputedStyle(grid).gridTemplateColumns.split(/\s+/).filter(Boolean).length,
        gridWidth: grid.getBoundingClientRect().width,
        boxes,
      };
    });
    expect(geometry.count).toBe(8);
    expect(geometry.columns).toBe(2);
    expect(geometry.count % 2).toBe(0);
    expect(Math.max(...geometry.boxes.map((box) => box.width)) - Math.min(...geometry.boxes.map((box) => box.width))).toBeLessThanOrEqual(1);
    expect(Math.max(...geometry.boxes.map((box) => box.height)) - Math.min(...geometry.boxes.map((box) => box.height))).toBeLessThanOrEqual(1);
    expect(geometry.boxes.every((box) => Math.abs(box.height - box.cardHeight) <= 1)).toBeTruthy();
    expect(Math.abs(geometry.boxes[0].y - geometry.boxes[1].y)).toBeLessThanOrEqual(1);
    expect(geometry.boxes[0].x).toBeLessThan(geometry.boxes[1].x);
    expect(geometry.boxes[2].y).toBeGreaterThan(geometry.boxes[0].y);
    expect(geometry.boxes.at(-1)!.width).toBeLessThan(geometry.gridWidth * 0.55);
    await page.locator(".folio-discover-grid").screenshot({ path: "/tmp/nh-archive-discover-grid-mobile.png" });
  });

  test("馆藏末页每一行都铺满结果区", async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 900 });
    await page.goto("/#library");
    await expect(page.locator(".folio-library-card-cell").first()).toBeVisible({ timeout: 15_000 });
    const lastPage = page.getByRole("button", { name: "最后一页" });
    if (await lastPage.count()) await lastPage.click();
    await expect(page.locator(".folio-library-results")).toHaveAttribute("aria-busy", "false");

    await expect.poll(() => page.locator(".folio-library-grid").evaluate((grid) => {
      const gridBox = grid.getBoundingClientRect();
      const rows = new Map<number, DOMRect[]>();
      for (const item of grid.children) {
        const box = item.getBoundingClientRect();
        const row = rows.get(Math.round(box.top)) ?? [];
        row.push(box);
        rows.set(Math.round(box.top), row);
      }
      return [...rows.values()].every((row) =>
        Math.abs(Math.min(...row.map((box) => box.left)) - gridBox.left) <= 1
        && Math.abs(Math.max(...row.map((box) => box.right)) - gridBox.right) <= 1,
      );
    })).toBeTruthy();
  });

  test("馆藏文字搜索可一键清除并立即恢复结果", async ({ page }) => {
    await page.goto("/#library");
    const input = page.getByRole("searchbox", { name: "搜索作品" });
    await input.fill("no-result-probe");
    await input.press("Enter");
    await expect(page.getByText("没有符合条件的作品")).toBeVisible();

    const restored = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/api/library/search" && url.searchParams.get("q") === "";
    });
    await page.getByRole("button", { name: "清除文字搜索" }).click();
    await restored;
    await expect(page.locator(".folio-library-card-cell").first()).toBeVisible();
  });

  test("所有主页面移除重复页头，首屏布局不空缺且切页不缩放", async ({ page }) => {
    test.setTimeout(60_000);
    const routes = ["library", "discover", "governance", "dictionary", "tasks", "files", "settings"];
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      for (const route of routes) {
        await page.goto("/#" + route);
        await expect(page.locator(".folio-page-" + route)).toBeVisible();
        await page.waitForFunction(() => !document.documentElement.dataset.folioSlide);
        await expect(page.locator(".folio-page-body")).toBeVisible();
        await expect(page.locator(".folio-page-head, .folio-page-copy, .folio-scene")).toHaveCount(0);
        await expect(page.locator(".folio-topbar")).toHaveCSS("opacity", "1");
        await expect(page.locator(".folio-page")).toHaveCSS("opacity", "1");
        const top = (await page.locator(".folio-page-body").boundingBox())!.y;
        expect(top).toBeLessThan(160); expect(top).toBeGreaterThanOrEqual((await page.locator(".folio-topbar").boundingBox())!.height - 1);
        expect(await page.locator(".folio-scroll").evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThan(2);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/#workbench");
    await page.locator(".folio-topnav a").filter({ hasText: "设置" }).click();
    const scales = await page.evaluate(async () => {
      const values: number[] = [];
      for (let index = 0; index < 24; index += 1) {
        document.querySelectorAll<HTMLElement>(".folio-page").forEach((node) => {
          const matrix = new DOMMatrixReadOnly(getComputedStyle(node).transform);
          values.push(matrix.a, matrix.d);
        });
        await new Promise(requestAnimationFrame);
      }
      return values;
    });
    expect(scales.every((value) => Math.abs(value - 1) <= 0.0001)).toBeTruthy();
  });

  test("登出使用完整顶栏单元且文案保持简洁", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/#settings");
    const logout = page.getByRole("button", { name: "登出并锁定本地作品" });
    await expect(logout).toContainText("登出");
    const geometry = await logout.evaluate((button) => {
      const box = button.getBoundingClientRect();
      const topbar = button.closest(".folio-topbar")!.getBoundingClientRect();
      return { height: box.height, topbarHeight: topbar.height, width: box.width, right: box.right, topbarRight: topbar.right };
    });
    expect(Math.abs(geometry.height - geometry.topbarHeight)).toBeLessThanOrEqual(1);
    expect(geometry.width).toBeGreaterThanOrEqual(110);
    expect(Math.abs(geometry.right - geometry.topbarRight)).toBeLessThanOrEqual(1);

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileGeometry = await logout.evaluate((button) => {
      const box = button.getBoundingClientRect();
      const topbar = button.closest(".folio-topbar")!.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, topbarTop: topbar.top, topbarBottom: topbar.bottom };
    });
    expect(Math.abs(mobileGeometry.top - mobileGeometry.topbarTop)).toBeLessThanOrEqual(1);
    expect(mobileGeometry.bottom).toBeLessThanOrEqual(mobileGeometry.topbarBottom - 0.5);
  });

  test("阅读偏好移除无效隐私模式，两个作品入口均可安全预览删除", async ({ page, request }) => {
    await page.goto("/#settings");
    await page.getByRole("button", { name: "访问与阅读" }).click();
    await expect(page.getByText("隐私模式默认开启")).toHaveCount(0);
    await expect(page.getByText("封面模糊默认开启")).toBeVisible();
    await expect(page.getByText("默认阅读模式")).toBeVisible();

    await page.goto("/#library");
    await page.locator(".folio-library-cover").first().click();
    const inspector = page.locator(".folio-work-dialog");
    await expect(inspector).toBeVisible();
    await inspector.getByRole("button", { name: "删除", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "确认删除本地作品" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "取消" }).click();
    await expect(dialog).not.toBeVisible();

    const libraryResponse = await request.get("/api/library/search?page=1&per_page=24");
    expect(libraryResponse.ok()).toBeTruthy();
    const work = (await libraryResponse.json()).result.find((item: { remote_gallery_id?: number }) => item.remote_gallery_id);
    expect(work?.remote_gallery_id).toBeTruthy();
    await page.goto(`/#gallery/${work.remote_gallery_id}`);
    await expect(page.locator(".folio-gallery-detail")).toBeVisible();
    const detailDelete = page.getByRole("button", { name: "删除", exact: true });
    await expect(detailDelete).toBeVisible({ timeout: 15_000 });
    await detailDelete.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "取消" }).click();

    await page.goto("/#files?view=files");
    await expect(page.locator(".folio-files-row-delete")).toHaveCount(0);
  });

  test("Tag、语言和类型组合后返回内容也符合三个条件", async ({ request }) => {
    const popularResponse = await request.get("/api/discover/popular");
    expect(popularResponse.ok()).toBeTruthy();
    const popular = (await popularResponse.json()).result as Array<{
      tags: Array<{ type?: string; name?: string; slug?: string }>;
    }>;
    const supportedNamespaces = new Set(["artist", "character", "group", "parody", "tag"]);
    const supportedLanguages = new Set(["chinese", "english", "japanese"]);
    const supportedCategories = new Set(["doujinshi", "manga"]);
    const candidate = popular.map((item) => ({
      tag: item.tags.find((tag) => supportedNamespaces.has(tag.type || "") && (tag.name || tag.slug)),
      language: item.tags.find((tag) => tag.type === "language" && supportedLanguages.has(tag.name || tag.slug || "")),
      category: item.tags.find((tag) => tag.type === "category" && supportedCategories.has(tag.name || tag.slug || "")),
    })).find((item) => item.tag && item.language && item.category);
    expect(candidate).toBeTruthy();

    const tagType = candidate!.tag!.type!;
    const tagName = candidate!.tag!.name || candidate!.tag!.slug || "";
    const language = candidate!.language!.name || candidate!.language!.slug || "";
    const category = candidate!.category!.name || candidate!.category!.slug || "";
    const query = new URLSearchParams({
      page: "1",
      per_page: "8",
      language,
      type: category,
      tag_names: `${tagType}:${tagName}`,
      sort: "date",
      unimported_only: "false",
    });
    const response = await request.get(`/api/discover/feed?${query}`);
    expect(response.ok()).toBeTruthy();
    const payload = await response.json();
    expect(payload.query).toBe(`language:${language} category:${category} ${tagType}:"${tagName}"`);
    expect(payload.result.length).toBeGreaterThan(0);
    expect(payload.result.every((item: { tags: Array<{ type?: string; name?: string; slug?: string }> }) => {
      const values = item.tags.map((tag) => `${tag.type}:${tag.name || tag.slug || ""}`);
      return values.includes(`${tagType}:${tagName}`)
        && values.includes(`language:${language}`)
        && values.includes(`category:${category}`);
    })).toBeTruthy();
  });

  test("横向作品详情封面完整显示并保持原比例", async ({ page, request }) => {
    const work = await (await request.get(`/api/works/${LANDSCAPE_WORK_ID}`)).json();
    expect(work?.remote_gallery_id).toBeTruthy();
    await page.goto(`/#gallery/${work.remote_gallery_id}`);

    const cover = page.locator(".folio-gallery-cover-stage");
    const image = cover.locator(".folio-ambient-cover-artwork");
    await expect(image).toBeVisible();
    await expect(image).toHaveCSS("object-fit", "contain");
    await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth > 0)).toBe(true);
    const frame = (await cover.boundingBox())!;
    const artwork = (await image.boundingBox())!;
    expect(artwork.width).toBeLessThanOrEqual(frame.width + 1);
    expect(artwork.height).toBeLessThanOrEqual(frame.height + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await cover.screenshot({ path: "/tmp/nh-archive-landscape-cover.png" });
  });

  test("移动端作品详情 Tag 文字视觉居中", async ({ page, request }) => {
    const popularResponse = await request.get("/api/discover/popular");
    expect(popularResponse.ok()).toBeTruthy();
    const galleryId = (await popularResponse.json()).result[0]?.gallery_id as number | undefined;
    expect(galleryId).toBeTruthy();
    await page.goto(`/#gallery/${galleryId}`);

    const tag = page.locator(".folio-gallery-tag-group a").first();
    await expect(tag).toBeVisible({ timeout: 15_000 });
    await expect(tag).toHaveCSS("align-items", "center");
    await expect(tag).toHaveCSS("justify-content", "center");
    await expect(tag).toHaveCSS("text-align", "center");
    const centerOffset = await tag.evaluate((link) => {
      const range = document.createRange();
      range.selectNodeContents(link);
      const text = range.getBoundingClientRect();
      const box = link.getBoundingClientRect();
      return ((text.left + text.right) / 2) - ((box.left + box.right) / 2);
    });
    expect(Math.abs(centerOffset)).toBeLessThanOrEqual(1);
    await page.locator(".folio-gallery-tags").screenshot({ path: "/tmp/nh-archive-gallery-tags-mobile.png" });
  });
});

async function expectCenteredTag(tag: Locator) {
  await expect(tag).toBeVisible();
  await expect(tag).toHaveCSS("align-items", "center");
  await expect(tag).toHaveCSS("justify-content", "center");
}

async function expectMobilePopularMedia(frames: Locator) {
  const metrics = await frames.evaluateAll((nodes) => nodes.map((node) => {
    const card = node.closest<HTMLElement>(".folio-discover-popular-card")!;
    const image = node.querySelector<HTMLImageElement>(".folio-ambient-cover-artwork")!;
    const imageStyle = getComputedStyle(image);
    return {
      frame: node.clientWidth / node.clientHeight,
      configured: Number.parseFloat(getComputedStyle(card).getPropertyValue("--popular-ratio")),
      objectFit: imageStyle.objectFit,
      source: image.getAttribute("src"),
      padding: [imageStyle.paddingTop, imageStyle.paddingRight, imageStyle.paddingBottom, imageStyle.paddingLeft],
    };
  }));
  expect(metrics.length).toBeGreaterThan(0);
  expect(metrics.every((item) => Boolean(item.source) && Math.abs(item.frame - 0.75) <= 0.02)).toBeTruthy();
  expect(metrics.every((item) => item.configured >= 0.7 && item.configured <= 1.15)).toBeTruthy();
  expect(metrics.every((item) => item.objectFit === "contain")).toBeTruthy();
  expect(metrics.every((item) => item.padding.every((value) => Number.parseFloat(value) === 0))).toBeTruthy();
}

async function expectClampedPopularRatios(frames: Locator) {
  const metrics = await frames.evaluateAll((nodes) => nodes.map((node) => {
    const card = node.closest<HTMLElement>(".folio-discover-popular-card")!;
    const image = node.querySelector<HTMLImageElement>(".folio-ambient-cover-artwork")!;
    const imageStyle = getComputedStyle(image);
    const natural = image.naturalWidth > 0 && image.naturalHeight > 0
      ? image.naturalWidth / image.naturalHeight
      : null;
    const expected = natural === null ? null : Math.max(0.7, Math.min(1.15, natural));
    return {
      frame: node.clientWidth / node.clientHeight,
      configured: Number.parseFloat(getComputedStyle(card).getPropertyValue("--popular-ratio")),
      expected,
      objectFit: imageStyle.objectFit,
      source: image.getAttribute("src"),
      padding: [imageStyle.paddingTop, imageStyle.paddingRight, imageStyle.paddingBottom, imageStyle.paddingLeft],
    };
  }));
  expect(metrics.length).toBeGreaterThan(0);
  expect(metrics.every((item) => Boolean(item.source) && item.configured >= 0.7 && item.configured <= 1.15)).toBeTruthy();
  expect(metrics.every((item) => Math.abs(item.frame - item.configured) <= 0.015)).toBeTruthy();
  expect(metrics.every((item) => item.expected === null || Math.abs(item.expected - item.configured) <= 0.015)).toBeTruthy();
  expect(metrics.every((item) => item.objectFit === "contain")).toBeTruthy();
  expect(metrics.every((item) => item.padding.every((value) => Number.parseFloat(value) === 0))).toBeTruthy();
}
