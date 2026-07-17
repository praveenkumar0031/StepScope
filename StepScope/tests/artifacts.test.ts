import * as fs from "fs";
import * as path from "path";
import { ArtifactManager } from "../core/artifacts/artifactManager";

describe("ArtifactManager", () => {
  const testWorkspace = path.join(__dirname, "test-workspace");
  const artifactsDir = path.join(testWorkspace, ".stepscope", "artifacts");
  let manager: ArtifactManager;

  beforeAll(() => {
    if (!fs.existsSync(testWorkspace)) {
      fs.mkdirSync(testWorkspace, { recursive: true });
    }
  });

  afterAll(() => {
    if (fs.existsSync(testWorkspace)) {
      fs.rmSync(testWorkspace, { recursive: true, force: true });
    }
  });

  beforeEach(() => {
    // Clear artifacts before each test
    if (fs.existsSync(artifactsDir)) {
      fs.rmSync(artifactsDir, { recursive: true, force: true });
    }
    manager = new ArtifactManager(testWorkspace);
  });

  it("should upload a file successfully", () => {
    const testFile = path.join(testWorkspace, "test.txt");
    fs.writeFileSync(testFile, "hello artifact");

    const result = manager.upload("my-artifact", testFile);
    expect(result.success).toBe(true);
    expect(result.size).toBeGreaterThan(0);

    const storedPath = path.join(artifactsDir, "my-artifact", "test.txt");
    expect(fs.existsSync(storedPath)).toBe(true);
    expect(fs.readFileSync(storedPath, "utf8")).toBe("hello artifact");
  });

  it("should upload a directory successfully", () => {
    const testDir = path.join(testWorkspace, "src");
    fs.mkdirSync(testDir, { recursive: true });
    fs.writeFileSync(path.join(testDir, "file1.txt"), "content 1");
    fs.writeFileSync(path.join(testDir, "file2.txt"), "content 2");

    const result = manager.upload("my-dir-artifact", testDir);
    expect(result.success).toBe(true);

    const storedDir = path.join(artifactsDir, "my-dir-artifact");
    expect(fs.existsSync(storedDir)).toBe(true);
    expect(fs.existsSync(path.join(storedDir, "file1.txt"))).toBe(true);
    expect(fs.existsSync(path.join(storedDir, "file2.txt"))).toBe(true);
  });

  it("should fail to upload non-existent path", () => {
    const result = manager.upload("missing", path.join(testWorkspace, "missing.txt"));
    expect(result.success).toBe(false);
    expect(result.error).toContain("Path does not exist");
  });

  it("should download an artifact successfully", () => {
    const testFile = path.join(testWorkspace, "test2.txt");
    fs.writeFileSync(testFile, "to be downloaded");
    manager.upload("download-test", testFile);

    const destDir = path.join(testWorkspace, "downloads");
    const result = manager.download("download-test", destDir);
    expect(result.success).toBe(true);

    // Because we copy the contents recursively, the destDir will contain test2.txt
    expect(fs.existsSync(path.join(destDir, "test2.txt"))).toBe(true);
  });

  it("should fail to download non-existent artifact", () => {
    const result = manager.download("missing-artifact", testWorkspace);
    expect(result.success).toBe(false);
    expect(result.error).toContain("Artifact not found");
  });
});
