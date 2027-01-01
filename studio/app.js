import { setupGallery } from './gallery.js';
import { setVoice } from './voices.js';
import { recordAudio } from './audio.js';
import { request, generateImages, generateSpeech, transcribe } from './api.js';
import { remember, forget, loadHistory } from './history.js';

const $ = selector => document.querySelector(selector);
const tools = {
  image: { title: '绘出你的想象', label: '图像生成', busy: '正在生成图像' },
  transcribe: { title: '把声音写下来', label: '语音输入', busy: '正在转写音频' },
  speech: { title: '听见文字的声音', label: '语音生成', busy: '正在生成语音' },
};
let current;

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '/studio/icons.svg#' + name);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}

function action(label, iconName, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  if (iconName) button.append(icon(iconName));
  if (label) button.append(label);
  button.addEventListener('click', onClick);
  return button;
}

function refreshOptions() {
  for (const select of document.querySelectorAll('.chip select')) {
    select.parentElement.querySelector('span').textContent = select.selectedOptions[0].text;
  }
  $('#length').textContent = $('#script').value.length + ' / 32000';
}

function showTool() {
  for (const audio of document.querySelectorAll('audio')) audio.pause();
  const key = location.hash.slice(2);
  current = Object.hasOwn(tools, key) ? key : 'image';
  for (const tab of document.querySelectorAll('nav a')) {
    if (tab.hash === '#/' + current) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  for (const name of Object.keys(tools)) $('#' + name).hidden = name !== current;
  $('#heading').textContent = tools[current].title;
  document.title = 'Labs Studio · ' + tools[current].label;
  $('#gallery').hidden = current !== 'image';
  $('#transcript').hidden = current !== 'transcribe';
  $('#reading').hidden = current !== 'speech';
  showFeedback();
  showResults();
  window.scrollTo(0, 0);
}

function switchTo(name) {
  if (name !== current) window.history.pushState(null, '', '#/' + name);
  showTool();
}

function fill(field, text) {
  field.value = text;
  field.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
  refreshOptions();
}

function usePrompt(prompt) {
  fill($('#prompt'), prompt);
}

function useSpeech(text, voice, style) {
  if (voice) setVoice(voice, style);
  fill($('#script'), text);
}

const previewDialog = $('#preview');
let previewFile;
function preview(title, prompt, src, file) {
  previewFile = file;
  $('#preview-title').textContent = title;
  $('#preview-prompt').textContent = prompt;
  $('#preview-image').src = src;
  $('#preview-image').alt = title;
  previewDialog.showModal();
}

previewDialog.addEventListener('close', () => {
  previewFile = null;
  $('#preview-image').removeAttribute('src');
});

$('#use-prompt').addEventListener('click', () => {
  previewDialog.close();
  usePrompt($('#preview-prompt').textContent);
});

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelectorAll('.close').forEach(button => button.addEventListener('click', () => dialog.close()));
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right
      || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  });
}

let toastTimer;
function toast(text) {
  const element = $('#toast');
  clearTimeout(toastTimer);
  element.textContent = text;
  element.hidden = false;
  toastTimer = setTimeout(() => { element.hidden = true; }, 3500);
}

function showFeedback() {
  const { task, error } = tools[current];
  const feedback = $('#feedback');
  feedback.hidden = !task && !error;
  feedback.replaceChildren();
  feedback.className = '';
  if (task) {
    feedback.className = 'spinner';
    feedback.append(task.label, action('停止等待', null, () => task.controller.abort()));
  } else if (error) {
    feedback.className = 'error';
    feedback.append(error.message);
    if (['authentication_required', 'invalid_api_key'].includes(error.code)) {
      feedback.append(action('连接设置', null, openSettings));
    }
    if (['labs_access_forbidden', 'labs_biometric_notice_required'].includes(error.code)) {
      const link = document.createElement('a');
      link.href = error.code === 'labs_biometric_notice_required'
        ? 'https://labs.microsoft.ai/?model=mai-transcribe-2-5' : 'https://labs.microsoft.ai/';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = '前往 Labs ↗';
      feedback.append(link);
    }
  }
}

// Connection details only travel to this gateway.
const settings = $('#settings');
const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
$('#local-login').hidden = !local;
$('#server-login').hidden = local;

function sessionStatus(session) {
  let label = '网关离线';
  if (session) {
    const configured = session.cookie_configured ?? session.configured;
    const states = { alive: '已登录', expired: '已过期', unconfigured: '未配置' };
    label = states[session.state] || (configured ? '已配置，待验证' : '未配置');
  }
  $('#recheck span').textContent = label;
  $('#recheck').classList.toggle('ready', session?.state === 'alive');
  const needsLogin = !(session?.cookie_configured ?? session?.configured) || session?.state === 'expired';
  $('#open-settings').classList.toggle('notice', needsLogin);
  $('#open-settings').title = '连接设置 · ' + label;
}

async function checkStatus() {
  $('#recheck span').textContent = '检查中';
  try {
    const { session } = await request('/healthz', { key: '' });
    sessionStatus(session);
  } catch {
    sessionStatus(null);
  }
}

function openSettings() {
  $('#connection-error').textContent = '';
  $('#key').value = sessionStorage.getItem('proxyKey') || '';
  $('#local-login').open = local && $('#open-settings').classList.contains('notice');
  settings.showModal();
  checkStatus();
}

$('#open-settings').addEventListener('click', openSettings);
$('#recheck').addEventListener('click', checkStatus);
settings.addEventListener('close', () => {
  $('#connection').reset();
  $('#local-login').open = false;
});
$('#connection').addEventListener('submit', async event => {
  event.preventDefault();
  const save = $('#connection button[type=submit]');
  const key = $('#key').value.trim();
  const cookie = local && $('#local-login').open ? $('#cookie').value.trim().replace(/^cookie:\s*/i, '') : '';
  save.disabled = true;
  $('#connection-error').textContent = '';
  try {
    if (cookie && !/^[^=;\s]+=/.test(cookie)) throw new Error('请填写完整的 Cookie 请求头值。');
    await request('/v1/models', { key });
    if (key) sessionStorage.setItem('proxyKey', key);
    else sessionStorage.removeItem('proxyKey');
    if (cookie) {
      const { session } = await request('/session/refresh', {
        key, body: { cookie, source: 'studio', persist: true },
      });
      $('#cookie').value = '';
      sessionStatus(session);
      if (session.state === 'expired') throw new Error('登录已过期，请重新登录 MAI Labs 并更新 Cookie。');
    } else {
      await checkStatus();
    }
    settings.close();
    tools[current].error = null;
    showFeedback();
    toast('连接设置已保存');
  } catch (error) {
    $('#connection-error').textContent = error.message;
  } finally {
    save.disabled = false;
  }
});

// Files are kept in memory until removed. Only generated outputs enter history.
const references = [];
let audioInput;
const player = $('#audio-selected audio');

function addReferences(files) {
  if (!files.length) return;
  if (files.length + references.length > 4) return toast('最多可添加 4 张参考图');
  const valid = ['image/jpeg', 'image/png', 'image/webp'];
  if (files.some(file => !file.size || !valid.includes(file.type))) {
    return toast('请选择 JPG、PNG 或 WebP 格式的图片');
  }
  const total = [...references, ...files].reduce((bytes, file) => bytes + file.size, 0);
  if (total >= 20 * 1024 * 1024) return toast('参考图的总大小需小于 20 MB');
  for (const file of files) {
    references.push(file);
    const box = document.createElement('div');
    const image = new Image();
    image.src = URL.createObjectURL(file);
    image.alt = file.name;
    const remove = action(null, 'x', () => {
      references.splice(references.indexOf(file), 1);
      URL.revokeObjectURL(image.src);
      box.remove();
      $('#add-image').disabled = false;
    });
    remove.setAttribute('aria-label', '移除 ' + file.name);
    box.append(image, remove);
    $('#references').append(box);
  }
  $('#add-image').disabled = references.length === 4;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

$('#use-reference').addEventListener('click', async () => {
  const src = $('#preview-image').src;
  const title = $('#preview-title').textContent;
  previewDialog.close();
  try {
    if (previewFile) return addReferences([previewFile]);
    const data = await fetch(src).then(response => response.blob());
    addReferences([asFile(data, title)]);
  } catch {
    toast('无法读取参考图，请重试。');
  }
});

function setAudio(file) {
  if (file) {
    const valid = ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav'];
    if (!file.size || (!valid.includes(file.type) && !/\.(mp3|wav)$/i.test(file.name))) {
      return toast('请选择 MP3 或 WAV 音频文件');
    }
    if (file.size > 10 * 1024 * 1024) return toast('音频文件不能超过 10 MB');
  }
  if (audioInput) {
    player.pause();
    URL.revokeObjectURL(player.src);
    player.removeAttribute('src');
    player.load();
  }
  audioInput = file;
  $('#audio-input').hidden = Boolean(file);
  $('#audio-selected').hidden = !file;
  if (file) {
    $('.file-name span').textContent = file.name;
    player.src = URL.createObjectURL(file);
  }
}

function fileInput(form, input, button, receive) {
  button.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    if (input.files.length) receive(Array.from(input.files));
    input.value = '';
  });
  form.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    form.classList.add('drag');
  });
  form.addEventListener('dragleave', event => {
    if (!form.contains(event.relatedTarget)) form.classList.remove('drag');
  });
  form.addEventListener('drop', event => {
    form.classList.remove('drag');
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    receive(Array.from(event.dataTransfer.files));
  });
}

fileInput($('#image'), $('#images'), $('#add-image'), addReferences);
fileInput($('#transcribe'), $('#audio'), $('#pick-audio'), files => {
  if (files.length === 1) setAudio(files[0]);
  else toast('每次只能转写一个文件');
});
$('#prompt').addEventListener('paste', event => {
  if (event.clipboardData.files.length) {
    event.preventDefault();
    addReferences(Array.from(event.clipboardData.files));
  }
});
$('#remove-audio').addEventListener('click', () => setAudio(null));
$('#toggle-hotwords').addEventListener('click', () => {
  const field = $('#hotwords');
  field.hidden = !field.hidden;
  $('#toggle-hotwords').setAttribute('aria-expanded', !field.hidden);
  if (!field.hidden) field.focus();
});
$('#hotwords').addEventListener('input', event => {
  $('#toggle-hotwords').classList.toggle('selected', Boolean(event.target.value.trim()));
});

// Each tab owns its in-flight request and the last successful result.
async function run(name, label, work) {
  const tool = tools[name];
  if (tool.task) return;
  const controller = new AbortController();
  const buttons = document.querySelectorAll('#' + name + ' button[type="submit"], #' + name + ' .dictate');
  buttons.forEach(button => { button.disabled = true; });
  tool.error = null;
  tool.task = { label, controller };
  showFeedback();
  try {
    await work(controller.signal);
  } catch (error) {
    if (!controller.signal.aborted) {
      tool.error = error;
      if (name !== current) toast(tool.label + '失败，点击相应工具查看详情。');
    }
  } finally {
    tool.task = null;
    buttons.forEach(button => { button.disabled = false; });
    showFeedback();
  }
}

function saveResult(item) {
  item.created = Date.now();
  remember(item).catch(() => toast('浏览器未能保存历史记录，请下载本次结果。'));
  if (item.type === 'transcribe') {
    $('#transcript-text').value = item.text;
    updateTextButtons();
  } else {
    tools[item.type].result = item;
  }
  if (item.type === current) {
    showResults();
    const section = current === 'transcribe' ? $('#transcript') : $('#output');
    const block = current === 'image' ? 'start' : 'nearest';
    requestAnimationFrame(() => {
      if (current === item.type) section.scrollIntoView({ behavior: 'smooth', block });
    });
  } else {
    toast(tools[item.type].label + '已完成');
  }
}

$('#image').addEventListener('submit', event => {
  event.preventDefault();
  const prompt = $('#prompt').value.trim();
  if (!prompt) {
    $('#prompt').focus();
    return toast('请先描述想要生成的画面');
  }
  const params = { prompt, model: $('#model').value, size: $('#size').value, n: Number($('#count').value) };
  run('image', tools.image.busy, async signal => {
    const files = await generateImages(params, references, signal);
    saveResult({ type: 'image', ...params, files });
  });
});

$('#speech').addEventListener('submit', event => {
  event.preventDefault();
  const input = $('#script').value.trim();
  if (!input) {
    $('#script').focus();
    return toast('请输入要朗读的文字');
  }
  const params = { input, voice: $('#voice').value, style: $('#style').value };
  run('speech', tools.speech.busy, async signal => {
    const files = await generateSpeech(params, signal);
    saveResult({ type: 'speech', ...params, files });
  });
});

$('#transcribe').addEventListener('submit', event => {
  event.preventDefault();
  if (!audioInput) return toast('请先上传音频或开始录音');
  const options = {
    mode: $('#mode').value,
    diarize: $('#diarize').checked,
    hotwords: $('#hotwords').value.trim(),
  };
  run('transcribe', tools.transcribe.busy, async signal => {
    const text = await transcribe(audioInput, options, signal);
    saveResult({ type: 'transcribe', text });
  });
});

for (const field of [$('#script'), $('#prompt'), $('#hotwords')]) {
  field.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault();
      field.form.requestSubmit();
    }
  });
}

async function record(name) {
  for (const audio of document.querySelectorAll('audio')) audio.pause();
  let file;
  try {
    file = await recordAudio();
  } catch (error) {
    toast(error.message);
    return;
  }
  if (!file) return;
  if (name === 'transcribe') return setAudio(file);
  const field = name === 'image' ? $('#prompt') : $('#script');
  run(name, '正在识别语音', async signal => {
    let text;
    try {
      text = await transcribe(file, { mode: 'clean', diarize: false }, signal);
    } catch (error) {
      if (!signal.aborted && !audioInput) {
        setAudio(file);
        toast('录音已暂存到「语音输入」，可在那里重新转写。');
      }
      throw error;
    }
    if (field.value.length + text.length > field.maxLength) {
      saveResult({ type: 'transcribe', text });
      toast('超出输入长度，已将录音文字放入语音输入页');
      return;
    }
    field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
    refreshOptions();
    if (current === name) field.focus();
  });
}

$('#record').addEventListener('click', () => record('transcribe'));
for (const button of document.querySelectorAll('.dictate')) {
  button.addEventListener('click', () => record(button.form.id));
}

function updateTextButtons() {
  const empty = !$('#transcript-text').value.trim();
  for (const button of document.querySelectorAll('#transcript button')) button.disabled = empty;
}
$('#transcript-text').addEventListener('input', updateTextButtons);
$('#copy-text').addEventListener('click', async () => {
  const field = $('#transcript-text');
  try {
    await navigator.clipboard.writeText(field.value);
    toast('文本已复制');
  } catch {
    field.select();
    toast('已选中文本，请手动复制');
  }
});
$('#download-text').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([$('#transcript-text').value], { type: 'text/plain;charset=utf-8' }));
  a.download = '转写文本.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
});

function transfer(name, field) {
  const text = $('#transcript-text').value;
  const next = field.value.trim() ? field.value + '\n' + text : text;
  if (next.length > field.maxLength) return toast('合并后超过 32000 字符，请先精简文本。');
  switchTo(name);
  fill(field, next);
}
$('#to-image').addEventListener('click', () => transfer('image', $('#prompt')));
$('#to-speech').addEventListener('click', () => transfer('speech', $('#script')));

function asFile(blob, name) {
  const subtype = blob.type.split('/')[1];
  const extension = { mpeg: 'mp3', 'x-wav': 'wav', mp4: 'm4a', jpeg: 'jpg' }[subtype] || subtype;
  return new File([blob], name + '.' + extension, { type: blob.type });
}

const resultUrls = [];
function showResults() {
  const item = tools[current].result;
  for (const audio of document.querySelectorAll('#results audio')) audio.pause();
  $('#results').replaceChildren();
  for (const url of resultUrls) URL.revokeObjectURL(url);
  resultUrls.length = 0;
  $('#output').hidden = !item;
  if (!item) return;

  const heading = item.type === 'image' ? '生成图像' : '生成语音';
  $('#output-title').textContent = heading;
  item.files.forEach((blob, i) => {
    const label = heading + ' ' + (i + 1);
    const file = asFile(blob, label);
    const url = URL.createObjectURL(file);
    resultUrls.push(url);
    const result = document.createElement('div');
    const download = document.createElement('a');
    download.href = url;
    download.download = file.name;
    download.append(icon('download'), '下载');
    if (item.type === 'image') {
      result.className = 'generated';
      const image = new Image();
      image.src = url;
      image.alt = label;
      const zoom = action(null, 'expand', () => preview(label, item.prompt, url, file));
      zoom.prepend(image);
      zoom.className = 'zoom';
      const actions = document.createElement('div');
      actions.className = 'text-tools';
      actions.append(action('用作参考图', 'reference', () => addReferences([file])), download);
      result.append(zoom, actions);
    } else {
      result.className = 'spoken';
      const audio = new Audio(url);
      audio.controls = true;
      audio.setAttribute('aria-label', label);
      result.append(icon('wave'), item.voice, audio, download);
    }
    $('#results').append(result);
  });
}

$('#close-output').addEventListener('click', () => {
  tools[current].result = null;
  showResults();
});

const historyDialog = $('#history');
const entries = $('#entries');
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

function restore(item) {
  if (tools[item.type].task) {
    historyDialog.close();
    toast('该工具仍在处理任务，请完成后再打开历史记录');
    return;
  }
  historyDialog.close();
  if (item.type === 'image') {
    $('#model').value = item.model;
    $('#size').value = item.size;
    $('#count').value = item.n;
    $('#prompt').value = item.prompt;
    for (const button of document.querySelectorAll('#references button')) button.click();
  } else if (item.type === 'speech') {
    $('#script').value = item.input;
    setVoice(item.voice, item.style);
  } else {
    $('#transcript-text').value = item.text;
    updateTextButtons();
  }
  if (item.type !== 'transcribe') tools[item.type].result = item;
  tools[item.type].error = null;
  refreshOptions();
  switchTo(item.type);
}

function historyEntry(item) {
  const entry = document.createElement('div');
  entry.className = 'entry';
  const open = action(null, null, () => restore(item));
  const thumb = document.createElement('span');
  if (item.type === 'image') {
    const image = new Image();
    image.src = URL.createObjectURL(item.files[0]);
    image.onload = image.onerror = () => URL.revokeObjectURL(image.src);
    image.alt = '';
    thumb.append(image);
  } else {
    thumb.append(icon(item.type === 'speech' ? 'wave' : 'mic'));
  }

  const caption = document.createElement('div');
  const meta = document.createElement('small');
  meta.textContent = tools[item.type].label + ' · ' + dateFormat.format(item.created);
  const text = document.createElement('p');
  text.textContent = item.prompt || item.input || item.text;
  caption.append(meta, text);
  open.append(thumb, caption);
  const remove = action(null, 'trash', async () => {
    if (!window.confirm('删除这条创作记录？')) return;
    try {
      await forget(item.id);
      entry.remove();
      if (!entries.childElementCount) entries.textContent = '还没有创作记录';
    } catch {
      remove.title = '删除失败，请重试';
      remove.textContent = '重试';
    }
  });
  remove.className = 'icon-button';
  remove.setAttribute('aria-label', '删除记录');
  entry.append(open, remove);
  return entry;
}

$('#open-history').addEventListener('click', async () => {
  entries.textContent = '正在读取…';
  historyDialog.showModal();
  try {
    const items = await loadHistory();
    entries.replaceChildren(...items.map(historyEntry));
    if (!items.length) entries.textContent = '还没有创作记录';
  } catch {
    entries.textContent = '无法读取记录，请检查浏览器是否允许本地存储。';
  }
});
historyDialog.addEventListener('close', () => entries.replaceChildren());

setupGallery({ preview, usePrompt, useSpeech, icon });
document.addEventListener('change', refreshOptions);
$('#script').addEventListener('input', refreshOptions);
refreshOptions();
updateTextButtons();
window.addEventListener('hashchange', showTool);
showTool();
checkStatus();
