import { evaluateExpression, evaluateCondition, EvaluationContext } from "../core/expressions/evaluator";

describe("Expression Engine", () => {
  let context: EvaluationContext;

  beforeEach(() => {
    context = {
      github: { ref: "refs/heads/main" },
      env: { FOO: "bar" },
      success: () => true,
      failure: () => false,
    };
  });

  describe("evaluateExpression", () => {
    it("should evaluate plain strings", () => {
      expect(evaluateExpression("hello", context)).toBe("hello");
    });

    it("should evaluate numbers and booleans directly", () => {
      expect(evaluateExpression(true, context)).toBe(true);
      expect(evaluateExpression(42, context)).toBe(42);
    });

    it("should interpolate strings correctly", () => {
      expect(evaluateExpression("Hello ${{ env.FOO }}", context)).toBe("Hello bar");
    });

    it("should evaluate pure boolean expressions", () => {
      expect(evaluateExpression("${{ github.ref == 'refs/heads/main' }}", context)).toBe(true);
      expect(evaluateExpression("${{ github.ref == 'refs/heads/dev' }}", context)).toBe(false);
    });

    it("should evaluate logical operators", () => {
      expect(evaluateExpression("${{ true && false }}", context)).toBe(false);
      expect(evaluateExpression("${{ true || false }}", context)).toBe(true);
      expect(evaluateExpression("${{ !false }}", context)).toBe(true);
    });

    it("should resolve missing properties to null instead of throwing", () => {
      // In JS, missing would be undefined or ReferenceError.
      // Our proxy should return null or a deeply nested null object that evaluates falsy.
      expect(evaluateCondition("${{ env.MISSING == null }}", context)).toBe(true);
      expect(evaluateExpression("Val: ${{ env.MISSING }}", context)).toBe("Val: ");
    });

    it("should handle nested missing properties gracefully", () => {
      expect(evaluateCondition("${{ steps.foo.outputs.bar == null }}", context)).toBe(true);
    });
  });

  describe("evaluateCondition", () => {
    it("should assume true if condition is undefined", () => {
      expect(evaluateCondition(undefined, context)).toBe(true);
    });

    it("should work without ${{ }} wrappers", () => {
      expect(evaluateCondition("github.ref == 'refs/heads/main'", context)).toBe(true);
      expect(evaluateCondition("env.FOO == 'baz'", context)).toBe(false);
    });

    it("should correctly call context functions", () => {
      expect(evaluateCondition("success()", context)).toBe(true);
      expect(evaluateCondition("failure()", context)).toBe(false);
      expect(evaluateCondition("!failure() && success()", context)).toBe(true);
    });
  });

  describe("GitHub Actions syntax and built-ins", () => {
    it("should handle empty strings and escaped single quotes properly", () => {
      expect(evaluateExpression("${{ '' }}", context)).toBe("");
      expect(evaluateExpression("${{ 'it''s working' }}", context)).toBe("it's working");
      expect(evaluateCondition("env.FOO != ''", context)).toBe(true);
    });

    it("should support bracket notation and hyphenated property names", () => {
      const ctx: EvaluationContext = {
        ...context,
        inputs: { "node-version": "22" },
        matrix: { items: ["a", "b"] },
      };
      expect(evaluateExpression("${{ inputs.node-version }}", ctx)).toBe("22");
      expect(evaluateExpression("${{ inputs['node-version'] }}", ctx)).toBe("22");
      expect(evaluateExpression("${{ matrix.items[1] }}", ctx)).toBe("b");
    });

    it("should support relational operators and parentheses", () => {
      expect(evaluateCondition("1 < 2 && (3 >= 3)", context)).toBe(true);
      expect(evaluateCondition("10 <= 2 || 5 > 10", context)).toBe(false);
      expect(evaluateCondition("-5 < 0", context)).toBe(true);
    });

    it("should support built-in functions", () => {
      expect(evaluateCondition("contains(github.ref, 'main')", context)).toBe(true);
      expect(evaluateCondition("startsWith(github.ref, 'refs/heads/')", context)).toBe(true);
      expect(evaluateCondition("endsWith(github.ref, 'MAIN')", context)).toBe(true);
      expect(evaluateExpression("${{ format('Hello {0} {{world}}', env.FOO) }}", context)).toBe("Hello bar {world}");
      expect(evaluateExpression("${{ join(fromJSON('[\"a\",\"b\"]'), '-') }}", context)).toBe("a-b");
    });

    it("should short-circuit logical operators", () => {
      const fn = jest.fn(() => true);
      const ctx: EvaluationContext = { ...context, failure: fn };
      expect(evaluateCondition("false && failure()", ctx)).toBe(false);
      expect(fn).not.toHaveBeenCalled();
      expect(evaluateCondition("true || failure()", ctx)).toBe(true);
      expect(fn).not.toHaveBeenCalled();
    });
  });

  describe("security (no arbitrary JavaScript execution)", () => {
    const warnSpy = () => jest.spyOn(console, "warn").mockImplementation(() => {});

    it("should block constructor/prototype sandbox escape attempts", () => {
      const spy = warnSpy();
      const marker = "__STEPSCOPE_RCE_MARKER__";
      (globalThis as any)[marker] = false;

      const payloads = [
        `constructor.constructor('globalThis.${marker} = true; return 1')()`,
        `env.constructor.constructor('globalThis.${marker} = true; return 1')()`,
        `toString.constructor('globalThis.${marker} = true; return 1')()`,
        `this.constructor.constructor('return process')()`,
        `env['__proto__']`,
        `env['constructor']`,
        `github.toString`,
        `github.hasOwnProperty`,
      ];

      for (const payload of payloads) {
        const res = evaluateExpression(`\${{ ${payload} }}`, context);
        expect(res).not.toBe(1);
        expect(res).toBeNull();
      }

      expect((globalThis as any)[marker]).toBe(false);
      delete (globalThis as any)[marker];
      spy.mockRestore();
    });

    it("should block access to process, globalThis, require, and arbitrary functions", () => {
      const spy = warnSpy();
      const evilFn = jest.fn(() => "pwned");
      const ctx: EvaluationContext = {
        ...context,
        env: { FOO: "bar", evil: evilFn as any },
      };

      expect(evaluateExpression("${{ process.env }}", ctx)).toBeNull();
      expect(evaluateExpression("${{ globalThis }}", ctx)).toBeNull();
      expect(evaluateExpression("${{ require('fs') }}", ctx)).toBeNull();
      expect(evaluateExpression("${{ eval('1+1') }}", ctx)).toBeNull();
      expect(evaluateExpression("${{ Function('return 1')() }}", ctx)).toBeNull();
      expect(evaluateExpression("${{ env.evil() }}", ctx)).toBeNull();
      expect(evaluateExpression("${{ env.evil }}", ctx)).toBeNull();
      expect(evilFn).not.toHaveBeenCalled();

      spy.mockRestore();
    });

    it("should reject assignments, template literals, and semicolons", () => {
      const spy = warnSpy();
      expect(evaluateCondition("env.FOO = 'hacked'", context)).toBe(false);
      expect(context.env?.FOO).toBe("bar");
      expect(evaluateCondition("`hello`", context)).toBe(false);
      expect(evaluateCondition("true; false", context)).toBe(false);
      spy.mockRestore();
    });

    it("should guard against deeply nested expressions (DoS)", () => {
      const spy = warnSpy();
      const deep = "(".repeat(100) + "true" + ")".repeat(100);
      expect(evaluateCondition(deep, context)).toBe(false);
      spy.mockRestore();
    });

    it("should strip dangerous keys from fromJSON()", () => {
      const parsed = evaluateExpression(
        "${{ fromJSON('{\"ok\":1,\"__proto__\":{\"polluted\":true},\"constructor\":{\"x\":1}}') }}",
        context
      );
      expect(parsed.ok).toBe(1);
      expect(({} as any).polluted).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(parsed, "__proto__")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(parsed, "constructor")).toBe(false);
    });
  });
});
