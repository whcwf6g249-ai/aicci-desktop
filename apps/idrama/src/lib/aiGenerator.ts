import { DEFAULT_EMOTIONS } from '../constants';
import type {
  AspectRatio,
  Character,
  DialogueLine,
  EndingTag,
  SceneAsset,
  StoryNode,
  StoryProject,
  VariableEffect,
} from '../types';
import { uid } from './ids';
import { makeChoice, makeNode, DEFAULT_MODELS } from './projectFactory';
import {
  generateCharacterDataUrl,
  generateKeyframeDataUrl,
  generatePosterDataUrl,
  generateSceneDataUrl,
} from './media';

const CINEMATIC_STYLE =
  'Arri Alexa 35 实拍电影质感，35mm 变形宽银幕浅景深，青橙冷暖高反差悬疑布光，真实皮肤毛孔纹理，柔和胶片颗粒';

interface PackCharacter {
  name: string;
  persona: string;
  anchor: string;
  voice: string;
}

interface PackScene {
  name: string;
  env: string;
  bgm: string;
}

interface PackLine {
  speaker: number | 'narrator';
  text: string;
  mood?: keyof typeof DEFAULT_EMOTIONS;
}

interface StoryPack {
  key: string;
  title: string;
  genre: string;
  synopsis: string;
  artStyle: string;
  labels: { trust: string; clue: string; keyItem: string; alert: string };
  keyItemName: string;
  characters: PackCharacter[];
  scenes: PackScene[];
  opening: { title: string; lines: PackLine[]; image: string; video: string };
  choiceA: string;
  choiceB: string;
  choiceBEffects: VariableEffect[];
  investigation: {
    title: string;
    image: string;
    hotspots: Array<{ label: string; text: string; x: number; y: number; required: boolean; trust?: number; clue?: number }>;
  };
  confront: { title: string; lines: PackLine[]; image: string; video: string; labels: [string, string] };
  ai: {
    title: string;
    openingLine: string;
    goal: string;
    outcomes: Array<{ label: string; rubric: string; kind: 'spine' | 'bad' }>;
  };
  spine: { title: string; lines: PackLine[]; image: string; video: string };
  endingChoices: { true: string; good: string; normal: string; bad: string };
  endings: Record<EndingTag, { title: string; summary: string; line: string }>;
}

const PACKS: StoryPack[] = [
  {
    key: 'train',
    title: '隧道尽头没有光',
    genre: '悬疑智斗 / 强冲突互动剧',
    synopsis:
      '午夜末班高铁驶入无信号隧道，列车长神秘失踪，制动系统被人为破坏。你必须在三位各怀鬼胎的乘客中，找出那个不想让列车停下的人。',
    artStyle: CINEMATIC_STYLE,
    labels: { trust: '关键证人信任度', clue: '核心线索数', keyItem: '持有制动黑匣', alert: '凶手警戒度' },
    keyItemName: '制动系统黑匣子',
    characters: [
      {
        name: '陆沉',
        persona: '寡言冷峻的铁路调查员，习惯用克制的问题逼出真相，对细节近乎偏执。',
        anchor: '32 岁东亚男性，冷白皮，骨相锋利单眼皮，微湿黑碎发，深灰立领羊毛风衣内搭黑色高领衫',
        voice: 'male_calm_lead',
      },
      {
        name: '温以宁',
        persona: '704 号房女医生，冷静克制，说话轻而锋利，似乎早就知道列车会停。',
        anchor: '29 岁东亚女性，冷调杏眼，齐肩黑发别在耳后，米白高领针织衫外披深色长风衣',
        voice: 'female_cool_lead',
      },
      {
        name: '老周',
        persona: '在铁路上干了三十年的老乘警，嘴上抱怨，眼睛却一直盯着每一扇车门。',
        anchor: '54 岁东亚男性，黝黑皮肤，花白短寸，深蓝铁路制服外套旧呢大衣',
        voice: 'narrator_cinematic',
      },
    ],
    scenes: [
      {
        name: '停摆车厢',
        env: '暴雪夜的旧式列车车厢，暖黄壁灯与窗外冷蓝雪光交织，金属扶手反光，座椅皮革磨损，空间狭窄压抑',
        bgm: '低频弦乐脉冲与金属摩擦音，暴雪呼啸，紧张克制',
      },
      {
        name: '列车急救室',
        env: '列车尽头临时改造的医务室，白炽灯管轻微频闪，药柜玻璃反光，窄床上摊着未收起的急救箱',
        bgm: '心跳监测仪底噪与冷峻钢琴单音',
      },
      {
        name: '列车档案室',
        env: '狭窄的列车档案室，铁皮柜纵深排列，百叶窗斜射冷青色雪光，桌面一盏暖黄鹅颈台灯',
        bgm: '低音大提琴持续音与风雪环境底噪',
      },
    ],
    opening: {
      title: '第一场：停摆的 23:47',
      lines: [
        { speaker: 'narrator', text: '23:47，列车在一段没有信号的隧道里彻底停摆。' },
        { speaker: 0, text: '列车长呢？' },
        { speaker: 1, text: '二十三分钟前，他从这节车厢走出去，再没回来。' },
        { speaker: 0, text: '制动系统是人为破坏的。你手上那个箱子，装的是什么？' },
        { speaker: 1, text: '你最好先看看，再决定要不要问。' },
      ],
      image: '陆沉推开第七节车厢门，温以宁站在过道尽头，两人隔着一排空座椅对视，顶灯忽明忽暗',
      video:
        '00.00 陆沉推门进入车厢，冷风灌入；00.04 温以宁回头，手仍按着急救箱；00.09 两人越肩正反打，列车骤然一震，灯灭又亮',
    },
    choiceA: '先检查急救箱暗格，物证不会说谎',
    choiceB: '直接质问 704 号房的女医生',
    choiceBEffects: [{ variable: 'trust', expression: '-5' }],
    investigation: {
      title: '第二场：急救箱暗格',
      image: '急救箱摊开在窄床上，暗格半开，制动黑匣露出一角，旁边是带血的手术剪与一页手术记录',
      hotspots: [
        {
          label: '制动系统黑匣子',
          text: '黑匣外壳刻着列车编号与 23:47。录音指示灯仍有微弱余温——有人在二十分钟前播放过它。',
          x: 58,
          y: 52,
          required: true,
          clue: 1,
        },
        {
          label: '带血的手术剪',
          text: '剪刀内侧的血迹已经干涸，握柄上缠着一段医用胶布，与温以宁袖口的胶布同款。',
          x: 32,
          y: 66,
          required: false,
          trust: 10,
        },
        {
          label: '手术记录残页',
          text: '记录上的患者姓名被撕去，只剩一行：23:47，第七节车厢，非自愿。签署人姓氏是「温」。',
          x: 74,
          y: 30,
          required: true,
          trust: 5,
          clue: 1,
        },
      ],
    },
    confront: {
      title: '第三场：704 号房对峙',
      lines: [
        { speaker: 1, text: '你在怀疑我。' },
        { speaker: 0, text: '我在怀疑这趟车上所有人，包括我自己。' },
        { speaker: 1, text: '那你最好快一点。下一段隧道，没有灯。' },
      ],
      image: '温以宁背对药柜，陆沉逼近半步，两人距离压迫，冷白顶灯在瞳孔里留下两点高光',
      video: '00.00 温以宁把急救箱往身后推；00.04 陆沉逼近，视线落在她袖口；00.08 她抬眼反问，呼吸一顿',
      labels: ['替她挡下乘警的盘问', '把怀疑直接说出口'],
    },
    ai: {
      title: '第四场：AI 审讯温以宁',
      openingLine: '你只有三句话的时间。问完，我就要回急救室了。',
      goal: '在 3 轮内让温以宁交出列车长留下的最后一段录音，或说服她以证人身份合作。',
      outcomes: [
        { label: '亮出黑匣子录音攻破防线', rubric: '玩家提到黑匣、录音、母带、物证或证据，指出温以宁隐瞒', kind: 'spine' },
        { label: '以证人保护条件换取合作', rubric: '玩家提出保护、合作、交换条件，或承诺不追究温以宁', kind: 'spine' },
        { label: '言语威胁激怒对方', rubric: '玩家使用威胁、逮捕、坐牢、后果自负等压迫性表述', kind: 'bad' },
      ],
    },
    spine: {
      title: '第五场：隧道尽头的选择',
      lines: [
        { speaker: 1, text: '你找到的不是凶手，是替凶手保管时间的人。' },
        { speaker: 0, text: '那就把时间还回去。' },
      ],
      image: '列车门被风雪撞开，陆沉一手握着黑匣子，温以宁站在他身后，风雪将两人的影子拉长',
      video: '00.00 车门被风撞开；00.04 陆沉举起黑匣；00.09 温以宁按住他的手腕，风雪声骤起',
    },
    endingChoices: {
      true: '亮出全部证据，与温以宁当面对质',
      good: '把录音交给她，一起走出隧道',
      normal: '独自带走黑匣，等待天亮',
      bad: '把黑匣扔进风雪，假装什么都没发生',
    },
    endings: {
      true: {
        title: '结局：隧道尽头的灯',
        summary: '黑匣里的最后一段录音，是列车长留给温以宁的道歉。你们一起走出了隧道。',
        line: '隧道尽头，第一盏灯亮起。',
      },
      good: {
        title: '结局：同行者',
        summary: '你选择相信她。列车重新启动时，你们都没有回头。',
        line: '列车启动。她没有松开手。',
      },
      normal: {
        title: '结局：封存的录音',
        summary: '你把黑匣带出了隧道，却没能带出真相。录音被封存，列车照常运行。',
        line: '黑匣被锁进证物柜。雪停了。',
      },
      bad: {
        title: '结局：永夜停摆',
        summary: '你带着未解封的黑匣走进风雪。23:47 的钟声，从此再没有响起。',
        line: '你独自走进风雪。身后的灯一盏一盏熄灭。',
      },
    },
  },
  {
    key: 'cyber',
    title: '零点记忆当铺',
    genre: '赛博朋克黑色推理',
    synopsis:
      '赛博都市的记忆当铺里，一位女客户要求典当昨晚零点的全部记忆。而你在读取芯片时，看见了自己的脸。',
    artStyle:
      '赛博朋克电影质感，霓虹品红与冷青对撞，雨后街道高反光，浅景深，真实皮肤纹理，35mm 变形宽银幕',
    labels: { trust: '客户信任度', clue: '记忆碎片', keyItem: '持有原始芯片', alert: '公司警戒度' },
    keyItemName: '原始记忆芯片',
    characters: [
      {
        name: '沈砚',
        persona: '记忆当铺老板，习惯替客人保管秘密，也习惯不问秘密的来处。',
        anchor: '30 岁东亚男性，苍白肤色，深眼窝，黑色短发染一缕银，黑色高领衫外搭深灰机能夹克',
        voice: 'male_calm_lead',
      },
      {
        name: '白鹭',
        persona: '神秘女客户，语速平稳，回答问题前总会先看一眼门口的监控。',
        anchor: '27 岁东亚女性，冷白皮，湿发贴颊，银色眼线，黑色不对称剪裁风衣内搭深蓝缎面衬衫',
        voice: 'female_cool_lead',
      },
      {
        name: '网管阿岚',
        persona: '当铺地下机房的网管，话多但可靠，知道这座城一半人的秘密。',
        anchor: '24 岁东亚女性，短发挑染荧光绿，黑色工装背心外搭透明雨衣',
        voice: 'dramatic_expressive',
      },
    ],
    scenes: [
      {
        name: '零点记忆当铺',
        env: '赛博都市地下记忆当铺，霓虹招牌透过雨雾，成排记忆芯片柜泛着冷蓝微光，柜台上一盏暖橙台灯',
        bgm: '赛博合成器低频脉冲与雨声，冷调悬疑',
      },
      {
        name: '芯片读取室',
        env: '狭小芯片读取室，弧形屏幕环绕，数据流蓝光映在金属墙面，中央一张可躺式读取椅',
        bgm: '电流底噪与缓慢心跳脉冲，压迫感',
      },
      {
        name: '霓虹天台',
        env: '赛博都市高楼天台，雨夜霓虹在积水里晕开，远处巨型广告屏闪烁，冷风穿堂',
        bgm: '空旷合成器铺底与远处警笛，孤独辽阔',
      },
    ],
    opening: {
      title: '第一场：零点典当',
      lines: [
        { speaker: 'narrator', text: '零点整，记忆当铺的门被推开。雨水顺着她的风衣下摆滴在地板上。' },
        { speaker: 1, text: '我要当掉昨晚零点到一点的记忆。全部。' },
        { speaker: 0, text: '这个时段的记忆，价格很高。你确定要卖？' },
        { speaker: 1, text: '不卖。我要你替我保管。' },
      ],
      image: '白鹭站在记忆当铺柜台前，雨水顺风衣滴落，沈砚隔着成排芯片柜看她，霓虹倒影在湿地面',
      video:
        '00.00 门铃响，白鹭进门；00.04 她摘下兜帽，露出湿发；00.09 沈砚推过读取协议，镜头切到她握着芯片的手',
    },
    choiceA: '先读取芯片，看看她到底想藏什么',
    choiceB: '先谈条件，问她为什么找上我',
    choiceBEffects: [{ variable: 'trust', expression: '-5' }],
    investigation: {
      title: '第二场：芯片读取室',
      image: '芯片读取椅上散落着拆开的记忆芯片、一块烧毁的存储片、以及一份写着沈砚名字的客户档案',
      hotspots: [
        {
          label: '原始记忆芯片',
          text: '芯片序列号属于三年前停产的型号。外壳上有一道细小划痕，和你自己备份记忆里的那道一模一样。',
          x: 60,
          y: 46,
          required: true,
          clue: 1,
        },
        {
          label: '烧毁的存储片',
          text: '存储片烧毁前最后写入的画面，是一间你从未去过的实验室，和一张与你相同的脸。',
          x: 30,
          y: 62,
          required: false,
          trust: 10,
        },
        {
          label: '客户档案',
          text: '档案上的照片是白鹭，但姓名栏写着另一个名字——那是你三年前失踪的合伙人。',
          x: 72,
          y: 68,
          required: true,
          trust: 5,
          clue: 1,
        },
      ],
    },
    confront: {
      title: '第三场：读取椅上的对峙',
      lines: [
        { speaker: 1, text: '你看到了，对吗？' },
        { speaker: 0, text: '我看到了一张和我一样的脸。' },
        { speaker: 1, text: '那你应该知道，这段记忆不能留在这座城里。' },
      ],
      image: '白鹭坐在读取椅上，沈砚俯身盯着弧形屏幕，蓝光把两人的脸切成两半',
      video: '00.00 屏幕亮起；00.04 沈砚瞳孔收缩；00.08 白鹭伸手按住他的手腕，蓝光闪烁',
      labels: ['替她拔掉读取线，先听解释', '把芯片锁进保险柜，逼她说实话'],
    },
    ai: {
      title: '第四场：AI 交锋白鹭',
      openingLine: '你只有三句话。问完，我就当没来过。',
      goal: '在 3 轮内让白鹭承认她与三年前的记忆实验有关，或说服她交出原始芯片。',
      outcomes: [
        { label: '亮出烧毁存储片反将一军', rubric: '玩家提到烧毁、存储片、实验室、证据或芯片序列号', kind: 'spine' },
        { label: '用合伙人的名字击穿防线', rubric: '玩家提到合伙人、失踪、三年前、名字或档案', kind: 'spine' },
        { label: '威胁上报记忆管理局', rubric: '玩家使用威胁、上报、查封、吊销执照等压迫性表述', kind: 'bad' },
      ],
    },
    spine: {
      title: '第五场：霓虹天台的抉择',
      lines: [
        { speaker: 1, text: '这段记忆里，有我们两个人的罪。' },
        { speaker: 0, text: '那就一起记着，别再让第三个人替我们忘。' },
      ],
      image: '沈砚与白鹭站在霓虹天台边缘，雨水打湿两人的肩，远处广告屏映出他们重叠的倒影',
      video: '00.00 两人走上天台；00.04 白鹭把芯片递出；00.09 沈砚没有接，镜头拉远，霓虹在雨里散开',
    },
    endingChoices: {
      true: '把原始芯片接入城市公共记忆库',
      good: '替她保管芯片，一起离开这座城',
      normal: '把芯片锁进当铺最深处的保险柜',
      bad: '格式化芯片，假装一切从未发生',
    },
    endings: {
      true: {
        title: '结局：公共记忆',
        summary: '原始记忆被公开。城市第一次想起三年前那个夜晚，也第一次记住了你们的名字。',
        line: '全城屏幕同时亮起。那段记忆，终于不再只属于一个人。',
      },
      good: {
        title: '结局：两个人的备份',
        summary: '你们带着芯片离开霓虹城。记忆不再值钱，但至少有人替你记得。',
        line: '列车驶出城界。她把头靠在你的肩上。',
      },
      normal: {
        title: '结局：最深处的保险柜',
        summary: '芯片被锁进当铺最深处。日子照常过，只有你知道柜子里多了一段零点。',
        line: '保险柜合上。门外的霓虹，依旧亮着。',
      },
      bad: {
        title: '结局：自我覆盖',
        summary: '你格式化了芯片。第二天醒来，镜子里的人对你笑了一下，而你叫不出他的名字。',
        line: '屏幕归零。你听见自己说：欢迎光临。',
      },
    },
  },
  {
    key: 'family',
    title: '订婚宴的第十分钟',
    genre: '豪门继承 / 竖屏反杀',
    synopsis:
      '订婚宴开始前十分钟，你收到一段匿名录音。录音里，未婚夫与家族律师正在商量如何让你净身出户。你手握底牌，决定在众目睽睽下反制设局。',
    artStyle:
      '都市豪门电影质感，暖金宴会灯与冷蓝窗光对撞，浅景深，真实皮肤质感，竖屏近景强冲突构图',
    labels: { trust: '盟友信任度', clue: '筹码数量', keyItem: '持有匿名录音', alert: '对手警戒度' },
    keyItemName: '匿名录音原件',
    characters: [
      {
        name: '顾承砚',
        persona: '顾氏集团继承人，永远体面，永远在你以为他要认输时笑一下。',
        anchor: '31 岁东亚男性，冷白皮，眉骨高，黑发向后梳，黑色高定西装内搭白衬衫',
        voice: 'male_calm_lead',
      },
      {
        name: '苏晚',
        persona: '准新娘，也是顾氏法务顾问，擅长把最锋利的话说得最温柔。',
        anchor: '28 岁东亚女性，冷调杏眼，黑长直发挽成低髻，酒红丝绒礼服，耳畔一颗珍珠',
        voice: 'female_cool_lead',
      },
      {
        name: '沈知意',
        persona: '顾家私人律师，说话滴水不漏，袖口永远扣到最上面一颗。',
        anchor: '40 岁东亚男性，偏瘦，金丝边眼镜，深灰三件套西装，银色袖扣',
        voice: 'male_calm_lead',
      },
    ],
    scenes: [
      {
        name: '顾家宴会厅',
        env: '顾家老宅宴会厅，水晶吊灯暖金铺洒，长桌上银器反光，窗外冷蓝夜色，宾客衣香鬓影',
        bgm: '弦乐四重奏与杯盏轻碰，表面优雅暗流涌动',
      },
      {
        name: '新娘休息室',
        env: '宴会厅旁的新娘休息室，梳妆镜环绕暖灯，红色礼服挂在屏风上，桌上摊着一份未签署的协议',
        bgm: '低沉钢琴单音与远处宴会人声，压迫克制',
      },
      {
        name: '露台',
        env: '老宅二楼露台，夜风掀起纱帘，城市灯火在远处铺开，石栏上落着薄薄一层夜露',
        bgm: '氛围弦乐与夜风，孤独而清醒',
      },
    ],
    opening: {
      title: '第一场：订婚宴的第十分钟',
      lines: [
        { speaker: 'narrator', text: '订婚宴开始前十分钟，你的手机收到一段匿名录音。' },
        { speaker: 2, text: '协议里再加一条：婚后她放弃全部股权追索权。' },
        { speaker: 0, text: '她会签的。她一向识大体。' },
        { speaker: 1, text: '……原来我在你们眼里，这么好说话。' },
      ],
      image: '苏晚站在新娘休息室镜前，手机贴在耳边，镜中映出宴会厅虚化的暖金灯光',
      video:
        '00.00 手机屏幕亮起匿名音频；00.04 苏晚的手指收紧；00.09 镜头推向镜中她的眼睛，门外传来催促声',
    },
    choiceA: '先回宴会厅，把录音放给所有人听',
    choiceB: '先找沈知意，试探协议底牌',
    choiceBEffects: [{ variable: 'alert', expression: '+10' }],
    investigation: {
      title: '第二场：休息室搜证',
      image: '新娘休息室桌面特写：摊开的婚前协议、一支录音笔、以及顾承砚落在沙发上的备用手机',
      hotspots: [
        {
          label: '匿名录音原件',
          text: '录音文件的创建时间显示为十分钟前，设备编号属于顾承砚的备用手机。',
          x: 56,
          y: 50,
          required: true,
          clue: 1,
        },
        {
          label: '婚前协议补充页',
          text: '补充页第七条要求你放弃全部股权追索权。签名栏已经预签了顾承砚的名字。',
          x: 34,
          y: 66,
          required: true,
          trust: 5,
          clue: 1,
        },
        {
          label: '顾承砚的备用手机',
          text: '手机里有一段未发送的短信：如果她发现了，就按第二套方案。',
          x: 72,
          y: 34,
          required: false,
          trust: 10,
        },
      ],
    },
    confront: {
      title: '第三场：宴会厅对峙',
      lines: [
        { speaker: 0, text: '你脸色不太好。要不要先休息？' },
        { speaker: 1, text: '不用。我只是在想，这份协议该从哪一页开始念。' },
        { speaker: 2, text: '苏小姐，今天宾客很多，有话可以私下谈。' },
      ],
      image: '苏晚站在宴会厅中央，手持录音笔，顾承砚与沈知意一左一右，宾客虚化成背景',
      video: '00.00 苏晚举起录音笔；00.04 顾承砚笑容一滞；00.09 沈知意上前半步，镜头横摇扫过宾客',
      labels: ['把录音笔递给顾母，借力打力', '当众播放录音，先发制人'],
    },
    ai: {
      title: '第四场：AI 交锋顾承砚',
      openingLine: '晚晚，你只有三句话。说完，我们还是可以体面收场。',
      goal: '在 3 轮内让顾承砚当众承认协议存在，或逼他主动取消婚约并保留你的股权。',
      outcomes: [
        { label: '亮出录音原件逼他认账', rubric: '玩家提到录音、原件、备用手机、证据或播放', kind: 'spine' },
        { label: '以顾氏股价为筹码谈判', rubric: '玩家提到股价、董事会、媒体、股东或利益交换', kind: 'spine' },
        { label: '情绪失控当众撕破脸', rubric: '玩家使用辱骂、撕毁、泼酒、歇斯底里等失控表述', kind: 'bad' },
      ],
    },
    spine: {
      title: '第五场：露台上的最后一张牌',
      lines: [
        { speaker: 0, text: '你赢了这一局。但顾家不会放过你。' },
        { speaker: 1, text: '我从没想赢顾家。我只想拿回我自己的名字。' },
      ],
      image: '苏晚与顾承砚站在露台两端，夜风吹动纱帘，城市灯火在两人之间铺开',
      video: '00.00 露台门被推开；00.04 苏晚把协议放在石栏上；00.09 顾承砚伸手，又收回',
    },
    endingChoices: {
      true: '当众公开全部证据，反将顾家一军',
      good: '保留录音，体面退场并拿走属于自己的股权',
      normal: '签下修改后的协议，暂时留在顾家',
      bad: '撕毁所有证据，独自离开宴会',
    },
    endings: {
      true: {
        title: '结局：反杀设局',
        summary: '录音在宴会厅响起。顾家的体面碎了一地，而你拿回了自己的名字和股权。',
        line: '水晶灯下，没有人再敢叫你「顾太太」。',
      },
      good: {
        title: '结局：体面退场',
        summary: '你没有毁掉顾家，也没有委屈自己。签字笔落下时，你比任何时候都清醒。',
        line: '你走出顾家大门。夜风很凉，脚步很稳。',
      },
      normal: {
        title: '结局：修改后的协议',
        summary: '协议被修改，婚约继续。你留在了顾家，也留下了一段随时可以引爆的录音。',
        line: '宴席继续。你把录音笔放回手包。',
      },
      bad: {
        title: '结局：净身出户',
        summary: '你撕毁了证据，也撕毁了谈判的筹码。顾家的律师第二天就送来了新的协议。',
        line: '雨下了一夜。你什么都没带走。',
      },
    },
  },
];

function pickPack(idea: string): StoryPack {
  const text = idea.toLowerCase();
  if (/赛博|记忆|芯片|当铺|霓虹/.test(text)) return PACKS.find((p) => p.key === 'cyber')!;
  if (/豪门|订婚|继承|宴会|录音|股权/.test(text)) return PACKS.find((p) => p.key === 'family')!;
  return PACKS[0];
}

function emo(mood?: keyof typeof DEFAULT_EMOTIONS): DialogueLine['emotionWeights'] {
  const base = { ...DEFAULT_EMOTIONS };
  if (!mood) return base;
  return { ...base, calm: Math.max(0, base.calm - 0.4), [mood]: 0.7 } as DialogueLine['emotionWeights'];
}

function makeLine(speakerId: string, text: string, mood?: keyof typeof DEFAULT_EMOTIONS): DialogueLine {
  return {
    id: uid('line'),
    speakerId,
    text,
    emotionPreset: 'calm',
    emotionWeights: emo(mood),
  };
}

function endingTagSet(endingCount: number): EndingTag[] {
  if (endingCount <= 2) return ['true', 'bad'];
  if (endingCount === 3) return ['true', 'normal', 'bad'];
  return ['true', 'good', 'normal', 'bad'];
}

export interface GenerateIdeaOptions {
  idea: string;
  aspect: AspectRatio;
  actCount: number;
  endingCount: number;
  genre?: string;
  title?: string;
}

export function generateProjectFromIdea(options: GenerateIdeaOptions): StoryProject {
  const pack = pickPack(options.idea);
  const endingTags = endingTagSet(Math.max(2, Math.min(4, options.endingCount)));
  const acts = Math.max(2, Math.min(5, options.actCount));
  const projectId = uid('proj');
  const project: StoryProject = {
    id: projectId,
    title: options.title?.trim() || pack.title,
    synopsis: `${options.idea.trim().slice(0, 120)}${options.idea.length > 120 ? '…' : ''}`,
    genre: options.genre?.trim() || pack.genre,
    aspect: options.aspect,
    budgetCap: 0,
    spent: 0,
    artStylePrompt: pack.artStyle,
    characters: [],
    scenes: [],
    variables: [
      { key: 'trust', label: pack.labels.trust, type: 'number', initial: 0 },
      { key: 'clue', label: pack.labels.clue, type: 'number', initial: 0 },
      { key: 'key_item', label: pack.labels.keyItem, type: 'boolean', initial: false },
      { key: 'alert', label: pack.labels.alert, type: 'number', initial: 0 },
    ],
    chapters: [],
    nodes: [],
    entryNodeId: '',
    defaults: { ...DEFAULT_MODELS },
    revision: 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  const chapters = Array.from({ length: acts }, (_, i) => ({
    id: uid('chapter'),
    title: `第 ${i + 1} 幕`,
  }));
  project.chapters = chapters;
  const chapterOf = (index: number) => chapters[Math.min(chapters.length - 1, index)].id;

  const characters: Character[] = pack.characters.map((c, idx) => {
    const avatar = generateCharacterDataUrl(c.name, `${projectId}-${c.name}`);
    return {
      id: uid('char'),
      name: c.name,
      persona: c.persona,
      visualAnchorPrompt: c.anchor,
      avatarUrl: avatar,
      referenceImageUrls: [avatar],
      voice: {
        presetVoiceId: c.voice,
        emotionWeights: { ...DEFAULT_EMOTIONS },
        speed: 1,
        randomEmotion: false,
      },
      takeImageUrls: [],
    };
  });
  project.characters = characters;

  const scenes: SceneAsset[] = pack.scenes.map((s) => ({
    id: uid('scene'),
    name: s.name,
    environmentPrompt: s.env,
    referenceImageUrl: generateSceneDataUrl(s.name, `${projectId}-${s.name}`, options.aspect),
    bgmPrompt: s.bgm,
    bgmStyleTags: '',
    bgmInstrumental: true,
    takeImageUrls: [],
  }));
  project.scenes = scenes;

  const speakerId = (speaker: number | 'narrator') =>
    speaker === 'narrator' ? 'narrator' : characters[speaker % characters.length].id;
  const toLines = (lines: PackLine[]) =>
    lines.map((l) => makeLine(speakerId(l.speaker), l.text, l.mood));

  const buildEnding = (tag: EndingTag, x: number, y: number): StoryNode => {
    const meta = pack.endings[tag];
    return makeNode({
      title: meta.title,
      type: 'ending',
      chapterId: chapterOf(acts - 1),
      x,
      y,
      endingTag: tag,
      summary: meta.summary,
      sceneId: scenes[0].id,
      characterIds: characters.map((c) => c.id),
      dialogue: [makeLine('narrator', meta.line)],
    });
  };

  const endings: Partial<Record<EndingTag, StoryNode>> = {};
  const endingYs: Record<EndingTag, number> = { true: -200, good: -40, normal: 120, bad: 280 };
  endingTags.forEach((tag) => {
    endings[tag] = buildEnding(tag, 1520, endingYs[tag]);
  });

  const spine = makeNode({
    title: pack.spine.title,
    type: 'video_scene',
    chapterId: chapterOf(acts - 1),
    x: 1120,
    y: 40,
    sceneId: scenes[2].id,
    characterIds: characters.slice(0, 2).map((c) => c.id),
    shotType: 'medium',
    durationSec: 15,
    timeoutSeconds: 15,
    imagePrompt: pack.spine.image,
    videoPrompt: pack.spine.video,
    dialogue: toLines(pack.spine.lines),
  });

  const ai = makeNode({
    title: pack.ai.title,
    type: 'ai_dialogue',
    chapterId: chapterOf(Math.min(acts - 1, 1)),
    x: 760,
    y: 300,
    sceneId: scenes[1].id,
    characterIds: [characters[1].id],
    npcCharacterId: characters[1].id,
    openingLine: pack.ai.openingLine,
    goalDescription: pack.ai.goal,
    maxTurns: 3,
    imagePrompt: `${pack.ai.title}，冷调顶光，两人隔桌对峙，空气凝滞`,
    dialogue: [makeLine(characters[1].id, pack.ai.openingLine, 'angry')],
    outcomes: pack.ai.outcomes.map((o) => ({
      id: uid('out'),
      label: o.label,
      rubric: o.rubric,
      targetNodeId: o.kind === 'spine' ? spine.id : endings.bad!.id,
      effects:
        o.kind === 'spine'
          ? [
              { variable: 'trust', expression: '+15' },
              { variable: 'clue', expression: '+1' },
            ]
          : [{ variable: 'alert', expression: '+20' }],
    })),
    fallbackTargetNodeId: endings.bad!.id,
  });

  const investigate = makeNode({
    title: pack.investigation.title,
    type: 'investigation',
    chapterId: chapterOf(Math.min(acts - 1, 1)),
    x: 380,
    y: -160,
    sceneId: scenes[1].id,
    characterIds: characters.slice(0, 2).map((c) => c.id),
    durationSec: 12,
    imagePrompt: pack.investigation.image,
    hotspots: pack.investigation.hotspots.map((hs, idx) => ({
      id: uid('hs'),
      label: hs.label,
      inspectText: hs.text,
      xPct: hs.x,
      yPct: hs.y,
      requiredToProceed: hs.required,
      effects: [
        ...(idx === 0 ? [{ variable: 'key_item', expression: 'true' }] : []),
        { variable: 'clue', expression: `+${hs.clue ?? 0}` },
        { variable: 'trust', expression: `+${hs.trust ?? 0}` },
      ].filter((e) => e.expression !== '+0'),
    })),
    nextNodeIdAfterInvestigation: spine.id,
  });

  const confront = makeNode({
    title: pack.confront.title,
    type: 'video_scene',
    chapterId: chapterOf(Math.min(acts - 1, 1)),
    x: 380,
    y: 260,
    sceneId: scenes[1].id,
    characterIds: characters.slice(0, 2).map((c) => c.id),
    shotType: 'close_up',
    durationSec: 12,
    timeoutSeconds: 15,
    imagePrompt: pack.confront.image,
    videoPrompt: pack.confront.video,
    dialogue: toLines(pack.confront.lines),
  });
  confront.choices = [
    makeChoice(pack.confront.labels[0], ai.id, {
      effects: [{ variable: 'trust', expression: '+10' }],
      isDefault: true,
    }),
    makeChoice(pack.confront.labels[1], ai.id, {
      effects: [
        { variable: 'trust', expression: '-5' },
        { variable: 'alert', expression: '+10' },
      ],
    }),
  ];

  const opening = makeNode({
    title: pack.opening.title,
    type: 'video_scene',
    chapterId: chapterOf(0),
    x: 0,
    y: 40,
    sceneId: scenes[0].id,
    characterIds: characters.slice(0, 2).map((c) => c.id),
    shotType: 'medium',
    durationSec: 15,
    timeoutSeconds: 15,
    imagePrompt: pack.opening.image,
    videoPrompt: pack.opening.video,
    dialogue: toLines(pack.opening.lines),
  });
  opening.choices = [
    makeChoice(pack.choiceA, investigate.id, { isDefault: true }),
    makeChoice(pack.choiceB, confront.id, { effects: pack.choiceBEffects }),
  ];

  // 主干收束选项：保障每个结局可达，且至少一个无条件兜底
  const spineChoices = [
    makeChoice(pack.endingChoices.true, endings.true!.id, {
      condition: 'vars.key_item == true && vars.clue >= 2 && vars.trust >= 15',
    }),
  ];
  if (endings.good) {
    spineChoices.push(
      makeChoice(pack.endingChoices.good, endings.good.id, {
        condition: 'vars.trust >= 15',
      }),
    );
  }
  if (endings.normal) {
    spineChoices.push(makeChoice(pack.endingChoices.normal, endings.normal.id, { isDefault: true }));
  } else if (endings.bad) {
    spineChoices.push(makeChoice(pack.endingChoices.bad, endings.bad.id, { isDefault: true }));
  }
  spine.choices = spineChoices;

  project.nodes = [
    opening,
    investigate,
    confront,
    ai,
    spine,
    ...Object.values(endings).filter(Boolean),
  ] as StoryNode[];
  project.entryNodeId = opening.id;

  // 为每场生成矢量首帧与海报
  for (const node of project.nodes) {
    const chars = node.characterIds
      .map((id) => project.characters.find((c) => c.id === id)?.name)
      .filter(Boolean) as string[];
    node.keyframeUrl = generateKeyframeDataUrl({
      seed: `${projectId}-${node.title}`,
      aspect: options.aspect,
      title: node.title,
      sceneName: project.scenes.find((s) => s.id === node.sceneId)?.name,
      characters: chars,
      shotType: node.shotType,
    });
  }
  project.posterVerticalUrl = generatePosterDataUrl(project.title, project.genre, `${projectId}-v`, 'vertical');
  project.posterCardUrl = generatePosterDataUrl(project.title, project.genre, `${projectId}-c`, 'card');
  return project;
}

/* ------------------------------------------------------------------ */
/* 长剧本拆解                                                          */
/* ------------------------------------------------------------------ */

export interface ParsedScript {
  title?: string;
  scenes: Array<{ heading: string; lines: Array<{ speaker: string; text: string }> }>;
  characterNames: string[];
}

export function parseScript(text: string): ParsedScript {
  const lines = text.split(/\r?\n/);
  const scenes: ParsedScript['scenes'] = [];
  const characters = new Set<string>();
  let current: { heading: string; lines: Array<{ speaker: string; text: string }> } | null = null;
  let docTitle: string | undefined;

  const headingRe = /^(?:#+\s*|第[一二三四五六七八九十百零\d]+[幕场章][^：:]*[：:]?\s*|SCENE\s+\d+[^\n]*$|场景[一二三四五六七八九十\d]+[：:]?)/i;
  const dialogueRe = /^([\u4e00-\u9fa5A-Za-z0-9_·\s]{1,12})[：:]\s*(.+)$/;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^#\s+/.test(line) && !docTitle) {
      docTitle = line.replace(/^#\s+/, '').trim();
      continue;
    }
    const isHeading =
      /^#{1,6}\s+/.test(line) ||
      /^第[一二三四五六七八九十百零\d]+[幕场章]/.test(line) ||
      /^SCENE\s+\d+/i.test(line) ||
      /^场景[一二三四五六七八九十\d]+/.test(line);
    if (isHeading || (headingRe.test(line) && line.length < 40)) {
      if (current) scenes.push(current);
      current = { heading: line.replace(/^#{1,6}\s*/, ''), lines: [] };
      continue;
    }
    const match = line.match(dialogueRe);
    if (match) {
      const speaker = match[1].trim();
      if (!/^(旁白|字幕|画外音|OS|VO)$/i.test(speaker)) characters.add(speaker);
      if (!current) current = { heading: '第一场', lines: [] };
      current.lines.push({ speaker, text: match[2].trim() });
      continue;
    }
    if (!current) current = { heading: '第一场', lines: [] };
    current.lines.push({ speaker: '旁白', text: line });
  }
  if (current) scenes.push(current);
  return { title: docTitle, scenes, characterNames: [...characters] };
}

export function buildProjectFromScript(options: {
  text: string;
  title?: string;
  aspect: AspectRatio;
  endingCount: number;
}): { project: StoryProject; parsed: ParsedScript } {
  const parsed = parseScript(options.text);
  const idea = (parsed.scenes.flatMap((s) => s.lines.map((l) => l.text)).join('') || options.text).slice(0, 400);
  const project = generateProjectFromIdea({
    idea,
    aspect: options.aspect,
    actCount: Math.min(5, Math.max(2, parsed.scenes.length ? Math.ceil(parsed.scenes.length / 2) : 3)),
    endingCount: options.endingCount,
    title: options.title || parsed.title || undefined,
  });

  // 将解析出的场次标题与台词映射到非结局节点
  const storyNodes = project.nodes.filter((n) => n.type !== 'ending');
  const speakers = project.characters.map((c) => c.id);
  parsed.scenes.slice(0, storyNodes.length).forEach((scene, sceneIdx) => {
    const node = storyNodes[sceneIdx];
    if (scene.heading && !/^第一场$/.test(scene.heading)) node.title = scene.heading;
    if (scene.lines.length) {
      node.dialogue = scene.lines.slice(0, 10).map((line, lineIdx) => {
        let speakerId = 'narrator';
        if (!/^(旁白|字幕|画外音|OS|VO)$/i.test(line.speaker)) {
          const idx = Math.max(0, parsed.characterNames.indexOf(line.speaker));
          speakerId = speakers[idx % Math.max(1, speakers.length)] || speakers[0] || 'narrator';
        }
        return makeLine(speakerId, line.text, lineIdx === 0 ? 'calm' : undefined);
      });
      node.durationSec = Math.max(8, Math.min(30, Math.ceil(node.dialogue.reduce((s, d) => s + d.text.length, 0) / 4.2)));
    }
  });
  if (parsed.scenes[0]?.lines[0]) {
    project.synopsis = parsed.scenes
      .flatMap((s) => s.lines)
      .map((l) => l.text)
      .join('')
      .slice(0, 140);
  }
  return { project, parsed };
}
