import { test, expect } from '@playwright/test';

// Usernames and slugs a client has to percent-encode in a path, which the backend must decode (backend/setup.mjs).
// Beside the official suite, whose users and titles need no encoding: backend/e2e.sh runs both.
const id = Date.now();
for (const [kind, username] of [['an email address', `ada${id}@example.com`], ['a space, a plus and an umlaut', `jürgen + ${id}`], ['a percent sign', `50% ${id}`]]) {
  test(`${kind} as the username: the profile, followed by a click and loaded, and an article`, async ({ page }) => {
    await page.goto('/register');
    await page.fill('input[name="username"]', username);
    await page.fill('input[name="email"]', `u${Date.now()}@example.com`);
    await page.fill('input[name="password"]', 'password123');
    await page.click('button[type="submit"]');

    await page.locator('nav a[href^="/profile/"]').click();
    const name = page.locator('.profile-page h4');
    await expect(name).toHaveText(username);
    await page.reload();
    await expect(name).toHaveText(username);

    // the title's `+`, `@` and `:` stay in the slug
    await page.goto('/editor');
    await page.fill('input[name="title"]', 'C++ @ home: notes');
    await page.fill('input[name="description"]', 'Encoded');
    await page.fill('textarea[name="body"]', 'Text');
    await page.click('button:has-text("Publish")');
    await page.waitForURL('**/article/**');
    await expect(page.locator('h1')).toHaveText('C++ @ home: notes');
    await page.reload();
    await expect(page.locator('h1')).toHaveText('C++ @ home: notes');
  });
}
