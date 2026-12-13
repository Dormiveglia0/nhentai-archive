import { expect, test } from "@playwright/test";

test.skip(!process.env.E2E_STORAGE_STATE, "需要独立测试会话");

test("跨组导航共用一个指示条，移动能连续反向且减少动态效果立即到位", async ({ page }) => {
  await page.setViewportSize({ width: 1365, height: 768 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/#settings");
  const nav = page.locator(".atelier-rail-nav");
  const bar = nav.locator(".folio-nav-active");
  await expect(bar).toBeVisible();
  const marker = await bar.elementHandle();
  const move = async (id: string) => {
    const link = nav.locator('a[href="#' + id + '"]');
    await link.click();
    await expect(link).toHaveAttribute("aria-current", "page");
    expect(await marker!.evaluate(node => node.isConnected)).toBe(true);
    const target = (await link.boundingBox())!.y;
    await expect.poll(async () => (await bar.boundingBox())!.y).toBeCloseTo(target, 0);
  };
  await move("library");
  await move("files");
  await move("workbench");
  await nav.locator('a[href="#tasks"]').click();
  await page.waitForFunction(() => {
    const bar = document.querySelector(".atelier-rail-nav > .folio-nav-active");
    return bar?.getAnimations().some(animation => {
      const progress = animation.effect?.getComputedTiming().progress ?? 0;
      return progress > .1 && progress < .8;
    });
  });
  await move("library");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await move("governance");
  await move("discover");
  expect(await bar.evaluate(node => node.getAnimations().length)).toBe(0);
});

test("空书架插画可暂停、继续，减少动态效果时保留静态画面", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  for (const endpoint of ["continue-reading", "search"]) {
    await page.route("**/api/library/" + endpoint + "?*", async route => {
      const response = await route.fetch();
      await route.fulfill({ json: { ...await response.json(), result: [] } });
    });
  }
  await page.goto("/#workbench");
  const cat = page.locator(".cat-breath");
  const phase = () => cat.evaluate(node => node.getAnimations()[0]?.currentTime);
  await page.getByRole("button", { name: "暂停场景动画" }).click();
  await expect(cat).toHaveCSS("animation-play-state", "paused");
  const frozen = await phase();
  await page.waitForTimeout(160);
  expect(await phase()).toBe(frozen);
  await page.getByRole("button", { name: "播放场景动画" }).click();
  await expect.poll(phase).not.toBe(frozen);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(cat).toHaveCSS("animation-name", "none");
  await expect(cat).toBeVisible();
});

test("点选展开的书脊切换作品，书架可收起并按阅读状态筛选", async ({ page }) => {
  await page.goto("/#workbench");
  const current = page.locator(".folio-home-featured");
  await expect(current).toHaveCount(1);
  const before = await current.getAttribute("data-work-id");
  await page.locator('.shelf-volume[data-side="right"] span').first().click();
  await expect(current).toHaveCount(1);
  await expect(current).not.toHaveAttribute("data-work-id", before!);
  await expect(current.locator(".folio-home-cover")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(current).toHaveCount(1);
  await expect(current).toHaveAttribute("data-work-id", before!);
  await page.goto("/#library");
  const picker = page.getByRole("group", { name: "快捷书架" });
  await picker.getByText("最近添加").click();
  await expect(page.locator(".folio-shelf h2")).toHaveText("最近添加");
  await picker.getByText("仅看列表").click();
  await expect(page.locator(".folio-shelf")).toHaveCount(0);
  await page.locator(".folio-library-summary button").filter({ hasText: "未读" }).click();
  await expect(page).toHaveURL(/unread/);
});

test("手机选词后可回到列表原位置", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#dictionary");
  await expect(page.locator(".folio-dictionary-editor")).toBeVisible();
  await page.getByRole("button", { name: "候选列表", exact: true }).click();
  const row = page.locator(".folio-dictionary-row").nth(12);
  await row.scrollIntoViewIfNeeded();
  const scroll = page.locator("main.folio-scroll");
  const before = await scroll.evaluate(node => node.scrollTop);
  await row.click();
  await expect(page.locator(".folio-dictionary-editor")).toBeVisible();
  await page.getByRole("button", { name: "候选列表", exact: true }).click();
  await expect(row).toBeFocused();
  await expect.poll(() => scroll.evaluate(node => node.scrollTop)).toBeCloseTo(before, 0);
});

test("队列按日期和状态组合筛选，可一键清除空结果", async ({ page }) => {
  await page.goto("/#tasks");
  const today = page.getByRole("button", { name: /仅看今日更新/ });
  await today.click();
  await expect(today).toHaveAttribute("aria-pressed", "true");
  await page.locator(".folio-tasks-tabs button").filter({ hasText: "已暂停" }).click();
  await page.locator(".folio-tasks-toolbar input").fill("no-match-" + Date.now());
  await page.getByRole("button", { name: "清除筛选", exact:true }).click();
  await expect(today).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".folio-tasks-tabs button").first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".folio-tasks-toolbar input")).toHaveValue("");
});

test("设置各章节的面板左右边缘保持对齐", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/#settings");
  const stage = page.locator(".folio-settings-stage");
  await expect(stage).toBeVisible();
  const edges = () => stage.evaluate(node => {
    const { left, right } = node.getBoundingClientRect();
    return [left, right];
  });
  const baseline = await edges();
  for (const button of await page.locator(".folio-settings-nav button").all()) {
    await button.click();
    await expect(button).toHaveAttribute("aria-current", "page");
    await page.waitForFunction(() => !document.documentElement.dataset.folioSlide);
    expect(await edges()).toEqual(baseline);
  }
});

test("远端阅读退出后出现在历史中，点开从上次页码继续", async ({ page }) => {
  const id = process.env.E2E_REMOTE_GALLERY_ID;
  test.skip(!id, "需要隔离环境中的可阅读远端作品");
  await page.goto("/#history");
  const href = "#reader/remote/" + id;
  const started = page.waitForResponse(response => response.url().endsWith("/reading-sessions") && response.request().method() === "POST");
  await page.evaluate(hash => { location.hash = hash; }, href);
  expect((await started).ok()).toBe(true);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  const pageNumber = await page.locator(".reader-scrubber-track").inputValue();
  expect(Number(pageNumber)).toBeGreaterThan(1);
  const finished = page.waitForResponse(response => response.request().method() === "PATCH" && response.url().includes("/reading-sessions/"));
  await page.goBack();
  expect((await finished).ok()).toBe(true);
  const item = page.locator(`.folio-history-row[href="${href}"]`).first();
  await expect(item).toContainText("远端");
  await expect(item).toContainText("上次第 " + pageNumber + " /");
  await item.click();
  await expect(page.locator(".reader-scrubber-track")).toHaveValue(pageNumber);
});

test("桌面词典直接显示首条与编辑器，切换词条可取消放弃修改", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#dictionary");
  const rows = page.locator(".folio-dictionary-row");
  await expect(rows.first()).toHaveClass(/is-active/);
  const translation = page.locator(".folio-dictionary-editor input").nth(1);
  await translation.fill("未保存");
  await rows.nth(1).click();
  const dialog = page.getByRole("dialog", { name: "放弃修改" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(translation).toHaveValue("未保存");
  await expect(rows.first()).toHaveClass(/is-active/);
});

test("邮件设置的表单控件和操作按钮使用统一圆角", async ({ page }) => {
  await page.goto("/#settings?section=notifications");
  await expect(page.getByRole("button", { name: "预览邮件" })).toBeVisible();
  const radii = await page.locator(".folio-smtp :is(.folio-field input,.folio-select > button,.folio-line-button)")
    .evaluateAll(nodes => [...new Set(nodes.map(node => getComputedStyle(node).borderRadius))]);
  expect(radii).toEqual(["8px"]);
});

test("整理页切换核对步骤和收起作品列表时保留编辑区", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#governance");
  await expect(page.locator(".folio-governance-fields")).toBeVisible();
  const steps = page.getByRole("group", { name: "作品核对步骤" });
  await steps.getByText("来源检查").click();
  await expect(page.locator(".folio-governance-source")).toBeVisible();
  await page.getByText("收起作品列表").click();
  await expect(page.locator(".folio-governance-queue")).toBeHidden();
  await steps.getByText("作品字段").click();
  await expect(page.locator(".folio-governance-fields")).toBeVisible();
  await page.getByText("展开作品列表").click();
  await expect(page.locator(".folio-governance-queue")).toBeVisible();
});

test("文件页按媒体库切换，移除操作有可见文字且仍需确认", async ({ page, request }) => {
  const { result } = await (await request.get("/api/library/directories")).json();
  const library = result.find((lib: { kind: string }) => lib.kind !== "managed");
  test.skip(!library, "需要额外挂载的隔离媒体库");
  await page.goto("/#files");
  await page.getByRole("searchbox", { name: "搜索媒体库" }).fill(library.name);
  const remove = page.getByRole("button", { name: "移除媒体库 " + library.name, exact: true });
  await expect(remove).toHaveText("移除");
  if (await remove.isEnabled()) {
    await remove.click();
    await expect(page.getByRole("dialog", { name: "移除媒体库" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".folio-remove-library")).toHaveCount(0);
  }
});

test("桌面队列按需展开详情并在关闭后恢复任务焦点", async ({ page, request }) => {
  const { result } = await (await request.get("/api/jobs")).json();
  test.skip(!result.length, "需要隔离环境中已有的任务");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#tasks");
  const task = page.locator(".folio-tasks-row-main").first();
  await task.click();
  await expect(page.getByRole("dialog", { name: "任务详情" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(task).toBeFocused();
});

test("矮窗口滚动前已加载最近收录的四张封面", async ({ page }) => {
  await page.setViewportSize({ width: 1365, height: 520 });
  await page.goto("/#workbench");
  await page.getByRole("button", { name: "最近收录", exact: true }).evaluate(button => (button as HTMLElement).click());
  const covers = page.locator(".folio-home-latest-cover img");
  await expect(covers).toHaveCount(4);
  await expect.poll(() => covers.evaluateAll(images =>
    images.every(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0)
  )).toBe(true);
  expect(await page.locator("main").evaluate(node => node.scrollTop)).toBe(0);
});

test("设置按 SMTP 关键字回车直达邮件通知", async ({ page }) => {
  await page.goto("/#settings");
  const search = page.getByRole("searchbox", { name: "查找设置" });
  await search.fill("smtp");
  await search.press("Enter");
  await expect(page.locator(".folio-smtp")).toBeVisible();
  await expect(search).toHaveValue("");
});

test("我的库标签按钮只在搜索栏的外角使用圆角", async ({ page }) => {
  await page.goto("/#library");
  const button = page.locator(".folio-library-tag-filter > button");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(button).toHaveCSS("border-top-left-radius", "0px");
    await expect(button).toHaveCSS("border-bottom-left-radius", width === 390 ? "8px" : "0px");
  }
});

test("连续编辑切换到下一条后同步选中行", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#dictionary");
  const rows = page.locator(".folio-dictionary-row");
  await expect(rows.first()).toHaveClass(/is-active/);
  await page.getByRole("button", { name: "下一条", exact: true }).click();
  await expect(rows.nth(1)).toHaveClass(/is-active/);
  await expect(page.locator(".folio-dictionary-editor")).toBeVisible();
});

test("手机整理直接核对，按需打开列表选择作品", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#governance");
  await expect(page.locator(".folio-governance-fields")).toBeVisible();
  await page.getByRole("button", { name: "作品列表", exact: true }).click();
  await page.locator(".folio-governance-queue-card-body").nth(1).click();
  await expect(page.locator(".folio-governance-fields")).toBeVisible();
  await expect(page.locator(".review-traverse")).toContainText("2 /");
});

test("词典切换筛选只重取候选，手动刷新才更新统计", async ({ page }) => {
  let counts = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/dictionary/summary") counts++;
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#dictionary");
  await expect(page.locator(".folio-dictionary-row.is-active")).toBeVisible();
  const previous = counts;
  const filtered = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === "/api/dictionary/candidates" && url.searchParams.get("status") === "configured";
  });
  await page.getByRole("button", { name: /^已配置/ }).click();
  await filtered;
  expect(counts).toBe(previous);
  await page.getByRole("button", { name: "刷新候选" }).click();
  await expect.poll(() => counts).toBe(previous + 1);
});

for (const width of [1440, 1024, 390, 320]) {
  test(`${width}px 库页文字与标签组合检索、刷新及移除保持同步`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/#library");
    const form = page.locator(".folio-library-query");
    const input = form.getByRole("searchbox", { name: "搜索作品", exact: true });
    const keyword = "archive";
    const search = (tagCount: number) => page.waitForRequest(request => {
      const url = new URL(request.url());
      return url.pathname === "/api/library/search" && url.searchParams.get("q") === keyword
        && url.searchParams.getAll("tag_keys").length === tagCount;
    });
    await input.fill(keyword);
    await Promise.all([search(0), input.press("Enter")]);
    await form.getByRole("button", { name: "添加标签" }).click();
    const option = form.locator(".folio-library-tag-options a:not(.is-active)").first();
    for (let count = 1; count <= 3; count++) {
      await Promise.all([search(count), option.click()]);
      await expect(input).toHaveValue(keyword);
      expect(await input.evaluate(node => node.clientWidth)).toBeGreaterThan(125);
    }
    await page.keyboard.press("Escape");
    await expect.poll(() => page.evaluate(() => new URLSearchParams(location.hash.split("?")[1]).get("q"))).toBe(keyword);
    await Promise.all([search(3), page.reload()]);
    await expect(input).toHaveValue(keyword);
    await Promise.all([search(2), form.getByRole("button", { name: /^移除标签/ }).last().click()]);
    await Promise.all([search(0), form.getByRole("button", { name: "清空标签" }).click()]);
    await expect(input).toHaveValue(keyword);
    await expect(form.locator(".folio-library-tag-selection")).toHaveCount(0);
  });
}

test("作品卡标签筛选保留画廊编号搜索", async ({ page }) => {
  await page.goto("/#library");
  const card = page.locator(".folio-library-card").filter({ has: page.locator(".folio-library-card-tags a"), hasText: /Gallery \d+/ }).first();
  const info = await card.locator(".folio-library-card-body > small").innerText();
  const keyword = info.match(/Gallery (\d+)/)![1];
  const input = page.getByRole("searchbox", { name: "搜索作品", exact: true });
  await input.fill(keyword);
  const results = page.waitForResponse(r => new URL(r.url()).pathname === "/api/library/search" && new URL(r.url()).searchParams.get("q") === keyword);
  await input.press("Enter");
  await results;
  await expect(page.locator(".folio-library-results")).toHaveAttribute("aria-busy", "false");
  await card.locator(".folio-library-card-tags a").first().click();
  await expect(page.locator(".folio-library-tag-selection")).toBeVisible();
  await expect(input).toHaveValue(keyword);
  expect(await page.evaluate(() => new URLSearchParams(location.hash.split("?")[1]).get("q"))).toBe(keyword);
});
