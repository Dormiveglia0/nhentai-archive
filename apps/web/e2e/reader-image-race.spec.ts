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
      src: '/race/local.png', alternateSrc: '/race/remote.png', alt: 'race', retryToken: 0, onRetry() {},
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
        alternateSrc: local ? '/race/remote.png' : undefined, alt: 'handover', retryToken: 0, onRetry() {} }),
      React.createElement('div', { style: { height: '20000px' } }),
      React.createElement(ReaderImage, { key: 'distant', src: '/race/distant-local.png', alternateSrc: '/race/distant-remote.png',
        loading: 'lazy', width: 100, height: 100, alt: 'distant', retryToken: 0, onRetry() {} }),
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
