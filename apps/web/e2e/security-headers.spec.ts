import { test, expect } from '@playwright/test';

test('documents resist embedding and unsafe referrers while keeping Huddle media allowed', async ({ request }) => {
  for (const route of ['/login', '/home']) {
    const response = await request.get(route);
    expect(response.ok()).toBeTruthy();
    const headers = response.headers();
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['permissions-policy']).toContain('camera=(self), microphone=(self), display-capture=(self)');
    expect(headers['x-powered-by']).toBeUndefined();
  }
});
