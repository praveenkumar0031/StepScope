import { parseGithubOutput } from "../core/parser/parseGithubOutput";

describe("parseGithubOutput", () => {
  // ── Simple key=value form ─────────────────────────────────────────────────

  it("parses a single simple key=value line", () => {
    expect(parseGithubOutput("foo=bar")).toEqual({ foo: "bar" });
  });

  it("parses multiple simple key=value lines", () => {
    const content = "key1=value1\nkey2=value2\nkey3=value3";
    expect(parseGithubOutput(content)).toEqual({
      key1: "value1",
      key2: "value2",
      key3: "value3",
    });
  });

  it("preserves = characters inside the value", () => {
    expect(parseGithubOutput("encoded=a=b=c")).toEqual({ encoded: "a=b=c" });
  });

  it("handles CRLF line endings for simple form", () => {
    expect(parseGithubOutput("key1=val1\r\nkey2=val2")).toEqual({
      key1: "val1",
      key2: "val2",
    });
  });

  it("ignores blank lines between entries", () => {
    expect(parseGithubOutput("a=1\n\nb=2")).toEqual({ a: "1", b: "2" });
  });

  // ── Heredoc form ──────────────────────────────────────────────────────────

  it("parses a single-line heredoc value", () => {
    const content = "mykey<<EOF\nhello\nEOF";
    expect(parseGithubOutput(content)).toEqual({ mykey: "hello" });
  });

  it("parses a multiline heredoc value", () => {
    const content = "json_output<<EOF\n{\"a\":1,\n\"b\":2}\nEOF";
    expect(parseGithubOutput(content)).toEqual({
      json_output: '{"a":1,\n"b":2}',
    });
  });

  it("uses an exact delimiter match — delimiter string inside body does NOT terminate early", () => {
    // The word "DELIM" appears as normal text in line 1 of the body.
    // Only the standalone line "DELIM" should end the heredoc.
    const content = "key<<DELIM\nThis line mentions DELIM but isn't the delimiter\nactual value\nDELIM";
    expect(parseGithubOutput(content)).toEqual({
      key: "This line mentions DELIM but isn't the delimiter\nactual value",
    });
  });

  it("handles a custom (non-EOF) delimiter", () => {
    const content = "changelog<<NOTES\nline 1\nline 2\nNOTES";
    expect(parseGithubOutput(content)).toEqual({
      changelog: "line 1\nline 2",
    });
  });

  // ── Mixed simple + heredoc in same content ────────────────────────────────

  it("parses mixed simple and heredoc entries in the same content", () => {
    const content = [
      "version=1.2.3",
      "changelog<<EOF",
      "- fix bug A",
      "- add feature B",
      "EOF",
      "sha=abc123",
    ].join("\n");

    expect(parseGithubOutput(content)).toEqual({
      version: "1.2.3",
      changelog: "- fix bug A\n- add feature B",
      sha: "abc123",
    });
  });

  it("handles empty content gracefully", () => {
    expect(parseGithubOutput("")).toEqual({});
    expect(parseGithubOutput("\n\n")).toEqual({});
  });

  it("handles a heredoc with an empty body", () => {
    const content = "empty<<EOF\nEOF";
    expect(parseGithubOutput(content)).toEqual({ empty: "" });
  });
});
