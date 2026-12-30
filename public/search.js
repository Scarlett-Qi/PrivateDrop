import { attachmentKind } from './core.js';
import { profileId } from './profiles.js';

// Local calendar days, including across clock changes. Never parse YYYY-MM-DD as UTC.
export function dayKey(time) {
  const d = new Date(time);
  return [
    String(d.getFullYear()).padStart(4, '0'),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}
export function dateRange(period, now = new Date()) {
  if (!period) return ['', ''];
  const end = new Date(now);
  if (period === 'yesterday') end.setDate(end.getDate() - 1);
  const start = new Date(end);
  if (period === '7' || period === '30') start.setDate(start.getDate() - Number(period) + 1);
  return [dayKey(start), dayKey(end)];
}

export function findMessages(rows, state, tab, { query = '', type, sender, from, to }) {
  const keyword = query.trim().toLowerCase();
  return rows.filter(({ data, star, author, time }) => {
    if (tab === 1 && !star) return false;
    if (sender && (data.bad || profileId(state, author) !== sender)) return false;
    if (from || to) {
      const day = dayKey(time);
      if (day < (from || to) || day > (to || from)) return false;
    }
    if (type || tab >= 2) {
      const kind = data.bad ? 'unknown' : data.file ? attachmentKind(data.file) : 'text';
      if (tab === 2 && !['image', 'video', 'media'].includes(kind)) return false;
      if (tab === 3 && kind !== 'file') return false;
      if (type && kind !== type) return false;
    }
    return (
      !keyword ||
      (!data.bad &&
        String(data.text || data.file?.name || '')
          .toLowerCase()
          .includes(keyword))
    );
  });
}
