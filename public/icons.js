const paths = {
  filter: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  route:
    'M3 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0M15 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0M9 6h8a3 3 0 1 1 0 6H7a3 3 0 1 0 0 6h8',
  laptop:
    'M5 5h14a1 1 0 0 1 1 1v10H4V6a1 1 0 0 1 1-1ZM4 16l-2 3q0 1 2 1h16q2 0 2-1l-2-3M10 16v1h4v-1',
  tablet: 'M5 2h14q2 0 2 2v16q0 2-2 2H5q-2 0-2-2V4q0-2 2-2ZM11 18.5h2',
  server:
    'M4 3h16q2 0 2 2v4q0 2-2 2H4q-2 0-2-2V5q0-2 2-2ZM4 13h16q2 0 2 2v4q0 2-2 2H4q-2 0-2-2v-4q0-2 2-2ZM6 7h.1M6 17h.1M15 7h3M15 17h3',
  edit: 'M14 5l5 5m-16 11 5-1L21 7q1-1 0-2l-2-2q-1-1-2 0L4 16Z',
  scan: 'M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3m0 8v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3M3 12h18M8 8h2m4 8h2',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
  send: 'M21 3 3 10l7 4 4 7 7-18ZM10 14 21 3',
  lock: 'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  clip: 'm21 11-9 9a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8L15 6',
  image:
    'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM3 17l5-5 4 4 4-5 5 5M15 7a1 1 0 1 1 0 2 1 1 0 1 1 0-2Z',
  file: 'M5 3q0-1 1-1h8l5 5v14q0 1-1 1H6q-1 0-1-1ZM14 2v6h5M9 13h6m-6 4h4',
  star: 'm12 2 3.04 6.3 6.96 1-5 4.9 1.2 6.9-6.2-3.3-6.2 3.3 1.2-6.9-5-4.9 6.96-1Z',
  chat: 'M21 11.5a9 9 0 0 1-9 9 10 10 0 0 1-4.5-1L3 21l1.3-5A9 9 0 1 1 21 11.5ZM8 10h8m-8 4h5',
  paste:
    'M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3M9 3h6v4H9ZM9 12h6m-6 4h4',
  copy: 'M9 8h10q2 0 2 2v9q0 2-2 2H9q-2 0-2-2v-9q0-2 2-2Zm-6 7V5q0-2 2-2h10',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15m-9 4v7m4-7v7',
  menu: 'M3 6h18M3 12h18M3 18h18',
  plus: 'M5 12h14M12 5v14',
  x: 'M6 6l12 12M18 6 6 18',
  devices:
    'M10 17H4q-2 0-2-2V6q0-2 2-2h13q2 0 2 2v1M6 20h4m5-10h6q1 0 1 1v9q0 1-1 1h-6q-1 0-1-1v-9q0-1 1-1Z',
  desktop: 'M4 4h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM12 18v3m-4 0h8',
  phone: 'M7 2h10q1 0 1 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 1-2ZM11 18h2',
  settings:
    'M10 2h4l1 3 2 1 3-.4 2 3.5L20 12l2 3-2 3.5-3-.5-2 1-1 3h-4l-1-3-2-1-3 .5L2 15l2-3-2-3 2-3.5L7 6l2-1ZM12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8Z',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2 5.5 5 5',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  video: 'M3 5h13v14H3ZM16 10l6-4v12l-6-4',
};
export const icon = (id) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  paths[id] +
  '"/></svg>';
