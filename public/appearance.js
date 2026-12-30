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
  const validHex = /^#[0-9a-f]{6}$/i;
  const initial = '#7857DB';
  let color, mode, custom;
  // Keep the exact picked value in the editor. Choose a related shade for
  // accent text, including when the user picks pure white or black.
  function palette(hex) {
    const rgb = hex
      .slice(1)
      .match(/../g)
      .map((part) => parseInt(part, 16));
    const [r, g, b] = rgb;
    const hi = Math.max(...rgb),
      span = hi - Math.min(...rgb);
    const hue = !span
      ? 0
      : 60 * (hi === r ? (g - b) / span : hi === g ? 2 + (b - r) / span : 4 + (r - g) / span);
    function shade(end) {
      for (let step = 0; step <= 100; step++) {
        const channels = rgb.map((v) => Math.round(v + ((end - v) * step) / 100));
        const [red, green, blue] = channels.map((v) => {
          const c = v / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        const y = red * 0.2126 + green * 0.7152 + blue * 0.0722;
        if (end === 0 ? y <= 0.13 : y >= 0.44) return 'rgb(' + channels.join(',') + ')';
      }
    }
    return {
      solid: shade(0),
      bright: shade(255),
      shift: hue - 173 + 'deg',
      saturation: Math.min(1, span / 80),
    };
  }
  function update() {
    const dark = mode === 'dark' || (mode === 'system' && darkSystem.matches);
    root.dataset.color = color;
    if (color === 'custom') {
      for (const [key, value] of Object.entries(palette(custom)))
        root.style.setProperty('--' + key, value);
    } else {
      for (const key of ['solid', 'bright', 'shift', 'saturation'])
        root.style.removeProperty('--' + key);
    }
    root.style.setProperty('--picked', custom);
    root.dataset.mode = dark ? 'dark' : 'light';
    document.querySelector('meta[name=theme-color]').content = dark ? '#19232e' : '#ffffff';
    for (const input of document.querySelectorAll('#appearance input[type=radio]')) {
      input.checked = input.value === (input.name === 'theme' ? color : mode);
    }
    const picker = document.getElementById('pickColor'),
      field = document.getElementById('hexColor');
    if (picker && picker.value.toUpperCase() !== custom) picker.value = custom;
    if (field && field !== document.activeElement) field.value = custom;
  }
  function read() {
    let value;
    try {
      value = localStorage.getItem(storageKey);
    } catch {}
    const [savedColor, savedMode, savedHex] = (value || '').split(':');
    custom = validHex.test(savedHex) ? savedHex.toUpperCase() : initial;
    color =
      colors.has(savedColor) || (savedColor === 'custom' && validHex.test(savedHex))
        ? savedColor
        : 'teal';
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
      '</div><div class="custom-color">' +
      '<label class="custom-option"><input type="radio" name="theme" value="custom"><span class="custom-dot"></span>自定义</label>' +
      '<input type="text" id="hexColor" aria-label="自定义十六进制色号" autocomplete="off" spellcheck="false" maxlength="7" placeholder="#7857DB">' +
      '<label class="picker"><input type="color" id="pickColor" aria-label="打开取色器"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m13 5 6 6m-4-4 4-4a2 2 0 0 1 3 3l-4 4m-4-2L4 18l-1 4 4-1 10-10"/></svg>取色</label>' +
      '</div></fieldset>' +
      '<fieldset><legend>显示模式</legend><div class="modes">' +
      options('mode', modes) +
      '</div></fieldset>' +
      '<small role="status">仅保存到当前浏览器</small>';
    update();
    const picker = host.querySelector('#pickColor'),
      field = host.querySelector('#hexColor');
    const hint = host.querySelector('small');
    let message = '仅保存到当前浏览器';
    function save() {
      update();
      try {
        localStorage.setItem(storageKey, [color, mode, custom].join(':'));
      } catch {
        message = '浏览器禁止保存，本次选择仅在当前页面有效';
      }
      hint.textContent = message;
    }
    function pick(value) {
      custom = value.toUpperCase();
      color = 'custom';
      save();
    }
    picker.oninput = picker.onchange = () => pick(picker.value);
    field.onfocus = () => field.select();
    field.oninput = () => {
      const code = '#' + field.value.trim().replace(/^#/, '');
      field.removeAttribute('aria-invalid');
      if (validHex.test(code)) pick(code);
      else hint.textContent = '请输入 6 位色号，例如 #7857DB';
    };
    field.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (!/^#?[0-9a-f]{6}$/i.test(field.value)) {
          field.setAttribute('aria-invalid', 'true');
          field.select();
        } else field.blur();
      }
    };
    field.onblur = () => {
      field.value = custom;
      hint.textContent = message;
      field.removeAttribute('aria-invalid');
    };
    host.onchange = ({ target }) => {
      if (target.name === 'theme') color = target.value;
      else if (target.name === 'mode') mode = target.value;
      else return;
      save();
    };
  };
})();
