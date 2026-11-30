import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanLocation, stripHtml } from './html';

test('stripHtml decodes Greenhouse entities before removing tags', () => {
  const encoded = [
    '&lt;h2&gt;Who we are&lt;/h2&gt;',
    '&lt;p&gt;Stripe is a platform.&lt;/p&gt;',
    '&lt;ul&gt;',
    '&lt;li&gt;Build components&lt;/li&gt;',
    '&lt;li&gt;&lt;p&gt;Write docs&lt;/p&gt;&lt;/li&gt;',
    '&lt;/ul&gt;',
  ].join('');

  const text = stripHtml(encoded);

  assert.equal(text.includes('<'), false);
  assert.equal(text.includes('>'), false);
  assert.equal(
    text,
    ['Who we are', 'Stripe is a platform.', '- Build components', '- Write docs'].join('\n')
  );
});

test('stripHtml keeps paragraph breaks and collapses spaces', () => {
  const text = stripHtml('<p>Hello   <strong>world</strong></p><p>Next&nbsp;line</p>');
  assert.equal(text, 'Hello world\nNext line');
});

test('stripHtml decodes double-encoded text entities', () => {
  const text = stripHtml('&lt;p&gt;What&amp;#39;s next&amp;nbsp;here &amp;amp; now&lt;/p&gt;');
  assert.equal(text, "What's next here & now");
});

test('stripHtml limits blank lines to one', () => {
  const text = stripHtml('<p>A</p><br><br><br><p>B</p>');
  assert.equal(text, 'A\n\nB');
});

test('cleanLocation drops placeholders', () => {
  assert.equal(cleanLocation('na'), undefined);
  assert.equal(cleanLocation('N/A'), undefined);
  assert.equal(cleanLocation(' TBD '), undefined);
  assert.equal(cleanLocation('  '), undefined);
  assert.equal(cleanLocation(null), undefined);
  assert.equal(cleanLocation('Remote - US'), 'Remote - US');
});
