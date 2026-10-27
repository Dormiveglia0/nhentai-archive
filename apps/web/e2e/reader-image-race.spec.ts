import { expect, test } from '@playwright/test';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');

for (const faster of ['local', 'remote', 'local-error']) test(`ReaderImage selects ${faster}`, async ({ page }) => {
  let release!: () => void;
  const slow = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/race/*.png', async route => {
    const local = route.request().url().endsWith('/local.png');
    if (local && faster === 'local-error') { await route.abort(); return; }
    if (local === (faster !== 'local')) await slow;
    await route.fulfill({ contentType: 'image/png', body: png });
  });
  await page.goto('/');
  await page.evaluate(async () => {
    // Exercise the real component in isolation without adding works or library fixtures.
    const { default: React } = await import('/node_modules/.vite/deps/react.js');
    const { default: { createRoot } } = await import('/node_modules/.vite/deps/react-dom_client.js');
    const { ReaderImage } = await import('/src/components/reader/ReaderImage.tsx');
    const container = document.createElement('div');
    document.body.replaceChildren(container);
    createRoot(container).render(React.createElement(ReaderImage, {
      src: '/race/local.png', alternateSrc: '/race/remote.png', alt: 'race', onRetry: async () => true,
    }));
  });
  const img = page.getByAltText('race');
  await expect(img).toHaveAttribute('src', `/race/${faster === 'local' ? 'local' : 'remote'}.png`);
  await expect.poll(() => img.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(1);
  release();
  await page.waitForTimeout(300);
  await expect(img).toHaveAttribute('src', `/race/${faster === 'local' ? 'local' : 'remote'}.png`);
});

test('decoded remote page survives local preparation; distant pages stay lazy', async ({ page }) => {
  const requests: string[] = [];
  await page.route('**/race/*.png', async route => {
    requests.push(route.request().url());
    await route.fulfill({ contentType: 'image/png', body: png });
  });
  await page.goto('/');
  await page.evaluate(async () => {
    const { default: React } = await import('/node_modules/.vite/deps/react.js');
    const { default: { createRoot } } = await import('/node_modules/.vite/deps/react-dom_client.js');
    const { ReaderImage } = await import('/src/components/reader/ReaderImage.tsx');
    const container = document.createElement('div');
    document.body.replaceChildren(container);
    const root = createRoot(container);
    const render = (local: boolean) => root.render(React.createElement(React.Fragment, null,
      React.createElement(ReaderImage, { key: 'page', src: local ? '/race/local.png' : '/race/remote.png',
        alternateSrc: local ? '/race/remote.png' : undefined, alt: 'handover', onRetry: async () => true }),
      React.createElement('div', { style: { height: '20000px' } }),
      React.createElement(ReaderImage, { key: 'distant', src: '/race/distant-local.png', alternateSrc: '/race/distant-remote.png',
        loading: 'lazy', width: 100, height: 100, alt: 'distant', onRetry: async () => true }),
    ));
    (window as any).prepareLocal = () => render(true);
    render(false);
  });
  const img = page.getByAltText('handover');
  await expect.poll(() => img.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(1);
  await page.evaluate(() => (window as any).prepareLocal());
  await page.waitForTimeout(300);
  await expect(img).toHaveAttribute('src', '/race/remote.png');
  expect(requests.some(url => url.includes('distant-remote'))).toBe(false);
  await page.getByAltText('distant').scrollIntoViewIfNeeded();
  await expect.poll(() => page.getByAltText('distant').evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(1);
});


test('stalled page offers an independent retry without refreshing other pages', async ({ page }) => {
  const requests = new Map<string, number>();
  let release!: () => void;
  const stalled = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/reader-check/*.png*', async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    requests.set(path, (requests.get(path) ?? 0) + 1);
    if (path.endsWith('/1.png') && !url.searchParams.has('reader_retry')) await stalled;
    if (path.endsWith('/2.png')) { await route.abort(); return; }
    await route.fulfill({ contentType: 'image/png', body: png });
  });
  await page.goto('/');
  await page.clock.install();
  await page.evaluate(async () => {
    const { default: React } = await import('/node_modules/.vite/deps/react.js');
    const { default: { createRoot } } = await import('/node_modules/.vite/deps/react-dom_client.js');
    const { ReaderImage } = await import('/src/components/reader/ReaderImage.tsx');
    const container = document.createElement('div');
    document.body.replaceChildren(container);
    createRoot(container).render(React.createElement(React.Fragment, null, ...[1, 2, 3].map(index =>
      React.createElement(ReaderImage, { key: index, src: `/api/reader-check/${index}.png`, alt: `page ${index}`,
        width: 200, height: 200, pageIndex: index, onRetry: async () => true }))));
  });
  await expect(page.getByAltText('page 3')).not.toHaveClass(/reader-image-loading/);
  await expect(page.getByAltText('page 2')).toHaveClass(/reader-img-error/);
  const first = page.locator('.reader-image-frame').filter({ has: page.getByAltText('page 1') });
  await expect(first.getByText('正在加载图片…')).toBeVisible();
  await page.clock.fastForward(12_100);
  await expect(first.getByText('加载较慢，可重试本页')).toBeVisible();
  await first.getByRole('button', { name: '重试本页' }).click();
  await expect(page.getByAltText('page 1')).not.toHaveClass(/reader-image-loading|reader-img-error/);
  expect(requests.get('/api/reader-check/1.png')).toBe(2);
  expect(requests.get('/api/reader-check/2.png')).toBe(1);
  expect(requests.get('/api/reader-check/3.png')).toBe(1);
  release();
  await expect(page.getByAltText('page 2')).toHaveClass(/reader-img-error/);
});


test('remote pages display while local preparation and version lookup are stalled', async ({ page, request }) => {
  const workId = process.env.E2E_BRIDGE_WORK_ID;
  test.skip(!workId, '需要隔离副本中的真实已绑定作品');
  const work = await (await request.get(`/api/works/${workId}`)).json();
  const gallery = await (await request.get(`/api/discover/galleries/${work.remote_gallery_id}`)).json();
  test.skip(gallery.page_count !== work.page_count, '需要一致页数');
  let release!: () => void;
  const stalled = new Promise<void>(resolve => { release = resolve; });
  for (const path of ['reading-source', 'bridge?*']) await page.route(`**/api/works/${workId}/${path}`, async route => {
    const response = await route.fetch();
    await stalled;
    await route.fulfill({ response });
  });
  try {
    await page.goto(`/#reader/${workId}`);
    const img = page.locator('.reader-image-frame img[src*="/api/discover/media"]').first();
    await expect(img).toBeVisible();
    await expect.poll(() => img.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
    await expect(page.locator('.reader-image-status')).toHaveCount(0);
  } finally { release(); }
});


for (const width of [1440, 390]) test(`${width}px stalled fit-height image keeps readable loading and retry geometry`, async ({ page }) => {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
  let release!: () => void;
  const slow = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/reader-check/geometry.png', async route => { await slow; await route.fulfill({ contentType: 'image/png', body: png }); });
  try {
    await page.goto('/');
    await page.clock.install();
    await page.evaluate(async () => {
      const { default: React } = await import('/node_modules/.vite/deps/react.js');
      const { default: { createRoot } } = await import('/node_modules/.vite/deps/react-dom_client.js');
      const { SinglePageView } = await import('/src/components/reader/SinglePageView.tsx');
      await import('/src/components/reader/ReaderPage.css');
      const container = document.createElement('div');
      container.className = 'reader-shell'; document.body.replaceChildren(container);
      createRoot(container).render(React.createElement(SinglePageView, { fit: 'height', zoom: 1, direction: 'rtl',
        page: { key: 'geometry', pageIndex: 1, src: '/api/reader-check/geometry.png', width: 1280, height: 1791 },
        onRetry: async () => true, onFlip() {}, onToggleChrome() {}, emptyHint: '' }));
    });
    const status = page.locator('.reader-image-status');
    await expect(status).toBeVisible();
    const reserved = (await status.boundingBox())!;
    expect(reserved.width).toBeGreaterThan(250); expect(reserved.height).toBeGreaterThan(300);
    expect((await status.locator('strong').boundingBox())!.height).toBeLessThan(30);
    await page.clock.fastForward(12_100);
    const button = status.getByRole('button', { name: '重试本页' });
    await expect(button).toBeVisible();
    expect((await button.boundingBox())!.height).toBeLessThan(50);
  } finally { release(); }
});
