import { getTodayDate } from './utils.js';

export function filterSites(sites) {
    const today = getTodayDate();
    const filteredSites = [];
    let configChanged = false;
    
    for (const site of sites) {
        if (site.pause) {
            continue;
        }
        
        if (site.expireDate && site.expireDate <= today) {
            site.pause = true;
            configChanged = true;
            continue;
        }
        
        if (site.date !== today || site.status !== 0) {
            filteredSites.push(site);
        }
    }
    
    return { filteredSites, configChanged };
}

export function updateSiteStatus(site, success) {
    site.date = getTodayDate();
    if (success) {
        site.status = 0;
        // 站点成功后恢复网络错误时临时开启的 retry 配置
        if (Object.prototype.hasOwnProperty.call(site, '_retry')) {
            site.retry = site._retry;
            delete site._retry;
        }
    } else {
        site.status = (site.status || 0) + 1;
    }
}