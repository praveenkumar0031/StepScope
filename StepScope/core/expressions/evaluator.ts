export interface EvaluationContext {
  github?: Record<string, any>;
  env?: Record<string, string>;
  job?: Record<string, any>;
  steps?: Record<string, any>;
  runner?: Record<string, any>;
  secrets?: Record<string, string>;
  strategy?: Record<string, any>;
  matrix?: Record<string, any>;
  needs?: Record<string, any>;
  inputs?: Record<string, any>;

  // Functions
  success?: () => boolean;
  failure?: () => boolean;
  always?: () => boolean;
  cancelled?: () => boolean;
}

const MAX_EXPRESSION_LENGTH = 16384;
const MAX_TOKENS = 2048;
const MAX_DEPTH = 64;

const ALLOWED_CONTEXTS = new Set([
  "github",
  "env",
  "job",
  "steps",
  "runner",
  "secrets",
  "strategy",
  "matrix",
  "needs",
  "inputs",
]);

const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

type TokenType =
  | "number"
  | "string"
  | "boolean"
  | "null"
  | "ident"
  | "op"
  | "punct"
  | "eof";

interface Token {
  type: TokenType;
  value: string | number | boolean | null;
  pos: number;
}

function tokenize(input: string): Token[] {
  if (input.length > MAX_EXPRESSION_LENGTH) {
    throw new Error(`Expression exceeds maximum length of ${MAX_EXPRESSION_LENGTH} characters`);
  }

  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    if (tokens.length >= MAX_TOKENS) {
      throw new Error(`Expression exceeds maximum token limit of ${MAX_TOKENS}`);
    }

    const ch = input[i];

    // Whitespace
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Single-quoted string literal (GitHub Actions escapes ' as '')
    if (ch === "'") {
      const start = i;
      i++;
      let str = "";
      let closed = false;
      while (i < input.length) {
        if (input[i] === "'") {
          if (input[i + 1] === "'") {
            str += "'";
            i += 2;
          } else {
            i++;
            closed = true;
            break;
          }
        } else {
          str += input[i];
          i++;
        }
      }
      if (!closed) {
        throw new Error(`Unterminated string literal at position ${start}`);
      }
      tokens.push({ type: "string", value: str, pos: start });
      continue;
    }

    // Number literal (hex, decimal, float, scientific)
    if (/[0-9]/.test(ch) || (ch === "." && i + 1 < input.length && /[0-9]/.test(input[i + 1]))) {
      const start = i;
      if (ch === "0" && (input[i + 1] === "x" || input[i + 1] === "X")) {
        i += 2;
        const hexStart = i;
        while (i < input.length && /[0-9a-fA-F]/.test(input[i])) i++;
        if (i === hexStart) {
          throw new Error(`Invalid hexadecimal literal at position ${start}`);
        }
        tokens.push({ type: "number", value: parseInt(input.slice(start, i), 16), pos: start });
        continue;
      }

      while (i < input.length && /[0-9]/.test(input[i])) i++;
      if (input[i] === "." && /[0-9]/.test(input[i + 1] ?? "")) {
        i++;
        while (i < input.length && /[0-9]/.test(input[i])) i++;
      }
      if (input[i] === "e" || input[i] === "E") {
        const expPos = i;
        i++;
        if (input[i] === "+" || input[i] === "-") i++;
        const digitsStart = i;
        while (i < input.length && /[0-9]/.test(input[i])) i++;
        if (i === digitsStart) {
          throw new Error(`Invalid exponent in number literal at position ${expPos}`);
        }
      }
      const num = Number(input.slice(start, i));
      if (!Number.isFinite(num)) {
        throw new Error(`Invalid number literal at position ${start}`);
      }
      tokens.push({ type: "number", value: num, pos: start });
      continue;
    }

    // Multi-character operators (longest match first)
    const three = input.slice(i, i + 3);
    if (three === "===" || three === "!==") {
      tokens.push({ type: "op", value: three, pos: i });
      i += 3;
      continue;
    }

    const two = input.slice(i, i + 2);
    if (two === "||" || two === "&&" || two === "==" || two === "!=" || two === "<=" || two === ">=") {
      tokens.push({ type: "op", value: two, pos: i });
      i += 2;
      continue;
    }

    // Single-character operators
    if (ch === "!" || ch === "<" || ch === ">" || ch === "-" || ch === "+") {
      tokens.push({ type: "op", value: ch, pos: i });
      i++;
      continue;
    }

    // Punctuators
    if (ch === "(" || ch === ")" || ch === "[" || ch === "]" || ch === "." || ch === ",") {
      tokens.push({ type: "punct", value: ch, pos: i });
      i++;
      continue;
    }

    // Identifiers & keywords (allow hyphens inside property names as in GitHub Actions)
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      i++;
      while (i < input.length && /[a-zA-Z0-9_-]/.test(input[i])) i++;
      const word = input.slice(start, i);
      if (word === "true") {
        tokens.push({ type: "boolean", value: true, pos: start });
      } else if (word === "false") {
        tokens.push({ type: "boolean", value: false, pos: start });
      } else if (word === "null") {
        tokens.push({ type: "null", value: null, pos: start });
      } else {
        tokens.push({ type: "ident", value: word, pos: start });
      }
      continue;
    }

    throw new Error(`Unexpected character '${ch}' at position ${i}`);
  }

  tokens.push({ type: "eof", value: null, pos: input.length });
  return tokens;
}

function safeGet(obj: unknown, key: unknown): any {
  if (obj === null || obj === undefined || typeof obj !== "object") {
    return null;
  }

  const keyStr = String(key);
  if (BLOCKED_KEYS.has(keyStr) || BLOCKED_KEYS.has(keyStr.toLowerCase())) {
    return null;
  }

  const record = obj as Record<string, any>;
  let val: any = undefined;

  if (Object.prototype.hasOwnProperty.call(record, keyStr)) {
    val = record[keyStr];
  } else if (!Array.isArray(obj)) {
    // GitHub Actions context keys are matched case-insensitively
    const lowerKey = keyStr.toLowerCase();
    for (const ownKey of Object.keys(record)) {
      if (BLOCKED_KEYS.has(ownKey) || BLOCKED_KEYS.has(ownKey.toLowerCase())) {
        continue;
      }
      if (ownKey.toLowerCase() === lowerKey) {
        val = record[ownKey];
        break;
      }
    }
  }

  if (val === undefined || typeof val === "function") {
    return null;
  }
  return val;
}

function getContextValue(context: EvaluationContext, name: string): any {
  const lowerName = name.toLowerCase();
  if (!ALLOWED_CONTEXTS.has(lowerName) || BLOCKED_KEYS.has(lowerName)) {
    return null;
  }
  const record = context as Record<string, any>;
  if (Object.prototype.hasOwnProperty.call(record, name)) {
    const val = record[name];
    return val !== undefined && typeof val !== "function" ? val : null;
  }
  if (Object.prototype.hasOwnProperty.call(record, lowerName)) {
    const val = record[lowerName];
    return val !== undefined && typeof val !== "function" ? val : null;
  }
  return null;
}

function toStringValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  return "";
}

function toNumberValue(value: unknown): number {
  if (value === null || value === undefined || value === false) return 0;
  if (value === true) return 1;
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    if (value.trim() === "") return 0;
    return Number(value);
  }
  return NaN;
}

function ghEquals(left: unknown, right: unknown): boolean {
  const l = left === undefined ? null : left;
  const r = right === undefined ? null : right;

  if (l === null && r === null) return true;
  if (typeof l === "string" && typeof r === "string") {
    return l.toLowerCase() === r.toLowerCase();
  }
  if (typeof l === "number" && typeof r === "number") {
    return l === r;
  }
  if (typeof l === "boolean" && typeof r === "boolean") {
    return l === r;
  }
  if (typeof l === "object" && l !== null && typeof r === "object" && r !== null) {
    return l === r;
  }
  return toNumberValue(l) === toNumberValue(r);
}

function ghCompare(left: unknown, right: unknown, op: string): boolean {
  if (typeof left === "string" && typeof right === "string") {
    const ln = toNumberValue(left);
    const rn = toNumberValue(right);
    if (Number.isNaN(ln) || Number.isNaN(rn)) {
      const a = left.toLowerCase();
      const b = right.toLowerCase();
      switch (op) {
        case "<": return a < b;
        case "<=": return a <= b;
        case ">": return a > b;
        case ">=": return a >= b;
      }
    }
  }
  const a = toNumberValue(left);
  const b = toNumberValue(right);
  switch (op) {
    case "<": return a < b;
    case "<=": return a <= b;
    case ">": return a > b;
    case ">=": return a >= b;
    default: return false;
  }
}

function stripDangerousJsonKeys(_key: string, value: any): any {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const clean: Record<string, any> = Object.create(null);
    for (const k of Object.keys(value)) {
      if (!BLOCKED_KEYS.has(k) && !BLOCKED_KEYS.has(k.toLowerCase())) {
        clean[k] = value[k];
      }
    }
    return clean;
  }
  return value;
}

function callBuiltinFunction(name: string, args: any[], context: EvaluationContext): any {
  switch (name.toLowerCase()) {
    case "success":
      return typeof context.success === "function" ? Boolean(context.success()) : true;
    case "failure":
      return typeof context.failure === "function" ? Boolean(context.failure()) : false;
    case "always":
      return typeof context.always === "function" ? Boolean(context.always()) : true;
    case "cancelled":
      return typeof context.cancelled === "function" ? Boolean(context.cancelled()) : false;
    case "contains": {
      if (args.length !== 2) throw new Error("contains() expects 2 arguments");
      const [search, item] = args;
      if (Array.isArray(search)) {
        return search.some((el) => ghEquals(el, item));
      }
      return toStringValue(search).toLowerCase().includes(toStringValue(item).toLowerCase());
    }
    case "startswith": {
      if (args.length !== 2) throw new Error("startsWith() expects 2 arguments");
      return toStringValue(args[0]).toLowerCase().startsWith(toStringValue(args[1]).toLowerCase());
    }
    case "endswith": {
      if (args.length !== 2) throw new Error("endsWith() expects 2 arguments");
      return toStringValue(args[0]).toLowerCase().endsWith(toStringValue(args[1]).toLowerCase());
    }
    case "format": {
      if (args.length < 1) throw new Error("format() expects at least 1 argument");
      const template = toStringValue(args[0]);
      const formatArgs = args.slice(1);
      return template.replace(/\{\{|\}\}|\{(\d+)\}/g, (match, indexStr) => {
        if (match === "{{") return "{";
        if (match === "}}") return "}";
        const idx = Number(indexStr);
        if (idx >= formatArgs.length) {
          throw new Error(`format() placeholder {${idx}} has no matching argument`);
        }
        return toStringValue(formatArgs[idx]);
      });
    }
    case "join": {
      if (args.length < 1 || args.length > 2) throw new Error("join() expects 1 or 2 arguments");
      const value = args[0];
      const sep = args.length === 2 ? toStringValue(args[1]) : ",";
      if (Array.isArray(value)) {
        return value.map((item) => toStringValue(item)).join(sep);
      }
      return toStringValue(value);
    }
    case "tojson": {
      if (args.length !== 1) throw new Error("toJSON() expects 1 argument");
      return JSON.stringify(args[0], null, 2);
    }
    case "fromjson": {
      if (args.length !== 1) throw new Error("fromJSON() expects 1 argument");
      return JSON.parse(toStringValue(args[0]), stripDangerousJsonKeys);
    }
    default:
      throw new Error(`Unknown or disallowed function '${name}'`);
  }
}

class Parser {
  private tokens: Token[];
  private pos = 0;
  private depth = 0;
  private context: EvaluationContext;

  constructor(tokens: Token[], context: EvaluationContext) {
    this.tokens = tokens;
    this.context = context;
  }

  private peek(): Token {
    return this.tokens[this.pos];
  }

  private advance(): Token {
    const tok = this.tokens[this.pos];
    if (tok.type !== "eof") {
      this.pos++;
    }
    return tok;
  }

  private enterDepth(): void {
    this.depth++;
    if (this.depth > MAX_DEPTH) {
      throw new Error(`Expression exceeds maximum nesting depth of ${MAX_DEPTH}`);
    }
  }

  private exitDepth(): void {
    this.depth--;
  }

  public parse(): any {
    const value = this.parseOr(true);
    const trailing = this.peek();
    if (trailing.type !== "eof") {
      throw new Error(`Unexpected token '${trailing.value}' at position ${trailing.pos}`);
    }
    return value;
  }

  private parseOr(evalEnabled: boolean): any {
    let left = this.parseAnd(evalEnabled);
    while (this.peek().type === "op" && this.peek().value === "||") {
      this.advance();
      const shouldEvalRight = evalEnabled && !Boolean(left);
      const right = this.parseAnd(shouldEvalRight);
      if (evalEnabled) {
        left = Boolean(left) ? left : right;
      }
    }
    return left;
  }

  private parseAnd(evalEnabled: boolean): any {
    let left = this.parseEquality(evalEnabled);
    while (this.peek().type === "op" && this.peek().value === "&&") {
      this.advance();
      const shouldEvalRight = evalEnabled && Boolean(left);
      const right = this.parseEquality(shouldEvalRight);
      if (evalEnabled) {
        left = Boolean(left) ? right : left;
      }
    }
    return left;
  }

  private parseEquality(evalEnabled: boolean): any {
    let left = this.parseRelational(evalEnabled);
    while (
      this.peek().type === "op" &&
      (this.peek().value === "==" ||
        this.peek().value === "!=" ||
        this.peek().value === "===" ||
        this.peek().value === "!==")
    ) {
      const op = this.advance().value as string;
      const right = this.parseRelational(evalEnabled);
      if (evalEnabled) {
        if (op === "==") left = ghEquals(left, right);
        else if (op === "!=") left = !ghEquals(left, right);
        else if (op === "===") left = left === right;
        else left = left !== right;
      }
    }
    return left;
  }

  private parseRelational(evalEnabled: boolean): any {
    let left = this.parseUnary(evalEnabled);
    while (
      this.peek().type === "op" &&
      (this.peek().value === "<" ||
        this.peek().value === "<=" ||
        this.peek().value === ">" ||
        this.peek().value === ">=")
    ) {
      const op = this.advance().value as string;
      const right = this.parseUnary(evalEnabled);
      if (evalEnabled) {
        left = ghCompare(left, right, op);
      }
    }
    return left;
  }

  private parseUnary(evalEnabled: boolean): any {
    this.enterDepth();
    try {
      const tok = this.peek();
      if (tok.type === "op" && (tok.value === "!" || tok.value === "-" || tok.value === "+")) {
        this.advance();
        const operand = this.parseUnary(evalEnabled);
        if (!evalEnabled) return null;
        if (tok.value === "!") return !Boolean(operand);
        if (tok.value === "-") return -toNumberValue(operand);
        return toNumberValue(operand);
      }
      return this.parsePostfix(evalEnabled);
    } finally {
      this.exitDepth();
    }
  }

  private parsePostfix(evalEnabled: boolean): any {
    let current = this.parsePrimary(evalEnabled);

    while (true) {
      const tok = this.peek();
      if (tok.type === "punct" && tok.value === ".") {
        this.advance();
        const prop = this.peek();
        if (
          prop.type !== "ident" &&
          prop.type !== "boolean" &&
          prop.type !== "null"
        ) {
          throw new Error(`Expected property name after '.' at position ${prop.pos}`);
        }
        this.advance();
        const propName =
          prop.type === "ident" ? (prop.value as string) : String(prop.value);
        if (evalEnabled) {
          current = safeGet(current, propName);
        }
      } else if (tok.type === "punct" && tok.value === "[") {
        this.advance();
        const indexVal = this.parseOr(evalEnabled);
        const close = this.peek();
        if (close.type !== "punct" || close.value !== "]") {
          throw new Error(`Expected ']' at position ${close.pos}`);
        }
        this.advance();
        if (evalEnabled) {
          current = safeGet(current, indexVal);
        }
      } else {
        break;
      }
    }

    return current;
  }

  private parsePrimary(evalEnabled: boolean): any {
    this.enterDepth();
    try {
      const tok = this.peek();

      if (
        tok.type === "string" ||
        tok.type === "number" ||
        tok.type === "boolean" ||
        tok.type === "null"
      ) {
        this.advance();
        return tok.value;
      }

      if (tok.type === "punct" && tok.value === "(") {
        this.advance();
        const val = this.parseOr(evalEnabled);
        const close = this.peek();
        if (close.type !== "punct" || close.value !== ")") {
          throw new Error(`Expected ')' at position ${close.pos}`);
        }
        this.advance();
        return val;
      }

      if (tok.type === "ident") {
        this.advance();
        const name = tok.value as string;

        // Top-level function call (allowlist only)
        if (this.peek().type === "punct" && this.peek().value === "(") {
          this.advance();
          const args: any[] = [];
          if (!(this.peek().type === "punct" && this.peek().value === ")")) {
            while (true) {
              args.push(this.parseOr(evalEnabled));
              if (this.peek().type === "punct" && this.peek().value === ",") {
                this.advance();
                continue;
              }
              break;
            }
          }
          const close = this.peek();
          if (close.type !== "punct" || close.value !== ")") {
            throw new Error(`Expected ')' after function arguments at position ${close.pos}`);
          }
          this.advance();
          if (!evalEnabled) return null;
          return callBuiltinFunction(name, args, this.context);
        }

        if (!evalEnabled) return null;
        return getContextValue(this.context, name);
      }

      throw new Error(`Unexpected token '${tok.value}' at position ${tok.pos}`);
    } finally {
      this.exitDepth();
    }
  }
}

/**
 * Scans a string for `${{ ... }}` spans while skipping `}}` inside
 * single-quoted string literals (with `''` escapes).
 */
function findExpressionSpans(input: string): Array<{ start: number; end: number; inner: string }> {
  const spans: Array<{ start: number; end: number; inner: string }> = [];
  let i = 0;

  while (i < input.length) {
    const start = input.indexOf("${{", i);
    if (start === -1) break;

    let j = start + 3;
    let inString = false;
    let end = -1;

    while (j < input.length) {
      if (inString) {
        if (input[j] === "'") {
          if (input[j + 1] === "'") {
            j += 2;
            continue;
          }
          inString = false;
        }
        j++;
      } else {
        if (input[j] === "'") {
          inString = true;
          j++;
          continue;
        }
        if (input[j] === "}" && input[j + 1] === "}") {
          end = j + 2;
          break;
        }
        j++;
      }
    }

    if (end === -1) break;
    spans.push({ start, end, inner: input.slice(start + 3, end - 2) });
    i = end;
  }

  return spans;
}

export function evaluateExpression(expr: string | boolean | number, context: EvaluationContext): any {
  if (typeof expr === "boolean" || typeof expr === "number") return expr;

  const strExpr = String(expr);
  const spans = findExpressionSpans(strExpr);

  if (spans.length === 0) {
    return strExpr;
  }

  if (spans.length === 1 && strExpr.slice(0, spans[0].start).trim() === "" && strExpr.slice(spans[0].end).trim() === "") {
    return evaluateStrict(spans[0].inner, context);
  }

  let out = "";
  let cursor = 0;
  for (const span of spans) {
    out += strExpr.slice(cursor, span.start);
    const res = evaluateStrict(span.inner, context);
    out += res !== null && res !== undefined ? String(res) : "";
    cursor = span.end;
  }
  out += strExpr.slice(cursor);
  return out;
}

export function evaluateCondition(expr: string | boolean | undefined, context: EvaluationContext): boolean {
  if (expr === undefined) return true; // default true if no if condition
  if (typeof expr === "boolean") return expr;

  let cleanExpr = String(expr).trim();
  const spans = findExpressionSpans(cleanExpr);
  if (spans.length === 1 && spans[0].start === 0 && spans[0].end === cleanExpr.length) {
    cleanExpr = spans[0].inner;
  }

  const result = evaluateStrict(cleanExpr, context);
  return Boolean(result);
}

function evaluateStrict(expr: string, context: EvaluationContext): any {
  try {
    const tokens = tokenize(expr.trim());
    const parser = new Parser(tokens, context);
    return parser.parse();
  } catch (err: any) {
    console.warn(`[Expression Engine] Failed to evaluate expression: '${expr}'. Error: ${err.message}`);
    return null;
  }
}
