import type {
  AdaptationCharacter,
  AdaptationFact,
  AdaptationLocation,
  AdaptationProp,
  SourceChapter,
  SourceScene,
} from '../../types/adaptation';
import { uid } from '../ids';

const CHAPTER_RE = /^(?:第[一二三四五六七八九十百零\d]+[章幕卷部篇]|Chapter\s+\d+)/i;
const SCENE_RE = /^(?:第[一二三四五六七八九十百零\d]+[场镜]|场景\s*[一二三四五六七八九十百零\d]+|Scene\s+\d+|(?:INT|EXT|内景|外景)[\s.·:\-：]*)/i;
const DIALOGUE_RE = /^([^：:\n]{1,12})[：:]\s*(.+)$/;
const NARRATOR_RE = /^(旁白|字幕|画外音|OS|VO)$/i;
const SPEAKER_STOP = /(时间|地点|备注|场景|内景|外景|标题|人物|道具|音乐|音效|镜头|画外音|字幕)$/;
const SPEAKER_ACTION_TAIL = /(了|着|看|说|问|道|笑|走|站|推|拿|转身|抬头|低头)$/;
const META_RE = /^(时间|地点|备注|片名|人物|道具|音乐|音效|镜头|字幕|画外音)[：:]/;
const NAME_STOP = new Set([
  '他们', '她们', '我们', '你们', '自己', '有人', '一个', '这个', '那个', '什么', '为什么',
  '忽然', '突然', '然后', '于是', '但是', '如果', '因为', '所以', '已经', '还是', '就是',
  '没有', '不是', '可以', '不能', '知道', '看见', '听见', '照片', '车站', '候车厅',
]);

const PROP_SUFFIX = /(钥匙|照片|相片|手机|电话|信|信件|日记|档案|文件|录音|磁带|黑匣|箱子|盒子|刀|枪|戒指|项链|手链|工牌|证件|车票|地图|药瓶|酒杯|伞|底片|胶卷|怀表|手表|红绳|绷带|纸袋|背包|钱包)/g;
const PROP_ALIAS: Record<string, string> = { 相片: '照片', 信件: '信', 黑匣: '黑匣子' };
const REVEAL_RE = /(发现|原来|真相|秘密|证据|意识到|竟然|揭示|供出|承认|这不是|多了一行)/;
const CONFLICT_RE = /(但|却|阻止|冲突|争执|拒绝|威胁|质问|逼问|拦|抢|逃|追|警告|警察|别走|后退)/;
const WANT_RE = /(想|要|必须|决定|只想|一定要|等着|寻找|救|逃|查|确认|证明|回去|找到)/;
const FEAR_RE = /(怕|不敢|宁愿|担心|害怕|失去)/;
const SECRET_RE = /(其实|原来|瞒|没说|骗|不能告诉|秘密|隐藏|假装)/;
const RELATION_RE = /(认识|信任|相信|背叛|欠|等|恨|爱|朋友|敌人|父|母|兄|妹|同事|上司)/;
const ACTION_RE = /(站|走|转身|抬头|低头|攥|握|推|拉|拿|放|看|望|停|退|按|敲|打开|合上|递|接)/;

function cleanHeading(line: string): string {
  return line.replace(/^#{1,6}\s*/, '').replace(/[：:]\s*$/, '').trim();
}

function parseSceneHeading(line: string): { title: string; location: string } | null {
  if (!SCENE_RE.test(line) || line.length > 56) return null;
  const title = cleanHeading(line);
  const rawLocation = title
    .replace(/^第[一二三四五六七八九十百零\d]+[场镜][：:、\s]*/, '')
    .replace(/^场景\s*[一二三四五六七八九十百零\d]+[：:、\s]*/, '')
    .replace(/^(INT|EXT|内景|外景)[\s.·:\-：]*/i, '')
    .trim();
  const location = rawLocation.split(/[\s]*[-—·/|,，:：][\s]*/)[0]?.trim() || '主场景';
  return { title, location };
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\r/g, '')
    .split(/(?<=[。！？!?；;\n])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function stripStageDirections(text: string): string {
  return text
    .replace(/[（(][^）)]{0,60}[）)]/g, '')
    .replace(/[【\[][^】\]]{0,40}[】\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isDialogue(line: string): { speaker: string; text: string } | null {
  const match = line.match(DIALOGUE_RE);
  if (!match) return null;
  const rawSpeaker = match[1].trim();
  if (/[，。！？；：]/.test(rawSpeaker)) return null;
  const speaker = rawSpeaker.replace(/[（(][^）)]{0,30}[）)]/g, '').trim();
  const text = stripStageDirections(match[2].trim());
  if (!text || speaker.length < 2 || speaker.length > 8) return null;
  if (/^[\d\s.]+$/.test(speaker)) return null;
  if (/^第.{0,8}[章幕卷部篇场镜节句]/.test(speaker)) return null;
  if (SPEAKER_STOP.test(speaker)) {
    return NARRATOR_RE.test(speaker) ? { speaker: '旁白', text } : null;
  }
  if (SPEAKER_ACTION_TAIL.test(speaker)) return null;
  if (!/[\u4e00-\u9fa5A-Za-z]/.test(speaker)) return null;
  return { speaker, text };
}

interface LineRecord {
  line: number;
  speaker: string;
  text: string;
  chapter: string;
  scene: string;
  location: string;
}

function matchSentence(records: LineRecord[], pattern: RegExp, subject?: string): string {
  const hit = records.find((r) => {
    if (subject && !(r.speaker === subject || r.text.includes(subject))) return false;
    return pattern.test(`${r.speaker === '旁白' ? '' : `${r.speaker}：`}${r.text}`);
  });
  return hit ? hit.text.slice(0, 90) : '';
}

function buildEnvironmentPrompt(location: string, sceneTitle: string, records: LineRecord[], names: string[]): string {
  const time = sceneTitle.match(/(清晨|凌晨|白天|早晨|黄昏|傍晚|深夜|夜)/)?.[0] || '时间待确认';
  const weather = sceneTitle.match(/(暴雨|大雨|雨|雪|雾|晴|阴)/)?.[0] || '';
  const narrations = records
    .filter((r) => r.location === location && r.speaker === '旁白')
    .flatMap((r) => splitSentences(r.text))
    .filter((s) => s.length >= 6 && !names.some((n) => s.includes(n)))
    .slice(0, 2);
  const setting = narrations.join(' ').slice(0, 90) || '空间材质与纵深待人工确认';
  return `${location}，${time}${weather && weather !== time ? `，${weather}` : ''}；${setting}；无人空镜，主光方向明确，材质与纵深可辨`;
}

function sanitizeAnchor(text: string, name: string, propWords: string[]): string {
  const cleaned = splitSentences(text)
    .filter((s) => !propWords.some((p) => p && s.includes(p)))
    .filter((s) => !/(攥|握|手持|拿着|撑着|举着|端着|捏着|追|逃|跑|喊)/.test(s))
    .join('')
    .slice(0, 120);
  if (cleaned.length >= 15) return cleaned;
  return `${name}：年龄段、骨相、眉眼、发型与常服待确认；身份锁定，跨镜不变`;
}

function extractNames(records: LineRecord[], locationNames: string[], propNames: string[]): Array<{
  name: string;
  speakerCount: number;
  refs: LineRecord[];
  description: string;
}> {
  const stats = new Map<string, { speakerCount: number; refs: LineRecord[] }>();
  const bump = (name: string, record: LineRecord, speaker: boolean) => {
    if (!name || name.length < 2 || name.length > 4) return;
    if (NAME_STOP.has(name) || locationNames.includes(name) || propNames.includes(name)) return;
    if (SPEAKER_STOP.test(name)) return;
    const prev = stats.get(name) || { speakerCount: 0, refs: [] };
    prev.speakerCount += speaker ? 1 : 0;
    if (prev.refs.length < 6 && !prev.refs.some((r) => r.line === record.line)) prev.refs.push(record);
    stats.set(name, prev);
  };

  for (const record of records) {
    if (record.speaker !== '旁白') bump(record.speaker, record, true);
    const candidates = record.text.match(/([\u4e00-\u9fa5]{2,4})(?=说|问|道|喊|笑|看|走|站|推|拿|转身|抬头|低头)/g) || [];
    candidates.forEach((name) => bump(name, record, false));
  }

  return [...stats.entries()]
    .filter(([, v]) => v.speakerCount > 0 || v.refs.length > 1)
    .sort((a, b) => b[1].speakerCount - a[1].speakerCount || b[1].refs.length - a[1].refs.length)
    .slice(0, 12)
    .map(([name, v]) => ({
      name,
      speakerCount: v.speakerCount,
      refs: v.refs,
      description: v.refs
        .flatMap((r) => splitSentences(r.text))
        .filter((s) => s.includes(name) && s.length <= 90)
        .slice(0, 3)
        .join('')
        .slice(0, 120),
    }));
}

export interface ParsedSource {
  chapters: SourceChapter[];
  characters: AdaptationCharacter[];
  locations: AdaptationLocation[];
  props: AdaptationProp[];
  facts: AdaptationFact[];
  warnings: string[];
  stats: { lines: number; scenes: number; chapters: number; characters: number; locations: number };
}

export function parseSource(rawText: string, fileName = '未命名原文'): ParsedSource {
  const text = rawText.replace(/\r\n?/g, '\n').trim();
  const lines = text.split('\n');
  const chapters: SourceChapter[] = [];
  const records: LineRecord[] = [];
  const warnings: string[] = [];
  let chapter: SourceChapter | null = null;
  let scene: SourceScene | null = null;

  const ensureChapter = (title: string): SourceChapter => {
    const item: SourceChapter = { id: uid('srcch'), title, scenes: [] };
    chapters.push(item);
    chapter = item;
    return item;
  };
  const ensureScene = (title: string, location: string, lineStart: number): SourceScene => {
    const item: SourceScene = {
      id: uid('srcsc'),
      title,
      location,
      text: '',
      lineStart,
      lineEnd: lineStart,
      lines: [],
      characterNames: [],
    };
    if (!chapter) ensureChapter('全文');
    chapter!.scenes.push(item);
    return item;
  };
  const append = (value: string, lineNo: number, speaker = '旁白') => {
    if (!scene) scene = ensureScene('第一场', '主场景', lineNo);
    const clean = stripStageDirections(value) || value.trim();
    if (!clean) return;
    scene.lines.push({ line: lineNo, speaker, text: clean });
    scene.text = `${scene.text}${scene.text ? '\n' : ''}${clean}`;
    scene.lineEnd = lineNo;
    if (!NARRATOR_RE.test(speaker) && !scene.characterNames.includes(speaker)) scene.characterNames.push(speaker);
    records.push({
      line: lineNo,
      speaker,
      text: clean,
      chapter: chapter?.title || '全文',
      scene: scene.title,
      location: scene.location,
    });
  };

  const hasExplicitChapter = lines.some((raw) => {
    const line = raw.trim();
    return Boolean(line) && CHAPTER_RE.test(line) && line.length <= 48;
  });

  if (hasExplicitChapter) {
    lines.forEach((raw, idx) => {
      const lineNo = idx + 1;
      const line = raw.trim();
      if (!line) return;

      if (/^#\s+/.test(line) && !chapters.length) return;
      if (META_RE.test(line)) return;
      if (CHAPTER_RE.test(line) && line.length <= 48) {
        ensureChapter(cleanHeading(line));
        scene = null;
        return;
      }
      const heading = parseSceneHeading(line);
      if (heading) {
        scene = ensureScene(heading.title, heading.location, lineNo);
        return;
      }
      const dialogue = isDialogue(line);
      if (dialogue) {
        append(dialogue.text, lineNo, dialogue.speaker);
        return;
      }
      append(line, lineNo, '旁白');
    });
  } else if (lines.some((l) => l.trim())) {
    // 没有显式分章：按行切成最多 6 章，章内继续识别场次与对白
    warnings.push('未识别到章节标题，已按行切分为最多 6 章');
    const entries = lines
      .map((text, index) => ({ text: text.trim(), line: index + 1 }))
      .filter((entry) => entry.text);
    const chapterCount = Math.max(1, Math.min(6, Math.ceil(entries.length / 8)));
    const chunk = Math.max(1, Math.ceil(entries.length / chapterCount));
    for (let i = 0; i < entries.length; i += chunk) {
      ensureChapter(`第${chapters.length + 1}章`);
      scene = null;
      const end = Math.min(entries.length, i + chunk);
      for (let j = i; j < end; j++) {
        const entry = entries[j];
        const line = entry.text;
        if (META_RE.test(line) || /^#\s+/.test(line)) continue;
        const heading = parseSceneHeading(line);
        if (heading) {
          scene = ensureScene(heading.title, heading.location, entry.line);
          continue;
        }
        const dialogue = isDialogue(line);
        append(dialogue?.text || line, entry.line, dialogue?.speaker || '旁白');
      }
    }
  }

  chapters.forEach((ch) => {
    ch.scenes = ch.scenes.filter((sc) => sc.lines.length > 0);
  });

  const allLocations = [...new Set(records.map((r) => r.location).filter(Boolean))];
  const explicitLocations = allLocations.filter((x) => x !== '主场景');
  const locationNames = explicitLocations.length ? explicitLocations : allLocations;
  const rawPropNames = extractProps(text).map((p) => p.name);
  const nameEntries = extractNames(records, locationNames, rawPropNames);
  const names = nameEntries.map((n) => n.name);

  if (!nameEntries.length) warnings.push('没有识别到说话人或角色名，角色需要在故事圣经中手动补充');
  if (!explicitLocations.length) warnings.push('没有识别到明确地点，已统一归入「主场景」，建议人工补充场景锚点');

  const protagonist = nameEntries[0]?.name || '';
  const characters: AdaptationCharacter[] = nameEntries.map((entry, idx) => {
    const own = entry.refs;
    const want = matchSentence(own, WANT_RE) || '';
    const fear = matchSentence(own, FEAR_RE) || '';
    const secret = matchSentence(own, SECRET_RE) || '';
    const relation = matchSentence(own, RELATION_RE) || '';
    const role = idx === 0 ? '主角' : idx === 1 && entry.speakerCount > 0 ? '对手' : idx <= 2 ? '关系角色' : '配角';
    const relationNames = idx === 0
      ? [...new Set(nameEntries.slice(1).filter((other) => own.some((r) => r.scene === (other.refs[0]?.scene || ''))).map((other) => other.name))].slice(0, 3)
      : [];
    const arc = idx === 0
      ? [want ? `起点：${want.slice(0, 40)}` : '', secret ? `转折：直面「${secret.slice(0, 30)}」` : ''].filter(Boolean).join(' → ')
      : '';
    const confidence = Math.min(0.9, (entry.speakerCount >= 3 ? 0.8 : entry.speakerCount >= 2 ? 0.65 : 0.45) + (entry.description ? 0.1 : 0));
    return {
      id: uid('adchar'),
      name: entry.name,
      role,
      persona: [
        entry.description || `${entry.name}：人物小传待人工补充`,
        want ? `欲望：${want}` : '',
        secret ? `秘密：${secret}` : '',
      ].filter(Boolean).join('；').slice(0, 220),
      visualAnchor: sanitizeAnchor(entry.description, entry.name, rawPropNames),
      voiceHint: role === '主角' ? '克制、语速偏慢，关键句前留半拍' : role === '对手' ? '平稳、带压迫感，少用解释句' : '自然、有防备感',
      want,
      fear,
      secret,
      arc,
      relationship: relation || (relationNames.length ? `与 ${relationNames.join('、')} 同场，关系待确认` : ''),
      aliases: [],
      sourceRefs: entry.refs.slice(0, 3).map((r) => `${r.chapter} · ${r.scene} · L${r.line}`),
      confidence,
      confirmed: false,
    };
  });

  const locations: AdaptationLocation[] = locationNames.slice(0, 8).map((name) => {
    const related = records.filter((r) => r.location === name);
    return {
      id: uid('adloc'),
      name,
      environmentPrompt: buildEnvironmentPrompt(name, related[0]?.scene || name, related, names),
      sourceRefs: related.slice(0, 2).map((r) => `${r.chapter} · ${r.scene} · L${r.line}`),
      confidence: related.length >= 3 ? 0.7 : 0.55,
      confirmed: false,
    };
  });

  for (const ch of chapters) {
    ch.scenes.forEach((sc) => {
      sc.characterNames = [...new Set(sc.lines.filter((l) => l.speaker !== '旁白').map((l) => l.speaker))];
    });
  }

  const props: AdaptationProp[] = extractProps(text).map((p) => ({
    id: uid('adprop'),
    name: p.name,
    description: p.sentence.slice(0, 120),
    sourceRefs: [`L${p.line}`],
    confidence: p.count >= 2 ? 0.8 : 0.6,
    confirmed: false,
  }));

  const facts: AdaptationFact[] = [];
  const seenFacts = new Set<string>();
  for (const record of records) {
    if (record.text.length < 8) continue;
    const reveal = REVEAL_RE.test(record.text);
    const conflict = CONFLICT_RE.test(record.text);
    if (!reveal && !conflict) continue;
    const fragment = record.text.slice(0, 110);
    if (seenFacts.has(fragment)) continue;
    seenFacts.add(fragment);
    facts.push({
      id: uid('adfact'),
      text: fragment,
      sourceRef: `L${record.line}`,
      type: reveal ? 'reveal' : 'conflict',
      line: record.line,
      confidence: reveal ? 0.7 : 0.6,
      confirmed: false,
    });
  }

  return {
    chapters,
    characters,
    locations,
    props,
    facts: facts.slice(0, 12),
    warnings,
    stats: {
      lines: records.length,
      scenes: chapters.reduce((n, c) => n + c.scenes.length, 0),
      chapters: chapters.length,
      characters: characters.length,
      locations: locations.length,
    },
  };
}

function extractProps(text: string): Array<{ name: string; sentence: string; line: number; count: number }> {
  const counts = new Map<string, { count: number; sentence: string; line: number }>();
  const lines = text.split('\n');
  lines.forEach((line, idx) => {
    for (const sentence of splitSentences(line)) {
      PROP_SUFFIX.lastIndex = 0;
      const matches = sentence.match(PROP_SUFFIX) || [];
      for (const raw of matches) {
        const name = PROP_ALIAS[raw] || raw;
        const prev = counts.get(name);
        counts.set(name, {
          count: (prev?.count || 0) + 1,
          sentence: prev?.sentence || sentence,
          line: prev?.line || idx + 1,
        });
      }
    }
  });
  return [...counts.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 10)
    .map(([name, v]) => ({ name, sentence: v.sentence, line: v.line, count: v.count }));
}
