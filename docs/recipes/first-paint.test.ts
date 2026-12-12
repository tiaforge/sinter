import { expect, test } from 'vitest';
import { memoryStorage, mockRequests, render } from '@tiaforge-ui/sinter/testing';
import page from './first-paint.html?raw';

// the message files (see the Messages recipe)
const messages = {
  en: { nav: 'Main navigation', collapse: 'Collapse menu', mail: 'Mail', calendar: 'Calendar' },
  de: { nav: 'Hauptnavigation', collapse: 'Menü einklappen', mail: 'E-Mail', calendar: 'Kalender' },
};

test('before any data: messages in the page\'s language, the current page, the persisted collapse', async () => {
  const storage = memoryStorage();
  storage.setItem('sn:nav-collapsed', 'true');
  // the German page (`localePrefix` builds one per language); the user's request never answers
  const requests = mockRequests({ 'GET /api/user': () => new Promise(() => {}) });
  const { root } = await render(page, { messages, storage, requests, locale: 'de', firstPaint: true });
  expect([...root.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('aria-current')])).toEqual([['E-Mail', 'page'], ['Kalender', null]]);
  expect(root.querySelector('input')!.checked).toBe(true);
  expect(root.querySelector('nav > span')).toBeNull();  // the user's name waits for its data
});

test('then the data fills in, and nothing else changes', async () => {
  const storage = memoryStorage();
  storage.setItem('sn:nav-collapsed', 'true');
  const requests = mockRequests({ 'GET /api/user': { name: 'Ada' } });
  const { root, settle } = await render(page, { messages, storage, requests, firstPaint: true });
  await settle();
  expect(root.querySelector('nav')!.textContent).toContain('Ada');
  expect(root.querySelector('input')!.checked).toBe(true);
  expect(root.querySelector('a[aria-current]')!.getAttribute('href')).toBe('/mail/');
});
