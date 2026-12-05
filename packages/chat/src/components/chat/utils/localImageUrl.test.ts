import { test } from 'node:test';
import assert from 'node:assert/strict';

import { transformLocalImageUrl } from './localImageUrl';

// transformLocalImageUrl 把本地磁盘路径映射到 /api/providers/local-image 代理。
// 覆盖五形态:C:/(正斜杠盘符)、C:\(反斜杠盘符)、/C:/(前导斜杠盘符,万象
// sidecar 实锤的模型自发误写形态)、file:///C:/;以及必须原样放行的 http(s)
// 与站点相对路径。代理只接受已注册项目/~/.codex/~/.claude 白名单,UNC
// (\\server\share)会斜杠归一破坏前缀,不在映射范围。

const PROXY = '/api/providers/local-image?path=';

test('maps plain windows drive path with forward slashes', () => {
  const out = transformLocalImageUrl('C:/Users/me/img.png');
  assert.equal(out, `${PROXY}${encodeURIComponent('C:/Users/me/img.png')}`);
});

test('maps backslash drive path (percent-encoded by markdown pipeline)', () => {
  // remark 管线会把 \ 编码为 %5C,decodeURIComponent 后应还原为反斜杠盘符
  const out = transformLocalImageUrl('C:%5CUsers%5Cme%5Cimg.png');
  assert.equal(out, `${PROXY}${encodeURIComponent('C:\\Users\\me\\img.png')}`);
});

test('maps leading-slash drive path /C:/ (model-emitted broken form)', () => {
  const out = transformLocalImageUrl('/C:/Users/me/img.png');
  assert.equal(out, `${PROXY}${encodeURIComponent('C:/Users/me/img.png')}`);
  // 编码后的代理参数里不允许残留前导斜杠
  assert.doesNotMatch(out, /path=%2F/);
});

test('maps multi leading slashes //C:/', () => {
  const out = transformLocalImageUrl('//C:/Users/me/img.png');
  assert.equal(out, `${PROXY}${encodeURIComponent('C:/Users/me/img.png')}`);
});

test('maps file:///C:/ URL', () => {
  const out = transformLocalImageUrl('file:///C:/Users/me/img.png');
  assert.equal(out, `${PROXY}${encodeURIComponent('file:///C:/Users/me/img.png')}`);
});

test('passes through http(s) URLs untouched', () => {
  assert.equal(transformLocalImageUrl('https://example.com/a.png'), 'https://example.com/a.png');
  assert.equal(transformLocalImageUrl('http://example.com/a.png'), 'http://example.com/a.png');
});

test('passes through site-relative and protocol-relative URLs untouched', () => {
  assert.equal(transformLocalImageUrl('/debug/ui-acceptance/x.png'), '/debug/ui-acceptance/x.png');
  assert.equal(transformLocalImageUrl('debug/ui-acceptance/x.png'), 'debug/ui-acceptance/x.png');
  assert.equal(transformLocalImageUrl('//example.com/a.png'), '//example.com/a.png');
});

test('does not map UNC path (proxy would mangle its prefix)', () => {
  assert.equal(transformLocalImageUrl('\\\\server\\share\\a.png'), '\\\\server\\share\\a.png');
});

test('keeps original url when percent-encoding is invalid', () => {
  const bad = '%E0%A4%A';
  assert.equal(transformLocalImageUrl(bad), bad);
});
