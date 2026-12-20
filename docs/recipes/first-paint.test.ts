import { expect, test } from 'vitest';
import { firstPaint, memoryStorage, mockRequests, render } from '@tiaforge-ui/sinter/testing';
import page from './first-paint.html?raw';

// the message files (see the Messages recipe)
const messages = {
  en: { nav: 'Main navigation', collapse: 'Collapse menu', mail: 'Mail', calendar: 'Calendar' },
  de: { nav: 'Hauptnavigation', collapse: 'Menü einklappen', mail: 'E-Mail', calendar: 'Kalender' },
};

test('before the page\'s code: messages in the page\'s language, the current page, the persisted collapse', async () => {
  const storage = memoryStorage();
  storage.setItem('sn:nav-collapsed', 'true');
  // the German page (`localePrefix` builds one per language)
  const { root } = await firstPaint(page, { messages, storage, locale: 'de' });
  expect([...root.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('aria-current')])).toEqual([['E-Mail', 'page'], ['Kalender', null]]);
  expect(root.querySelector('input')!.checked).toBe(true);
  expect(root.querySelector('nav > span')).toBeNull();  // the user's name waits for its data
});

test('the page\'s code takes over without changing what was shown, then fills in data', async () => {
  const storage = memoryStorage();
  storage.setItem('sn:nav-collapsed', 'true');
  let shown = '';
  const requests = mockRequests({ 'GET /api/user': { name: 'Ada' } });
  const { root, settle } = await render(page, {
    messages, storage, requests,
    firstPaint: { afterDraw: () => { shown = document.querySelector('nav')!.outerHTML; } },
  });
  expect(root.querySelector('nav')!.outerHTML).toBe(shown);
  await settle();
  expect(root.querySelector('nav')!.textContent).toContain('Ada');
  expect(root.querySelector('input')!.checked).toBe(true);
});
