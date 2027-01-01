const sampleRate = 16000;
const recordingLimitSeconds = 300;

// MediaRecorder usually produces WebM or MP4. Decode at 16 kHz for the gateway's
// mono PCM upload, keeping five minutes of audio below the 10 MiB limit.
async function wavFile(blob) {
  const decoder = new OfflineAudioContext(1, 1, sampleRate);
  const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
  const samples = audio.getChannelData(0).subarray(0, sampleRate * recordingLimitSeconds);
  const bytes = new ArrayBuffer(44 + samples.length * 2);
  const data = new DataView(bytes);
  function tag(offset, value) {
    for (let i = 0; i < value.length; i++) data.setUint8(offset + i, value.charCodeAt(i));
  }

  tag(0, 'RIFF');
  data.setUint32(4, bytes.byteLength - 8, true);
  tag(8, 'WAVEfmt ');
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, sampleRate, true);
  data.setUint32(28, sampleRate * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  tag(36, 'data');
  data.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    data.setInt16(44 + i * 2, Math.round(value * 32767), true);
  }
  return new File([bytes], '录音.wav', { type: 'audio/wav' });
}

export async function recordAudio() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !window.OfflineAudioContext) {
    throw new Error('录音需要在支持麦克风的浏览器中使用 localhost 或 HTTPS 地址。');
  }
  const dialog = document.querySelector('#recorder');
  const title = document.querySelector('#record-title');
  const finish = document.querySelector('#finish');
  const timer = document.querySelector('#timer');
  const events = new AbortController();
  const options = { signal: events.signal };
  let stream;
  let interval;
  let recorder;
  let finished = false;
  let cancelled = false;
  let failed = false;
  const chunks = [];

  function stop() {
    clearInterval(interval);
    if (recorder?.state === 'recording') recorder.stop();
    stream?.getTracks().forEach(track => track.stop());
  }

  function accept() {
    finished = true;
    finish.disabled = true;
    dialog.classList.remove('active');
    title.textContent = '正在处理录音';
    stop();
  }

  title.textContent = '等待麦克风授权';
  dialog.classList.remove('active');
  timer.textContent = '00:00';
  finish.disabled = true;
  dialog.addEventListener('close', () => {
    cancelled = true;
    events.abort();
    stop();
  }, options);
  window.addEventListener('pagehide', () => dialog.close(), options);
  dialog.showModal();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
    if (cancelled) return null;
    recorder = new MediaRecorder(stream);
    const stopped = new Promise(resolve => recorder.addEventListener('stop', resolve, { once: true }));
    recorder.addEventListener('dataavailable', event => chunks.push(event.data));
    recorder.addEventListener('error', () => { failed = true; });
    recorder.start();
    const start = performance.now();
    title.textContent = '正在录音';
    dialog.classList.add('active');
    finish.disabled = false;
    finish.addEventListener('click', accept, options);
    interval = setInterval(() => {
      const seconds = Math.floor((performance.now() - start) / 1000);
      timer.textContent = new Date(seconds * 1000).toISOString().slice(14, 19);
      if (seconds >= recordingLimitSeconds) accept();
    }, 200);
    await stopped;
    if (cancelled) return null;
    if (failed || !finished) throw new Error('录音已中断，请重新录音。');
    const file = await wavFile(new Blob(chunks, { type: recorder.mimeType }));
    return cancelled ? null : file;
  } catch (error) {
    if (cancelled) return null;
    if (error.name === 'NotAllowedError') throw new Error('麦克风权限被拒绝，请在浏览器中允许录音。');
    if (error.name === 'NotFoundError') throw new Error('未找到麦克风，请连接设备或上传音频。');
    throw new Error('无法获取有效的录音，请重试或上传 MP3、WAV 文件。');
  } finally {
    events.abort();
    stop();
    if (!cancelled) dialog.close();
  }
}
