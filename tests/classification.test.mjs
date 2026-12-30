import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isVisual, previewType } from '../public/core.js';
test('photo and video categories are distinct from other attachments, including legacy uploads', () => {
  for (const name of ['a.HEIC', 'photo.jpeg', 'movie.MKV', 'film.MOV'])
    assert(isVisual({ name, type: 'application/octet-stream' }));
  for (const name of ['notes.pdf', 'archive.zip', 'sample.ts', 'note.mp3', 'fake.png.exe'])
    assert(!isVisual({ name, type: 'application/octet-stream' }));
  assert(isVisual({ name: 'x', type: 'video/mp4' }));
  assert(isVisual({ name: 'x', type: 'application/octet-stream', visual: true }));
  assert.equal(previewType('image/svg+xml'), 'application/octet-stream');
});
