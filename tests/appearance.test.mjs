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
  const window = { addEventListener: (key, fn) => (listeners[key] = fn) };
  runInNewContext(source, {
    window,
    document,
    matchMedia: () => ({ matches: dark, addEventListener() {} }),
    localStorage: {
      getItem: () => value,
      setItem(key, next) {
        assert.equal(key, 'privatedrop.appearance.v1');
        value = next;
      },
    },
  });
  return {
    props,
    root,
    mount: window.mountAppearance,
    saved: () => value,
    change(next) {
      value = next;
      listeners.storage({ key: 'privatedrop.appearance.v1' });
    },
  };
}
test('theme migration and cross-tab reset preserve presets and reject invalid CSS', () => {
  const { props, root, change } = load('violet:system', true);
  assert.deepEqual(root.dataset, { color: 'violet', mode: 'dark', layout: 'classic' });
  change('custom:light:#abcDEF');
  assert.equal(props.get('--picked'), '#ABCDEF');
  assert.equal(root.dataset.color, 'custom');
  change('rose:dark:#abcdef');
  assert.equal(props.has('--solid'), false);
  assert.equal(props.get('--picked'), '#ABCDEF');
  change('custom:unknown:url(unsafe)');
  assert.deepEqual(root.dataset, { color: 'teal', mode: 'light', layout: 'classic' });
  assert(![...props.values()].some((s) => s.includes('unsafe')));
});
test('layouts preserve old custom colors and remain independent of color and mode', () => {
  const { mount, root, props, saved, change } = load('custom:system:#306adb', true);
  const host = { querySelector: () => ({}) };
  mount(host);
  const select = (name, value) => host.onchange({ target: { name, value } });
  assert.equal(root.dataset.layout, 'classic');
  for (const layout of ['float', 'journal', 'compact', 'telegram', 'whatsapp', 'classic']) {
    select('layout', layout);
    assert.equal(saved(), 'custom:system:#306ADB:' + layout);
    assert.deepEqual(root.dataset, { color: 'custom', mode: 'dark', layout });
    assert.equal(props.get('--picked'), '#306ADB');
    assert.equal(load(saved()).root.dataset.layout, layout);
  }
  change('blue:light:#306ADB:journal');
  select('mode', 'dark');
  select('theme', 'rose');
  select('layout', 'unknown');
  assert.equal(saved(), 'rose:dark:#306ADB:journal');
  change('rose:dark:#306ADB:unknown');
  assert.deepEqual(root.dataset, { color: 'rose', mode: 'dark', layout: 'classic' });
  change(null);
  assert.deepEqual(root.dataset, { color: 'teal', mode: 'light', layout: 'classic' });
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

test('chat layouts have local previews and follow the same browser preferences', () => {
  const { mount, saved, root, change } = load('blue:light:#B17E2B:telegram');
  const host = { querySelector: () => ({}) };
  mount(host);
  assert.equal((host.innerHTML.match(/name="layout"/g) || []).length, 6);
  assert.equal((host.innerHTML.match(/class="layout-preview"/g) || []).length, 6);
  assert.doesNotMatch(host.innerHTML, /undefined/);
  assert.equal(root.dataset.layout, 'telegram');
  host.onchange({ target: { name: 'layout', value: 'whatsapp' } });
  assert.equal(saved(), 'blue:light:#B17E2B:whatsapp');
  change('custom:dark:#B17E2B:telegram');
  assert.deepEqual(root.dataset, { color: 'custom', mode: 'dark', layout: 'telegram' });
  change('teal:system:#B17E2B:whatsapp');
  assert.deepEqual(root.dataset, { color: 'teal', mode: 'light', layout: 'whatsapp' });
});
