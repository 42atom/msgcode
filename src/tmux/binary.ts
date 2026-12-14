import { execFile } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access } from "node:fs/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const TMUX_INSTALL_COMMAND = "brew install tmux";
export const TMUX_INSTALL_HINT =
    `tmux 未安装，或当前环境找不到 tmux。请先执行: ${TMUX_INSTALL_COMMAND}`;

const TMUX_BIN_CANDIDATES = [
    "/opt/homebrew/bin/tmux",
    "/usr/local/bin/tmux",
    "/usr/bin/tmux",
    "/bin/tmux",
];

async function isExecutable(filePath: string): Promise<boolean> {
    try {
        await access(filePath, fsConstants.X_OK);
        return true;
    } catch {
        return false;
    }
}

export async function resolveTmuxBinaryPath(): Promise<string> {
    for (const candidate of TMUX_BIN_CANDIDATES) {
        if (await isExecutable(candidate)) {
            return candidate;
        }
    }

    try {
        await execFileAsync("tmux", ["-V"], { timeout: 1500 });
        return "tmux";
    } catch {
        throw new Error(`${TMUX_INSTALL_HINT}；若已安装，请确认 /opt/homebrew/bin 或 /usr/local/bin 在 PATH。`);
    }
}
