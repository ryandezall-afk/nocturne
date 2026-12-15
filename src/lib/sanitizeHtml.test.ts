import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isSafeExternalHttpsUrl,
  isSafeImageUrl,
  isSafeLinkUrl,
  sanitizeReaderHtml,
} from './sanitizeHtml.ts';

describe('sanitizeReaderHtml', () => {
  it('strips scripts, iframes, objects, and inline event handlers', () => {
    const dirty = [
      '<p>Hello <em>world</em></p>',
      '<script>alert("xss")</script>',
      '<iframe src="https://evil.example"></iframe>',
      '<object data="evil.swf"></object>',
      '<img src="https://cdn.example/img.jpg" onerror="alert(1)" />',
      '<img/onerror="alert(2)" src="https://cdn.example/ok.png">',
      '<a href="javascript:alert(3)">click</a>',
      '<img src="data:image/svg+xml;base64,PHN2Zz4=" />',
    ].join('');

    const clean = sanitizeReaderHtml(dirty);
    assert.ok(clean.includes('<p>Hello <em>world</em></p>'));
    assert.ok(!/script/i.test(clean));
    assert.ok(!/iframe/i.test(clean));
    assert.ok(!/object/i.test(clean));
    assert.ok(!/onerror/i.test(clean));
    assert.ok(!/javascript:/i.test(clean));
    assert.ok(!/image\/svg\+xml/i.test(clean));
  });

  it('validates link, image, and external HTTPS URLs strictly', () => {
    assert.equal(isSafeLinkUrl('https://example.com/book'), true);
    assert.equal(isSafeLinkUrl('#chapter-2'), true);
    assert.equal(isSafeLinkUrl('javascript:alert(1)'), false);
    assert.equal(isSafeLinkUrl('  java\nscript:alert(1)'), false);

    assert.equal(isSafeImageUrl('blob:https://nocturne.local/123'), true);
    assert.equal(isSafeImageUrl('data:image/png;base64,iVBORw0KGgo='), true);
    assert.equal(isSafeImageUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
    assert.equal(isSafeImageUrl('data:text/html;base64,PHNjcmlwdD4='), false);

    assert.equal(isSafeExternalHttpsUrl('https://github.com/ryandezall-afk/nocturne/releases'), true);
    assert.equal(isSafeExternalHttpsUrl('http://insecure.example/app.exe'), false);
    assert.equal(isSafeExternalHttpsUrl('javascript:alert(1)'), false);
  });
});
