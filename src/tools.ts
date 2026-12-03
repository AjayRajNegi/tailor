export type ToolName = "typst" | "pdftotext" | "pdfinfo";

export type RequiredTool = {
  readonly name: ToolName;
  readonly versionArgs: readonly string[];
  readonly installHint: string;
};

export type ToolStatus = RequiredTool & {
  readonly installed: boolean;
};

export type ToolProbe = (
  name: ToolName,
  versionArgs: readonly string[],
) => boolean;

const POPPLER_HINT =
  "Install poppler-utils with `brew install poppler` on macOS or `sudo apt install poppler-utils` on Debian/Ubuntu.";

export const REQUIRED_TOOLS: readonly RequiredTool[] = [
  {
    name: "typst",
    versionArgs: ["--version"],
    installHint:
      "Install Typst (https://typst.app/docs/installation/) or run `brew install typst`.",
  },
  {
    name: "pdftotext",
    versionArgs: ["-v"],
    installHint: POPPLER_HINT,
  },
  {
    name: "pdfinfo",
    versionArgs: ["-v"],
    installHint: POPPLER_HINT,
  },
];

export const checkTools = (probe: ToolProbe): readonly ToolStatus[] =>
  REQUIRED_TOOLS.map((tool) => ({
    ...tool,
    installed: probe(tool.name, tool.versionArgs),
  }));

export const findMissingTools = (
  statuses: readonly ToolStatus[],
): readonly RequiredTool[] =>
  statuses
    .filter((status) => !status.installed)
    .map(({ name, versionArgs, installHint }) => ({
      name,
      versionArgs,
      installHint,
    }));

export const formatMissingToolsHint = (
  missing: readonly RequiredTool[],
): string | null =>
  missing.length === 0
    ? null
    : [
        "Missing required external tools:",
        ...missing.map((tool) => `  ${tool.name}: ${tool.installHint}`),
      ].join("\n");
