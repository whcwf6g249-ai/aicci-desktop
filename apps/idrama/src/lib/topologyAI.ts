import type { StoryNode, StoryProject } from '../types';
import { uid } from './ids';

const BRANCH_DIALOGUES = [
  ['这一步踏出去，就没有回头路了。', '你确定要现在摊牌？'],
  ['我们还有别的选择。', '没有。从他们动手的那一刻起就没有了。'],
  ['你听见了吗？外面有人。', '别回头。先回答我。'],
  ['如果我说，我早就知道会这样呢？', '那我只能赌一次，你说的是真话。'],
];

function pickDialogue(seed: string): [string, string] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return BRANCH_DIALOGUES[h % BRANCH_DIALOGUES.length] as [string, string];
}

/** AI 续写分支：单点裂变双冲突支线，自动补齐状态变更与保底结局 */
export function buildExpandedBranches(project: StoryProject, nodeId: string): { nodes: StoryNode[]; choices: StoryProject['nodes'][number]['choices'] } {
  const anchor = project.nodes.find((n) => n.id === nodeId);
  if (!anchor) return { nodes: [], choices: [] };
  const chapterId = anchor.chapterId || project.chapters[0]?.id || '';
  const sceneId = anchor.sceneId;
  const characterIds = [...anchor.characterIds];
  const numericVar = project.variables.find((v) => v.type === 'number')?.key;
  const [lineA, lineB] = pickDialogue(anchor.id + anchor.title);

  const mkEnd = (title: string, summary: string, x: number, y: number, tag: 'normal' | 'bad'): StoryNode => ({
    ...anchor,
    id: uid('node'),
    title,
    type: 'ending',
    endingTag: tag,
    summary,
    x,
    y,
    chapterId,
    sceneId,
    characterIds,
    choices: [],
    hotspots: [],
    investigationChoices: [],
    outcomes: [],
    fallbackTargetNodeId: undefined,
    nextNodeIdAfterInvestigation: undefined,
    takes: [],
    keyframeUrl: undefined,
    videoUrl: undefined,
    lastFrameUrl: undefined,
    idleLoopVideoUrl: undefined,
    videoHasNativeAudio: undefined,
    dialogue: [
      {
        id: uid('line'),
        speakerId: characterIds[0] || 'narrator',
        text: summary,
        emotionWeights: { calm: 0.4, happy: 0, angry: 0, sad: 0.3, afraid: 0, surprised: 0, melancholic: 0.3, disgusted: 0 },
        emotionPreset: 'calm',
      },
    ],
    imagePrompt: `${title}，电影感定帧，人物站位与光影延续自「${anchor.title}」`,
    videoPrompt: '00.00 承接前场尾帧；00.04 人物做出最终选择；00.09 镜头定格',
    producedModel: undefined,
  });

  const a = mkEnd(`${anchor.title} · 支线 A：正面摊牌`, '你把所有底牌摊在桌面上。有人松了一口气，有人彻底变了脸色。', anchor.x + 360, anchor.y - 150, 'normal');
  const b = mkEnd(`${anchor.title} · 支线 B：暗线潜行`, '你选择暂时退让，把真正的杀招藏在最后一步。', anchor.x + 360, anchor.y + 160, 'bad');
  if (anchor.type === 'ending') {
    anchor.type = 'video_scene';
    anchor.endingTag = undefined;
    anchor.summary = undefined;
  }
  const choices = [
    {
      id: uid('choice'),
      label: '正面摊牌，把话说死',
      targetNodeId: a.id,
      effects: numericVar ? [{ variable: numericVar, expression: '+10' }] : [],
      isDefaultOnTimeout: true,
    },
    {
      id: uid('choice'),
      label: '按兵不动，另寻破局',
      targetNodeId: b.id,
      effects: numericVar ? [{ variable: numericVar, expression: '-5' }] : [],
      isDefaultOnTimeout: false,
    },
  ];
  void lineA;
  void lineB;
  return { nodes: [a, b], choices };
}

/** 珍珠链收束：多支线合流至一个主干节点，并在汇入边上留下状态烙印 */
export function buildFoldback(
  project: StoryProject,
  branchIds: string[],
): {
  spine: StoryNode | null;
  branchPatches: Array<{ nodeId: string; patch: Partial<StoryNode>; effects: StoryProject['nodes'][number]['choices'][number]['effects']; label: string }>;
} {
  const branches = project.nodes.filter((n) => branchIds.includes(n.id));
  if (branches.length < 2) return { spine: null, branchPatches: [] };
  const x = Math.max(...branches.map((b) => b.x)) + 380;
  const y = branches.reduce((s, b) => s + b.y, 0) / branches.length;
  const chapterId = branches[0].chapterId || project.chapters[0]?.id || '';
  const sceneId = branches[0].sceneId;
  const characterIds = [...new Set(branches.flatMap((b) => b.characterIds))];
  const spine: StoryNode = {
    ...branches[0],
    id: uid('node'),
    title: '主线收束 · 命运汇合',
    type: 'video_scene',
    x,
    y,
    chapterId,
    sceneId,
    characterIds,
    choices: [],
    hotspots: [],
    investigationChoices: [],
    outcomes: [],
    fallbackTargetNodeId: undefined,
    nextNodeIdAfterInvestigation: undefined,
    takes: [],
    keyframeUrl: undefined,
    videoUrl: undefined,
    lastFrameUrl: undefined,
    idleLoopVideoUrl: undefined,
    videoHasNativeAudio: undefined,
    dialogue: [
      {
        id: uid('line'),
        speakerId: characterIds[0] || 'narrator',
        text: '你们从不同的路走到了同一个地方。有人带着答案，有人带着伤。',
        emotionWeights: { calm: 0.5, happy: 0, angry: 0, sad: 0.2, afraid: 0, surprised: 0, melancholic: 0.3, disgusted: 0 },
        emotionPreset: 'calm',
      },
      {
        id: uid('line'),
        speakerId: characterIds[1] || characterIds[0] || 'narrator',
        text: '接下来，该有人为这一路的选择付账了。',
        emotionWeights: { calm: 0.3, happy: 0, angry: 0.3, sad: 0.1, afraid: 0, surprised: 0, melancholic: 0.3, disgusted: 0 },
        emotionPreset: 'tense',
      },
    ],
    imagePrompt: '多条支线人物在同一空间汇合，冷暖光在人物之间形成分野，桌面摊开所有线索',
    videoPrompt: '00.00 两扇门同时推开；00.04 双方视线交汇；00.09 镜头环绕收束，停在桌面证据上',
    producedModel: undefined,
  };

  const branchPatches: Array<{ nodeId: string; patch: Partial<StoryNode>; effects: StoryProject['nodes'][number]['choices'][number]['effects']; label: string }> = [];
  const numericVar = project.variables.find((v) => v.type === 'number')?.key;
  branches.forEach((branch, index) => {
    const labelPool = ['带着「关键物证」的发现汇合', '带着「盟友的承诺」汇合', '带着「未说出口的真相」汇合'];
    const label = labelPool[index % labelPool.length];
    const effects = numericVar
      ? [{ variable: numericVar, expression: index % 2 === 0 ? '+5' : '-5' }]
      : [];
    if (branch.type === 'investigation') {
      const patch: Partial<StoryNode> = {
        nextNodeIdAfterInvestigation: branch.nextNodeIdAfterInvestigation || spine.id,
      };
      if (branch.nextNodeIdAfterInvestigation) {
        patch.investigationChoices = [
          ...branch.investigationChoices,
          { id: uid('choice'), label, targetNodeId: spine.id, effects, isDefaultOnTimeout: false },
        ];
      }
      branchPatches.push({ nodeId: branch.id, patch, effects, label });
    } else if (branch.type === 'ai_dialogue') {
      branchPatches.push({
        nodeId: branch.id,
        patch: {
          outcomes: [
            ...branch.outcomes,
            { id: uid('out'), label, rubric: '玩家达成收束条件', targetNodeId: spine.id, effects },
          ],
        },
        effects,
        label,
      });
    } else if (branch.type === 'ending') {
      branchPatches.push({
        nodeId: branch.id,
        patch: {
          type: 'video_scene',
          endingTag: undefined,
          summary: undefined,
          choices: [
            { id: uid('choice'), label, targetNodeId: spine.id, effects, isDefaultOnTimeout: true },
          ],
        },
        effects,
        label,
      });
    } else {
      branchPatches.push({
        nodeId: branch.id,
        patch: {
          choices: [
            ...branch.choices,
            { id: uid('choice'), label, targetNodeId: spine.id, effects, isDefaultOnTimeout: branch.choices.length === 0 },
          ],
        },
        effects,
        label,
      });
    }
  });
  return { spine, branchPatches };
}
