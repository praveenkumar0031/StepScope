import { execSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

const FIXTURES_DIR = path.join(__dirname, "fixtures_integration");
const CLI_PATH = path.join(__dirname, "..", "cli", "index.ts");

beforeAll(() => {
  if (!fs.existsSync(FIXTURES_DIR)) {
    fs.mkdirSync(FIXTURES_DIR);
  }
  
  fs.writeFileSync(path.join(FIXTURES_DIR, "integration.yml"), `
name: Integration
on: push
jobs:
  job1:
    steps:
      - run: echo "Integration Job 1"
  job2:
    needs: job1
    steps:
      - run: echo "Integration Job 2"
  `);
});

afterAll(() => {
  fs.rmSync(FIXTURES_DIR, { recursive: true, force: true });
});

describe("CLI Integration", () => {
  it("validates workflow successfully", () => {
    const output = execSync(`npx tsx ${CLI_PATH} validate ${path.join(FIXTURES_DIR, "integration.yml")}`).toString();
    expect(output).toContain("Validation successful!");
  });

  it("runs workflow successfully", () => {
    const output = execSync(`npx tsx ${CLI_PATH} run --exit --workflow ${path.join(FIXTURES_DIR, "integration.yml")}`).toString();
    expect(output).toContain("Workflow Execution Finished.");
    expect(output).toContain("Integration Job 1");
    expect(output).toContain("Integration Job 2");
  });
});
