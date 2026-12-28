import * as fs from "fs";
import * as path from "path";

/**
 * Manages storing and retrieving artifacts locally.
 * Default artifact directory is .stepscope/artifacts
 */
export class ArtifactManager {
  private baseArtifactDir: string;

  constructor(workspacePath: string = process.cwd()) {
    this.baseArtifactDir = path.join(workspacePath, ".stepscope", "artifacts");
  }

  /**
   * Validates an artifact name and resolves its path strictly inside baseArtifactDir.
   * Rejects path separators, traversal segments, empty names, control chars, and
   * symlinks escaping the artifact directory.
   */
  private resolveArtifactPath(name: string): string {
    if (typeof name !== "string" || name.trim().length === 0) {
      throw new Error("Invalid artifact name: name must be a non-empty string.");
    }

    if (name.includes("\0") || /[\x00-\x1f]/.test(name)) {
      throw new Error(`Invalid artifact name "${name}": control characters are not allowed.`);
    }

    if (
      name.includes("/") ||
      name.includes("\\") ||
      name.includes("..") ||
      name === "." ||
      path.isAbsolute(name) ||
      /^[a-zA-Z]:/.test(name) ||
      path.basename(name) !== name
    ) {
      throw new Error(
        `Invalid artifact name "${name}": path separators and traversal segments are not allowed.`
      );
    }

    const resolvedBase = path.resolve(this.baseArtifactDir);
    const resolvedTarget = path.resolve(resolvedBase, name);
    const relative = path.relative(resolvedBase, resolvedTarget);

    if (
      relative === "" ||
      relative === ".." ||
      relative.startsWith(".." + path.sep) ||
      path.isAbsolute(relative)
    ) {
      throw new Error(`Invalid artifact name "${name}": resolved path escapes artifact directory.`);
    }

    // If the target already exists (including broken symlinks), reject symlinks
    // and ensure the real path stays strictly inside the real base directory.
    try {
      const lstat = fs.lstatSync(resolvedTarget);
      if (lstat.isSymbolicLink()) {
        throw new Error(`Invalid artifact name "${name}": symlinks are not allowed in artifact storage.`);
      }
      if (fs.existsSync(resolvedBase)) {
        const realBase = fs.realpathSync(resolvedBase);
        const realTarget = fs.realpathSync(resolvedTarget);
        const realRel = path.relative(realBase, realTarget);
        if (
          realRel === "" ||
          realRel === ".." ||
          realRel.startsWith(".." + path.sep) ||
          path.isAbsolute(realRel)
        ) {
          throw new Error(`Invalid artifact name "${name}": resolved real path escapes artifact directory.`);
        }
      }
    } catch (err: any) {
      if (err.code !== "ENOENT") {
        throw err;
      }
    }

    return resolvedTarget;
  }

  /**
   * Uploads an artifact by copying it to the local storage.
   * @param name The name of the artifact (e.g. "my-artifact")
   * @param sourcePath The path of the file or directory to upload
   */
  upload(name: string, sourcePath: string): { success: boolean; error?: string; size?: number } {
    try {
      const targetDir = this.resolveArtifactPath(name);
      const resolvedSource = path.resolve(sourcePath);

      if (!fs.existsSync(resolvedSource)) {
        return { success: false, error: `Path does not exist: ${resolvedSource}` };
      }

      // Ensure base dir exists
      if (!fs.existsSync(this.baseArtifactDir)) {
        fs.mkdirSync(this.baseArtifactDir, { recursive: true });
      }

      // Re-validate containment now that baseArtifactDir exists on disk
      this.resolveArtifactPath(name);

      // If target exists, clear it for simplicity
      if (fs.existsSync(targetDir)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
      }

      // Create target directory
      fs.mkdirSync(targetDir, { recursive: true });

      const stat = fs.statSync(resolvedSource);
      let size = 0;

      if (stat.isDirectory()) {
        fs.cpSync(resolvedSource, targetDir, { recursive: true });
        size = this.getDirSize(resolvedSource);
      } else {
        const destFile = path.join(targetDir, path.basename(resolvedSource));
        fs.copyFileSync(resolvedSource, destFile);
        size = stat.size;
      }

      return { success: true, size };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  /**
   * Downloads an artifact from local storage to the destination path.
   * @param name The name of the artifact to download
   * @param destPath The destination directory
   */
  download(name: string, destPath: string = process.cwd()): { success: boolean; error?: string } {
    try {
      const sourceDir = this.resolveArtifactPath(name);
      const resolvedDest = path.resolve(destPath);

      if (!fs.existsSync(sourceDir)) {
        return { success: false, error: `Artifact not found: ${name}` };
      }

      if (!fs.existsSync(resolvedDest)) {
        fs.mkdirSync(resolvedDest, { recursive: true });
      }

      fs.cpSync(sourceDir, resolvedDest, { recursive: true });

      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  private getDirSize(dirPath: string): number {
    let size = 0;
    const files = fs.readdirSync(dirPath);
    for (const file of files) {
      const filePath = path.join(dirPath, file);
      const stat = fs.statSync(filePath);
      if (stat.isDirectory()) {
        size += this.getDirSize(filePath);
      } else {
        size += stat.size;
      }
    }
    return size;
  }
}

export const artifactManager = new ArtifactManager();
