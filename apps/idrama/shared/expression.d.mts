export type ExprValue = number | boolean | string;
interface Token {
  type: 'num' | 'str' | 'ident' | 'op' | 'lparen' | 'rparen';
  value: string;
  pos: number;
}
export class ExpressionError extends Error {
  pos: number;
  constructor(message: string, pos?: number);
}
export interface EvalResult {
  ok: boolean;
  value: ExprValue;
  error?: string;
}
export function tokenize(input: string): Token[];
export function truthy(value: ExprValue): boolean;
export function evaluateExpression(expression: string, vars: Record<string, ExprValue>): EvalResult;
export function evaluateCondition(expression: string | undefined, vars: Record<string, ExprValue>): boolean;
export function validateExpression(expression: string | undefined): { ok: boolean; error?: string };
export function extractVariables(expression: string | undefined): string[];
export function normalizeCondition(expression: string | undefined): string;
export function conditionVariables(expression: string | undefined): string[];
