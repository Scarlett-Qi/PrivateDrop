import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateRange, dayKey, findMessages } from '../public/search.js';
import { attachmentKind, previewType } from '../public/core.js';

const state = { profileIds: { newPhone: 'oldPhone' } };
const records = [
  ['oldPhone', { text: '湖边集合' }],
  ['desktop', { file: { name: '湖边.HEIC' } }],
  ['newPhone', { file: { name: '湖边.mov', type: 'application/octet-stream' } }],
  ['desktop', { file: { name: '湖边.PDF' } }],
  ['desktop', { file: { name: '录音.mp3' } }],
  ['unknown', { file: { name: '102268', visual: true } }],
  ['newPhone', { bad: true, text: '无法验证' }],
].map(([author, data], i) => ({
  id: i,
  data,
  author,
  star: i < 3,
  time: new Date(2024, 1, 28 + i, 23, 59, 59, 999).getTime(),
}));
const ids = (filters, tab = 0) => findMessages(records, state, tab, filters).map((m) => m.id);

test('a sender keeps its history across credential changes and device renames', () => {
  assert.deepEqual(ids({ sender: 'oldPhone' }), [0, 2]);
  assert.deepEqual(
    ids(
      { sender: 'oldPhone', type: 'video', query: ' .MOV ', from: '2024-02-29', to: '2024-03-01' },
      1,
    ),
    [2],
  );
  assert.deepEqual(ids({ sender: 'desktop', type: 'video' }), []);
  assert.deepEqual(ids({ query: '无法验证' }), []);
});
test('search intersects with the active tab and keeps media out of files', () => {
  assert.deepEqual(ids({ query: '湖边' }, 1), [0, 1, 2]);
  assert.deepEqual(ids({}, 2), [1, 2, 5]);
  assert.deepEqual(ids({ type: 'image' }, 2), [1]);
  assert.deepEqual(ids({ type: 'text' }), [0]);
  assert.deepEqual(ids({ type: 'file' }), [3, 4]);
  assert.deepEqual(ids({ query: 'pdf' }, 3), [3]);
  assert.deepEqual(ids({ type: 'image' }, 3), []);
  assert.deepEqual(ids({ type: 'video' }, 1), [2]);
});
test('date filters include both local endpoints and treat one date as a single day', () => {
  assert.deepEqual(ids({ from: '2024-02-29' }), [1]);
  assert.deepEqual(ids({ to: '2024-02-29' }), [1]);
  assert.deepEqual(ids({ from: '2024-02-29', to: '2024-03-01' }), [1, 2]);
  assert.deepEqual(ids({ from: '2024-03-01', to: '2024-02-29' }), []);
  assert.equal(dayKey(new Date(2024, 2, 1, 0, 0)), '2024-03-01');
});
test('shortcuts count calendar days across year, leap day and clock changes', () => {
  const now = new Date(2024, 2, 1, 0, 15);
  assert.deepEqual(dateRange('today', now), ['2024-03-01', '2024-03-01']);
  assert.deepEqual(dateRange('yesterday', now), ['2024-02-29', '2024-02-29']);
  assert.deepEqual(dateRange('7', new Date(2024, 2, 12, 0, 15)), ['2024-03-06', '2024-03-12']);
  assert.deepEqual(dateRange('30', new Date(2025, 0, 1)), ['2024-12-03', '2025-01-01']);
  assert.deepEqual(dateRange('', now), ['', '']);
});
test('unknown media stays in the media tab without enabling unsafe inline previews', () => {
  assert.equal(attachmentKind({ name: 'x', visual: true }), 'media');
  assert.equal(
    attachmentKind({ name: 'x', mediaKind: 'video', type: 'application/octet-stream' }),
    'video',
  );
  assert.equal(attachmentKind({ name: 'x', type: 'image/heic' }), 'image');
  assert.equal(attachmentKind({ name: 'x.MKV' }), 'video');
  assert.equal(attachmentKind({ name: 'x.mp4.exe' }), 'file');
  assert.equal(previewType('image/heic'), 'application/octet-stream');
});
