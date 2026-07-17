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

export function evaluateExpression(expr: string | boolean | number, context: EvaluationContext): any {
  if (typeof expr === "boolean" || typeof expr === "number") return expr;
  
  const tokenRegex = /\$\{\{(.*?)\}\}/g;
  const strExpr = String(expr);
  let matches = [...strExpr.matchAll(tokenRegex)];
  
  if (matches.length === 0) {
    return strExpr;
  }
  
  if (matches.length === 1 && matches[0][0].trim() === strExpr.trim()) {
    return evaluateStrict(matches[0][1], context);
  }

  return strExpr.replace(tokenRegex, (match, inner) => {
    const res = evaluateStrict(inner, context);
    return res !== null && res !== undefined ? String(res) : "";
  });
}

export function evaluateCondition(expr: string | boolean | undefined, context: EvaluationContext): boolean {
  if (expr === undefined) return true; // default true if no if condition
  if (typeof expr === "boolean") return expr;
  
  let cleanExpr = String(expr).trim();
  if (cleanExpr.startsWith("${{") && cleanExpr.endsWith("}}")) {
    cleanExpr = cleanExpr.slice(3, -2);
  }
  
  const result = evaluateStrict(cleanExpr, context);
  return Boolean(result);
}

function evaluateStrict(expr: string, context: EvaluationContext): any {
  let cleanExpr = expr.trim();
  
  // Convert GitHub's single quote escaping '' to \'
  cleanExpr = cleanExpr.replace(/''/g, "\\'");

  // Safely inject optional chaining to mimic GH Actions safe navigation
  // e.g., steps.foo.outputs -> steps?.foo?.outputs
  // Exclude strings which are enclosed in single quotes.
  // A naive replace works for most basic paths.
  cleanExpr = cleanExpr.replace(/([a-zA-Z_$][0-9a-zA-Z_$]*)\./g, '$1?.');

  const safeContext = new Proxy(context, {
    has(target, key) {
      return true; 
    },
    get(target, key) {
      if (key === Symbol.unscopables) return undefined;
      const val = (target as any)[key];
      // Return null instead of undefined to match GH Actions behavior for missing top-level vars
      return val !== undefined ? val : null;
    }
  });

  const fnBody = `
    with (context) {
      try {
        return ${cleanExpr};
      } catch(e) {
        return null;
      }
    }
  `;
  
  try {
    const fn = new Function("context", fnBody);
    return fn(safeContext);
  } catch (err: any) {
    console.warn(`[Expression Engine] Failed to evaluate expression: '${expr}'. Error: ${err.message}`);
    return false;
  }
}
