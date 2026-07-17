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
});
