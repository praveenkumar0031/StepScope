import * as fs from "fs";
import * as path from "path";
import { ArtifactManager } from "../core/artifacts/artifactManager";

jest.mock("fs", () => {
  const actual = jest.requireActual("fs");
  return {
    ...actual,
    lstatSync: jest.fn((...args: any[]) => actual.lstatSync(...args)),
  };
});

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

  describe("security (path traversal prevention)", () => {
    const badNames = [
      "../escape",
      "../../escape",
      "sub/artifact",
      "sub\\artifact",
      "..",
      ".",
      "",
      "   ",
      "bad..name",
      "/etc/passwd",
      "C:\\Windows\\System32",
      "null\0byte",
    ];

    it("rejects traversal and separator names on upload without deleting existing files outside artifacts dir", () => {
      const testFile = path.join(testWorkspace, "payload.txt");
      fs.writeFileSync(testFile, "payload");

      const victimDir = path.join(testWorkspace, ".stepscope", "escape");
      fs.mkdirSync(victimDir, { recursive: true });
      const victimFile = path.join(victimDir, "keep-me.txt");
      fs.writeFileSync(victimFile, "important data");

      for (const name of badNames) {
        const result = manager.upload(name, testFile);
        expect(result.success).toBe(false);
        expect(result.error).toMatch(/Invalid artifact name/);
      }

      // Victim directory and file must remain untouched
      expect(fs.existsSync(victimFile)).toBe(true);
      expect(fs.readFileSync(victimFile, "utf8")).toBe("important data");
    });

    it("rejects traversal and separator names on download", () => {
      const outsideDir = path.join(testWorkspace, ".stepscope", "outside");
      fs.mkdirSync(outsideDir, { recursive: true });
      fs.writeFileSync(path.join(outsideDir, "secret.txt"), "top secret");

      const destDir = path.join(testWorkspace, "dl-target");

      for (const name of badNames) {
        const result = manager.download(name, destDir);
        expect(result.success).toBe(false);
        expect(result.error).toMatch(/Invalid artifact name/);
      }

      expect(fs.existsSync(path.join(destDir, "secret.txt"))).toBe(false);
    });

    it("rejects symlinks pointing outside the artifact directory", () => {
      const outsideDir = path.join(testWorkspace, "outside-link-target");
      fs.mkdirSync(outsideDir, { recursive: true });
      const secretFile = path.join(outsideDir, "secret.txt");
      fs.writeFileSync(secretFile, "outside secret");

      fs.mkdirSync(artifactsDir, { recursive: true });
      const linkPath = path.join(artifactsDir, "symlink-artifact");
      let lstatSpy: jest.SpyInstance | undefined;

      try {
        fs.symlinkSync(outsideDir, linkPath, "junction");
      } catch (err: any) {
        if (err.code !== "EPERM" && err.code !== "EACCES") {
          throw err;
        }
        // Fallback when OS/sandbox disallows creating symlinks: simulate lstatSync reporting a symlink
        const actualFs = jest.requireActual("fs");
        lstatSpy = (fs.lstatSync as jest.Mock).mockImplementation((p: any, opts?: any) => {
          if (path.resolve(String(p)) === path.resolve(linkPath)) {
            return { isSymbolicLink: () => true } as fs.Stats;
          }
          return actualFs.lstatSync(p, opts);
        });
      }

      try {
        const dlResult = manager.download("symlink-artifact", path.join(testWorkspace, "dl-sym"));
        expect(dlResult.success).toBe(false);
        expect(dlResult.error).toMatch(/symlink/i);

        const uploadFile = path.join(testWorkspace, "new-data.txt");
        fs.writeFileSync(uploadFile, "new");
        const upResult = manager.upload("symlink-artifact", uploadFile);
        expect(upResult.success).toBe(false);
        expect(upResult.error).toMatch(/symlink/i);

        // Outside target must remain intact
        expect(fs.existsSync(secretFile)).toBe(true);
      } finally {
        if (lstatSpy) {
          const actualFs = jest.requireActual("fs");
          (fs.lstatSync as jest.Mock).mockImplementation((...args: any[]) => actualFs.lstatSync(...args));
        }
      }
    });
  });
});
