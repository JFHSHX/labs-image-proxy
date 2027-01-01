const inspiration = [
  {
    title: '晴空之丘', art: 'hills', category: '插画',
    prompt: '日系手绘动画背景，盛夏的山坡上有一座红顶白色小屋，旁边立着一棵高大的树。白色小雏菊散落在随风起伏的草地上，远处的积云仿佛一座雪山，澄澈蓝天，明亮的水粉笔触。',
  },
  {
    title: '风的侧写', art: 'coast', category: '摄影',
    prompt: '海边的电影感人像特写，一位身穿朱红色立领大衣的东亚女性侧脸面向海风，闭上眼睛，几缕发丝拂过脸颊。逆光勾勒出发丝的金边，身后是虚化的深青色海面，35mm 胶片的颗粒质感。',
  },
  {
    title: '毛球电台', art: 'headphones', category: '3D',
    prompt: '一只奶白色的圆滚滚小毛球，戴着比自己还大的复古橘色头戴式耳机，小小的黑眼睛和两只短脚，蓬松的长毛纤毫分明。芒果橙色无缝摄影棚，柔和阴影，精细的 3D 玩具渲染，正面构图。',
  },
  {
    title: '雨夜东京', art: 'tokyo', category: '摄影',
    prompt: '蓝调时刻的东京小巷，红色灯笼与小酒馆的暖光倒映在雨后的路面，远处的东京塔穿过密集的电线。一个撑着黑伞的行人恰好经过，低机位街头摄影，冷暖对比，都市电影质感。',
  },
  {
    title: '浮光游鱼', art: 'koi', category: '国风',
    prompt: '俯视池塘，一红一白两条长尾锦鲤首尾相衔，在墨色荷叶中绕成圆形。鱼尾如丝绸起伏，墨晕化作层层涟漪，细腻的朱砂设色，米白宣纸肌理，留白通透的工笔水墨。',
  },
  {
    title: '静谧庭院', art: 'courtyard', category: '摄影',
    prompt: '地中海海岸的极简庭院，浅沙色建筑、巨大的半圆拱门、几级浅台阶。橄榄树在墙上投下斑驳光影，浅蓝水池泛起粼粼波光，透过拱门能看到远山与海，建筑杂志摄影。',
  },
  {
    title: '粉色引力', art: 'orbit', category: '3D',
    prompt: '一位孤独的宇航员漂浮在巨大的粉红色行星上空，头盔反射着柔和的霞光，身后有深邃星空、玫瑰色星云和一弯遥远的月亮。电影级 3D 科幻场景，细腻尘埃与体积光。',
  },
  {
    title: '午后书房', art: 'books', category: '插画',
    prompt: '午后的书房，一只长长的黑猫趴在彩色书堆上打盹，窗边的绿植垂下枝叶，桌上摆着蓝色杯子和柠檬。明亮的奶油黄、群青和珊瑚粉，平面构成，复古孔版印刷颗粒。',
  },
  {
    title: '初雪', art: 'fox', category: '摄影',
    prompt: '一只蓬松的赤狐坐在皑皑白雪里，闭着眼睛微微仰头，雪花安静地落在它的鼻尖和耳朵上。浅景深，远处雾蓝色针叶林，冬日漫射自然光，野生动物纪实摄影。',
  },
  {
    title: '青绿入云', art: 'mountains', category: '国风',
    prompt: '千里青绿山水，层叠的石青石绿群峰间缭绕着淡金云雾，一座小亭立在苍松旁的山崖上，白练般的瀑布从云间落下。矿物颜料与细密金线勾边，绢本设色，气韵悠远。',
  },
  {
    title: '晨光花语', art: 'perfume', category: '摄影',
    prompt: '琥珀色香水盛在切面水晶玻璃瓶中，黑色球形瓶盖，周围簇拥着逆光透亮的白色小雏菊。清晨的金色阳光穿透瓶身，在石台上折射出粼粼光斑，高级静物广告摄影。',
  },
  {
    title: '虹彩流体', art: 'ribbon', category: '3D',
    prompt: '珍珠母贝般半透明的玻璃丝带，在浅薰衣草紫的背景上舒展旋转，流动曲面折射出低饱和彩虹光晕。微距视角，抽象雕塑，柔和的 3D 材质与通透的光。',
  },
];

const passages = [
  {
    title: '旅行旁白', art: 'courtyard', voice: 'zh-CN-Harper', style: 'narrator',
    text: '地中海的夏天，从一扇拱门开始。沿着浅色的石阶走下去，橄榄树的影子轻轻摇晃，远处的海就在眼前。',
  },
  {
    title: '睡前故事', art: 'fox', voice: 'zh-CN-Mei', style: 'softvoice',
    text: '初雪落下的那天，小狐狸收到了一封没有署名的信。信封里，藏着一片永远不会融化的雪花。',
  },
  {
    title: '播客开场', art: 'headphones', voice: 'zh-CN-Bo', style: 'joyful',
    text: '嗨，欢迎来到毛球电台！今天，想和你聊聊那些让人一听就忍不住跟着哼起来的旋律。你想到的是哪一首呢？',
  },
  {
    title: '科普解说', art: 'orbit', voice: 'zh-CN-Grant', style: 'educational',
    text: '宇航员在太空中漂浮，是因为那里没有引力吗？其实，空间站和里面的宇航员一直在绕着地球一起自由落体。',
  },
];

function thumbnail(item) {
  const image = new Image();
  image.alt = '';
  image.loading = 'lazy';
  image.src = '/studio/art/' + item.art + '.webp';
  return image;
}

export function setupGallery({ preview, usePrompt, useSpeech, icon }) {
  const art = document.querySelector('#art');
  const shuffle = document.querySelector('#shuffle');
  const filters = document.querySelector('#filters');
  let category = '全部';
  let start = 0;

  function showGallery() {
    const options = category === '全部' ? inspiration : inspiration.filter(item => item.category === category);
    const items = options.slice(start).concat(options.slice(0, start)).slice(0, 8);
    shuffle.hidden = options.length <= items.length;
    art.replaceChildren(...items.map(item => {
      const button = document.createElement('button');
      button.className = 'art-card';
      const label = document.createElement('span');
      label.append(item.title, icon('up-right'));
      const image = thumbnail(item);
      button.append(image, label);
      button.addEventListener('click', () => preview(item.title, item.prompt, image.src));
      return button;
    }));
  }

  for (const name of ['全部', '摄影', '插画', '3D', '国风']) {
    const button = document.createElement('button');
    button.textContent = name;
    button.setAttribute('aria-pressed', name === category);
    button.addEventListener('click', () => {
      category = name;
      start = 0;
      for (const option of filters.children) option.setAttribute('aria-pressed', option === button);
      showGallery();
    });
    filters.append(button);
  }
  shuffle.addEventListener('click', () => {
    start = (start + 8) % inspiration.length;
    showGallery();
  });
  showGallery();

  document.querySelector('#surprise').addEventListener('click', () => {
    const candidates = inspiration.filter(item => item.prompt !== document.querySelector('#prompt').value);
    usePrompt(candidates[Math.floor(Math.random() * candidates.length)].prompt);
  });

  for (const item of passages) {
    const button = document.createElement('button');
    button.className = 'passage';
    const title = document.createElement('strong');
    title.append(item.title, icon('up-right'));
    const paragraph = document.createElement('p');
    paragraph.textContent = item.text;
    const description = document.createElement('div');
    description.append(title, paragraph);
    button.append(thumbnail(item), description);
    button.addEventListener('click', () => useSpeech(item.text, item.voice, item.style));
    document.querySelector('#passages').append(button);
  }
}
