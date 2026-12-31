// Keep memory proportional to the window, never to the file size.
export function windowSize(ms, connection, memory) {
  if (connection?.saveData || ['slow-2g', '2g'].includes(connection?.effectiveType) || memory <= 2)
    return 1;
  if (memory <= 4 || connection?.effectiveType === '3g') return 2;
  return ms >= 180 ? 3 : 2;
}

// Consumer drives the window, including when a media request only covers a range.
// Catch out-of-order failures immediately but report them in stream order.
export function orderedReader(first, last, width, load, signal) {
  let next = first,
    current = first;
  const pending = [];
  return async () => {
    signal.throwIfAborted();
    if (current > last) throw RangeError('超出下载范围');
    while (next <= last && pending.length < width()) {
      const index = next++;
      pending.push(
        Promise.resolve()
          .then(() => {
            signal.throwIfAborted();
            return load(index);
          })
          .then(
            (value) => ({ value }),
            (error) => ({ error }),
          ),
      );
    }
    const result = await pending.shift();
    signal.throwIfAborted();
    if ('error' in result) throw result.error;
    current++;
    return result.value;
  };
}

// Stop all sibling writes before a job can be resumed or discarded.
export async function uploadPool(count, width, controller, task) {
  let next = 0,
    failure;
  async function worker(slot) {
    try {
      while (next < count && slot < width()) {
        controller.signal.throwIfAborted();
        await task(next++);
      }
    } catch (error) {
      failure ??= error;
      controller.abort();
    }
  }
  await Promise.all(Array.from({ length: Math.min(count, width()) }, (_, i) => worker(i)));
  if (failure) throw failure;
}
