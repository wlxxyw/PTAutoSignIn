import readline from 'node:readline';
import { inspect } from 'node:util';
import axios from 'axios';
import { log } from './utils.js';
import { BrowserManager } from './browserManager.js';
import { ActionExecutor } from './actionExecutor.js';

const DEFAULT_TIMEOUT = 180000;
const DEFAULT_INTERVAL = 2000;

export function parseDebugArgs(argv) {
    let debug = false;
    let url = null;
    let error = null;

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--debug') {
            debug = true;
            if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
                url = argv[++i];
            }
        } else if (arg.startsWith('--debug=')) {
            debug = true;
            url = arg.slice('--debug='.length);
        }
    }

    if (!debug) return null;

    if (!url) {
        error = '缺少 <url>';
    }

    return { url, error };
}

async function isCdpAvailable(cdpUrl) {
    try {
        await axios.get(`${cdpUrl}/json/version`, { timeout: 5000 });
        return { ok: true };
    } catch (error) {
        const reason = error.response
            ? `HTTP ${error.response.status}`
            : (error.code || error.message);
        return { ok: false, reason };
    }
}

async function executeDebugScript(executor, script) {
    try {
        const actionResult = await executor.executeAction(
            { action: script },
            { timeout: DEFAULT_TIMEOUT, retries: 1, interval: DEFAULT_INTERVAL }
        );
        log('action result:', inspect(actionResult, { depth: null, breakLength: 120 }));
    } catch (error) {
        log('action 执行失败:', error?.message || error);
    }
}

function runDebugRepl(executor) {
    return new Promise((resolve) => {
        const isTTY = !!process.stdin.isTTY;
        const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
            terminal: isTTY,
            historySize: 1000,
            removeHistoryDuplicates: true
        });

        let buffer = [];
        let blankCount = 0;
        let exiting = false;

        const writePrompt = (text) => {
            if (isTTY) process.stdout.write(text);
        };

        const handleExit = () => {
            if (exiting) return;
            exiting = true;
            if (isTTY) process.stdout.write('\n');
            // 直接退出，不关闭标签页或浏览器
            process.exit(0);
        };

        rl.on('SIGINT', handleExit);
        process.on('SIGINT', handleExit);

        (async () => {
            writePrompt('debug> ');

            for await (const rawLine of rl) {
                const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

                if (line.trim() === '') {
                    if (buffer.length === 0) {
                        writePrompt('debug> ');
                        continue;
                    }

                    blankCount++;
                    if (blankCount >= 2) {
                        const script = buffer.join('\n');
                        buffer = [];
                        blankCount = 0;

                        if (script.trim() !== '') {
                            await executeDebugScript(executor, script);
                        }
                        writePrompt('debug> ');
                    } else {
                        buffer.push('');
                        writePrompt('... ');
                    }
                } else {
                    blankCount = 0;
                    buffer.push(line);
                    writePrompt('... ');
                }
            }

            process.removeListener('SIGINT', handleExit);
            resolve();
        })().catch((error) => {
            process.removeListener('SIGINT', handleExit);
            log('debug 输入处理失败:', error?.message || error);
            resolve();
        });
    });
}

export async function runDebugMode({ url, cdpUrl, error }) {
    if (error) {
        log(`debug 模式参数错误: ${error}`);
        log('用法: node main.js --debug <url>');
        process.exitCode = 1;
        return;
    }

    const cdpStatus = await isCdpAvailable(cdpUrl);
    if (!cdpStatus.ok) {
        log(`CDP 不可用: ${cdpUrl} (${cdpStatus.reason})`);
        process.exitCode = 1;
        return;
    }

    const browserManager = new BrowserManager(cdpUrl);
    let tabConnection = null;
    let executor = null;

    try {
        const newTab = await browserManager.tabManager.openTab('about:blank');
        if (!newTab || !newTab.webSocketDebuggerUrl) {
            throw new Error('打开标签页失败: 未返回 webSocketDebuggerUrl');
        }

        tabConnection = await browserManager.getConnection(newTab.webSocketDebuggerUrl);

        let domain = 'debug';
        try {
            domain = new URL(url).hostname || domain;
        } catch {
            // 非标准 URL 时使用默认 domain
        }

        executor = new ActionExecutor(domain, tabConnection);
        await executor.executeAction(
            { goto: url },
            { timeout: DEFAULT_TIMEOUT, retries: 1, interval: DEFAULT_INTERVAL }
        );
        log(`已在新标签页执行 goto: ${url}`);
    } catch (initError) {
        log(`debug 模式初始化失败: ${initError?.message || initError}`);
        if (tabConnection) {
            try {
                await tabConnection.close();
            } catch {
                // 仅关闭调试连接，不关闭标签页
            }
        }
        process.exitCode = 1;
        return;
    }

    log('输入脚本并按连续两个空行结束执行，Ctrl+C 退出');
    await runDebugRepl(executor);

    // 正常结束（如 stdin 关闭）只断开调试连接，保留标签页和浏览器
    try {
        await tabConnection.close();
    } catch {
        // 忽略断开连接时的错误
    }
}
