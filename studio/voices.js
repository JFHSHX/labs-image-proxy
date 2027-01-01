// Voice tags and their supported styles from MAI Voice 2.1.
// https://labs.microsoft.ai/model-assets/azure_3p_voice_2_1_settings.json
const speakers = {
  'cs-CZ-Grant': 'neutral agent audiobook customer_call_center educational narrator',
  'cs-CZ-Harper': 'neutral agent audiobook customer_call_center educational narrator',
  'da-DK-Grant': 'neutral agent customer_call_center educational narrator',
  'da-DK-Harper': 'neutral agent audiobook customer_call_center educational narrator',
  'de-DE-Grant': 'neutral agent audiobook customer_call_center educational narrator',
  'de-DE-Harper': 'neutral agent audiobook customer_call_center educational narrator',
  'de-DE-Klaus': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'de-DE-Mia': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'en-AU-Isla': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'en-GB-Emily': 'neutral agent angry audiobook confused customer_call_center disgusted educational embarrassed excited fearful happy jealous joyful narrator sad surprised',
  'en-GB-Harry': 'neutral agent angry audiobook customer_call_center disgusted educational fearful joyful narrator sad surprised',
  'en-IN-Dhruv': 'neutral',
  'en-IN-Priya': 'neutral',
  'en-US-Ethan': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'en-US-Grant': 'neutral agent audiobook customer_call_center educational narrator',
  'en-US-Harper': 'neutral agent angry audiobook confused customer_call_center determined educational embarrassed excited happy hopeful joyful narrator regretful relieved sad shouting softvoice whispering',
  'en-US-Iris': 'neutral',
  'en-US-Jasper': 'neutral',
  'en-US-Olivia': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'en-US-Sage': 'neutral agent audiobook customer_call_center educational narrator',
  'es-ES-Marta': 'neutral adventurous caringempathy curious encouraging excited friendlycheerful nostalgic reflective saddisappointed serious',
  'es-MX-Alejo': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'es-MX-Grant': 'neutral',
  'es-MX-Harper': 'neutral agent audiobook customer_call_center educational narrator',
  'es-MX-Valeria': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'fi-FI-Grant': 'neutral',
  'fi-FI-Harper': 'neutral agent audiobook customer_call_center educational narrator',
  'fr-FR-Grant': 'neutral',
  'fr-FR-Harper': 'neutral agent audiobook customer_call_center educational narrator',
  'fr-FR-Marc': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'fr-FR-Soleil': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'hi-IN-Arjun': 'neutral angry confused disgusted embarrassed excited fearful happy hopeful jealous joyful regretful sad surprised',
  'hi-IN-Dhruv': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'hi-IN-Grant': 'neutral audiobook',
  'hi-IN-Harper': 'neutral agent customer_call_center educational narrator',
  'hi-IN-Kavya': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'hi-IN-Priya': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'hu-HU-Bence': 'neutral',
  'hu-HU-Grant': 'neutral',
  'hu-HU-Harper': 'neutral agent audiobook customer_call_center educational narrator',
  'hu-HU-Levente': 'neutral',
  'hu-HU-Lilla': 'neutral',
  'hu-HU-Reka': 'neutral',
  'id-ID-Grant': 'neutral agent audiobook customer_call_center educational narrator',
  'id-ID-Harper': 'neutral',
  'it-IT-Grant': 'neutral audiobook educational',
  'it-IT-Harper': 'neutral agent customer_call_center narrator',
  'it-IT-Luca': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'it-IT-Rosa': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'ko-KR-Grant': 'neutral agent audiobook customer_call_center educational narrator',
  'ko-KR-Haena': 'neutral angry confused determined embarrassed excited happy hopeful joyful regretful relieved sad softvoice surprised',
  'ko-KR-Harper': 'neutral agent audiobook customer_call_center educational narrator',
  'ko-KR-Junho': 'neutral angry confused determined embarrassed excited happy hopeful joyful relieved sad softvoice',
  'nb-NO-Grant': 'neutral educational',
  'nb-NO-Harper': 'neutral agent audiobook customer_call_center narrator',
  'nl-NL-Grant': 'neutral agent customer_call_center educational narrator',
  'nl-NL-Harper': 'neutral agent audiobook customer_call_center educational narrator',
  'nl-NL-Sander': 'neutral adventurous caringempathy curious encouraging excited friendlycheerful nostalgic reflective saddisappointed serious',
  'pl-PL-Grant': 'neutral',
  'pl-PL-Harper': 'neutral agent audiobook customer_call_center educational narrator',
  'pt-BR-Caio': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'pt-BR-Grant': 'neutral agent customer_call_center educational',
  'pt-BR-Harper': 'neutral audiobook narrator',
  'pt-BR-Luana': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'pt-BR-Pedro': 'neutral confused determined embarrassed excited happy hopeful joyful regretful relieved sad softvoice surprised',
  'pt-BR-Rafael': 'neutral angry confused determined embarrassed excited happy hopeful joyful regretful relieved sad softvoice surprised',
  'pt-PT-Rui': 'neutral angry confused determined embarrassed excited happy hopeful joyful regretful relieved sad softvoice surprised',
  'ro-RO-Andrei': 'neutral',
  'ro-RO-Elena': 'neutral',
  'ro-RO-Grant': 'neutral agent customer_call_center educational narrator',
  'ro-RO-Harper': 'neutral audiobook',
  'ro-RO-Ioana': 'neutral',
  'ro-RO-Radu': 'neutral',
  'ru-RU-Grant': 'neutral agent customer_call_center',
  'ru-RU-Harper': 'neutral audiobook educational narrator',
  'ru-RU-Lev': 'neutral adventurous caringempathy curious encouraging excited friendlycheerful nostalgic reflective saddisappointed serious',
  'ru-RU-Masha': 'neutral adventurous caringempathy curious encouraging excited friendlycheerful nostalgic reflective saddisappointed serious',
  'sv-SE-Grant': 'neutral',
  'sv-SE-Harper': 'neutral agent audiobook customer_call_center educational narrator',
  'th-TH-Grant': 'neutral agent audiobook customer_call_center educational narrator',
  'th-TH-Harper': 'neutral agent audiobook customer_call_center educational narrator',
  'th-TH-Krit': 'neutral adventurous caringempathy curious encouraging excited friendlycheerful nostalgic reflective saddisappointed serious',
  'th-TH-Nattapong': 'neutral adventurous caringempathy curious encouraging excited friendlycheerful nostalgic reflective saddisappointed serious',
  'tr-TR-Aydin': 'neutral adventurous caringempathy curious encouraging excited friendlycheerful nostalgic reflective saddisappointed serious',
  'tr-TR-Elif': 'neutral adventurous caringempathy curious encouraging excited friendlycheerful nostalgic reflective saddisappointed serious',
  'tr-TR-Grant': 'neutral educational narrator',
  'tr-TR-Harper': 'neutral agent audiobook customer_call_center',
  'vi-VN-Grant': 'neutral agent customer_call_center educational narrator',
  'vi-VN-Harper': 'neutral audiobook',
  'zh-CN-Bo': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'zh-CN-Grant': 'neutral agent audiobook customer_call_center educational narrator',
  'zh-CN-Harper': 'neutral agent audiobook customer_call_center educational narrator',
  'zh-CN-Lan': 'neutral angry confused disgusted embarrassed excited fearful happy joyful sad surprised',
  'zh-CN-Mei': 'neutral angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering',
  'zh-CN-Wei': 'neutral angry confused disgusted embarrassed excited fearful happy hopeful jealous joyful regretful sad surprised',
};

const emotions = {
  neutral: '自然', agent: '助手', audiobook: '有声书', customer_call_center: '客服',
  educational: '教学', narrator: '旁白', angry: '生气', confused: '困惑',
  determined: '坚定', disgusted: '厌恶', embarrassed: '尴尬', excited: '兴奋',
  fearful: '害怕', happy: '开心', hopeful: '期待', jealous: '嫉妒',
  joyful: '喜悦', regretful: '遗憾', relieved: '释然', sad: '悲伤',
  shouting: '呼喊', softvoice: '轻声', surprised: '惊讶', whispering: '耳语',
  adventurous: '冒险', caringempathy: '关切', curious: '好奇', encouraging: '鼓励',
  friendlycheerful: '亲切活泼', nostalgic: '怀旧', reflective: '沉思',
  saddisappointed: '失落', serious: '严肃',
};

const language = document.querySelector('#language');
const voice = document.querySelector('#voice');
const style = document.querySelector('#style');
const locales = new Set(['zh-CN', 'en-US', ...Object.keys(speakers).map(id => id.slice(0, 5))]);
const names = new Intl.DisplayNames('zh-CN', { type: 'language' });
for (const locale of locales) {
  const label = locale === 'zh-CN' ? '中文' : names.of(locale);
  language.add(new Option(label, locale));
}

function updateStyles(preferred) {
  const styles = speakers[voice.value].split(' ');
  style.replaceChildren(...styles.map(id => new Option(emotions[id], id)));
  if (styles.includes(preferred)) style.value = preferred;
}

export function setVoice(id, emotion = 'neutral') {
  language.value = id.slice(0, 5);
  const choices = Object.keys(speakers).filter(key => key.startsWith(language.value + '-'));
  voice.replaceChildren(...choices.map(key => new Option(key.slice(6), key)));
  if (speakers[id]) voice.value = id;
  updateStyles(emotion);
}

language.addEventListener('change', () => setVoice(language.value + '-' + voice.value.slice(6), style.value));
voice.addEventListener('change', () => updateStyles(style.value));
setVoice('zh-CN-Mei');
