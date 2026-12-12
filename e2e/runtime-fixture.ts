import { expect, test as base } from '@playwright/test';
import { createHttpRuntimeContext } from '../tests/helpers/http-runtime-test-helpers.js';

export type Runtime = Awaited<ReturnType<typeof createHttpRuntimeContext>>;

// Keep the desktop dev server, with an isolated real SQLite store and live
// revision stream for each test. No network connection to an IRC service.
export const test = base.extend<{ app: Runtime }>({
  app: async ({ page }, use) => {
    const app = await createHttpRuntimeContext({ websocket: true });
    const { port, runtime, socket, storage } = app;
    storage.preferences.markLegacyBrowserImported();
    await page.routeWebSocket('**/ws', ws => {
      const relay = (payload: Buffer) => ws.send(payload.toString());
      socket!.on('message', relay);
      ws.onClose(() => { socket!.off('message', relay); });
      ws.onMessage(message => socket!.send(message));
      ws.send(JSON.stringify({ type: 'state.ready', snapshot: runtime.gateway.snapshot() }));
    });
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/client-auth') return route.fulfill({ status: 204 });
      if (url.pathname === '/api/assistant/status') return route.fulfill({ json: { connected: false } });
      url.port = String(port);
      await route.fulfill({ response: await route.fetch({ url: url.href }) });
    });
    try {
      await use(app);
      await expect(page.locator('vite-error-overlay')).toHaveCount(0);
      expect(await page.pageErrors()).toEqual([]);
      expect((await page.consoleMessages()).filter(message => message.type() === 'error')).toEqual([]);
    } finally {
      await page.unrouteAll({ behavior: 'wait' });
      await page.close();
      runtime.gateway.close();
      await app.close();
    }
  },
});
