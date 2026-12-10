/*
 * QQ Music 签到
 * 唯一模块开关 CaptureCookie=true/false，签到时间由CronTime设置。
 * CGI请求可读取comm和单项签到模板；主页请求仅读取Cookie请求头，不缓冲请求体。
 * Cookie和comm按同一账号ID+音乐令牌匹配；裸Cookie不冒充已认证账号。
 * 获取通知每天最多一次，签到结果每天最多一次；重复请求不重复写存储。
 * 先原样重放当前账号捕获的单项签到请求；无模板时尝试公开Web doSignIn格式。
 * 不生成QQ Music客户端签名；真实当前账号/客户端仍需实测。
 * 凭据、请求体、令牌和原始响应不写日志或通知。
 */
(function () {
  'use strict';
  const TITLE = 'QQ音乐签到';
  const ACCOUNT_KEY = 'qqmusic.account.v5';
  const COOKIE_KEY = 'qqmusic.cookie.v5';
  const NOTICE_KEY = 'qqmusic.notice.v5';
  const QQ_HOST = /^https:\/\/(?:[a-z0-9-]+\.)*y\.qq\.com(?::443)?\//i;
  const GATE = /^https:\/\/(?:u|u6)\.y\.qq\.com(?::443)?\/cgi-bin\/music[us]\.fcg(?:\?|$)/i;
  const DAILY_MODULE = 'music.actCenter.DaysignactSvr';
  let finished = false;
  function done() { if (!finished) { finished = true; $done({}); } }
  function log(text) { console.log('[QQ音乐] ' + text); }
  function obj(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
  function read(key) { try { return $persistentStore.read(key); } catch (_) { return null; } }
  function readJSON(key) { try { return JSON.parse(read(key) || 'null'); } catch (_) { return null; } }
  function writeJSON(key, value) { try { return $persistentStore.write(JSON.stringify(value), key); } catch (_) { return false; } }
  function normalizeObject(value) {
    if (Array.isArray(value)) return value.map(normalizeObject);
    if (!obj(value)) return value;
    const out = {};
    Object.keys(value).sort().forEach(function (key) {
      if (key !== 'traceid' && key !== 'sid' && key !== 'uid' && key !== 'guid' && key !== 'OpenUDID' && key !== 'OpenUDID2') out[key] = normalizeObject(value[key]);
    });
    return out;
  }
  function localDay() {
    const d = new Date();
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }
  function notifyOnce(kind, title, body) {
    const state = readJSON(NOTICE_KEY) || {};
    if (state[kind] === localDay()) return;
    state[kind] = localDay();
    if (writeJSON(NOTICE_KEY, state)) $notification.post(TITLE, title, body);
  }
  function userId(x) {
    if (typeof x !== 'string' && typeof x !== 'number') return '';
    const s = String(x).replace(/^o(?=\d)/i, '').replace(/^0+(?=\d)/, '');
    return /^\d{1,20}$/.test(s) && s !== '0' ? s : '';
  }
  function musicKey(x) {
    return typeof x === 'string' && x.length > 3 && x !== '0' && x !== 'null' && x !== 'undefined' && !/[\s;\r\n]/.test(x) ? x : '';
  }
  function same(a, b) { return !!(a && b && a.id && a.id === b.id && a.token && a.token === b.token); }
  function header(headers, name) {
    const keys = Object.keys(headers || {});
    for (let i = 0; i < keys.length; i++) if (keys[i].toLowerCase() === name.toLowerCase() && typeof headers[keys[i]] === 'string') return headers[keys[i]];
    return '';
  }
  function cookieFields(raw) {
    const c = {};
    String(raw || '').split(';').forEach(function (part) {
      const i = part.indexOf('=');
      if (i > 0) c[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    });
    const ids = [userId(c.qqmusic_uin), userId(c.uin)].filter(Boolean);
    const keys = [musicKey(c.qm_keyst), musicKey(c.qqmusic_key), musicKey(c.music_key)].filter(Boolean);
    if (ids.length > 1 && ids.some(function (v) { return v !== ids[0]; })) return null;
    if (keys.length > 1 && keys.some(function (v) { return v !== keys[0]; })) return null;
    return ids.length && keys.length ? { id: ids[0], token: keys[0] } : null;
  }
  function commFields(comm) {
    if (!obj(comm)) return null;
    const ids = [userId(comm.qq), userId(comm.uin)].filter(Boolean);
    const key = musicKey(comm.authst);
    if (ids.length > 1 && ids.some(function (v) { return v !== ids[0]; })) return null;
    return ids.length && key ? { id: ids[0], token: key, comm: comm } : null;
  }
  function decode(s) { try { return decodeURIComponent(String(s).replace(/\+/g, ' ')); } catch (_) { return ''; } }
  function parseData(request) {
    const raw = request && request.body;
    if (typeof raw === 'string' && raw.trim()) {
      try { const v = JSON.parse(raw); if (obj(v)) return v; } catch (_) {}
      const form = {};
      String(raw).split('&').forEach(function (part) {
        const i = part.indexOf('=');
        if (i > 0) form[decode(part.slice(0, i))] = decode(part.slice(i + 1));
      });
      if (form.data) { try { const v = JSON.parse(form.data); if (obj(v)) return v; } catch (_) {} }
    }
    return null;
  }
  function protocol(rpc) {
    if (!obj(rpc)) return null;
    if (rpc.module === DAILY_MODULE && rpc.method === 'doSignIn') return { field: 'code', already: 2 };
    if (rpc.module === 'UserGrow.UserGrowScore' && rpc.method === 'receive_score') return { field: 'retCode', already: 40001 };
    return null;
  }
  function identity(request, payload) {
    const cookie = header(request.headers, 'cookie');
    const fromCookie = cookieFields(cookie);
    const comm = commFields(payload && payload.comm);
    if (fromCookie && comm && (fromCookie.id !== comm.id || fromCookie.token !== comm.token)) {
      return { cookie: cookie, auth: null, ua: '', conflict: true };
    }
    const auth = comm || fromCookie;
    return { cookie: cookie, auth: auth, ua: header(request.headers, 'user-agent'), conflict: false };
  }
  function capture(request, enabled) {
    if (!enabled || !QQ_HOST.test(request.url || '')) return done();
    const payload = GATE.test(request.url || '') ? parseData(request) : null;
    const found = identity(request, payload);
    const rawCookie = found.cookie;
    if (found.conflict) return done();
    const existingCookie = read(COOKIE_KEY) || '';
    const cookieChanged = Boolean(rawCookie && rawCookie !== existingCookie);
    if (cookieChanged && !$persistentStore.write(rawCookie, COOKIE_KEY)) {
      log('Cookie存储失败。');
      return done();
    }
    if (!found.auth) {
      if (cookieChanged) notifyOnce('capture', '已捕获 QQ 音乐 Cookie', 'Cookie已保存，但只有与账号ID和音乐令牌匹配时才能用于签到。');
      return done();
    }
    const previous = readJSON(ACCOUNT_KEY);
    const keep = obj(previous) && previous.version === 5 && same(previous, found.auth);
    const data = keep ? previous : { version: 5, id: found.auth.id, token: found.auth.token, comm: null, cookie: '', ua: '', template: null };
    const before = keep ? JSON.stringify(normalizeObject(previous)) : '';
    if (found.auth.comm) data.comm = found.auth.comm;
    // 只把能与comm认证字段匹配的Cookie绑定到账户；不绑定身份不明的Cookie。
    const cAuth = cookieFields(rawCookie);
    if (rawCookie && cAuth && same(found.auth, cAuth)) data.cookie = rawCookie;
    if (found.ua) data.ua = found.ua;
    if (payload && GATE.test(request.url || '') && String(request.method).toUpperCase() === 'POST') {
      const keys = Object.keys(payload).filter(function (k) { return obj(payload[k]) && typeof payload[k].module === 'string' && typeof payload[k].method === 'string'; });
      if (keys.length === 1 && protocol(payload[keys[0]]) && typeof request.body === 'string') {
        const safeHeaders = {};
        Object.keys(request.headers || {}).forEach(function (k) {
          if (!/^(host|content-length|connection|accept-encoding|transfer-encoding|proxy-connection|keep-alive|te|trailer|upgrade)$/i.test(k)) safeHeaders[k] = request.headers[k];
        });
        data.template = { url: request.url, headers: safeHeaders, body: request.body, key: keys[0] };
      }
    }
    const unchanged = keep && before === JSON.stringify(normalizeObject(data));
    if (unchanged) return done();
    // 保留捕获到的完整comm登录上下文；只在比较时忽略易变追踪字段。
    if (!writeJSON(ACCOUNT_KEY, data)) { log('登录信息保存失败。'); return done(); }
    if (!keep) notifyOnce('capture', '已获取 QQ 音乐登录信息', '已识别到账号ID与音乐令牌并保存；无需再次手动签到。签到有效性需看服务器结果。');
    done();
  }
  function hash33(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = (h + (h << 5) + s.charCodeAt(i)) | 0;
    return h & 2147483647;
  }
  function dailyRequest(account) {
    if (account.template) {
      const t = account.template;
      if (GATE.test(t.url || '') && obj(t.headers) && typeof t.body === 'string') {
        try {
          const p = JSON.parse(t.body), rpc = p[t.key], spec = protocol(rpc);
          const auth = commFields(p.comm);
          if (spec && auth && same(account, auth)) return { request: { url: t.url, headers: t.headers, body: t.body }, key: t.key, spec: spec };
        } catch (_) {}
      }
    }
    let comm = account.comm;
    const auth = commFields(comm);
    if (!auth || !same(account, auth)) {
      const gtk = hash33(account.token);
      comm = { ct: 24, cv: 4747474, platform: 'yqq.json', chid: '0', uin: account.id,
        g_tk: gtk, g_tk_new_20200303: gtk, format: 'json', inCharset: 'utf-8', outCharset: 'utf-8', notice: 0, need_new_code: 1 };
    }
    const h = { 'Content-Type': 'application/json' };
    if (account.cookie) h.Cookie = account.cookie;
    if (account.ua) h['User-Agent'] = account.ua;
    return { request: { url: 'https://u.y.qq.com/cgi-bin/musicu.fcg', headers: h,
      body: JSON.stringify({ comm: comm, req_0: { module: DAILY_MODULE, method: 'doSignIn', param: { date: '' } } }) },
      key: 'req_0', spec: { field: 'code', already: 2 } };
  }
  function num(x) {
    if (typeof x === 'number' && isFinite(x)) return x;
    return typeof x === 'string' && /^-?\d+$/.test(x) ? Number(x) : null;
  }
  function outcome(title, body) {
    log(title + '；' + body);
    notifyOnce('result', title, body);
  }
  function run() {
    const account = readJSON(ACCOUNT_KEY);
    if (!obj(account) || account.version !== 5 || !userId(account.id) || !musicKey(account.token)) {
      outcome('尚未获取可用登录信息', '打开QQ音乐主页以抓取；游客Cookie不等于有效登录凭据。');
      return done();
    }
    const req = dailyRequest(account), options = req.request;
    options.timeout = 20;
    options['auto-redirect'] = false;
    $httpClient.post(options, function (error, response, text) {
      try {
        if (error) { outcome('QQ音乐签到请求失败', '请检查网络；没有自动重试。'); return; }
        if (Number(response && response.status) !== 200) { outcome('QQ音乐签到未成功', 'HTTP状态异常；请检查网络或登录状态。'); return; }
        let root;
        try { root = JSON.parse(text); } catch (_) { outcome('QQ音乐签到响应无法识别', '服务器未返回JSON。'); return; }
        const node = obj(root) ? root[req.key] : null;
        if (!obj(root) || num(root.code) !== 0 || !obj(node) || num(node.code) !== 0) {
          outcome('QQ音乐签到未确认', '接口或登录信息可能已变化；若接口要求客户端签名，Cookie无法推导该签名。'); return;
        }
        const data = node.data;
        const code = obj(data) ? num(data[req.spec.field]) : null;
        if (code === 0) outcome('QQ音乐签到成功', '服务器确认普通日签成功。');
        else if (code === req.spec.already) outcome('QQ音乐今日已签到', '服务器确认今日已签到。');
        else outcome('QQ音乐签到未确认', '业务返回码=' + (code === null ? '缺失' : code) + '。');
      } catch (_) { outcome('QQ音乐签到处理异常', '已省略凭据与原始响应。'); }
      finally { done(); }
    });
  }
  try {
    const args = {};
    String(typeof $argument === 'string' ? $argument : '').split('&').filter(Boolean).forEach(function (part) {
      const i = part.indexOf('=');
      if (i > 0) { try { args[decode(part.slice(0, i))] = decode(part.slice(i + 1)); } catch (_) {} }
    });
    const enabled = args.CaptureCookie === undefined || args.CaptureCookie === 'true';
    if (args.CaptureCookie !== undefined && args.CaptureCookie !== 'true' && args.CaptureCookie !== 'false') return done();
    // 防止旧版遗留http-response规则再次触发或重复通知。
    if (typeof $response !== 'undefined') return done();
    if (typeof $request !== 'undefined') capture($request, enabled);
    else run();
  } catch (_) { log('脚本处理失败；已隐藏凭据和响应内容。'); done(); }
})();
