import React, { useEffect, useMemo, useState } from 'react';
import type { VariableDef, VariableEffect } from '../../types';
import { validateExpression } from '../../lib/expression';
import { formatEffect, validateEffects } from '../../lib/effects';
import { Button, Icon } from '../ui/ui';

export function ConditionBuilder({
  value,
  variables,
  onChange,
  compact,
}: {
  value?: string;
  variables: VariableDef[];
  onChange: (v: string) => void;
  compact?: boolean;
}) {
  const [mode, setMode] = useState<'block' | 'source'>('block');
  const [varKey, setVarKey] = useState(variables[0]?.key || '');
  const [operator, setOperator] = useState('>=');
  const [threshold, setThreshold] = useState('0');
  const currentVar = variables.find((v) => v.key === varKey) || variables[0];

  useEffect(() => {
    if (!currentVar) return;
    if (currentVar.type === 'boolean') setOperator('==');
    else if (currentVar.type === 'string') setOperator('==');
    else setOperator('>=');
    setThreshold(currentVar.type === 'number' ? '0' : currentVar.type === 'boolean' ? 'true' : '');
  }, [varKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const validation = useMemo(() => validateExpression(value), [value]);

  const clause = () => {
    if (!currentVar) return '';
    if (currentVar.type === 'boolean') return `vars.${currentVar.key} == ${threshold === 'true'}`;
    if (currentVar.type === 'string') return `vars.${currentVar.key} ${operator} '${threshold}'`;
    return `vars.${currentVar.key} ${operator} ${threshold || 0}`;
  };

  const append = (joiner?: '&&' | '||') => {
    const text = value?.trim() || '';
    if (!text) {
      onChange(clause());
      return;
    }
    onChange(`${text} ${joiner || '&&'} ${clause()}`);
  };

  return (
    <div className={`condition-builder${compact ? ' is-compact' : ''}`}>
      <div className="condition-head">
        <span className="section-label">解锁前置条件</span>
        <span className="row" style={{ gap: 6 }}>
          <span className={`tiny-state${value?.trim() ? ' is-on' : ''}`}>{value?.trim() ? '· 已启用' : '· 默认开放'}</span>
          <button type="button" className={`mode-link${mode === 'source' ? ' is-active' : ''}`} onClick={() => setMode(mode === 'block' ? 'source' : 'block')}>
            {mode === 'block' ? '源码' : '积木'}
          </button>
        </span>
      </div>
      {mode === 'block' ? (
        variables.length ? (
          <>
            <div className="condition-row">
              <select className="select select-sm" value={varKey} onChange={(e) => setVarKey(e.target.value)}>
                {variables.map((v) => (
                  <option key={v.key} value={v.key}>
                    {v.label} ({v.type})
                  </option>
                ))}
              </select>
              <select className="select select-sm" value={operator} onChange={(e) => setOperator(e.target.value)}>
                {currentVar?.type === 'boolean' ? (
                  <>
                    <option value="==">为</option>
                    <option value="!=">不为</option>
                  </>
                ) : currentVar?.type === 'string' ? (
                  <>
                    <option value="==">等于</option>
                    <option value="!=">不等于</option>
                  </>
                ) : (
                  <>
                    <option value=">=">≥</option>
                    <option value="<=">≤</option>
                    <option value="==">==</option>
                    <option value="!=">!=</option>
                    <option value=">">＞</option>
                    <option value="<">＜</option>
                  </>
                )}
              </select>
              {currentVar?.type === 'boolean' ? (
                <select className="select select-sm" value={threshold} onChange={(e) => setThreshold(e.target.value)}>
                  <option value="true">true</option>
                  <option value="false">false</option>
                </select>
              ) : (
                <input
                  className="input input-sm"
                  value={threshold}
                  onChange={(e) => setThreshold(e.target.value)}
                  placeholder={currentVar?.type === 'string' ? '文本值' : '阈值'}
                />
              )}
              <Button size="sm" variant="outline" onClick={() => append()}>
                {value?.trim() ? '追加' : '设定'}
              </Button>
            </div>
            <div className="condition-joins">
              <Button size="sm" variant="ghost" onClick={() => append('&&')} disabled={!value?.trim()}>
                + 且
              </Button>
              <Button size="sm" variant="ghost" onClick={() => append('||')} disabled={!value?.trim()}>
                + 或
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onChange('')} disabled={!value?.trim()}>
                清除
              </Button>
            </div>
          </>
        ) : (
          <div className="muted small">尚未声明状态变量，请先在左侧资产库 → 变量中添加。</div>
        )
      ) : (
        <textarea
          className="textarea condition-source"
          rows={2}
          value={value || ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder="例如：vars.trust >= 20 && vars.has_key == true"
        />
      )}
      {value?.trim() && (
        <div className="condition-preview">
          <code>{value}</code>
          {!validation.ok && <span className="expr-error">{validation.error}</span>}
        </div>
      )}
    </div>
  );
}

export function EffectsEditor({
  effects,
  variables,
  onChange,
}: {
  effects: VariableEffect[];
  variables: VariableDef[];
  onChange: (effects: VariableEffect[]) => void;
}) {
  const [varKey, setVarKey] = useState(variables[0]?.key || '');
  const [expression, setExpression] = useState('+1');
  const error = validateEffects(effects);

  useEffect(() => {
    if (!variables.some((v) => v.key === varKey)) setVarKey(variables[0]?.key || '');
  }, [variables, varKey]);

  const add = () => {
    if (!varKey || !expression.trim()) return;
    onChange([...effects, { variable: varKey, expression: expression.trim() }]);
    const def = variables.find((v) => v.key === varKey);
    setExpression(def?.type === 'boolean' ? 'true' : def?.type === 'string' ? "'rebel'" : '+1');
  };

  return (
    <div className="effects-editor">
      <div className="section-label">触发后状态变更</div>
      {effects.length > 0 && (
        <div className="effect-chips">
          {effects.map((e, idx) => (
            <span key={`${e.variable}-${idx}`} className="effect-chip">
              {formatEffect(e, variables)}
              <button type="button" onClick={() => onChange(effects.filter((_, i) => i !== idx))} aria-label="移除">
                <Icon name="close" size={10} />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="effect-add-row">
        <select className="select select-sm" value={varKey} onChange={(e) => setVarKey(e.target.value)}>
          {variables.map((v) => (
            <option key={v.key} value={v.key}>
              {v.label}
            </option>
          ))}
        </select>
        <input
          className="input input-sm"
          value={expression}
          onChange={(e) => setExpression(e.target.value)}
          placeholder="+1 / -5 / true / 'rebel' / vars.x + 2"
        />
        <Button size="sm" variant="outline" onClick={add} disabled={!variables.length}>
          + 变更
        </Button>
      </div>
      {error && <div className="expr-error">{error}</div>}
      <div className="muted tiny">支持 +1 / -5 / true / false / 'rebel' / vars.trust + 10 / clue * 2</div>
    </div>
  );
}
