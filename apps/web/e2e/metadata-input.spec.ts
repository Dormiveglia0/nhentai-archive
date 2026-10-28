import { expect, test, type Locator } from "@playwright/test";

const workId = process.env.E2E_WORK_ID ?? "1";
test.skip(!process.env.E2E_METADATA_SCROLL_ROOT?.startsWith("/tmp/"), "Requires an isolated actual work and dictionary with at least eight matching terms.");

for (const width of [1440, 1365, 390]) test.describe(`${width}px 元数据标签输入`, () => {
  test.use({ viewport: { width, height: width === 390 ? 844 : width === 1365 ? 768 : 1000 } });
  test.beforeEach(async ({ page }) => {
    await page.goto(`/#governance/${workId}`);
    await page.getByRole("button", { name: "查看全部字段", exact: true }).click();
    await expect(page.getByRole("combobox", { name: "本地最终值：标签", exact: true })).toBeVisible();
  });

  test("换行后的长标签可以上下滚动且不带动外层页面", async ({ page, request }) => {
    const work = await (await request.get(`/api/works/${workId}`)).json();
    const terms: string[] = work.tags.filter((tag: { type: string }) => tag.type === "tag").map((tag: { name: string }) => tag.name);
    expect(terms.length).toBeGreaterThan(8);
    const input = page.getByRole("combobox", { name: "本地最终值：标签", exact: true });
    await input.fill([...terms, ...terms, ...terms].join(" / ") + " / ");
    await input.hover();
    const before = await input.evaluate(node => {
      node.scrollTop = 0;
      return { range: node.scrollHeight - node.clientHeight, parents: parentScrolls(node) };
      function parentScrolls(node: Element) {
        const result: number[] = [];
        for (let parent = node.parentElement; parent; parent = parent.parentElement) result.push(parent.scrollTop);
        return result;
      }
    });
    expect(before.range).toBeGreaterThan(100);
    await page.mouse.wheel(0, 120);
    await expect.poll(() => input.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    const down = await input.evaluate(node => node.scrollTop);
    await page.mouse.wheel(0, -100);
    await expect.poll(() => input.evaluate(node => node.scrollTop)).toBeLessThan(down);
    expect(await ancestorScrolls(input)).toEqual(before.parents);
  });

  test("上下键使选中候选滚入列表视野，回车仍补分隔符", async ({ page, request }) => {
    const candidates = (await (await request.get("/api/dictionary/candidates?q=a&type=tag&limit=12")).json()).result;
    expect(candidates.length).toBeGreaterThan(7);
    const input = page.getByRole("combobox", { name: "本地最终值：标签", exact: true });
    await input.fill("a");
    const list = page.getByRole("listbox", { name: "词典建议", exact: true });
    await expect(list.getByRole("option")).toHaveCount(candidates.length);
    const parents = await ancestorScrolls(list);
    await input.press("ArrowUp");
    await expect(list.getByRole("option").last()).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => selectedVisible(list)).toBe(true);
    expect(await list.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    await expect(input).toBeFocused();
    await input.press("ArrowDown");
    await expect(list.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => selectedVisible(list)).toBe(true);
    await expect.poll(() => list.evaluate(node => node.scrollTop)).toBe(0);
    expect(await ancestorScrolls(list)).toEqual(parents);
    await list.getByRole("option").nth(1).hover();
    await expect(list.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
    const afterPointer = await ancestorScrolls(list);
    for (let index = 2; index < candidates.length; index++) await input.press("ArrowDown");
    await expect(list.getByRole("option").last()).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => selectedVisible(list)).toBe(true);
    expect(await ancestorScrolls(list)).toEqual(afterPointer);
    await input.evaluate(node => {
      const scroller = node.closest<HTMLElement>(".folio-scroll")!;
      const footer = node.closest(".folio-governance-page")!.querySelector(".folio-governance-actions")!.getBoundingClientRect();
      scroller.scrollTop += node.getBoundingClientRect().bottom - (footer.top - 8);
    });
    await input.press("ArrowUp");
    await input.press("ArrowDown");
    await expect.poll(() => selectedVisible(list)).toBe(true);
    expect((await list.boundingBox())!.y + (await list.boundingBox())!.height).toBeLessThanOrEqual((await input.boundingBox())!.y + 1);
    await input.press("Enter");
    const chosen = candidates.at(-1);
    await expect(input).toHaveValue((chosen.name || chosen.slug || chosen.display) + " / ");
    await expect(list).toHaveCount(0);
    await expect(input).toBeFocused();
    expect(await input.evaluate((node: HTMLTextAreaElement) => node.selectionStart === node.value.length)).toBe(true);
  });
});

async function ancestorScrolls(locator: Locator) {
  return locator.evaluate(node => {
    const positions: number[] = [];
    for (let parent = node.parentElement; parent; parent = parent.parentElement) positions.push(parent.scrollTop);
    return positions;
  });
}

async function selectedVisible(list: Locator) {
  return list.evaluate(node => {
    const selected = node.querySelector('[aria-selected="true"]')!;
    const option = selected.getBoundingClientRect(), box = node.getBoundingClientRect();
    const x = option.left + option.width / 2;
    const unobscured = [option.top + 1, option.bottom - 1].every(y => selected.contains(document.elementFromPoint(x, y)));
    return unobscured && option.top >= box.top + node.clientTop - 1 && option.bottom <= box.top + node.clientTop + node.clientHeight + 1;
  });
}
