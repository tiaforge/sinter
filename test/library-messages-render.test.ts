// A component library's messages in page tests (docs/libraries.md#words): its file goes in with the app's messages.
import { expect, test } from 'vitest';
import { render } from '../src/testing/index.js';
import { m } from '../src/messages.js';

test('render(): a library component\'s markup and script read its words from the messages given', async () => {
  const card = '<template data-sn-props="{ name: string }"><section data-sn-state="{ said: \'\' }"><b data-sn-text="m.w.grab({ name })"></b><i data-sn-text="said"></i></section></template>';
  class WCard { declare state: { said: string }; connected() { this.state.said = (m as unknown as { w: { lifted(): string } }).w.lifted(); } }
  const { root, flush } = await render('<w-card data-sn-with="{ name: \'Tea\' }"></w-card>', {
    components: { 'w-card': card }, scripts: { 'w-card': WCard }, locale: 'de',
    messages: { en: { hi: 'Hi', ...{ w: { grab: 'Move {name}', lifted: 'Lifted' } } }, de: { hi: 'Hallo', ...{ w: { grab: '{name} verschieben', lifted: 'Angehoben' } } } } as never,
  });
  await flush();
  expect(root.querySelector('b')!.textContent).toBe('Tea verschieben');
  expect(root.querySelector('i')!.textContent).toBe('Angehoben');
});
