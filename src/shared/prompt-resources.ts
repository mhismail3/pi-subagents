import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { getAgentDir, getProjectConfigDir } from "./utils.ts";

export function getPromptDirectories(cwd: string, projectTrusted: boolean): string[] {
	return [
		path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "prompts"),
		path.join(getAgentDir(), "prompts"),
		...(projectTrusted === true ? [path.join(getProjectConfigDir(cwd), "prompts")] : []),
	];
}
