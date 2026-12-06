const OPERATORS = [
    '===',
    '!==',
    '>=',
    '<=',
    '==',
    '!=',
    '&&',
    '||',
    '+',
    '-',
    '*',
    '/',
    '!',
    '>',
    '<'
];
export class ExpressionError extends Error {
    pos;
    constructor(message, pos = 0){
        super(message);
        this.name = 'ExpressionError';
        this.pos = pos;
    }
}
export function tokenize(input) {
    const tokens = [];
    let i = 0;
    while(i < input.length){
        const ch = input[i];
        if (/\s/.test(ch)) {
            i++;
            continue;
        }
        if (ch === '(') {
            tokens.push({
                type: 'lparen',
                value: ch,
                pos: i++
            });
            continue;
        }
        if (ch === ')') {
            tokens.push({
                type: 'rparen',
                value: ch,
                pos: i++
            });
            continue;
        }
        if (ch === "'" || ch === '"') {
            const quote = ch;
            let str = '';
            let j = i + 1;
            let closed = false;
            while(j < input.length){
                const c = input[j];
                if (c === '\\' && j + 1 < input.length) {
                    str += input[j + 1];
                    j += 2;
                    continue;
                }
                if (c === quote) {
                    closed = true;
                    j++;
                    break;
                }
                str += c;
                j++;
            }
            if (!closed) throw new ExpressionError('字符串引号未闭合', i);
            tokens.push({
                type: 'str',
                value: str,
                pos: i
            });
            i = j;
            continue;
        }
        if (/[0-9]/.test(ch) || ch === '.' && /[0-9]/.test(input[i + 1] || '')) {
            let j = i;
            let seenDot = false;
            while(j < input.length && /[0-9.]/.test(input[j])){
                if (input[j] === '.') {
                    if (seenDot) break;
                    seenDot = true;
                }
                j++;
            }
            const raw = input.slice(i, j);
            if (!/^\d*\.?\d+$/.test(raw)) throw new ExpressionError(`非法数字 ${raw}`, i);
            tokens.push({
                type: 'num',
                value: raw,
                pos: i
            });
            i = j;
            continue;
        }
        if (/[A-Za-z_$]/.test(ch)) {
            let j = i;
            while(j < input.length && /[A-Za-z0-9_$.]/.test(input[j]))j++;
            tokens.push({
                type: 'ident',
                value: input.slice(i, j),
                pos: i
            });
            i = j;
            continue;
        }
        const op = OPERATORS.find((o)=>input.startsWith(o, i));
        if (op) {
            tokens.push({
                type: 'op',
                value: op,
                pos: i
            });
            i += op.length;
            continue;
        }
        throw new ExpressionError(`无法识别的字符 "${ch}"`, i);
    }
    return tokens;
}
class Parser {
    tokens;
    index = 0;
    constructor(tokens){
        this.tokens = tokens;
    }
    parse() {
        if (this.tokens.length === 0) throw new ExpressionError('表达式为空');
        const node = this.parseOr();
        if (this.index < this.tokens.length) {
            const tok = this.tokens[this.index];
            throw new ExpressionError(`多余的符号 "${tok.value}"`, tok.pos);
        }
        return node;
    }
    peek() {
        return this.tokens[this.index];
    }
    matchOp(...ops) {
        const tok = this.peek();
        if (tok && tok.type === 'op' && ops.includes(tok.value)) {
            this.index++;
            return tok;
        }
        return undefined;
    }
    parseOr() {
        let left = this.parseAnd();
        let tok = this.matchOp('||');
        while(tok){
            const right = this.parseAnd();
            left = {
                kind: 'binary',
                op: '||',
                left,
                right
            };
            tok = this.matchOp('||');
        }
        return left;
    }
    parseAnd() {
        let left = this.parseComparison();
        let tok = this.matchOp('&&');
        while(tok){
            const right = this.parseComparison();
            left = {
                kind: 'binary',
                op: '&&',
                left,
                right
            };
            tok = this.matchOp('&&');
        }
        return left;
    }
    parseComparison() {
        let left = this.parseAdditive();
        let tok = this.matchOp('>=', '<=', '===', '!==', '==', '!=', '>', '<');
        while(tok){
            const right = this.parseAdditive();
            left = {
                kind: 'binary',
                op: tok.value,
                left,
                right
            };
            tok = this.matchOp('>=', '<=', '===', '!==', '==', '!=', '>', '<');
        }
        return left;
    }
    parseAdditive() {
        let left = this.parseMultiplicative();
        let tok = this.matchOp('+', '-');
        while(tok){
            const right = this.parseMultiplicative();
            left = {
                kind: 'binary',
                op: tok.value,
                left,
                right
            };
            tok = this.matchOp('+', '-');
        }
        return left;
    }
    parseMultiplicative() {
        let left = this.parseUnary();
        let tok = this.matchOp('*', '/');
        while(tok){
            const right = this.parseUnary();
            left = {
                kind: 'binary',
                op: tok.value,
                left,
                right
            };
            tok = this.matchOp('*', '/');
        }
        return left;
    }
    parseUnary() {
        const tok = this.matchOp('!', '-', '+');
        if (tok) {
            const arg = this.parseUnary();
            return {
                kind: 'unary',
                op: tok.value,
                arg
            };
        }
        return this.parsePrimary();
    }
    parsePrimary() {
        const tok = this.peek();
        if (!tok) throw new ExpressionError('表达式结尾缺少操作数');
        if (tok.type === 'num') {
            this.index++;
            return {
                kind: 'literal',
                value: Number(tok.value)
            };
        }
        if (tok.type === 'str') {
            this.index++;
            return {
                kind: 'literal',
                value: tok.value
            };
        }
        if (tok.type === 'ident') {
            this.index++;
            if (tok.value === 'true') return {
                kind: 'literal',
                value: true
            };
            if (tok.value === 'false') return {
                kind: 'literal',
                value: false
            };
            if (tok.value === 'null' || tok.value === 'undefined') return {
                kind: 'literal',
                value: ''
            };
            if (!/^[A-Za-z_$][A-Za-z0-9_$.]*$/.test(tok.value)) {
                throw new ExpressionError(`非法变量名 ${tok.value}`, tok.pos);
            }
            return {
                kind: 'variable',
                name: tok.value
            };
        }
        if (tok.type === 'lparen') {
            this.index++;
            const inner = this.parseOr();
            const close = this.peek();
            if (!close || close.type !== 'rparen') throw new ExpressionError('缺少右括号', tok.pos);
            this.index++;
            return inner;
        }
        throw new ExpressionError(`意外的符号 "${tok.value}"`, tok.pos);
    }
}
function normalizeName(name) {
    return name.startsWith('vars.') ? name.slice(5) : name;
}
function resolveVariable(name, vars) {
    const key = normalizeName(name);
    if (Object.prototype.hasOwnProperty.call(vars, key)) {
        const v = vars[key];
        if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return v;
        return '';
    }
    return 0;
}
function evalAst(node, vars) {
    switch(node.kind){
        case 'literal':
            return node.value;
        case 'variable':
            return resolveVariable(node.name, vars);
        case 'unary':
            {
                const v = evalAst(node.arg, vars);
                if (node.op === '!') return !truthy(v);
                if (node.op === '-') return -toNumber(v);
                return toNumber(v);
            }
        case 'binary':
            {
                if (node.op === '&&') {
                    return truthy(evalAst(node.left, vars)) ? truthy(evalAst(node.right, vars)) : false;
                }
                if (node.op === '||') {
                    return truthy(evalAst(node.left, vars)) ? true : truthy(evalAst(node.right, vars));
                }
                const l = evalAst(node.left, vars);
                const r = evalAst(node.right, vars);
                switch(node.op){
                    case '==':
                    case '===':
                        return strictEqual(l, r);
                    case '!=':
                    case '!==':
                        return !strictEqual(l, r);
                    case '>':
                        return compare(l, r) > 0;
                    case '<':
                        return compare(l, r) < 0;
                    case '>=':
                        return compare(l, r) >= 0;
                    case '<=':
                        return compare(l, r) <= 0;
                    case '+':
                        if (typeof l === 'string' || typeof r === 'string') return `${toStringValue(l)}${toStringValue(r)}`;
                        return toNumber(l) + toNumber(r);
                    case '-':
                        return toNumber(l) - toNumber(r);
                    case '*':
                        return toNumber(l) * toNumber(r);
                    case '/':
                        {
                            const d = toNumber(r);
                            return d === 0 ? 0 : toNumber(l) / d;
                        }
                    default:
                        throw new ExpressionError(`未知运算符 ${node.op}`);
                }
            }
    }
}
export function truthy(v) {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0 && !Number.isNaN(v);
    return v.length > 0 && v !== 'false';
}
function toNumber(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    if (typeof v === 'boolean') return v ? 1 : 0;
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}
function toStringValue(v) {
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    return String(v);
}
function strictEqual(a, b) {
    if (typeof a === typeof b) return a === b;
    if (typeof a === 'number' || typeof b === 'number') {
        if (typeof a === 'boolean' || typeof b === 'boolean') return toNumber(a) === toNumber(b);
    }
    return String(a) === String(b);
}
function compare(a, b) {
    if (typeof a === 'number' || typeof b === 'number') return toNumber(a) - toNumber(b);
    if (typeof a === 'boolean' || typeof b === 'boolean') return toNumber(a) - toNumber(b);
    return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}
export function evaluateExpression(expression, vars) {
    const src = (expression ?? '').trim();
    if (!src) return {
        ok: true,
        value: true
    };
    try {
        const ast = new Parser(tokenize(src)).parse();
        return {
            ok: true,
            value: evalAst(ast, vars)
        };
    } catch (err) {
        return {
            ok: false,
            value: false,
            error: err instanceof Error ? err.message : String(err)
        };
    }
}
export function evaluateCondition(expression, vars) {
    if (!expression || !expression.trim()) return true;
    const result = evaluateExpression(expression, vars);
    return result.ok ? truthy(result.value) : false;
}
export function validateExpression(expression) {
    if (!expression || !expression.trim()) return {
        ok: true
    };
    try {
        new Parser(tokenize(expression)).parse();
        return {
            ok: true
        };
    } catch (err) {
        return {
            ok: false,
            error: err instanceof Error ? err.message : String(err)
        };
    }
}
export function extractVariables(expression) {
    if (!expression) return [];
    try {
        const tokens = tokenize(expression);
        const seen = new Set();
        for (const tok of tokens){
            if (tok.type !== 'ident') continue;
            if (tok.value === 'true' || tok.value === 'false') continue;
            seen.add(normalizeName(tok.value));
        }
        return [
            ...seen
        ];
    } catch  {
        return [];
    }
}
export function normalizeCondition(expression) {
    return (expression || '').trim();
}
export function conditionVariables(expression) {
    return extractVariables(expression);
}
