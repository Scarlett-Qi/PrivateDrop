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
  const layouts = new Map([
    ['classic', '经典'],
    ['float', '浮光'],
    ['journal', '手账'],
    ['compact', '紧凑'],
    ['telegram', 'Telegram'],
    ['whatsapp', 'WhatsApp'],
  ]);
  const storageKey = 'privatedrop.appearance.v1';
  const darkSystem = matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const validHex = /^#[0-9a-f]{6}$/i;
  const initial = '#7857DB';
  let color, mode, custom, layout;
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
  function applyLayout() {
    if (root.dataset.layout === layout) return;
    // Keep the same conversation position without re-rendering decrypted messages.
    const scroll = document.getElementById('scroll');
    if (!scroll?.clientHeight) {
      root.dataset.layout = layout;
      return;
    }
    const bottom = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 8;
    const top = scroll.getBoundingClientRect().top;
    const anchor =
      !bottom &&
      Array.from(scroll.querySelectorAll('.post')).find(
        (post) => post.getBoundingClientRect().bottom > top,
      );
    const offset = anchor && anchor.getBoundingClientRect().top - top;
    root.dataset.layout = layout;
    if (bottom) scroll.scrollTop = scroll.scrollHeight;
    else if (anchor)
      scroll.scrollTop +=
        anchor.getBoundingClientRect().top - scroll.getBoundingClientRect().top - offset;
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
    applyLayout();
    document.querySelector('meta[name=theme-color]').content = dark ? '#19232e' : '#ffffff';
    const selected = { theme: color, mode, layout };
    for (const input of document.querySelectorAll('#appearance input[type=radio]'))
      input.checked = input.value === selected[input.name];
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
    const [savedColor, savedMode, savedHex, savedLayout] = (value || '').split(':');
    layout = layouts.has(savedLayout) ? savedLayout : 'classic';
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
  // Tiny live previews use the current palette and never display message contents.
  function preview(value) {
    const shapes = {
      classic:
        '<path fill="var(--surface)" d="M0 0h22v60H0zM23 0h73v11H23z"/><rect x="4" y="7" width="14" height="5" rx="2"/><path stroke="var(--sub)" stroke-width="2" d="M5 19h11M5 25h9M5 31h11"/><rect fill="var(--surface)" x="29" y="17" width="37" height="10" rx="3"/><rect x="54" y="31" width="35" height="10" rx="3"/><rect fill="var(--surface)" x="28" y="47" width="62" height="9" rx="3"/>',
      float:
        '<rect fill="var(--surface)" x="4" y="4" width="21" height="52" rx="6"/><path stroke="currentColor" stroke-width="7" stroke-dasharray="7 2" d="M7 15h16M7 24h16" opacity=".35"/><rect x="7" y="12" width="7" height="7" rx="2"/><rect fill="var(--surface)" x="29" y="4" width="63" height="10" rx="5"/><circle cx="34" cy="24" r="4"/><rect fill="var(--surface)" x="40" y="19" width="27" height="10" rx="5"/><rect x="54" y="32" width="36" height="10" rx="5"/><rect fill="var(--surface)" x="31" y="46" width="59" height="10" rx="5"/><circle cx="84" cy="51" r="3.5"/>',
      journal:
        '<path stroke="currentColor" opacity=".17" d="M0 10H96M0 20H96M0 30H96M0 40H96M0 50H96"/><path fill="var(--surface)" d="M0 0h23v60H0zM31 12h33v15H31zM30 47h60v9H30z"/><path stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-dasharray="1 7" d="M23 5v52"/><path d="M4 9h15v6H4zM41 10h13v4H41zM51 29h38v15H51z"/><path stroke="var(--ink)" stroke-width="2" d="M56 35h25M56 39h15"/><path stroke="var(--sub)" stroke-width="2" d="M5 21h12M5 29h11M5 37h9M36 19h20M36 23h12"/>',
      telegram:
        '<path fill="var(--surface)" d="M0 0h23v60H0zM24 0h72v11H24z"/><circle cx="31" cy="5.5" r="4" fill="#349adb"/><path stroke="currentColor" stroke-width="2" d="M38 5h16M11 10h9M11 21h7M11 32h9"/><circle cx="6" cy="10" r="3.5" fill="#349adb"/><circle cx="6" cy="21" r="3.5" fill="#e59c43"/><circle cx="6" cy="32" r="3.5" fill="#8d70db"/><rect fill="var(--surface)" x="31" y="16" width="35" height="12" rx="5"/><rect fill="var(--my-bubble)" x="51" y="31" width="39" height="11" rx="5"/><path stroke="currentColor" stroke-width="2" d="M35 21h12M55 36h20"/><rect fill="var(--surface)" x="31" y="46" width="47" height="10" rx="4"/><circle cx="85" cy="51" r="5"/>',
      whatsapp:
        '<path fill="var(--surface)" d="M0 0h23v60H0zM24 46h72v14H24zM30 16h34v12H33v-9Z"/><path fill="#087664" d="M0 0h96v11H0z"/><path stroke="white" stroke-width="2" d="M30 6h20M5 6h12"/><rect x="3" y="15" width="17" height="6" rx="3"/><path stroke="var(--sub)" stroke-width="2" d="M5 26h14M5 32h10M37 22h19"/><path fill="var(--my-bubble)" d="M51 31h40l-3 3v9H51z"/><path stroke="currentColor" stroke-width="2" d="M55 36h17M77 40h7"/><rect fill="var(--muted)" x="28" y="49" width="63" height="8" rx="4"/><circle cx="86" cy="53" r="3.5" fill="#0a9966"/>',
      compact:
        '<path fill="var(--surface)" d="M0 0h96v60H0z"/><path fill="var(--tint)" d="M0 0h18v60H0zM18 0h78v9H18zM18 49h78v11H18z"/><path stroke="currentColor" stroke-width="3" d="M3 6h11M22 15h8M22 25h8M22 35h8M22 45h8M82 54h10"/><path stroke="var(--sub)" stroke-width="2" d="M35 15h34M35 25h44M35 35h26M35 45h38M4 14h9M4 21h9M4 28h9"/>',
    };
    return (
      '<svg aria-hidden="true" class="layout-preview" viewBox="0 0 96 60" fill="currentColor">' +
      shapes[value] +
      '</svg>'
    );
  }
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
          : name === 'layout'
            ? preview(value)
            : '') +
        '<span>' +
        label +
        '</span></label>',
    ).join('');
  }
  window.mountAppearance = (host) => {
    host.innerHTML =
      '<fieldset><legend>界面主题</legend><div class="layouts">' +
      options('layout', layouts) +
      '</div></fieldset>' +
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
        localStorage.setItem(storageKey, [color, mode, custom, layout].join(':'));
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
      else if (target.name === 'layout' && layouts.has(target.value)) layout = target.value;
      else return;
      save();
    };
  };
})();
