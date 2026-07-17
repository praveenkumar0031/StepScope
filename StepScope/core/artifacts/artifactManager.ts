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
   * Uploads an artifact by copying it to the local storage.
   * @param name The name of the artifact (e.g. "my-artifact")
   * @param sourcePath The path of the file or directory to upload
   */
  upload(name: string, sourcePath: string): { success: boolean; error?: string; size?: number } {
    try {
      const targetDir = path.join(this.baseArtifactDir, name);
      const resolvedSource = path.resolve(sourcePath);

      if (!fs.existsSync(resolvedSource)) {
        return { success: false, error: `Path does not exist: ${resolvedSource}` };
      }

      // Ensure base dir exists
      if (!fs.existsSync(this.baseArtifactDir)) {
        fs.mkdirSync(this.baseArtifactDir, { recursive: true });
      }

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
      const sourceDir = path.join(this.baseArtifactDir, name);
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
