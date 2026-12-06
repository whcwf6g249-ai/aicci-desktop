import type {
  BalanceReport,
  EndingStat,
  EndingTag,
  LintIssue,
  LintReport,
  RuntimeVariables,
  SimNodeRange,
  StoryNode,
  StoryProject,
  VariableEffect,
} from '../types';
import { applyEffects, initialVariables } from './effects';
import { evaluateCondition, extractVariables, validateExpression } from './expression';
import { getOutgoing } from './graph';
import { validateEffects } from './effects';

const MAX_STATES = 24000;
const MAX_DEPTH = 80;

interface SimArrival {
  nodeId: string;
  variables: RuntimeVariables;
  path: string[];
  steps: number;
}

interface ConditionTrack {
  nodeId: string;
  label: string;
  condition: string;
  everTrue: boolean;
  everArrived: boolean;
  samples: RuntimeVariables[];
}

function stableKey(vars: RuntimeVariables): string {
  return Object.keys(vars)
    .sort()
    .map((k) => `${k}=${String(vars[k])}`)
    .join('|');
}

export function simulateStoryBalance(project: StoryProject): BalanceReport {
  const byId = new Map(project.nodes.map((n) => [n.id, n]));
  const variables = initialVariables(project.variables);
  const endingNodes = project.nodes.filter((n) => n.type === 'ending');
  const endingPaths: Record<string, { paths: number; shortest: number; sample: string[] }> = {};
  const nodeRanges = new Map<string, SimNodeRange>();
  const reached = new Set<string>();
  const conditionTracks = new Map<string, ConditionTrack>();
  const allSteps: number[] = [];

  const entry = byId.get(project.entryNodeId);
  if (!entry) {
    return {
      totalPaths: 0,
      minSteps: 0,
      maxSteps: 0,
      reachableEndings: 0,
      totalEndings: endingNodes.length,
      deadlocks: [],
      endingStats: [],
      nodeRanges: [],
    };
  }

  const stack: SimArrival[] = [{ nodeId: entry.id, variables, path: [entry.id], steps: 0 }];
  const seen = new Set<string>();
  let iterations = 0;

  while (stack.length && iterations < MAX_STATES) {
    const state = stack.pop()!;
    iterations++;
    const node = byId.get(state.nodeId);
    if (!node) continue;
    if (state.steps > MAX_DEPTH) continue;
    reached.add(node.id);

    // 记录入口变量区间
    let range = nodeRanges.get(node.id);
    if (!range) {
      range = { nodeId: node.id, visits: 0, reachable: true, numeric: {}, booleans: {}, strings: {} };
      nodeRanges.set(node.id, range);
    }
    range.visits++;
    mergeRange(range, state.variables, project);

    if (node.type === 'ending') {
      const prev = endingPaths[node.id] || { paths: 0, shortest: Number.POSITIVE_INFINITY, sample: [] };
      prev.paths += 1;
      prev.shortest = Math.min(prev.shortest, state.steps);
      if (!prev.sample.length) prev.sample = state.path.map((id) => byId.get(id)?.title || id);
      endingPaths[node.id] = prev;
      allSteps.push(state.steps);
      continue;
    }

    const outgoing = getOutgoing(node);
    if (node.type === 'video_scene') {
      for (const choice of node.choices) {
        const key = `${node.id}:${choice.id}`;
        let track = conditionTracks.get(key);
        if (!track) {
          track = {
            nodeId: node.id,
            label: choice.label,
            condition: choice.condition || '',
            everTrue: false,
            everArrived: false,
            samples: [],
          };
          conditionTracks.set(key, track);
        }
        track.everArrived = true;
        if (track.samples.length < 120) track.samples.push(state.variables);
        const ok = evaluateCondition(choice.condition, state.variables);
        if (ok) track.everTrue = true;
        if (!ok) continue;
        pushNext(project, stack, seen, state, choice.targetNodeId, choice.effects, byId);
      }
    } else if (node.type === 'investigation') {
      const requiredEffects: VariableEffect[] = [];
      const allEffects: VariableEffect[] = [];
      for (const hs of node.hotspots || []) {
        allEffects.push(...(hs.effects || []));
        if (hs.requiredToProceed) requiredEffects.push(...(hs.effects || []));
      }
      const variants: VariableEffect[][] = [requiredEffects];
      if (allEffects.length !== requiredEffects.length) variants.push(allEffects);
      for (const variant of variants) {
        const applied = applyEffects(variant, state.variables, project.variables);
        if (node.nextNodeIdAfterInvestigation) {
          pushNext(project, stack, seen, { ...state, variables: applied.variables }, node.nextNodeIdAfterInvestigation, [], byId);
        }
        for (const choice of node.investigationChoices || []) {
          const key = `${node.id}:${choice.id}`;
          let track = conditionTracks.get(key);
          if (!track) {
            track = {
              nodeId: node.id,
              label: choice.label,
              condition: choice.condition || '',
              everTrue: false,
              everArrived: false,
              samples: [],
            };
            conditionTracks.set(key, track);
          }
          track.everArrived = true;
          if (track.samples.length < 120) track.samples.push(applied.variables);
          const ok = evaluateCondition(choice.condition, applied.variables);
          if (ok) track.everTrue = true;
          if (!ok) continue;
          pushNext(project, stack, seen, { ...state, variables: applied.variables }, choice.targetNodeId, choice.effects, byId);
        }
      }
    } else if (node.type === 'ai_dialogue') {
      for (const outcome of node.outcomes || []) {
        pushNext(project, stack, seen, state, outcome.targetNodeId, outcome.effects, byId);
      }
      if (node.fallbackTargetNodeId) {
        pushNext(project, stack, seen, state, node.fallbackTargetNodeId, [], byId);
      }
    }
    void outgoing;
  }

  const totalPaths = Object.values(endingPaths).reduce((sum, e) => sum + e.paths, 0);
  const endingStats: EndingStat[] = endingNodes.map((node) => {
    const stat = endingPaths[node.id];
    return {
      nodeId: node.id,
      title: node.title,
      tag: (node.endingTag || 'normal') as EndingTag,
      paths: stat?.paths || 0,
      percent: totalPaths > 0 && stat ? Math.round((stat.paths / totalPaths) * 1000) / 10 : 0,
      shortest: stat && Number.isFinite(stat.shortest) ? stat.shortest : 0,
      samplePath: stat?.sample || [],
    };
  });
  endingStats.sort((a, b) => b.percent - a.percent);

  const deadlocks: BalanceReport['deadlocks'] = [];
  for (const track of conditionTracks.values()) {
    if (!track.condition.trim() || !track.everArrived || track.everTrue) continue;
    const keys = extractVariables(track.condition);
    const rangeParts = keys.map((key) => {
      const def = project.variables.find((v) => v.key === key);
      const nums = track.samples.map((s) => s[key]).filter((v) => typeof v === 'number') as number[];
      if (nums.length) {
        const min = Math.min(...nums);
        const max = Math.max(...nums);
        return `${def?.label || key} 到达区间 [${min}, ${max}]`;
      }
      const values = [...new Set(track.samples.map((s) => String(s[key])))];
      return `${def?.label || key} 实际取值 {${values.join(', ') || '未声明'}}`;
    });
    deadlocks.push({
      nodeId: track.nodeId,
      nodeTitle: byId.get(track.nodeId)?.title || track.nodeId,
      choiceLabel: track.label,
      condition: track.condition,
      range: rangeParts.join('；') || '无可达路径',
    });
  }

  return {
    totalPaths,
    minSteps: allSteps.length ? Math.min(...allSteps) : 0,
    maxSteps: allSteps.length ? Math.max(...allSteps) : 0,
    reachableEndings: endingStats.filter((e) => e.paths > 0).length,
    totalEndings: endingNodes.length,
    deadlocks,
    endingStats,
    nodeRanges: [...nodeRanges.values()],
  };
}

function pushNext(
  project: StoryProject,
  stack: SimArrival[],
  seen: Set<string>,
  state: SimArrival,
  targetNodeId: string | undefined,
  effects: VariableEffect[],
  byId: Map<string, StoryNode>,
): void {
  if (!targetNodeId || !byId.has(targetNodeId)) return;
  if (state.path.includes(targetNodeId)) return;
  const { variables } = applyEffects(effects, state.variables, project.variables);
  const next: SimArrival = {
    nodeId: targetNodeId,
    variables,
    path: [...state.path, targetNodeId],
    steps: state.steps + 1,
  };
  const key = `${targetNodeId}#${state.steps}#${stableKey(variables)}`;
  if (seen.has(key)) return;
  seen.add(key);
  stack.push(next);
}

function mergeRange(range: SimNodeRange, vars: RuntimeVariables, project: StoryProject): void {
  for (const def of project.variables) {
    const value = vars[def.key];
    if (def.type === 'number') {
      const n = typeof value === 'number' ? value : Number(value) || 0;
      const cur = range.numeric[def.key];
      if (!cur) range.numeric[def.key] = { min: n, max: n };
      else {
        cur.min = Math.min(cur.min, n);
        cur.max = Math.max(cur.max, n);
      }
    } else if (def.type === 'boolean') {
      const b = Boolean(value);
      const list = range.booleans[def.key] || [];
      if (!list.includes(b)) list.push(b);
      range.booleans[def.key] = list;
    } else {
      const s = String(value ?? '');
      const list = range.strings[def.key] || [];
      if (!list.includes(s)) list.push(s);
      range.strings[def.key] = list;
    }
  }
}

/* ------------------------------------------------------------------ */
/* 静态拓扑体检                                                        */
/* ------------------------------------------------------------------ */

export function lintStoryProject(project: StoryProject): LintReport {
  const issues: LintIssue[] = [];
  const byId = new Map(project.nodes.map((n) => [n.id, n]));
  const declared = new Set(project.variables.map((v) => v.key));
  const balance = simulateStoryBalance(project);
  const reachable = new Set(balance.nodeRanges.filter((r) => r.reachable).map((r) => r.nodeId));

  if (!project.entryNodeId || !byId.has(project.entryNodeId)) {
    issues.push({
      code: 'MISSING_ENTRY',
      level: 'error',
      message: '全剧未设置起点，或原起点节点已被删除',
      detail: '请选中开篇第一场，在右侧检查器点击星标设为全剧起点。',
    });
  }

  for (const node of project.nodes) {
    const outgoing = getOutgoing(node);
    if (node.type !== 'ending' && outgoing.length === 0) {
      issues.push({
        code: 'DEAD_END_NODE',
        level: 'error',
        nodeId: node.id,
        message: `「${node.title}」没有任何后续跳转分支（死胡同）`,
        detail: '若该场确为剧终，请将类型改为结局结算场；否则请补充下游连线。',
      });
    }
    for (const edge of outgoing) {
      if (!edge.targetNodeId || !byId.has(edge.targetNodeId)) {
        issues.push({
          code: 'BROKEN_TARGET',
          level: 'error',
          nodeId: node.id,
          message: `「${node.title}」的分支「${edge.label}」指向了已删除的节点`,
          detail: `目标节点 ID：${edge.targetNodeId || '空'}`,
        });
      }
      if (edge.condition && !validateExpression(edge.condition).ok) {
        issues.push({
          code: 'INVALID_EXPRESSION',
          level: 'error',
          nodeId: node.id,
          message: `「${node.title}」的解锁条件语法错误：${validateExpression(edge.condition).error}`,
          detail: edge.condition,
        });
      }
      for (const v of extractVariables(edge.condition)) {
        if (!declared.has(v)) {
          issues.push({
            code: 'UNKNOWN_VARIABLE',
            level: 'warning',
            nodeId: node.id,
            message: `「${node.title}」的条件引用了未声明变量 ${v}`,
            detail: '请在左侧资产库 → 变量 中补齐定义，或修正拼写。',
          });
        }
      }
      const effectErr = validateEffects(edge.effects || []);
      if (effectErr) {
        issues.push({
          code: 'INVALID_EXPRESSION',
          level: 'error',
          nodeId: node.id,
          message: `「${node.title}」的状态变更存在语法错误`,
          detail: effectErr,
        });
      }
      for (const effect of edge.effects || []) {
        if (effect.variable && !declared.has(effect.variable)) {
          issues.push({
            code: 'UNKNOWN_VARIABLE',
            level: 'warning',
            nodeId: node.id,
            message: `「${node.title}」修改了未声明变量 ${effect.variable}`,
            detail: '请先在资产库 → 变量中声明该变量。',
          });
        }
      }
    }
    if (node.type === 'video_scene') {
      const defaultChoice = node.choices.find((choice) => choice.isDefaultOnTimeout);
      const alternativeChoices = node.choices.filter((choice) => choice !== defaultChoice);
      const completeEndingRoute = Boolean(
        defaultChoice && alternativeChoices.length
        && node.choices.every((choice) => byId.get(choice.targetNodeId)?.type === 'ending')
        && defaultChoice.condition === `!(${alternativeChoices.map((choice) => choice.condition).join(' || ')})`,
      );
      if (!completeEndingRoute && node.choices.length > 0 && node.choices.every((choice) => choice.condition?.trim())) {
        issues.push({
          code: 'NO_UNCONDITIONAL_FALLBACK',
          level: 'warning',
          nodeId: node.id,
          message: `「${node.title}」全部选项都设置了前置条件，缺少无条件兜底`,
          detail: '请至少保留一条默认开放选项，避免低数值路径全员锁死。',
        });
      }
      if (node.timeoutSeconds < 0 || node.timeoutSeconds > 60) {
        issues.push({
          code: 'INVALID_EXPRESSION',
          level: 'warning',
          nodeId: node.id,
          message: `「${node.title}」的倒计时秒数超出 0~60 范围`,
          detail: `当前值：${node.timeoutSeconds}`,
        });
      }
    }
    for (const hs of node.hotspots || []) {
      for (const effect of hs.effects || []) {
        if (effect.variable && !declared.has(effect.variable)) {
          issues.push({
            code: 'UNKNOWN_VARIABLE',
            level: 'warning',
            nodeId: node.id,
            message: `「${node.title}」的物证「${hs.label}」修改了未声明变量 ${effect.variable}`,
          });
        }
      }
      const effectErr = validateEffects(hs.effects || []);
      if (effectErr) {
        issues.push({
          code: 'INVALID_EXPRESSION',
          level: 'error',
          nodeId: node.id,
          message: `「${node.title}」的物证「${hs.label}」状态变更语法错误`,
          detail: effectErr,
        });
      }
    }
    for (const outcome of node.outcomes || []) {
      const effectErr = validateEffects(outcome.effects || []);
      if (effectErr) {
        issues.push({
          code: 'INVALID_EXPRESSION',
          level: 'error',
          nodeId: node.id,
          message: `「${node.title}」的裁判走向「${outcome.label}」状态变更语法错误`,
          detail: effectErr,
        });
      }
      for (const effect of outcome.effects || []) {
        if (effect.variable && !declared.has(effect.variable)) {
          issues.push({
            code: 'UNKNOWN_VARIABLE',
            level: 'warning',
            nodeId: node.id,
            message: `「${node.title}」的裁判走向「${outcome.label}」修改了未声明变量 ${effect.variable}`,
          });
        }
      }
    }
    if (node.sceneId && !project.scenes.some((s) => s.id === node.sceneId)) {
      issues.push({
        code: 'MISSING_ASSET_REF',
        level: 'warning',
        nodeId: node.id,
        message: `「${node.title}」绑定了已被删除的场景锚点`,
        detail: '请在检查器中重新指定有效的场景。',
      });
    }
    for (const cid of node.characterIds) {
      if (!project.characters.some((c) => c.id === cid)) {
        issues.push({
          code: 'MISSING_ASSET_REF',
          level: 'warning',
          nodeId: node.id,
          message: `「${node.title}」绑定了已被删除的角色`,
          detail: '请在检查器中重新指定出镜角色。',
        });
      }
    }
    if (!reachable.has(node.id) && project.entryNodeId) {
      issues.push({
        code: 'UNREACHABLE_NODE',
        level: 'warning',
        nodeId: node.id,
        message: `「${node.title}」从起点出发不可达（游离孤岛）`,
        detail: node.type === 'ending' ? '该结局达成率将为 0%，请从上游补线。' : '请连入主线或删除草稿节点。',
      });
    }
  }

  for (const deadlock of balance.deadlocks) {
    issues.push({
      code: 'UNSATISFIABLE_CONDITION',
      level: 'error',
      nodeId: deadlock.nodeId,
      message: `「${deadlock.nodeTitle}」的选项「${deadlock.choiceLabel}」永远无法解锁`,
      detail: `条件 ${deadlock.condition} 无法满足 —— ${deadlock.range}`,
    });
  }

  // 去重
  const seen = new Set<string>();
  const unique = issues.filter((issue) => {
    const key = `${issue.code}|${issue.nodeId || ''}|${issue.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const errorCount = unique.filter((i) => i.level === 'error').length;
  const warningCount = unique.filter((i) => i.level === 'warning').length;

  return {
    issues: unique,
    errorCount,
    warningCount,
    reachableEndings: balance.reachableEndings,
    totalEndings: balance.totalEndings,
    balance,
  };
}

export function nodeIssues(report: LintReport, nodeId: string): LintIssue[] {
  return report.issues.filter((i) => i.nodeId === nodeId);
}
