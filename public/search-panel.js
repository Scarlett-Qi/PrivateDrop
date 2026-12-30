import { dateRange } from './search.js';
import { icon } from './icons.js';

const types = { '': '全部', text: '文字', image: '图片', video: '视频', file: '文件' };
const periods = [
  ['', '不限'],
  ['today', '今天'],
  ['yesterday', '昨天'],
  ['7', '近 7 天'],
  ['30', '近 30 天'],
];
const $ = (id) => document.getElementById(id);

export function updateSenders(senders, partial) {
  const select = $('filterSender');
  if (!select) return;
  const selected = select.value;
  const options = [new Option('全部设备', '')];
  for (const [id, name] of senders) options.push(new Option(name, id));
  if (selected && !senders.has(selected)) options.push(new Option('原发送设备', selected));
  select.replaceChildren(...options);
  select.value = selected;
  $('senderHint').hidden = !partial;
}

export function openFilters({ modal, close, tab, title, filters, senders, partial, apply }) {
  const choices = tab === 2 ? ['', 'image', 'video'] : Object.keys(types);
  const typePicker =
    tab === 3
      ? ''
      : '<fieldset><legend>消息类型</legend><div class="type-choices">' +
        choices
          .map(
            (key) =>
              '<label><input type="radio" name="kind" value="' +
              key +
              '">' +
              icon(key === 'text' ? 'chat' : key || 'filter') +
              types[key] +
              '</label>',
          )
          .join('') +
        '</div></fieldset>';
  modal(
    '<h2 tabindex="-1" autofocus>筛选消息</h2><form id="filterForm" autocomplete="off">' +
      '<label>关键词<input id="filterQuery" type="search" placeholder="搜索文字或文件名" maxlength="100" spellcheck="false"></label>' +
      typePicker +
      '<label>发送设备<select id="filterSender"></select></label>' +
      '<small id="senderHint" hidden><button type="button" class="link" id="loadSenders">查找更早的发送设备</button></small>' +
      '<fieldset><legend>发送日期</legend><div class="periods">' +
      periods
        .map(
          ([key, label]) =>
            '<button type="button" data-period="' + key + '">' + label + '</button>',
        )
        .join('') +
      '</div><div class="dates"><input type="date" aria-label="开始日期" id="dateFrom" max="9999-12-31"><span>至</span><input type="date" aria-label="结束日期" id="dateTo" max="9999-12-31"></div>' +
      '<small id="dateHint">只填一个日期可查当天，日期范围含首尾两天。</small></fieldset>' +
      '<div class="filter-footer"><button type="button" class="soft" id="resetFilters">重置</button><button class="primary" type="submit">在「' +
      title +
      '」中搜索</button></div></form>',
  );
  const form = $('filterForm'),
    start = $('dateFrom'),
    end = $('dateTo'),
    hint = $('dateHint');
  const original = hint.textContent;
  const buttons = [...form.querySelectorAll('[data-period]')];
  function datesChanged() {
    const invalid = !!(start.value && end.value && start.value > end.value);
    hint.textContent = invalid ? '结束日期不能早于开始日期' : original;
    hint.classList.toggle('danger', invalid);
    end.setCustomValidity(invalid ? hint.textContent : '');
    for (const button of buttons) {
      const [a, b] = dateRange(button.dataset.period);
      button.setAttribute('aria-pressed', String(a === start.value && b === end.value));
    }
  }
  function fill(values) {
    $('filterQuery').value = values.query || '';
    for (const radio of form.querySelectorAll('[name=kind]'))
      radio.checked = radio.value === (values.type || '');
    $('filterSender').value = values.sender || '';
    start.value = values.from || '';
    end.value = values.to || '';
    datesChanged();
  }
  if (filters.sender && !senders.has(filters.sender)) senders.set(filters.sender, '原发送设备');
  updateSenders(senders, partial);
  fill(filters);
  start.oninput = end.oninput = datesChanged;
  for (const button of buttons)
    button.onclick = () => {
      [start.value, end.value] = dateRange(button.dataset.period);
      datesChanged();
    };
  $('resetFilters').onclick = () => fill({});
  form.onsubmit = (event) => {
    event.preventDefault();
    const selection = {
      query: $('filterQuery').value.trim(),
      type: form.elements.kind?.value || '',
      sender: $('filterSender').value,
      from: start.value,
      to: end.value,
    };
    close();
    apply(selection);
  };
}

export function showResults(filters, senders, count, partial, failed) {
  const { type, sender, from, to } = filters;
  const shortcut =
    (from || to) &&
    periods.find(([key]) => {
      const [a, b] = dateRange(key);
      return a === (from || to) && b === (to || from);
    });
  const summary = [
    type && types[type],
    sender && (senders.get(sender) || '原发送设备'),
    shortcut ? shortcut[1] : from && to && from !== to ? from + ' 至 ' + to : from || to,
  ]
    .filter(Boolean)
    .join(' · ');
  $('criteria').textContent = summary;
  $('criteria').title = summary;
  $('criteria').hidden = !summary;
  $('filters').classList.toggle('active', !!summary);
  $('hitCount').textContent =
    (partial ? (failed ? '仅已加载 ' : '查找中 · ') : '共 ') + count + ' 条';
  $('retrySearch').hidden = !(partial && failed);
}
