#!/usr/bin/node

import fs from 'fs';
import path from 'path';
import axios from 'axios';
import yaml from 'js-yaml';
import { log, sleep, getTodayDate, isNetworkError } from './utils.js';
import { BrowserManager } from './browserManager.js';
import { ActionExecutor } from './actionExecutor.js';
import { filterSites, updateSiteStatus } from './siteFilter.js';
import { SqlClient } from './db.js';
import { dbLog } from './dbLogger.js';

//从环境变量中获取配置
const BROWSER_CDP = `http://localhost:${process.env.BROWSER_PORT}`;
const SUPERVISORD_USERNAME = process.env.SUPERVISOR_WEB_USERNAME;
const SUPERVISORD_PASSWORD = process.env.SUPERVISOR_WEB_PASSWORD;
const SUPERVISORD_API = `http://localhost:${process.env.SUPERVISOR_WEB_PORT}`;
const OPERATION_TIMEOUT = parseInt(process.env.OPERATION_TIMEOUT || '180000');
const WAIT_CHECK_INTERVAL = parseInt(process.env.WAIT_CHECK_INTERVAL || '2000');
const MAX_CONCURRENT_SITES = parseInt(process.env.MAX_CONCURRENT_SITES || '3');
const GOTIFY_MSG_API = process.env.GOTIFY_MSG_API;
const QIYEWEIXIN_MSG_API = process.env.QIYEWEIXIN_MSG_API;

const DB_AUTH_SECRET = process.env.DB_AUTH_SECRET;
const DB_TOTP_SECRET_BASE32 = process.env.DB_TOTP_SECRET_BASE32;
const DB_BASE_URL = process.env.DB_BASE_URL;
//固定的配置
const configDir = './config';
const SUPERVISORD_PROCESS_NAME = 'browser';

// 浏览器启动检查参数
const STARTUP_RETRY_COUNT = 5;
const STARTUP_RETRY_INTERVAL_MS = 2000;

function loadConfigFile(filePath) {
    try {
        const data = fs.readFileSync(filePath, 'utf8');
        try {
            const config = yaml.load(data);
            if (!Array.isArray(config)) {
                log(`配置文件 ${filePath} 格式错误，已跳过`);
                return null;
            }
            return { filePath, config };
        } catch (parseError) {
            log(`解析配置文件 ${filePath} 时发生错误:`, parseError);
            return null;
        }
    } catch (err) {
        log(`读取配置文件 ${filePath} 时发生错误:`, err);
        return null;
    }
}

// 扫描 configDir 下所有 yaml/yml 配置文件（仅一层，不递归子目录）
function loadAllConfigs() {
    let entries;
    try {
        entries = fs.readdirSync(configDir, { withFileTypes: true });
    } catch (err) {
        log(`读取配置目录 ${configDir} 时发生错误:`, err);
        return [];
    }

    const fileNames = entries
        .filter(entry => entry.isFile() && ['.yaml', '.yml'].includes(path.extname(entry.name).toLowerCase()))
        .map(entry => entry.name)
        .sort();

    const configFiles = [];
    for (const fileName of fileNames) {
        const filePath = path.join(configDir, fileName);
        const loaded = loadConfigFile(filePath);
        if (loaded) {
            configFiles.push(loaded);
        }
    }
    return configFiles;
}

// 始终保存到读取时的同一个文件路径
function saveConfig(configFile) {
    fs.writeFileSync(configFile.filePath, yaml.dump(configFile.config));
    log(`配置已保存: ${configFile.filePath}`);
}

async function testConnection(url) {
    try {
        await axios.get(url, { timeout: 5000 });
        return true;
    } catch {
        return false;
    }
}

async function startBrowser() {
    const auth = Buffer.from(`${SUPERVISORD_USERNAME}:${SUPERVISORD_PASSWORD}`).toString('base64');
    try {
        await axios.get(
            `${SUPERVISORD_API}/index.html?processname=${SUPERVISORD_PROCESS_NAME}&action=start`,
            {
                headers: { Authorization: `Basic ${auth}` },
                timeout: 5000
            }
        );
        log('浏览器启动指令已发送');
        await sleep(5000);
        // 多次检查 CDP 是否真正可用
        for (let i = 1; i <= STARTUP_RETRY_COUNT; i++) {
            log(`检查浏览器 CDP 连接 (${i}/${STARTUP_RETRY_COUNT})...`);
            const isReady = await testConnection(BROWSER_CDP);
            if (isReady) {
                log('浏览器 CDP 已就绪');
                return;
            }
            if (i < STARTUP_RETRY_COUNT) {
                await sleep(STARTUP_RETRY_INTERVAL_MS);
            }
        }
        throw new Error(`浏览器启动后 CDP 不可用，已重试 ${STARTUP_RETRY_COUNT} 次`);
    } catch (error) {
        log('启动浏览器失败:', error.message);
        sendNotification("启动浏览器失败");
        throw error;
    }
}

async function stopBrowser() {
    const auth = Buffer.from(`${SUPERVISORD_USERNAME}:${SUPERVISORD_PASSWORD}`).toString('base64');
    try {
        await axios.get(
            `${SUPERVISORD_API}/index.html?processname=${SUPERVISORD_PROCESS_NAME}&action=stop`,
            {
                headers: { Authorization: `Basic ${auth}` },
                timeout: 5000
            }
        );
        log('浏览器停止成功');
        await sleep(5000);
    } catch (error) {
        log('启动浏览器失败:', error.message);
        throw error;
    }
}

async function sendNotification(message) {
    if(!!GOTIFY_MSG_API){
        try {
            await axios.post(
                GOTIFY_MSG_API,
                {
                    title: "签到提醒",
                    message: message,
                    priority: 5
                },
                {
                    headers: { 'Content-Type': 'application/json' },
                    timeout: 5000
                }
            );
            log(`通知已发送: ${message}`);
        } catch (error) {
            log(`发送通知失败: ${error.message}`);
        }
    }
    if(!!QIYEWEIXIN_MSG_API){
        try{
            await axios.post(
                QIYEWEIXIN_MSG_API,
                {
                    msgtype: 'text',
                    text: {
                        content: message
                    }
                },
                {
                    headers: { 'Content-Type': 'application/json' },
                    timeout: 5000
                }
            );
            log(`通知已发送: ${message}`);
        } catch (error) {
            log(`发送通知失败: ${error.message}`);
        }

    }
}

async function executeSiteActions(site, browserManager, triedToDay, db) {
    const tabManager = browserManager.tabManager;
    const existingTab = await tabManager.findTabByUrl(site.domain);

    if (existingTab) {
        log(`站点 ${site.domain} 已存在标签页，跳过`);
        await dbLog(db, "INFO", site.domain, `站点 ${site.domain} 已存在标签页，跳过`);
        return { success: false, closeConnection: null };
    }

    // 非retry站点今天已执行失败过，但不存在相关窗口
    if(triedToDay && site.status > 0 && !site.retry &&  !existingTab){
        log(`站点 ${site.domain} 当天已失败过，但浏览器无对应标签页，视为已人工处理并标记为成功`);
        await dbLog(db, "INFO", site.domain, `站点 ${site.domain} 当天已失败过，但浏览器无对应标签页，视为已人工处理并标记为成功`);
        return { success: true, closeConnection: null };
    }

    const newTab = await tabManager.openTab(`https://${site.domain}`);
    const tabConnection = await browserManager.getConnection(newTab.webSocketDebuggerUrl);
    const actionExecutor = new ActionExecutor(site.domain, tabConnection);

    var totalSuccess;
    var isNetErr;
    try {
        for (const action of site.actions) {
            const success = await actionExecutor.executeAction(action, { timeout: OPERATION_TIMEOUT, interval: WAIT_CHECK_INTERVAL });
            if (!success) {
                await dbLog(db, "ERROR", site.domain, `操作失败: ${JSON.stringify(action)}`);
                throw new Error(`操作失败: ${JSON.stringify(action)}`);
            }
        }
        await dbLog(db, "INFO", site.domain, `站点 ${site.domain} 签到成功`);
        log(`站点 ${site.domain} 签到成功`);
        totalSuccess = true;
    } catch (error) {
        await dbLog(db, "ERROR", site.domain, `站点 ${site.domain} 执行失败:` + error.message);
        log(`站点 ${site.domain} 执行失败:`, error.message);
        isNetErr = (error && error.isNetworkError) || isNetworkError(error);
        totalSuccess = false;
    }
    //如果成功 或者设置了失败重试 则关闭标签页
    if (totalSuccess) {
        await tabManager.closeTab(tabConnection, newTab.id);
    } else if (!!site.retry) {
        await tabManager.closeTab(tabConnection, newTab.id);
        await dbLog(db, "ERROR", site.domain, `站点 ${site.domain} 签到失败，关闭标签页等待重试`);
        log(`站点 ${site.domain} 签到失败，关闭标签页等待重试`);
    } else if (isNetErr) {
        await dbLog(db, "ERROR", site.domain, `站点 ${site.domain} 签到网络异常，关闭标签页等待重试`);
        log(`站点 ${site.domain} 签到网络异常，关闭标签页等待重试`);
        // 备份原始 retry 配置（避免多次网络错误覆盖备份），临时开启自动重试，
        // 防止下一轮被误判为“已人工处理”
        if (!Object.prototype.hasOwnProperty.call(site, '_retry')) {
            // 统一转成布尔值，避免 retry 字段省略时备份为 undefined 无法持久化
            site._retry = !!site.retry;
        }
        site.retry = true;
        await tabManager.closeTab(tabConnection, newTab.id);
    } else {
        await dbLog(db, "ERROR", site.domain, `站点 ${site.domain} 签到失败，保留标签页等待人工处理`);
        log(`站点 ${site.domain} 签到失败，保留标签页等待人工处理`);
    }
    await browserManager.closeConnection(newTab.webSocketDebuggerUrl);
    return { success: totalSuccess, closeConnection: null };
}

async function executeWithConcurrencyLimit(tasks, browserManager, limit, onTaskDone = null, db = null) {
    const results = [];
    const executing = new Set();
    const today = getTodayDate();
    // 防止配置成 0 或非法值时 Promise.race 永远等不到结果
    const concurrency = Math.max(1, Number(limit) || 1);

    // 单个站点的执行逻辑（抽出来，方便复用和调度）
    const runSite = async (task) => {
        const { site, configFile } = task;
        if (!configFile.started) {
            configFile.started = true;
            log(`开始执行配置文件: ${configFile.filePath} (${configFile.filteredSites.length} 个站点)`);
        }

        log(`开始处理站点: ${site.domain} (${configFile.filePath})`);

        const { success } = await executeSiteActions(site, browserManager, site.date === today, db);

        // 处理失败通知：只有失败且超过12点，且今天尚未发送过通知时才发送
        if (!success && new Date().getHours() >= 12 && site.lastFailNotifyDate !== today) {
            const notifyMsg = `站点 ${site.domain} 签到失败，请及时人工处理。`;
            await dbLog(db, "WARN", site.domain, notifyMsg);
            await sendNotification(notifyMsg);
            site.lastFailNotifyDate = today;  // 持久化，避免重复发送
        }

        updateSiteStatus(site, success);
        
        return { site, success };
    };

    for (const task of tasks) {
        // 如果当前并发已经到上限，等一个完成
        if (executing.size >= concurrency) {
            await Promise.race(executing);
        }

        // 创建一个包装 Promise，完成后自动从池中移除
        const p = runSite(task)
            .then((value) => {
                results.push({ status: 'fulfilled', value });
            })
            .catch((reason) => {
                log('站点执行出错:', reason);
                results.push({ status: 'rejected', reason });
            })
            .finally(async () => {
                try {
                    if (onTaskDone) {
                        await onTaskDone(task);
                    }
                } catch (callbackError) {
                    log('站点完成回调执行出错:', callbackError);
                }
                executing.delete(p);   // ← 关键：完成后立刻让位
            });

        executing.add(p);
    }

    await Promise.allSettled(executing);
    return Promise.all(results);
}

async function main() {
    log('开始执行自动签到任务');

    // 先读取所有配置文件
    const configFiles = loadAllConfigs();
    if (configFiles.length === 0) {
        log(`配置目录 ${configDir} 中没有可用的配置文件`);
        return;
    }

    // 统一筛选检查所有配置文件，并记录每份配置待执行的站点
    let hasExpiredConfig = false;
    const executableConfigFiles = [];
    for (const configFile of configFiles) {
        const { filteredSites, configChanged } = filterSites(configFile.config);
        if (configChanged) {
            hasExpiredConfig = true;
            saveConfig(configFile);
        }
        configFile.filteredSites = filteredSites;
        if (filteredSites.length > 0) {
            executableConfigFiles.push(configFile);
        }
    }

    if (hasExpiredConfig) {
        await sendNotification("任务过期-存在站点任务过期，请注意检查！");
    }

    const totalSites = executableConfigFiles.reduce((sum, file) => sum + file.filteredSites.length, 0);
    if (totalSites === 0) {
        log('没有需要执行的站点');
        return;
    }

    log(`从 ${configFiles.length} 个配置文件中共找到 ${totalSites} 个需要执行的站点`);

    // 所有配置文件筛选完成后再判断是否需要打开浏览器
    const browserWasRunning = await testConnection(BROWSER_CDP);
    if (!browserWasRunning) {
        log('CDP 连接失败，尝试启动浏览器');
        await startBrowser();
    }

    const browserManager = new BrowserManager(BROWSER_CDP, {
        apiUrl: SUPERVISORD_API,
        username: SUPERVISORD_USERNAME,
        password: SUPERVISORD_PASSWORD
    });

    // 将所有配置文件的站点合并到同一个全局并发池，避免慢站点阻塞其他配置文件
    const siteTasks = [];
    for (const configFile of executableConfigFiles) {
        configFile.pendingSites = configFile.filteredSites.length;
        configFile.started = false;
        for (const site of configFile.filteredSites) {
            siteTasks.push({ site, configFile });
        }
    }

    const onTaskDone = (task) => {
        const { configFile } = task;
        configFile.pendingSites--;
        if (configFile.pendingSites === 0) {
            // 该配置文件中的全部站点执行完成，立即保存到原路径
            saveConfig(configFile);
            log(`配置文件执行完毕: ${configFile.filePath}`);
        }
    };

    let db = null;
    if (DB_AUTH_SECRET && DB_TOTP_SECRET_BASE32 && DB_BASE_URL) {
        try {
            db = new SqlClient({
                authSecret: DB_AUTH_SECRET,
                totpSecretBase32: DB_TOTP_SECRET_BASE32,
                baseUrl: DB_BASE_URL
            });
            log('初始化数据库日志客户端成功');
        } catch (error) {
            // 数据库日志属于辅助功能，配置错误不应中断签到任务
            log('初始化数据库日志客户端失败，将跳过数据库日志:', error.message);
        }
    }

    await executeWithConcurrencyLimit(siteTasks, browserManager, MAX_CONCURRENT_SITES, onTaskDone, db);

    saveConfig(config);

    await browserManager.closeAll();

    // 所有配置文件执行完毕后再统一判断是否需要关闭浏览器
    if (!browserWasRunning) { //浏览器是本次打开的
        const allFilteredSites = executableConfigFiles.flatMap(file => file.filteredSites);
        if (allFilteredSites.filter(site => site.status !== 0 && !site.retry).length == 0) { //没有 失败就保持页面的站点
            log('浏览器是本次打开的,且无失败不重试的站点，尝试停止浏览器');
            await stopBrowser();
        }
    }
    log('自动签到任务完成');
}

main().catch(error => {
    log('程序执行出错:', error);
    process.exit(1);
});
