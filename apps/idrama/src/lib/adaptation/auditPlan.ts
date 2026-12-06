import type { AdaptationPlan } from '../../types/adaptation';

export type PlanIssueLevel = 'error' | 'warning' | 'info';

export interface PlanIssue {
  code: string;
  level: PlanIssueLevel;
  message: string;
  suggestion: string;
  beatId?: string;
  decisionId?: string;
}

const PLACEHOLDERS = [
  '推进当前目标',
  '局势出现新的变化',
  '关键信息尚未揭示',
  '压力继续升级',
  '外部压力持续升级',
];

function push(issues: PlanIssue[], issue: PlanIssue): void {
  issues.push(issue);
}

function axisSignature(option: { effects: Array<{ variable: string; expression: string }> }): string {
  return option.effects
    .map((e) => `${e.variable}${e.expression}`)
    .sort()
    .join('|');
}

export function auditPlan(plan: AdaptationPlan): PlanIssue[] {
  const issues: PlanIssue[] = [];

  if (!plan.beats.length) {
    push(issues, {
      code: 'PLAN_NO_BEATS',
      level: 'error',
      message: '没有可拍的 Beat，原文信息不足',
      suggestion: '补充原文，或在故事圣经中手动建立场景与节拍。',
    });
  } else if (plan.beats.length < 3) {
    push(issues, {
      code: 'PLAN_FEW_BEATS',
      level: 'error',
      message: `只有 ${plan.beats.length} 个 Beat，无法形成有效互动结构`,
      suggestion: '至少扩展到 3 个 Beat，并保证有 1 个抉择点。',
    });
  }
  if (plan.beats.length > 20) {
    push(issues, {
      code: 'PLAN_TOO_MANY_BEATS',
      level: 'warning',
      message: `共 ${plan.beats.length} 个 Beat，单次生成体量偏大`,
      suggestion: '拆分章节分批改编，或删除重复节拍。',
    });
  }

  if (!plan.characters.length) {
    push(issues, {
      code: 'PLAN_NO_CHARACTERS',
      level: 'error',
      message: '故事圣经中没有角色',
      suggestion: '至少保留 1 个主角，并确认其外貌锚点。',
    });
  }

  const expectedDecisions = plan.beats.length >= 4 ? 2 : plan.beats.length >= 2 ? 1 : 0;
  if (plan.decisions.length < expectedDecisions) {
    push(issues, {
      code: 'PLAN_FEW_DECISIONS',
      level: 'error',
      message: `只有 ${plan.decisions.length} 个抉择点，低于当前体量所需`,
      suggestion: '增加幕转折处的抉择，或减少 Beat 让结构更紧凑。',
    });
  }

  for (const decision of plan.decisions) {
    if (!plan.beats.some((b) => b.id === decision.afterBeatId)) {
      push(issues, {
        code: 'DECISION_BEAT_MISSING',
        level: 'error',
        message: `抉择「${decision.question}」挂载的 Beat 不存在`,
        suggestion: '重新生成规划，或删除该抉择。',
        decisionId: decision.id,
      });
    }
    if (!plan.beats.some((b) => b.id === decision.mergeBeatId)) {
      push(issues, {
        code: 'DECISION_MERGE_MISSING',
        level: 'error',
        message: `抉择「${decision.question}」的合流 Beat 不存在`,
        suggestion: '重新生成规划，确保支线能回到主干。',
        decisionId: decision.id,
      });
    }
    if (decision.options.length < 2) {
      push(issues, {
        code: 'DECISION_FEW_OPTIONS',
        level: 'error',
        message: `抉择「${decision.question}」少于 2 个选项`,
        suggestion: '至少提供 2 个真实可选方案。',
        decisionId: decision.id,
      });
    }
    const signatures = new Set<string>();
    for (const option of decision.options) {
      const axes = new Set(option.effects.map((e) => e.variable));
      if (axes.size < 2) {
        push(issues, {
          code: 'OPTION_ONE_AXIS',
          level: 'error',
          message: `选项「${option.label}」只改变 1 个变量轴`,
          suggestion: '让选项同时改变信息/关系/资源中的至少两项。',
          decisionId: decision.id,
        });
      }
      const signature = axisSignature(option);
      if (signatures.has(signature)) {
        push(issues, {
          code: 'OPTION_DUPLICATE',
          level: 'error',
          message: `抉择「${decision.question}」存在效果完全相同的选项`,
          suggestion: '给不同选项不同的代价与收益，避免假选择。',
          decisionId: decision.id,
        });
      }
      signatures.add(signature);
      if (option.branch && !option.branch.summary.trim()) {
        push(issues, {
          code: 'BRANCH_EMPTY',
          level: 'warning',
          message: `选项「${option.label}」的支线缺少内容`,
          suggestion: '为支线补一句关系变化或新信息。',
          decisionId: decision.id,
        });
      }
    }
  }

  const hasFallback = plan.endings.some((e) => !e.condition);
  if (!plan.endings.length) {
    push(issues, {
      code: 'PLAN_NO_ENDINGS',
      level: 'error',
      message: '没有结局节点',
      suggestion: '至少保留 1 个无条件兜底结局。',
    });
  } else if (!hasFallback) {
    push(issues, {
      code: 'PLAN_NO_FALLBACK_ENDING',
      level: 'error',
      message: '所有结局都带条件，没有兜底结局',
      suggestion: '把使用频率最高的结局设为无条件兜底。',
    });
  }

  const declared = new Set((plan.variables || []).map((v) => v.key));
  if (declared.size === 0) {
    push(issues, {
      code: 'PLAN_NO_VARIABLES',
      level: 'error',
      message: '没有声明互动变量，结局条件无法生效',
      suggestion: '在规划中恢复 clue / trust / risk 变量。',
    });
  }
  for (const ending of plan.endings) {
    if (!ending.condition) continue;
    const referenced = ending.condition.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
    for (const key of referenced) {
      if (!declared.has(key) && !['true', 'false'].includes(key)) {
        push(issues, {
          code: 'ENDING_UNKNOWN_VARIABLE',
          level: 'error',
          message: `结局「${ending.title}」引用了未声明变量 ${key}`,
          suggestion: '在变量表中声明该变量，或改写结局条件。',
        });
      }
    }
  }

  for (const beat of plan.beats) {
    const fields = [beat.title, beat.summary, beat.goal, beat.obstacle, beat.action, beat.turn, beat.reveal];
    if (fields.some((text) => PLACEHOLDERS.some((p) => text.includes(p)))) {
      push(issues, {
        code: 'BEAT_PLACEHOLDER',
        level: 'error',
        message: `Beat「${beat.title}」仍含模板占位句`,
        suggestion: '用原文中的具体目标、障碍与揭示替换占位句。',
        beatId: beat.id,
      });
    }
    if (!beat.sourceRef?.trim()) {
      push(issues, {
        code: 'BEAT_NO_SOURCE',
        level: 'error',
        message: `Beat「${beat.title}」无法追溯到原文`,
        suggestion: '重新解析原文，或手动补 sourceRef。',
        beatId: beat.id,
      });
    }
    if (!beat.title.trim() || !beat.summary.trim()) {
      push(issues, {
        code: 'BEAT_EMPTY_TITLE',
        level: 'warning',
        message: '存在标题或摘要为空的 Beat',
        suggestion: '补全 Beat 标题与摘要，方便分镜与审片。',
        beatId: beat.id,
      });
    }
    if (beat.confidence < 0.45) {
      push(issues, {
        code: 'BEAT_LOW_CONFIDENCE',
        level: 'warning',
        message: `Beat「${beat.title}」原文依据不足（置信度 ${beat.confidence.toFixed(2)}）`,
        suggestion: '人工补全目标/障碍/揭示，或回到原文确认。',
        beatId: beat.id,
      });
    }
    if (beat.mode === 'investigation' && !(beat.propNames?.length || beat.evidence?.length)) {
      push(issues, {
        code: 'INVESTIGATION_EMPTY',
        level: 'error',
        message: `搜证 Beat「${beat.title}」没有可查物证或线索`,
        suggestion: '补充道具/事实，或把该拍改回普通剧情。',
        beatId: beat.id,
      });
    }
  }

  const optionProduct = plan.decisions.reduce((total, decision) => total * Math.max(1, decision.options.length), 1);
  const investigationCount = plan.beats.filter((beat) => beat.mode === 'investigation').length;
  const estimatedPaths = optionProduct * Math.pow(2, investigationCount);
  if (estimatedPaths > 24) {
    push(issues, {
      code: 'PLAN_PATH_BUDGET',
      level: 'error',
      message: `预估路径约 ${estimatedPaths} 条，超过 24 条预算`,
      suggestion: '减少抉择点、搜证节点或选项数量，避免玩家路径爆炸。',
    });
  }

  const emptyDramatic = plan.beats.filter(
    (beat) => ![beat.goal, beat.obstacle, beat.action, beat.turn, beat.reveal].some((text) => text.trim()),
  );
  if (plan.beats.length && emptyDramatic.length === plan.beats.length) {
    push(issues, {
      code: 'BEAT_NO_DRAMATIC_CONTENT',
      level: 'error',
      message: '所有 Beat 都缺少可拍的目标/障碍/动作/转折/揭示',
      suggestion: '原文可能只有对白或信息不足；在故事圣经中补写可拍动作与冲突后再生成。',
      beatId: plan.beats[0]?.id,
    });
  } else if (emptyDramatic.length > plan.beats.length / 2) {
    push(issues, {
      code: 'BEAT_THIN_CONTENT',
      level: 'warning',
      message: `${emptyDramatic.length} 个 Beat 缺少戏剧字段，画面上容易变成罚站`,
      suggestion: '为这些 Beat 补目标、障碍或可拍动作。',
    });
  }

  return issues;
}

export function planBlockingIssues(plan: AdaptationPlan): PlanIssue[] {
  return auditPlan(plan).filter((issue) => issue.level === 'error');
}
