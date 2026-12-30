import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scannedCode } from '../public/scan.js';
const origin = 'https://drop.example.com';
const code = 'a-9_'.repeat(8);
const link = origin + '/#join=' + code;
test('scan accepts the current origin’s canonical device invitation', () => {
  assert.equal(scannedCode(link, origin), code);
  assert.equal(scannedCode('http://127.0.0.1:18790/#join=' + code, 'http://127.0.0.1:18790'), code);
});
test('scan rejects malformed, foreign and non-pairing QR codes', () => {
  for (const s of [
    null,
    undefined,
    code,
    '',
    link + '\n',
    link + '?',
    link + '#',
    link.slice(0, -1),
    link + '01234567890',
    link.replace('https:', 'http:'),
    link.replace(origin, origin + '.invalid'),
    link.replace(origin, origin + ':444'),
    link.replace(origin, origin + '@other.example'),
    link.replace('#join=', '?join='),
    link.replace('/#', '/other/#'),
    'javascript:alert(1)',
    origin + '/#join=' + '!'.repeat(32),
  ]) {
    assert.equal(scannedCode(s, origin), null);
  }
});
