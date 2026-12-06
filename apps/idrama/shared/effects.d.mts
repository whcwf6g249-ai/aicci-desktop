import type { RuntimeVariables, VariableDef, VariableEffect, VariableType } from '../src/types';

export function initialVariables(defs: VariableDef[]): RuntimeVariables;
export function cloneVariables(vars: RuntimeVariables): RuntimeVariables;
export function applyOneEffect(effect: VariableEffect, vars: RuntimeVariables, defs: VariableDef[]):
  { variables: RuntimeVariables; changed: boolean; before: unknown; after: unknown };
export function applyEffects(effects: VariableEffect[], vars: RuntimeVariables, defs: VariableDef[]):
  { variables: RuntimeVariables; changes: Array<{ variable: string; before: unknown; after: unknown; label?: string }> };
export function validateEffects(effects: VariableEffect[]): string | undefined;
export function formatEffect(effect: VariableEffect, defs: VariableDef[]): string;
export function coerceVariableValue(type: VariableType, value: number | boolean | string): number | boolean | string;
