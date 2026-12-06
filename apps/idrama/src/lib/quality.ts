import type { LintReport, StoryNode, StoryProject } from '../types';
import { dialogueTotalSeconds } from './promptUtils';

export type QualityLevel = 'error' | 'warning' | 'info';
export type QualityCategory = 'script' | 'topology' | 'visual' | 'voice' | 'interaction' | 'delivery';

export interface QualityIssue {
  code: string;
  level: QualityLevel;
  category: QualityCategory;
  message: string;
  detail?: string;
  nodeId?: string;
  nodeTitle?: string;
  suggestion: string;
}

export interface CategoryScore {
  key: QualityCategory;
  label: string;
  score: number;
  issueCount: number;
}

export interface NodeQuality {
  nodeId: string;
  title: string;
  score: number;
  issues: QualityIssue[];
}

export interface QualityReport {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D';
  categories: CategoryScore[];
  nodeScores: NodeQuality[];
  issues: QualityIssue[];
  stats: { errors: number; warnings: number; infos: number };
}

const CATEGORY_LABEL: Record<QualityCategory, string> = {
  script: '剧本与设定',
  topology: '拓扑与数值',
  visual: '画面与提示词',
  voice: '声音与字幕',
  interaction: '交互与分支',
  delivery: '交付规格',
};

const SLOW_WORDS = /缓慢|缓缓|维持原位|保持原位不动|不跳切/g;
const TRANSIENT = /手持|手握|手拿|撑着|打着|举着|端着|捏着|雨伞|底片|酒杯|枪支/;

function clamp(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function auditProject(project: StoryProject, lint: LintReport): QualityReport {
  const issues: QualityIssue[] = [];
  const push = (issue: QualityIssue) => issues.push(issue);

  // ---------------- 剧本与设定 ----------------
  let scriptScore = 100;
  if (!project.synopsis || project.synopsis.trim().length < 20) {
    scriptScore -= 15;
    push({
      code: 'SCRIPT_SYNOPSIS',
      level: 'warning',
      category: 'script',
      message: '全剧梗概缺失或过短',
      suggestion: '在台本扉页补充 40 字以上的故事梗概，帮助 AI 与团队统一叙事目标。',
    });
  }
  if (!project.genre.trim()) {
    scriptScore -= 8;
    push({ code: 'SCRIPT_GENRE', level: 'warning', category: 'script', message: '未填写题材类型', suggestion: '在全局资产中补全题材标签。' });
  }
  if (project.chapters.length === 0) {
    scriptScore -= 10;
    push({ code: 'SCRIPT_CHAPTER', level: 'warning', category: 'script', message: '没有任何分幕', suggestion: '至少建立 1 幕，便于批处理与分幕冲印。' });
  }
  const totalDialogue = project.nodes.reduce((s, n) => s + n.dialogue.reduce((a, d) => a + d.text.trim().length, 0), 0);
  if (totalDialogue < 120) {
    scriptScore -= 12;
    push({
      code: 'SCRIPT_DIALOGUE_VOLUME',
      level: 'warning',
      category: 'script',
      message: `全剧有效台词仅 ${totalDialogue} 字，信息密度偏低`,
      suggestion: '为关键场次补充冲突对白与旁白，避免观众只看到空镜。',
    });
  }
  for (const node of project.nodes) {
    if (node.characterIds.some((id) => !project.characters.some((c) => c.id === id))) {
      scriptScore -= 5;
      push({
        code: 'SCRIPT_CHAR_REF',
        level: 'error',
        category: 'script',
        nodeId: node.id,
        nodeTitle: node.title,
        message: '分镜引用了不存在的角色',
        suggestion: '在检查器中重新绑定有效角色，或到资产库恢复该角色。',
      });
    }
    for (const line of node.dialogue) {
      if (line.speakerId !== 'narrator' && !project.characters.some((c) => c.id === line.speakerId)) {
        scriptScore -= 4;
        push({
          code: 'SCRIPT_SPEAKER_REF',
          level: 'error',
          category: 'script',
          nodeId: node.id,
          nodeTitle: node.title,
          message: '台词说话人已被删除',
          suggestion: '把该句说话人改为旁白或重新绑定角色。',
        });
      }
    }
  }

  // ---------------- 拓扑与数值 ----------------
  let topologyScore = 100;
  topologyScore -= lint.errorCount * 12;
  topologyScore -= lint.warningCount * 3;
  topologyScore -= lint.balance.deadlocks.length * 15;
  if (lint.totalEndings > 0 && lint.reachableEndings < lint.totalEndings) {
    topologyScore -= (lint.totalEndings - lint.reachableEndings) * 20;
  }
  for (const issue of lint.issues.filter((i) => i.level === 'error')) {
    push({
      code: `LINT_${issue.code}`,
      level: 'error',
      category: 'topology',
      nodeId: issue.nodeId,
      nodeTitle: project.nodes.find((n) => n.id === issue.nodeId)?.title,
      message: issue.message,
      detail: issue.detail,
      suggestion: '打开数值精算 / 检查器定位修复，修复前不要冲印视频。',
    });
  }
  for (const deadlock of lint.balance.deadlocks) {
    push({
      code: 'DEADLOCK',
      level: 'error',
      category: 'topology',
      nodeId: deadlock.nodeId,
      nodeTitle: deadlock.nodeTitle,
      message: `选项「${deadlock.choiceLabel}」永远无法解锁`,
      detail: deadlock.range,
      suggestion: '降低条件阈值，或在更早的支线补充 effects 加分。',
    });
  }

  // ---------------- 画面 / 声音 / 交互（逐场） ----------------
  let visualRaw = 0;
  let voiceRaw = 0;
  let interactionRaw = 0;
  let visualCount = 0;
  let voiceCount = 0;
  let interactionCount = 0;
  const nodeScores: NodeQuality[] = [];

  for (const node of project.nodes) {
    const nodeIssues: QualityIssue[] = [];
    let nodeScore = 100;
    const addNodeIssue = (issue: Omit<QualityIssue, 'nodeId' | 'nodeTitle'>) => {
      const full = { ...issue, nodeId: node.id, nodeTitle: node.title };
      nodeIssues.push(full);
      push(full);
    };

    // 画面
    let visualDeduction = 0;
    if (!node.sceneId) {
      visualDeduction += 12;
      addNodeIssue({
        code: 'VISUAL_SCENE',
        level: 'warning',
        category: 'visual',
        message: '未绑定场景锚点',
        suggestion: '在检查器中选择场景，确保空间与光影跨镜一致。',
      });
    }
    if (node.type !== 'ending' && node.characterIds.length === 0) {
      visualDeduction += 8;
      addNodeIssue({
        code: 'VISUAL_CHARACTER',
        level: 'warning',
        category: 'visual',
        message: '没有出镜角色',
        suggestion: '若为纯空镜可忽略；否则勾选至少 1 位角色。',
      });
    }
    if (node.imagePrompt.trim().length < 20) {
      visualDeduction += 12;
      addNodeIssue({
        code: 'VISUAL_IMAGE_PROMPT',
        level: 'warning',
        category: 'visual',
        message: '首帧构图词过短',
        suggestion: '补充机位、人物站位、视线、手部动作与主光色温。',
      });
    }
    if (node.videoPrompt.trim().length < 24) {
      visualDeduction += 8;
      addNodeIssue({
        code: 'VISUAL_VIDEO_PROMPT',
        level: 'warning',
        category: 'visual',
        message: '视频调度词过短',
        suggestion: '按时间片写清动作节拍，避免单镜罚站。',
      });
    }
    if (SLOW_WORDS.test(`${node.imagePrompt}${node.videoPrompt}`)) {
      visualDeduction += 8;
      SLOW_WORDS.lastIndex = 0;
      addNodeIssue({
        code: 'VISUAL_SLOW_WORD',
        level: 'warning',
        category: 'visual',
        message: '提示词中存在慢动作毒词',
        suggestion: '使用「果断推近 / 干脆转身」等常速表述，提交时会自动清洗。',
      });
    }
    if (!node.keyframeUrl) {
      visualDeduction += 10;
      addNodeIssue({
        code: 'VISUAL_KEYFRAME',
        level: 'info',
        category: 'visual',
        message: '尚未生成首帧',
        suggestion: '执行 Step 3 或有声分镜，至少保证每场有起幅画面。',
      });
    }
    if (node.characterIds.length > 0) {
      for (const id of node.characterIds) {
        const c = project.characters.find((x) => x.id === id);
        if (!c) continue;
        if (c.visualAnchorPrompt.trim().length < 15) {
          visualDeduction += 6;
          addNodeIssue({
            code: 'VISUAL_ANCHOR',
            level: 'warning',
            category: 'visual',
            message: `角色「${c.name}」外貌锚点过短`,
            suggestion: '补全跨场恒定的五官、发型与常服描述。',
          });
        }
        if (TRANSIENT.test(c.visualAnchorPrompt)) {
          visualDeduction += 10;
          addNodeIssue({
            code: 'VISUAL_ANCHOR_PROP',
            level: 'error',
            category: 'visual',
            message: `角色「${c.name}」锚点混入了单场道具`,
            suggestion: '把雨伞、底片、酒杯等临时道具移到该场 imagePrompt / videoPrompt。',
          });
        }
      }
    }
    visualRaw += clamp(100 - visualDeduction);
    visualCount++;

    // 声音
    let voiceDeduction = 0;
    const lines = node.dialogue;
    if (lines.length > 0) {
      const ready = lines.filter((l) => l.ttsReady).length;
      const timed = lines.filter((l) => typeof l.startMs === 'number' && typeof l.endMs === 'number').length;
      if (ready < lines.length) {
        voiceDeduction += Math.min(20, (lines.length - ready) * 5);
        addNodeIssue({
          code: 'VOICE_TTS',
          level: 'info',
          category: 'voice',
          message: `${lines.length - ready} 句台词尚未配音`,
          suggestion: '执行 Step 3 或在对白面板逐句合成。',
        });
      }
      if (timed < lines.length) {
        voiceDeduction += 10;
        addNodeIssue({
          code: 'VOICE_TIMECODE',
          level: 'warning',
          category: 'voice',
          message: '存在没有声学时间码的台词',
          suggestion: '使用「一键声学重对齐字幕」生成毫秒级起止时间。',
        });
      }
    }
    if (node.type !== 'ending' && lines.length === 0) {
      voiceDeduction += 10;
      addNodeIssue({
        code: 'VOICE_EMPTY',
        level: 'warning',
        category: 'voice',
        message: '本场没有台词或旁白',
        suggestion: '至少写一句起幅对白，避免剧场只剩空镜。',
      });
    }
    voiceRaw += clamp(100 - voiceDeduction);
    voiceCount++;

    // 交互
    let interactionDeduction = 0;
    if (node.type === 'video_scene') {
      if (node.choices.length === 0) {
        interactionDeduction += 25;
        addNodeIssue({
          code: 'INTERACTION_CHOICE_EMPTY',
          level: 'error',
          category: 'interaction',
          message: '剧情场没有任何抉择选项',
          suggestion: '添加至少 1 个无条件兜底选项。',
        });
      } else if (!node.choices.some((c) => c.isDefaultOnTimeout)) {
        interactionDeduction += 10;
        addNodeIssue({
          code: 'INTERACTION_DEFAULT',
          level: 'warning',
          category: 'interaction',
          message: '没有超时默认项',
          suggestion: '勾选一个默认选项，防止挂机卡死。',
        });
      }
      if (node.timeoutSeconds <= 0) {
        interactionDeduction += 5;
        addNodeIssue({
          code: 'INTERACTION_TIMEOUT',
          level: 'info',
          category: 'interaction',
          message: '倒计时为 0（自由推理模式）',
          suggestion: '竖屏短剧建议设置 8~15 秒倒计时。',
        });
      }
    }
    if (node.type === 'investigation') {
      if (node.hotspots.length === 0) {
        interactionDeduction += 20;
        addNodeIssue({
          code: 'INTERACTION_HOTSPOT',
          level: 'error',
          category: 'interaction',
          message: '搜证场没有物证光点',
          suggestion: '在画面中放置光点并填写勘查档案。',
        });
      } else if (!node.hotspots.some((h) => h.requiredToProceed)) {
        interactionDeduction += 8;
        addNodeIssue({
          code: 'INTERACTION_REQUIRED',
          level: 'warning',
          category: 'interaction',
          message: '没有必查核心物证',
          suggestion: '至少标记 1 个必查物证，形成推理门禁。',
        });
      }
    }
    if (node.type === 'ai_dialogue') {
      if (node.outcomes.length === 0) {
        interactionDeduction += 20;
        addNodeIssue({
          code: 'INTERACTION_AI_OUTCOME',
          level: 'error',
          category: 'interaction',
          message: 'AI 交锋没有判定走向',
          suggestion: '配置至少 1 条 rubric 与目标节点。',
        });
      }
      if (!node.fallbackTargetNodeId) {
        interactionDeduction += 12;
        addNodeIssue({
          code: 'INTERACTION_AI_FALLBACK',
          level: 'error',
          category: 'interaction',
          message: 'AI 交锋没有轮尽保底',
          suggestion: '指定轮数耗尽后的兜底场次。',
        });
      }
    }
    if (node.type === 'ending' && !node.summary?.trim()) {
      interactionDeduction += 6;
      addNodeIssue({
        code: 'INTERACTION_ENDING_SUMMARY',
        level: 'info',
        category: 'interaction',
        message: '结局缺少复盘寄语',
        suggestion: '补充结局总结，提升完播与分享体验。',
      });
    }
    interactionRaw += clamp(100 - interactionDeduction);
    interactionCount++;

    nodeScore -= visualDeduction + voiceDeduction + interactionDeduction;
    const durationGap = dialogueTotalSeconds(node) - node.durationSec;
    if (durationGap > 1) {
      nodeScore -= 8;
      addNodeIssue({
        code: 'VISUAL_DURATION',
        level: 'warning',
        category: 'visual',
        message: `台词约需 ${dialogueTotalSeconds(node).toFixed(1)}s，镜头仅 ${node.durationSec}s`,
        suggestion: '点击「对齐」把镜头秒数拉到台词总长。',
      });
    }
    nodeScores.push({ nodeId: node.id, title: node.title, score: clamp(nodeScore), issues: nodeIssues });
  }

  // ---------------- 交付规格 ----------------
  let deliveryScore = 100;
  if (project.aspect !== '9:16') {
    deliveryScore -= 12;
    push({
      code: 'DELIVERY_ASPECT',
      level: 'warning',
      category: 'delivery',
      message: `当前画幅为 ${project.aspect}，不是 9:16 竖屏`,
      suggestion: '若目标是番茄 / 红果 / 抖音，导出前使用一键切换为 9:16。',
    });
  }
  const not1080 = project.nodes.filter((n) => n.quality !== '1080p').length;
  if (not1080 > 0) {
    deliveryScore -= Math.min(20, not1080 * 3);
    push({
      code: 'DELIVERY_RESOLUTION',
      level: 'warning',
      category: 'delivery',
      message: `${not1080} 个场次不是 1080P`,
      suggestion: '提审包要求 1080×1920，导出前一键对齐分辨率。',
    });
  }
  if (project.nodes.length < 5) {
    deliveryScore -= 15;
    push({
      code: 'DELIVERY_NODES',
      level: 'warning',
      category: 'delivery',
      message: '节点数少于 5，体量偏小',
      suggestion: '至少扩展至 5 场以上，或补充支线。',
    });
  }
  if (lint.totalEndings === 0) {
    deliveryScore -= 30;
    push({
      code: 'DELIVERY_ENDING',
      level: 'error',
      category: 'delivery',
      message: '全剧没有结局节点',
      suggestion: '把收束场次设为结局结算场。',
    });
  }
  if (lint.totalEndings > 0 && lint.reachableEndings < lint.totalEndings) {
    deliveryScore -= (lint.totalEndings - lint.reachableEndings) * 15;
    push({
      code: 'DELIVERY_UNREACHABLE_ENDING',
      level: 'error',
      category: 'delivery',
      message: `${lint.totalEndings - lint.reachableEndings} 个结局不可达`,
      suggestion: '先修复拓扑与数值死锁，再导出提审包。',
    });
  }

  const categories: CategoryScore[] = [
    { key: 'script', label: CATEGORY_LABEL.script, score: clamp(scriptScore), issueCount: issues.filter((i) => i.category === 'script').length },
    { key: 'topology', label: CATEGORY_LABEL.topology, score: clamp(topologyScore), issueCount: issues.filter((i) => i.category === 'topology').length },
    { key: 'visual', label: CATEGORY_LABEL.visual, score: clamp(visualCount ? visualRaw / visualCount : 0), issueCount: issues.filter((i) => i.category === 'visual').length },
    { key: 'voice', label: CATEGORY_LABEL.voice, score: clamp(voiceCount ? voiceRaw / voiceCount : 0), issueCount: issues.filter((i) => i.category === 'voice').length },
    { key: 'interaction', label: CATEGORY_LABEL.interaction, score: clamp(interactionCount ? interactionRaw / interactionCount : 0), issueCount: issues.filter((i) => i.category === 'interaction').length },
    { key: 'delivery', label: CATEGORY_LABEL.delivery, score: clamp(deliveryScore), issueCount: issues.filter((i) => i.category === 'delivery').length },
  ];

  const weights: Record<QualityCategory, number> = { script: 0.1, topology: 0.25, visual: 0.2, voice: 0.15, interaction: 0.2, delivery: 0.1 };
  const score = clamp(categories.reduce((sum, c) => sum + c.score * weights[c.key], 0));
  const grade = score >= 90 ? 'A' : score >= 78 ? 'B' : score >= 62 ? 'C' : 'D';
  const errors = issues.filter((i) => i.level === 'error').length;
  const warnings = issues.filter((i) => i.level === 'warning').length;
  const infos = issues.filter((i) => i.level === 'info').length;

  return { score, grade, categories, nodeScores, issues, stats: { errors, warnings, infos } };
}

export function nodeQuality(node: StoryNode, report: QualityReport): NodeQuality | undefined {
  return report.nodeScores.find((n) => n.nodeId === node.id);
}

export { CATEGORY_LABEL };
