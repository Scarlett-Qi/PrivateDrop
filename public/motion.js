// Only animate the result of an interaction. No network call, focus change,
// camera cleanup or modal state transition waits for a visual effect.
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const running = new Set();
reduced.addEventListener('change', () => {
  if (reduced.matches) for (const animation of running) animation.cancel();
});
const easeOut = 'cubic-bezier(.2,.75,.22,1)';
const spring = 'cubic-bezier(.2,.94,.29,1.24)';
function play(el, frames, duration, easing = easeOut) {
  if (!el?.isConnected || !el.animate || document.hidden || reduced.matches) return;
  for (const old of el.getAnimations()) if (running.has(old)) old.cancel();
  const animation = el.animate(frames, { duration, easing });
  running.add(animation);
  const remove = () => running.delete(animation);
  animation.onfinish = animation.oncancel = remove;
  return animation;
}
export function enter(el, distance = 8) {
  play(
    el,
    [
      { opacity: 0, translate: '0 ' + distance + 'px' },
      { opacity: 1, translate: '0 0' },
    ],
    205,
  );
}
export function pop(el) {
  play(el, [{ scale: '.78' }, { scale: '1' }], 285, spring);
}
export function sent(el) {
  play(
    el,
    [
      { translate: '0 0', opacity: 1 },
      { translate: '5px -5px', opacity: 0, offset: 0.42 },
      { translate: '-4px 4px', opacity: 0, offset: 0.43 },
      { translate: '0 0', opacity: 1 },
    ],
    325,
    'ease-in-out',
  );
}
export function newMessages(feed, ids) {
  for (const id of ids) {
    const el = feed.querySelector('[data-id="' + id + '"]');
    if (!el) continue;
    const mine = el.classList.contains('mine');
    play(
      el,
      [
        {
          opacity: 0,
          translate: (mine ? '5' : '-5') + 'px 11px',
          scale: '.975',
          transformOrigin: mine ? 'right bottom' : 'left bottom',
        },
        {
          opacity: 1,
          translate: '0 0',
          scale: '1',
          transformOrigin: mine ? 'right bottom' : 'left bottom',
        },
      ],
      255,
    );
  }
}
// Quick taps and keyboard activation can be shorter than a single frame.
document.addEventListener(
  'click',
  (event) => {
    const btn = event.target.closest('button:enabled, a.btn');
    if (!btn || btn.closest('#tabs')) return;
    const small = btn.matches('.icon,.action');
    play(btn, [{ scale: small ? '.87' : '.97' }, { scale: '1' }], small ? 265 : 220, spring);
  },
  true,
);

// A nested screen replaces the current form synchronously. Measure its final
// dimensions after the caller has mounted controls, before the next paint.
export function swapPanel(dialog, panel, previous) {
  enter(panel);
  if (reduced.matches || !dialog.animate) return;
  const content = panel.firstElementChild;
  queueMicrotask(() => {
    if (!dialog.open || panel.firstElementChild !== content) return;
    for (const animation of dialog.getAnimations()) if (running.has(animation)) animation.cancel();
    const next = { height: dialog.offsetHeight + 'px', width: dialog.offsetWidth + 'px' };
    if (next.height === previous.height && next.width === previous.width) return;
    // Keep the selected row visible when returning to a long settings list.
    const top = dialog.scrollTop;
    const animation = play(dialog, [previous, next], 205);
    if (animation && top)
      animation.finished.then(
        () => {
          if (dialog.open && panel.firstElementChild === content) dialog.scrollTop = top;
        },
        () => {},
      );
  });
}
