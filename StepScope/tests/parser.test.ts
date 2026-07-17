import { parseWorkflow } from "../core/parser";
import * as fs from "fs";
import * as path from "path";

const FIXTURES_DIR = path.join(__dirname, "fixtures");

beforeAll(() => {
  if (!fs.existsSync(FIXTURES_DIR)) {
    fs.mkdirSync(FIXTURES_DIR);
  }
  
  // Valid workflow
  fs.writeFileSync(path.join(FIXTURES_DIR, "valid.yml"), `
name: CI
on: push
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - run: echo "Building..."
  test:
    needs: build
    runs-on: ubuntu-latest
    steps:
      - run: echo "Testing..."
  `);

  // Invalid workflow (missing on)
  fs.writeFileSync(path.join(FIXTURES_DIR, "invalid_no_on.yml"), `
name: Invalid
jobs:
  build:
    steps:
      - run: echo "Hi"
  `);

  // Invalid workflow (missing steps)
  fs.writeFileSync(path.join(FIXTURES_DIR, "invalid_no_steps.yml"), `
name: Invalid
on: push
jobs:
  build:
    runs-on: ubuntu-latest
  `);
});

afterAll(() => {
  fs.rmSync(FIXTURES_DIR, { recursive: true, force: true });
});

describe("Parser", () => {
  it("parses a valid workflow", () => {
    const wf = parseWorkflow(path.join(FIXTURES_DIR, "valid.yml"));
    expect(wf.name).toBe("CI");
    expect(wf.on).toBe("push");
    expect(Object.keys(wf.jobs)).toEqual(["build", "test"]);
    expect(wf.jobs["build"].steps.length).toBe(2);
    expect(wf.jobs["test"].needs).toBe("build");
  });

  it("throws error if 'on' is missing", () => {
    expect(() => parseWorkflow(path.join(FIXTURES_DIR, "invalid_no_on.yml"))).toThrow(/Missing required top‑level key "on"/);
  });

  it("throws error if steps are missing", () => {
    expect(() => parseWorkflow(path.join(FIXTURES_DIR, "invalid_no_steps.yml"))).toThrow(/missing a "steps" array/);
  });
});
