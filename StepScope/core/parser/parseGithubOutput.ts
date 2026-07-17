// core/parser/parseGithubOutput.ts

/**
 * Parse the contents of a GITHUB_OUTPUT file into a key→value map.
 *
 * Supports two GitHub Actions formats:
 *
 * Simple (single-line value):
 *   key=value
 *
 * Heredoc (multiline value):
 *   key<<DELIMITER
 *   line 1
 *   line 2
 *   DELIMITER
 *
 * The delimiter for the heredoc form is matched as an *exact* full-line match,
 * so a delimiter string that happens to appear as normal text within the value
 * body will not cause premature termination.
 *
 * @param content Raw string content of the GITHUB_OUTPUT file.
 * @returns Record mapping output key names to their string values.
 */
export function parseGithubOutput(content: string): Record<string, string> {
  const outputs: Record<string, string> = {};
  const lines = content.split(/\r?\n/);
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (line.trim() === "") {
      i++;
      continue;
    }

    // Heredoc form: key<<DELIMITER
    const heredocMatch = line.match(/^([^<]+)<<(.+)$/);
    if (heredocMatch) {
      const key = heredocMatch[1];
      const delimiter = heredocMatch[2];
      const valueLines: string[] = [];
      i++;

      // Consume lines until we find an exact match for the delimiter
      while (i < lines.length && lines[i] !== delimiter) {
        valueLines.push(lines[i]);
        i++;
      }
      // Skip past the closing delimiter line (if present)
      if (i < lines.length && lines[i] === delimiter) {
        i++;
      }

      outputs[key] = valueLines.join("\n");
      continue;
    }

    // Simple form: key=value
    const simpleMatch = line.match(/^([^=]+)=(.*)$/);
    if (simpleMatch) {
      outputs[simpleMatch[1]] = simpleMatch[2];
    }

    i++;
  }

  return outputs;
}
