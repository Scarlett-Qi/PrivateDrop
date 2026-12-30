import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Run the same pre-paint script as the browser, with no authenticated session.
function load(value, dark = false) {
  const props = new Map(),
    listeners = {};
  const root = {
    dataset: {},
    style: {
      setProperty: (name, val) => props.set(name, String(val)),
      removeProperty: (name) => props.delete(name),
    },
  };
  const document = {
    documentElement: root,
    querySelector: () => ({}),
    querySelectorAll: () => [],
    getElementById: () => null,
  };
  const source = readFileSync(new URL('../public/appearance.js', import.meta.url), 'utf8');
  runInNewContext(source, {
    window: { addEventListener: (key, fn) => (listeners[key] = fn) },
    document,
    matchMedia: () => ({ matches: dark, addEventListener() {} }),
    localStorage: { getItem: () => value },
  });
  return {
    props,
    root,
    change(next) {
      value = next;
      listeners.storage({ key: 'privatedrop.appearance.v1' });
    },
  };
}
test('theme migration and cross-tab reset preserve presets and reject invalid CSS', () => {
  const { props, root, change } = load('violet:system', true);
  assert.deepEqual(root.dataset, { color: 'violet', mode: 'dark' });
  change('custom:light:#abcDEF');
  assert.equal(props.get('--picked'), '#ABCDEF');
  assert.equal(root.dataset.color, 'custom');
  change('rose:dark:#abcdef');
  assert.equal(props.has('--solid'), false);
  assert.equal(props.get('--picked'), '#ABCDEF');
  change('custom:unknown:url(unsafe)');
  assert.deepEqual(root.dataset, { color: 'teal', mode: 'light' });
  assert(![...props.values()].some((s) => s.includes('unsafe')));
});
function luminance(css) {
  const [r, g, b] = css
    .match(/\d+/g)
    .map((v) => v / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}
test('custom shades maintain readable foregrounds and retain the chosen RGB color', () => {
  const { props, change } = load('teal:light');
  for (const hex of [
    '#000000',
    '#FFFFFF',
    '#FFFF00',
    '#00FF00',
    '#FF00FF',
    '#0000FF',
    '#777777',
    '#006644',
  ]) {
    change('custom:system:' + hex);
    assert.equal(props.get('--picked'), hex);
    const light = luminance(props.get('--solid')),
      dark = luminance(props.get('--bright'));
    assert(1.05 / (light + 0.05) >= 4.5);
    assert((dark + 0.05) / (luminance('rgb(25,35,46)') + 0.05) >= 4.5);
  }
});
