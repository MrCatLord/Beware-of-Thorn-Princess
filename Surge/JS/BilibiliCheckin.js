/* Bilibili Daily for Surge · v1.0.1
 * Single account. No coins, purchases, favourites, follows or external telemetry.
 * Credentials stay in Surge persistent storage. Never log headers or responses.
 * Standalone source; no eval, external dependencies, remote code or device spoofing.
 */
(function () {
  'use strict';
  const VERSION = '1.0.3';
  const KEY = { auth: 'bili_daily_v1_auth', state: 'bili_daily_v1_state', lock: 'bili_daily_v1_lock' };
  const MAIN = 'https://api.bilibili.com';
  const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
  const START = Date.now();
  const DEADLINE = START + 70000;
  let ended = false, lockToken = '', credentials = null, state = null;
  let issues = [], blocked = false, actionsStarted = false;
  const report = { login: false, dailyLogin: null, watch: 'unknown', share: 'unknown', history: null };

  function read(key) { try { return $persistentStore.read(key) || ''; } catch (_) { return ''; } }
  function load(key) { try { return JSON.parse(read(key)) || null; } catch (_) { return null; } }
  function save(key, value) {
    try { return $persistentStore.write(value === null ? '' : JSON.stringify(value), key) === true; }
    catch (_) { return false; }
  }
  function day() { return new Date(Date.now() + 28800000).toISOString().slice(0, 10); }
  function token() { return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12); }
  function notify(subtitle, body) {
    try { $notification.post('哔哩哔哩 · 每日签到', subtitle, body, { url: 'https://www.bilibili.com/' }); } catch (_) {}
  }
  function finish() { if (!ended) { ended = true; try { $done({}); } catch (_) {} } }
  function log(message) { try { console.log('[B站日常 v' + VERSION + '] ' + message); } catch (_) {} }
  function error(kind, code) { const e = new Error(kind); e.kind = kind; e.code = code; return e; }
  function number(value) {
    if (typeof value !== 'number' && !(typeof value === 'string' && /^-?\d+$/.test(value))) return null;
    const n = Number(value); return Number.isSafeInteger(n) ? n : null;
  }
  function flag(value) { return value === true || value === 1 || value === '1' ? true : value === false || value === 0 || value === '0' ? false : null; }
  function safeError(e) {
    const map = { NETWORK: '网络异常', TIMEOUT: '请求超时', JSON: '返回格式异常', STRUCTURE: '返回字段变化', BUDGET: '运行时间不足', STORAGE: '本地保存失败', AUTH: '登录失效', ACCOUNT: '账号不一致', CHANGED: 'Cookie已更新，本轮停止', RISK: '访问受限，本轮停止', LOCK: '运行锁已变更，本轮停止', DAY: '已跨北京时间日期，请重新执行', INTERNAL: '脚本异常' };
    if (e && e.kind === 'HTTP') return 'HTTP ' + e.code;
    if (e && e.kind === 'API') return '接口码 ' + e.code;
    return map[e && e.kind] || '脚本异常';
  }
  function note(stage, e) {
    const text = stage + '：' + safeError(e);
    if (issues.indexOf(text) < 0 && issues.length < 3) issues.push(text);
  }
  function currentAuth() { const a = load(KEY.auth); return a && a.v === 1 ? a : null; }
  function stillCurrent() { const a = currentAuth(); return a && credentials && a.rev === credentials.rev; }
  function ownsLock() {
    const held = load(KEY.lock);
    return !!held && held.token === lockToken && typeof held.expires === 'number' && held.expires > Date.now();
  }
  function persist() {
    if (!stillCurrent()) throw error('CHANGED');
    if (!ownsLock()) throw error('LOCK');
    if (day() !== state.day) return false;
    if (!save(KEY.state, state)) throw error('STORAGE');
    return true;
  }
  function allowed() {
    if (blocked) throw error('RISK');
    if (Date.now() > DEADLINE - 1500) throw error('BUDGET');
    if (!stillCurrent()) throw error('CHANGED');
    if (!ownsLock()) throw error('LOCK');
    if (state && day() !== state.day) throw error('DAY');
  }
  function form(values) { return Object.keys(values).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(String(values[k]))).join('&'); }
  function parseCookie(raw) {
    if (typeof raw !== 'string' || raw.length > 20000 || /[\r\n]/.test(raw)) return null;
    const found = {};
    raw.split(';').forEach(part => {
      const p = part.indexOf('='); if (p < 1) return;
      const k = part.slice(0, p).trim(), v = part.slice(p + 1).trim();
      if (k === 'SESSDATA' || k === 'bili_jct' || k === 'DedeUserID' || k === 'buvid3') {
        if (Object.prototype.hasOwnProperty.call(found, k) && found[k] !== v) found.invalid = true;
        found[k] = v;
      }
    });
    if (found.invalid || !found.SESSDATA || !/^[\x21-\x7E]{8,4096}$/.test(found.SESSDATA) || /[;"\\]/.test(found.SESSDATA)) return null;
    if (!/^[a-fA-F0-9]{32}$/.test(found.bili_jct || '') || !/^\d{1,20}$/.test(found.DedeUserID || '')) return null;
    if (found.buvid3 && (!/^[\x21-\x7E]{8,512}$/.test(found.buvid3) || /[;"\\]/.test(found.buvid3))) return null;
    return { cookie: 'SESSDATA=' + found.SESSDATA + '; bili_jct=' + found.bili_jct + '; DedeUserID=' + found.DedeUserID + (found.buvid3 ? '; buvid3=' + found.buvid3 : ''), csrf: found.bili_jct, uid: found.DedeUserID };
  }
  function capture() {
    const argument = typeof $argument === 'string' ? $argument : '';
    if (!/(?:^|&)Capture=(?:true|1)(?:&|$)/i.test(argument)) return;
    if (!$request || !(/^(?:https:\/\/api\.bilibili\.com\/x\/web-interface\/nav|https:\/\/app\.bilibili\.com\/x\/v2\/account\/myinfo)(?:\?|$)/i.test($request.url || ''))) return;
    const headers = $request.headers || {};
    const cookieHeader = Object.keys(headers).filter(k => k.toLowerCase() === 'cookie')[0];
    const parsed = parseCookie(cookieHeader ? headers[cookieHeader] : '');
    if (!parsed) return; // Missing/partial cookies never replace existing credentials or spam notifications.
    const old = currentAuth();
    if (old && old.cookie === parsed.cookie) return;
    const auth = { v: 1, cookie: parsed.cookie, rev: token() };
    if (!save(KEY.auth, auth)) { notify('Cookie 保存失败', '请重试。'); return; }
    // Revision mismatch makes old state unusable even if clearing it fails.
    save(KEY.state, null);
    notify('Cookie 获取成功', '请关闭 Capture。');
    log('Cookie 已更新（未输出凭据）');
  }
  function oneRequest(method, url, values) {
    return new Promise((resolve, reject) => {
      try { allowed(); } catch (e) { reject(e); return; }
      const remaining = DEADLINE - Date.now() - 500;
      const ms = Math.min(7500, remaining);
      if (ms < 1000) { reject(error('BUDGET')); return; }
      let settled = false, timer;
      function settle(e, result) {
        if (settled) return; settled = true;
        if (typeof clearTimeout === 'function') { try { clearTimeout(timer); } catch (_) {} }
        if (e) reject(e); else resolve(result);
      }
      timer = setTimeout(() => settle(error('TIMEOUT')), ms);
      const options = { url, 'auto-redirect': false, 'auto-cookie': false, timeout: Math.max(1, Math.floor(ms / 1000)), headers: {
        'User-Agent': UA, Cookie: credentials.cookie,
        Referer: 'https://www.bilibili.com/', Origin: 'https://www.bilibili.com',
        Accept: 'application/json', 'Cache-Control': 'no-cache'
      } };
      if (!/^https:\/\/api\.bilibili\.com\//.test(url)) { settle(error('INTERNAL')); return; }
      if (method === 'POST') { options.body = form(values || {}); options.headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
      const callback = (err, response, body) => {
        if (settled) return;
        if (err) { settle(error('NETWORK')); return; }
        const status = number(response && (response.status || response.statusCode));
        if (status !== 200) {
          if (status === 403 || status === 412 || status === 429) blocked = true;
          settle(error('HTTP', status === null ? 0 : status)); return;
        }
        let json;
        try { json = typeof body === 'string' ? JSON.parse(body) : body; } catch (_) { settle(error('JSON')); return; }
        if (!json || typeof json !== 'object' || number(json.code) === null) { settle(error('STRUCTURE')); return; }
        const code = number(json.code);
        if (code === -101 || code === -102 || code === -111) { blocked = true; settle(error('AUTH')); return; }
        if (code === -352 || code === -403 || code === -412 || code === -509 || code === -799 || code === 403 || code === 412 || code === 429) blocked = true;
        settle(null, { code, data: json.data });
      };
      try {
        if (method === 'POST') actionsStarted = true;
        $httpClient[method === 'POST' ? 'post' : 'get'](options, callback);
      }
      catch (_) { settle(error('NETWORK')); }
    });
  }
  async function request(method, url, values, retryRead) {
    let result;
    try { result = await oneRequest(method, url, values); }
    catch (e) {
      const temporary = e.kind === 'NETWORK' || e.kind === 'TIMEOUT' || e.kind === 'JSON' || (e.kind === 'HTTP' && (e.code === 408 || e.code >= 500));
      if (method !== 'GET' || !retryRead || !temporary || blocked || Date.now() > DEADLINE - 17000) throw e;
      result = await oneRequest(method, url, values);
    }
    if (result.code !== 0) throw error('API', result.code);
    return result.data;
  }
  function rewardData(data) {
    if (!data || flag(data.watch) === null || flag(data.share) === null || flag(data.login) === null) throw error('STRUCTURE');
    return { watch: flag(data.watch), share: flag(data.share), login: flag(data.login) };
  }
  async function reward() { return rewardData(await request('GET', MAIN + '/x/member/web/exp/reward', null, true)); }
  function pause(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
  async function video() {
    const data = await request('GET', MAIN + '/x/web-interface/popular?pn=1&ps=5', null, true);
    const items = data && Array.isArray(data.list) && data.list.filter(v => v && number(v.aid) > 0 && v.rights && number(v.rights.pay) === 0).slice(0, 2);
    if (!items || !items.length) throw error('STRUCTURE');
    let lastError = error('STRUCTURE');
    for (const item of items) {
      try {
        const detail = await request('GET', MAIN + '/x/web-interface/view?aid=' + number(item.aid), null, true);
        const aid = detail && number(detail.aid), cid = detail && number(detail.cid);
        if (aid !== number(item.aid) || !(aid > 0 && cid > 0) || !detail.rights || number(detail.rights.pay) !== 0 || number(detail.state) !== 0) throw error('STRUCTURE');
        return { aid, cid };
      } catch (e) { lastError = e; if (blocked || e.kind === 'BUDGET' || e.kind === 'CHANGED') throw e; }
    }
    throw lastError;
  }
  async function historySnapshot(selected) {
    const data = await request('GET', MAIN + '/x/web-interface/history/cursor?ps=10&type=archive', null, true);
    if (!data || !Array.isArray(data.list)) throw error('STRUCTURE');
    const item = data.list.filter(item => {
      const h = item && item.history;
      return h && h.business === 'archive' && number(h.oid) === selected.aid && number(h.cid) === selected.cid;
    })[0];
    if (!item) return null;
    const at = number(item.view_at), progress = number(item.progress);
    if (at === null || progress === null) throw error('STRUCTURE');
    return { at, progress };
  }
  async function verifyHistory(selected, before, since) {
    const after = await historySnapshot(selected);
    return !!after && after.at >= since && after.at <= Math.floor(Date.now() / 1000) + 60 && after.progress >= 1 &&
      (!before || after.at > before.at || after.progress !== before.progress);
  }
  async function mainTasks() {
    let initial;
    try { initial = await reward(); }
    catch (e) { report.watch = 'skip'; report.share = 'skip'; note('进度查询失败', e); return; }
    report.dailyLogin = initial.login;
    report.watch = initial.watch && !state.watchNeedsHistory ? 'done' : 'todo';
    report.share = initial.share ? 'done' : 'todo';
    if (report.watch === 'done' && report.share === 'done') return;
    let selected;
    try { selected = await video(); }
    catch (e) { note('视频准备', e); return; }
    let needWatch = report.watch !== 'done';
    const needShare = report.share !== 'done';
    let baseline = null, historySince = 0;
    if (needWatch) {
      try { baseline = await historySnapshot(selected); }
      catch (e) { needWatch = false; report.watch = 'skip'; note('历史查询失败', e); }
    }
    if (blocked || (!needWatch && !needShare)) return;
    let watchError = null, shareError = null, historySubmitted = false, shareSubmitted = false;
    if (needWatch) {
      // Save only a boolean, never the video ID or history list. Prevent false green after an uncertain run.
      state.watchNeedsHistory = true;
      if (!persist()) throw error('DAY');
      try {
        if (!initial.watch) {
          await request('POST', MAIN + '/x/click-interface/web/heartbeat', {
            aid: selected.aid, cid: selected.cid, type: 3, dt: 2, play_type: 0,
            start_ts: Math.floor(Date.now() / 1000), played_time: 1, realtime: 1, csrf: credentials.csrf
          }, false);
        }
      } catch (e) { watchError = e; }
      if (!blocked) {
        try {
          historySince = Math.floor(Date.now() / 1000);
          await request('POST', MAIN + '/x/v2/history/report', {
            aid: selected.aid, cid: selected.cid, progress: 1, platform: 'web', csrf: credentials.csrf
          }, false);
          historySubmitted = true;
        } catch (e) { watchError = e; }
      }
      report.watch = 'pending'; report.history = false;
    }
    if (needShare && !blocked) {
      try {
        await request('POST', MAIN + '/x/web-interface/share/add', { aid: selected.aid, csrf: credentials.csrf }, false);
        shareSubmitted = true;
      } catch (e) { shareError = e; }
      report.share = 'pending';
    }
    if (blocked) {
      if (watchError) note('观看', watchError);
      if (shareError) note('分享', shareError);
      return;
    }
    if (Date.now() < DEADLINE - 14000) await pause(1500);
    let finalReward = null, queryError = null, historyError = null;
    // At most two verification rounds. Never replay a POST because a response was lost.
    for (let round = 0; round < 2; round++) {
      try { finalReward = await reward(); queryError = null; }
      catch (e) { finalReward = null; queryError = e; }
      if (needWatch && historySubmitted && !blocked) {
        try { report.history = await verifyHistory(selected, baseline, historySince); historyError = null; }
        catch (e) { historyError = e; }
      }
      const enough = finalReward && (!needWatch || (finalReward.watch && report.history)) && (!needShare || finalReward.share);
      if (enough || blocked || Date.now() > DEADLINE - 20000 || round === 1) break;
      await pause(1200);
    }
    if (finalReward) {
      report.dailyLogin = finalReward.login;
      if (needWatch) {
        report.watch = finalReward.watch && report.history ? 'done' : finalReward.watch || historySubmitted ? 'pending' : 'todo';
        if (report.watch === 'done') state.watchNeedsHistory = false;
      }
      if (needShare) report.share = finalReward.share ? 'done' : shareSubmitted ? 'pending' : 'todo';
    } else {
      if (needWatch) report.watch = 'pending';
      if (needShare) report.share = shareSubmitted ? 'pending' : 'todo';
    }
    if (queryError) note('每日进度回查', queryError);
    if (needWatch && report.watch !== 'done') {
      if (watchError) note('观看', watchError);
      if (historyError) note('历史回查', historyError);
    }
    if (needShare && report.share !== 'done' && shareError) note('分享', shareError);
  }
  function render() {
    const label = value => ({ done: '✓', todo: '未完成', pending: '待确认', skip: '未执行', unknown: '未知' }[value] || '未知');
    const crossedDay = state && day() !== state.day;
    const complete = !crossedDay && report.login && report.dailyLogin === true && report.watch === 'done' && report.share === 'done';
    const login = report.dailyLogin === true ? '✓' : report.dailyLogin === false ? '未完成' : '未知';
    const results = '登录 ' + login + '   观看 ' + label(report.watch) + '   分享 ' + label(report.share);
    if (crossedDay) return { complete: false, subtitle: actionsStarted ? '执行中断' : '未执行', body: '已跨日，请重新执行。' };
    const subtitle = complete ? actionsStarted ? '执行完成' : '今日已完成' : !actionsStarted ? '未执行' : blocked ? '执行中断' : '已执行 · 未全部完成';
    const lines = [];
    if (actionsStarted || report.dailyLogin !== null || complete) lines.push(results);
    if (issues.length) lines.push(issues[0]);
    if (!lines.length) lines.push('任务未执行。');
    return { complete, subtitle, body: lines.join('\n') };
  }
  async function run() {
    const auth = currentAuth(), parsed = auth && parseCookie(auth.cookie);
    if (!auth || !auth.rev || !parsed) {
      notify('未执行', '请先获取 Cookie。'); return;
    }
    credentials = { cookie: parsed.cookie, csrf: parsed.csrf, uid: parsed.uid, rev: auth.rev };
    const held = load(KEY.lock);
    if (held && typeof held.expires === 'number' && held.expires > Date.now() && held.expires < Date.now() + 120000) {
      notify('未执行', '已有任务运行中。'); return;
    }
    lockToken = token();
    if (!save(KEY.lock, { token: lockToken, expires: Date.now() + 90000 })) throw error('STORAGE');
    const locked = load(KEY.lock);
    if (!locked || locked.token !== lockToken) { notify('未执行', '已有任务运行中。'); return; }
    const previous = load(KEY.state);
    state = previous && previous.v === 1 && previous.day === day() && previous.rev === auth.rev ? previous : { v: 1, day: day(), rev: auth.rev, watchNeedsHistory: false, done: false };
    const nav = await request('GET', MAIN + '/x/web-interface/nav', null, true);
    if (!nav || nav.isLogin !== true) throw error('AUTH');
    if (String(nav.mid) !== credentials.uid) throw error('ACCOUNT');
    report.login = true;
    await mainTasks();
    const output = render();
    state.done = output.complete && day() === state.day;
    if (stillCurrent()) {
      try { persist(); } catch (e) { note('状态保存', e); }
    } else throw error('CHANGED');
    const finalOutput = render();
    notify(finalOutput.subtitle, finalOutput.body);
    log(finalOutput.complete ? '当日任务已核验' : '本轮存在未完成或待确认项');
  }
  (async () => {
    try {
      if (typeof $request !== 'undefined') capture();
      else await run();
    } catch (e) {
      const reason = safeError(e);
      const authError = e && (e.kind === 'AUTH' || e.kind === 'ACCOUNT');
      const detail = authError ? reason + '，请重新获取 Cookie。' : reason;
      const results = actionsStarted ? render().body.split('\n')[0] + '\n' : '';
      notify(actionsStarted ? '执行中断' : '未执行', results + detail);
      log('运行结束：' + reason);
    } finally {
      if (lockToken) { const held = load(KEY.lock); if (held && held.token === lockToken) save(KEY.lock, null); }
      finish();
    }
  })();
})();