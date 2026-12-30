// Runs before first paint. Do not involve device keys or the relay in appearance changes.
(() => {
  const colors = new Map([
    ['teal', '松石绿'],
    ['blue', '海洋蓝'],
    ['violet', '鸢尾紫'],
    ['rose', '玫瑰粉'],
    ['amber', '琥珀橙'],
    ['slate', '石墨灰'],
  ]);
  const modes = new Map([
    ['light', '浅色'],
    ['dark', '深色'],
    ['system', '跟随系统'],
  ]);
  const storageKey = 'privatedrop.appearance.v1';
  const darkSystem = matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  let color, mode;
  function update() {
    const dark = mode === 'dark' || (mode === 'system' && darkSystem.matches);
    root.dataset.color = color;
    root.dataset.mode = dark ? 'dark' : 'light';
    document.querySelector('meta[name=theme-color]').content = dark ? '#19232e' : '#ffffff';
    for (const input of document.querySelectorAll('#appearance input')) {
      input.checked = input.value === (input.name === 'theme' ? color : mode);
    }
  }
  function read() {
    let value;
    try {
      value = localStorage.getItem(storageKey);
    } catch {}
    const [savedColor, savedMode] = (value || '').split(':');
    color = colors.has(savedColor) ? savedColor : 'teal';
    mode = modes.has(savedMode) ? savedMode : 'light';
    update();
  }
  read();
  darkSystem.addEventListener('change', update);
  window.addEventListener('storage', (event) => {
    if (event.key === storageKey || event.key === null) read();
  });
  function options(name, choices) {
    return Array.from(
      choices,
      ([value, label]) =>
        '<label><input type="radio" name="' +
        name +
        '" value="' +
        value +
        '">' +
        (name === 'theme'
          ? '<span aria-hidden="true" class="swatch" data-color="' + value + '"></span>'
          : '') +
        '<span>' +
        label +
        '</span></label>',
    ).join('');
  }
  window.mountAppearance = (host) => {
    host.innerHTML =
      '<fieldset><legend>主题颜色</legend><div class="swatches">' +
      options('theme', colors) +
      '</div></fieldset>' +
      '<fieldset><legend>显示模式</legend><div class="modes">' +
      options('mode', modes) +
      '</div></fieldset>' +
      '<small role="status">仅保存到当前浏览器</small>';
    update();
    host.onchange = ({ target }) => {
      if (target.name === 'theme') color = target.value;
      else if (target.name === 'mode') mode = target.value;
      update();
      try {
        localStorage.setItem(storageKey, color + ':' + mode);
      } catch {
        host.querySelector('small').textContent = '浏览器禁止保存，本次选择仅在当前页面有效';
      }
    };
  };
})();
