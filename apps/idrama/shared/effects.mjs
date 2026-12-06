import { evaluateExpression, truthy } from './expression.mjs';
export function initialVariables(defs) {
    const vars = {};
    for (const def of defs)vars[def.key] = coerceInitial(def);
    return vars;
}
function coerceInitial(def) {
    if (def.type === 'number') {
        const n = typeof def.initial === 'number' ? def.initial : Number(def.initial);
        return Number.isFinite(n) ? n : 0;
    }
    if (def.type === 'boolean') {
        if (typeof def.initial === 'boolean') return def.initial;
        return String(def.initial) === 'true';
    }
    return def.initial == null ? '' : String(def.initial);
}
export function cloneVariables(vars) {
    return {
        ...vars
    };
}
function targetType(defs, key) {
    return defs.find((d)=>d.key === key)?.type;
}
const DELTA_RE = /^[+-]\s*\d+(?:\.\d+)?$/;
const NUMBER_RE = /^-?\d+(?:\.\d+)?$/;
export function applyOneEffect(effect, vars, defs) {
    const next = cloneVariables(vars);
    const raw = (effect.expression ?? '').trim();
    const key = effect.variable;
    if (!key) return {
        variables: next,
        changed: false,
        before: undefined,
        after: undefined
    };
    const type = targetType(defs, key) || inferType(raw);
    const before = next[key];
    if (type === 'boolean') {
        if (raw === 'true') next[key] = true;
        else if (raw === 'false') next[key] = false;
        else {
            const result = evaluateExpression(raw, next);
            next[key] = result.ok ? truthy(result.value) : Boolean(before);
        }
    } else if (type === 'string') {
        if (raw.startsWith("'") && raw.endsWith("'")) {
            next[key] = raw.slice(1, -1);
        } else if (raw.startsWith('"') && raw.endsWith('"')) {
            next[key] = raw.slice(1, -1);
        } else {
            const result = evaluateExpression(raw, next);
            next[key] = result.ok ? String(result.value) : String(before ?? '');
        }
    } else {
        const current = typeof before === 'number' ? before : Number(before) || 0;
        if (DELTA_RE.test(raw)) {
            next[key] = roundNumber(current + Number(raw.replace(/\s+/g, '')));
        } else {
            const result = evaluateExpression(raw, next);
            next[key] = result.ok ? roundNumber(Number(result.value) || 0) : current;
        }
    }
    return {
        variables: next,
        changed: before !== next[key],
        before,
        after: next[key]
    };
}
function inferType(raw) {
    if (raw === 'true' || raw === 'false') return 'boolean';
    if (raw.startsWith("'") && raw.endsWith("'") || raw.startsWith('"') && raw.endsWith('"')) return 'string';
    if (DELTA_RE.test(raw) || NUMBER_RE.test(raw)) return 'number';
    return 'number';
}
function roundNumber(n) {
    return Math.round(n * 1000) / 1000;
}
export function applyEffects(effects, vars, defs) {
    let current = cloneVariables(vars);
    const changes = [];
    for (const effect of effects || []){
        const res = applyOneEffect(effect, current, defs);
        current = res.variables;
        if (res.changed) {
            changes.push({
                variable: effect.variable,
                before: res.before,
                after: res.after,
                label: defs.find((d)=>d.key === effect.variable)?.label
            });
        }
    }
    return {
        variables: current,
        changes
    };
}
export function validateEffects(effects) {
    for (const e of effects || []){
        if (!e.variable) return '变量变更缺少目标变量';
        const raw = (e.expression ?? '').trim();
        if (!raw) return `变量 ${e.variable} 的变更表达式为空`;
        if (DELTA_RE.test(raw) || NUMBER_RE.test(raw) || raw === 'true' || raw === 'false') continue;
        if (raw.startsWith("'") && raw.endsWith("'") || raw.startsWith('"') && raw.endsWith('"')) continue;
        const res = evaluateExpression(raw, {});
        if (!res.ok) return `变量 ${e.variable} 的变更表达式语法错误：${res.error}`;
    }
    return undefined;
}
export function formatEffect(effect, defs) {
    const label = defs.find((d)=>d.key === effect.variable)?.label || effect.variable;
    const raw = (effect.expression ?? '').trim();
    if (DELTA_RE.test(raw)) return `${label} ${raw.startsWith('+') ? '+' : '-'}${raw.replace(/[+\-\s]/g, '')}`;
    return `${label} ← ${raw}`;
}
export function coerceVariableValue(type, value) {
    if (type === 'number') {
        const n = typeof value === 'number' ? value : Number(value);
        return Number.isFinite(n) ? n : 0;
    }
    if (type === 'boolean') {
        if (typeof value === 'boolean') return value;
        return String(value) === 'true';
    }
    return value == null ? '' : String(value);
}
