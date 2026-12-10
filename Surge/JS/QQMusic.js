/*
 * QQ 音乐普通每日积分签到
 * 模块参数：cookie=auto/true/false、protocol=auto/modern/legacy、notify=true/false。
 * cookie=auto 持续获取至签到验证成功；true持续获取；false停止获取。
 * 普通主页请求可保存凭据；捕获到带身份的comm.authst时可尝试构造较新日签。
 * 构造请求不生成客户端签名，接口若强制签名可能失败。
 * 支持 music.actCenter.DaysignactSvr / doSignIn 与旧积分接口。
 * 保存并重放真实请求，不自动构造登录或签名。
 * 抓取：登录后打开QQ音乐主页/我的页并刷新，不需要手动签到。
 * 单账号；新抓取会覆盖旧账号。凭据仅写入 Surge 本地存储。
 * 参考接口：https://github.com/chavyleung/scripts/tree/master/qqmusic
 * 原实现已于 2020 年停止维护；未验证当前客户端真实账号。
 */
(function () {
  'use strict';
  const TITLE = 'QQ 音乐签到';
  const KEY = 'minis.qqmusic.checkin.v1';
  const CREDENTIAL = 'minis.qqmusic.credentials.v2';
  const HOMELOCK = 'minis.qqmusic.capture.lock.v2';
  const HOMES = /^https:\/\/(?:[a-z0-9-]+\.)*y\.qq\.com(?::443)?\//i;
  const PROTOCOLS = [
    { module: 'UserGrow.UserGrowScore', method: 'receive_score', field: 'retCode', duplicate: 40001 },
    { module: 'music.actCenter.DaysignactSvr', method: 'doSignIn', field: 'code', duplicate: 2 }
  ];
  const ENDPOINT = /^https:\/\/(?:u|u6)\.y\.qq\.com\/cgi-bin\/music[us]\.fcg(?:\?|$)/i;
  function protocol(rpc) {
    return PROTOCOLS.filter(function (p) {
      return rpc && rpc.module === p.module && rpc.method === p.method;
    })[0];
  }
  const LOCK = HOMELOCK;
  let ended = false;
  let settings = null;
  function argumentsConfig() {
    const args = {};
    const raw = typeof $argument === 'string' ? $argument : '';
    raw.split('&').filter(Boolean).forEach(function (pair) {
      const index = pair.indexOf('=');
      if (index < 0) throw new Error('argument');
      const key = decodeURIComponent(pair.slice(0, index));
      args[key] = decodeURIComponent(pair.slice(index + 1));
    });
    const config = { cookie: args.cookie || 'true', protocol: args.protocol || 'auto', notify: args.notify || 'true', diagnostic: args.diagnostic || 'false', action: args.action || 'run' };
    if (['auto', 'true', 'false'].indexOf(config.cookie) < 0 ||
        ['auto', 'modern', 'legacy'].indexOf(config.protocol) < 0 ||
        ['true', 'false'].indexOf(config.notify) < 0 ||
        ['true', 'false'].indexOf(config.diagnostic) < 0 ||
        ['run', 'status'].indexOf(config.action) < 0) throw new Error('argument');
    return config;
  }
  function accepted(spec) {
    return settings.protocol === 'auto' || (settings.protocol === 'modern' ? spec.field === 'code' : spec.field === 'retCode');
  }
  function captureEnabled() {
    if (settings.cookie === 'false') return false;
    if (settings.cookie === 'true') {
      if ($persistentStore.read(LOCK) === 'true') $persistentStore.write('false', LOCK);
      return true;
    }
    return $persistentStore.read(LOCK) !== 'true';
  }
  function credentialSummary(headers, body) {
    const hasCookie = Object.keys(headers).some(function (key) {
      return key.toLowerCase() === 'cookie' && typeof headers[key] === 'string' && headers[key].trim();
    });
    const comm = object(body.comm) ? body.comm : {};
    const hasAuth = ['authst', 'musickey', 'qm_keyst', 'qqmusic_key', 'music_key'].some(function (key) {
      return typeof comm[key] === 'string' && comm[key].length > 0;
    });
    return (hasCookie ? 'Cookie 已获取' : '未发现 Cookie 头') + '；' + (hasAuth ? 'comm 登录字段已获取' : '未发现常见 comm 登录字段');
  }

  function done() {
    if (!ended) { ended = true; $done({}); }
  }
  function notify(title, text) {
    if (settings && settings.notify === 'false') return;
    $notification.post(TITLE, title, text || '');
  }
  function record(message) { console.log('[' + TITLE + '] ' + message); }
  function trace(message) {
    if (settings && settings.diagnostic === 'true') record('获取诊断：' + message);
  }
  function skip(message) { trace(message); return done(); }
  function statusOnly() {
    let saved;
    try { saved = JSON.parse($persistentStore.read(KEY) || 'null'); } catch (_) {}
    const payload = object(saved) ? parseBody(saved.body) : null;
    const rpc = payload ? operation(payload) : null;
    const usable = object(saved) && saved.version === 1 && ENDPOINT.test(saved.url || '') &&
      object(saved.headers) && rpc && rpc.keys.length === 1 && rpc.targets.length === 1 && saved.responseKey === rpc.targets[0];
    const locked = $persistentStore.read(LOCK) === 'true';
    const cred = readJSON(CREDENTIAL);
    const message = '主页凭据=' + (object(cred) ? (strongComm(cred.comm) ? 'comm已保存' : 'Cookie已保存') : '未获取') + '；cookie=' + settings.cookie + '；protocol=' + settings.protocol +
      '；自动锁=' + (locked ? '已锁定' : '未锁定') +
      '；签到请求=' + (usable ? '已保存（不代表仍有效）' : '无可用记录') +
      '。重新获取请设 cookie=true。本次只检查状态，未联网签到。';
    record(message);
    $notification.post(TITLE, '获取状态', message);
    done();
  }
  function object(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }
  function parseBody(body) {
    if (typeof body !== 'string' || !body.trim()) return null;
    try {
      const value = JSON.parse(body);
      if (object(value)) return value;
    } catch (_) {}
    // 部分客户端使用 application/x-www-form-urlencoded 的 data 字段。
    const pairs = body.split('&');
    for (let i = 0; i < pairs.length; i++) {
      const index = pairs[i].indexOf('=');
      if (index < 0) continue;
      try {
        const name = decodeURIComponent(pairs[i].slice(0, index).replace(/\+/g, ' '));
        if (name !== 'data') continue;
        const text = decodeURIComponent(pairs[i].slice(index + 1).replace(/\+/g, ' '));
        const value = JSON.parse(text);
        return object(value) ? value : null;
      } catch (_) { return null; }
    }
    return null;
  }
  function operation(body) {
    const keys = Object.keys(body).filter(function (key) {
      const value = body[key];
      return object(value) && typeof value.module === 'string' && typeof value.method === 'string';
    });
    const targets = keys.filter(function (key) {
      return Boolean(protocol(body[key]));
    });
    return { keys: keys, targets: targets };
  }
  function cleanHeaders(headers) {
    const result = {};
    Object.keys(headers || {}).forEach(function (name) {
      // 连接和长度等字段由 Surge 重建，保留 Cookie 和业务签名等字段。
      if (!/^(?:host|:.*|content-length|connection|proxy-connection|accept-encoding|transfer-encoding|keep-alive|te|trailer|upgrade)$/i.test(name)) {
        result[name] = headers[name];
      }
    });
    return result;
  }
  function readJSON(key) {
    try { return JSON.parse($persistentStore.read(key) || 'null'); } catch (_) { return null; }
  }
  function cookieInfo(headers) {
    let text = '';
    Object.keys(headers || {}).forEach(function (name) {
      if (name.toLowerCase() === 'cookie' && typeof headers[name] === 'string') text = headers[name];
    });
    const fields = {};
    text.split(';').forEach(function (part) {
      const i = part.indexOf('=');
      if (i > 0) fields[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    });
    const token = fields.qm_keyst || fields.qqmusic_key || fields.music_key || '';
    const id = fields.qqmusic_uin || fields.uin || '';
    return { text: text, token: token, id: String(id).replace(/^o(?=\d)/, '') };
  }
  function commIdentity(comm) {
    if (!object(comm)) return '';
    const id = comm.qq || comm.uin || '';
    return String(id).replace(/^o(?=\d)/, '');
  }
  function strongComm(comm) {
    return object(comm) && typeof comm.authst === 'string' && comm.authst.length > 0 &&
      comm.authst !== '0' && /^\d+$/.test(commIdentity(comm)) && Number(commIdentity(comm)) > 0;
  }
  function saveHomeCredential(request, payload) {
    if (!HOMES.test(request.url || '')) return false;
    const info = cookieInfo(request.headers);
    const comm = payload && object(payload.comm) ? payload.comm : null;
    const strong = strongComm(comm);
    if (!strong && (!info.token || info.token === '0')) {
      trace('主页请求未携带可识别的音乐登录凭据；未保存游客Cookie。');
      return false;
    }
    const previous = readJSON(CREDENTIAL);
    // 已存完整comm时，相同Cookie的后续普通请求不降低为Cookie-only。
    if (!strong && object(previous) && strongComm(previous.comm) && previous.cookie === info.text) return true;
    const data = { version: 2, cookie: info.text, comm: strong ? comm : null,
      identity: strong ? commIdentity(comm) : info.id, capturedAt: new Date().toISOString() };
    const unchanged = object(previous) && previous.cookie === data.cookie && JSON.stringify(previous.comm) === JSON.stringify(data.comm);
    if (unchanged) return true;
    if (!$persistentStore.write(JSON.stringify(data), CREDENTIAL)) {
      notify('登录凭据保存失败', '请检查Surge本地存储后重新打开QQ音乐。');
      return false;
    }
    record(strong ? '已从普通请求保存comm登录凭据。' : '已从普通请求保存音乐Cookie。');
    // 首次获取或认证内容变化时通知，不输出任何凭据值。
    notify(strong ? '主页登录凭据已获取' : '主页Cookie已获取', strong ?
      '不需要再次手动签到。可运行QQMusic-Daily尝试普通日签；该接口若要求新签名仍可能失败。' :
      'Cookie已单独保存，不需要点击签到。目前尚缺可用于构造日签的comm登录信息；请打开主页/我的页刷新。');
    return true;
  }
  function generatedRequest(cred) {
    if (!object(cred) || !strongComm(cred.comm)) return null;
    const headers = { 'Content-Type': 'application/json' };
    if (cred.cookie) headers.Cookie = cred.cookie;
    return { version: 1, url: 'https://u.y.qq.com/cgi-bin/musicu.fcg', headers: headers,
      body: JSON.stringify({ comm: cred.comm, req_0: { module: 'music.actCenter.DaysignactSvr', method: 'doSignIn', param: { date: '' } } }),
      responseKey: 'req_0', capturedAt: cred.capturedAt, generated: true };
  }
  function capture(request) {
    if (!captureEnabled()) return skip(settings.cookie === 'false' ? 'cookie=false，获取已关闭。' : 'cookie=auto 且自动锁已开启；重新获取请设 cookie=true。');
    if (!HOMES.test(request.url || '')) return skip('非QQ音乐域名。');
    const body = parseBody(request.body);
    saveHomeCredential(request, body);
    if (!ENDPOINT.test(request.url || '')) return done();
    if (String(request.method).toUpperCase() !== 'POST') return done();
    if (!body) return skip(typeof request.body !== 'string' || !request.body.trim() ? '请求体为空或不是字符串。检查requires-body及是否为二进制传输。' : '请求体不是支持的JSON或表单data格式。');
    const rpc = operation(body);
    if (!rpc.targets.length) return skip('请求可解析，但不含两种已适配签到RPC；检测到RPC数量=' + rpc.keys.length + '。普通页面请求不会保存为签到请求。');
    if (!accepted(protocol(body[rpc.targets[0]]))) return skip('检测到签到接口，但与protocol参数不符；尝试protocol=auto。');
    // 签名可能覆盖整个请求，既不拆分批量请求，也不重放其他业务操作。
    if (rpc.keys.length !== 1 || rpc.targets.length !== 1) {
      trace('签到与其他RPC合并，拒绝整批重放。');
      notify('未保存：签到与其他操作合并', '当前请求包含多个业务操作，无法安全单独重放。请尝试重新打开签到页；仍如此则需适配该版本。');
      return done();
    }
    const data = {
      version: 1,
      url: request.url,
      headers: cleanHeaders(request.headers),
      body: request.body,
      responseKey: rpc.targets[0],
      requestId: typeof request.id === 'string' ? request.id : '',
      verified: false,
      capturedAt: new Date().toISOString()
    };
    if (!$persistentStore.write(JSON.stringify(data), KEY)) {
      trace('持久化保存失败。');
      notify('保存失败', 'Surge 本地存储写入失败，请检查后重试。');
      return done();
    }
    notify('已保存签到请求', credentialSummary(data.headers, body) + '。等待手动签到响应确认；未确认时可手动运行 QQMusic-Daily 验证。');
    record('签到请求已保存；未记录凭据内容。');
    done();
  }
  function number(value) {
    if (typeof value === 'number' && isFinite(value)) return value;
    if (typeof value === 'string' && /^-?\d+$/.test(value)) return Number(value);
    return null;
  }
  function codeLabel(value) {
    const parsed = number(value);
    return parsed === null ? '缺失或格式变化' : String(parsed);
  }
  function resultText(data) {
    const fields = [ ['totalDays', '累计签到', ' 天'], ['todayScore', '今日积分 +', ''], ['tomrrowScore', '明日积分 +', ''] ];
    return fields.map(function (field) {
      const n = number(data[field[0]]);
      return n === null ? '' : field[1] + n + field[2];
    }).filter(Boolean).join('；') || '服务器已确认签到成功。';
  }
  function confirmCapture(saved) {
    if (settings.cookie === 'false') return '';
    saved.verified = true;
    saved.verifiedAt = new Date().toISOString();
    if (!saved.generated && !$persistentStore.write(JSON.stringify(saved), KEY)) return '验证状态保存失败。';
    if (settings.cookie === 'auto') {
      return $persistentStore.write('true', LOCK) ? '已自动停止获取，定时签到保持启用。' : '自动停止获取失败，可将 cookie 改为 false。';
    }
    return '持续获取已开启；可将 cookie 改为 false 关闭。';
  }
  function captureResponse(request, response) {
    if (!captureEnabled()) return skip('响应验证已关闭或auto已锁定。');
    if (!ENDPOINT.test(request.url || '')) return skip('响应URL不匹配。');
    let saved;
    try { saved = JSON.parse($persistentStore.read(KEY) || 'null'); } catch (_) { return done(); }
    // 响应阶段无法访问原始请求体，用 Surge 的请求 ID 精确关联。
    if (!object(saved) || !saved.requestId || saved.requestId !== request.id || saved.url !== request.url) return skip('本响应不对应最后保存的签到请求，或缺少请求ID；普通响应会正常跳过。');
    const body = parseBody(saved.body);
    const spec = body && protocol(body[saved.responseKey]);
    if (!spec || !accepted(spec)) return done();
    let result;
    try { result = JSON.parse(response.body); } catch (_) {
      notify('请求已获取，手动签到未确认', '响应不是 JSON。请检查 QQ 音乐签到结果后手动运行任务验证。');
      return done();
    }
    const node = object(result) ? result[saved.responseKey] : null;
    const ret = object(node) && object(node.data) ? number(node.data[spec.field]) : null;
    if (Number(response.status) === 200 && object(result) && number(result.code) === 0 &&
        object(node) && number(node.code) === 0 && (ret === 0 || ret === spec.duplicate)) {
      notify('Cookie / 签到请求验证通过', (ret === 0 ? '手动签到成功。' : '今日已签到。') + confirmCapture(saved));
      record('手动签到响应已确认；未记录凭据。');
    } else {
      notify('请求已获取，手动签到未确认', '请检查账号登录状态和 App 内签到结果，暂不自动关闭获取。');
    }
    done();
  }
  function run() {
    const cred = readJSON(CREDENTIAL);
    let saved = readJSON(KEY);
    let useGenerated = !saved;
    if (object(cred) && saved) {
      const oldBody = parseBody(saved.body);
      const oldCookie = cookieInfo(saved.headers).text;
      if (strongComm(cred.comm)) {
        const oldComm = oldBody && oldBody.comm;
        // 不将新账号/新token拼接到旧签名请求。改为独立构造新日签。
        useGenerated = !strongComm(oldComm) || commIdentity(oldComm) !== commIdentity(cred.comm) || oldComm.authst !== cred.comm.authst;
      } else if (cred.cookie && oldCookie !== cred.cookie) {
        notify('Cookie已获取，不能复用旧签到请求', '新旧凭据不同，为避免跨账号操作，需继续打开主页/我的页获取comm登录字段。');
        return done();
      }
    }
    if (useGenerated) {
      if (settings.protocol === 'legacy') {
        notify('旧接口需要原始请求', '主页凭据构造目前只支持modern日签，请将protocol设为auto或modern。');
        return done();
      }
      saved = generatedRequest(cred);
      if (!saved) {
        notify(object(cred) ? 'Cookie已获取，日签凭据尚不完整' : '尚未获取登录凭据',
          '无需再次手动签到。请启用cookie=true并登录后刷新主页/我的页；需捕获带账号身份的comm.authst才能构造日签。');
        return done();
      }
      record('使用主页comm尝试较新普通日签；未生成客户端签名。');
    }
    const payload = object(saved) ? parseBody(saved.body) : null;
    const rpc = payload ? operation(payload) : null;
    if (!object(saved) || saved.version !== 1 || !ENDPOINT.test(saved.url || '') ||
        !object(saved.headers) || !rpc || rpc.keys.length !== 1 || rpc.targets.length !== 1 ||
        saved.responseKey !== rpc.targets[0]) {
      notify('保存的请求格式不支持', '请重新手动签到获取请求；若仍失败，当前 App 版本可能已更换接口。');
      return done();
    }
    const selected = protocol(payload[saved.responseKey]);
    if (!accepted(selected)) {
      notify('已保存接口与参数不符', '请将 protocol 设为 auto，或启用 Cookie 获取后在所选签到入口重新获取。');
      return done();
    }
    record('开始执行签到；凭据和原始响应不会写入日志。');
    $httpClient.post({
      url: saved.url,
      headers: cleanHeaders(saved.headers),
      body: saved.body,
      timeout: 20,
      'auto-redirect': false
    }, function (error, response, text) {
      try {
        if (error) {
          notify('网络请求失败', '请检查网络后手动重试。为避免重复提交，本脚本不会自动重试。');
          record('网络错误；已省略可能包含凭据的错误原文。');
          return;
        }
        const status = Number(response && response.status);
        if (status !== 200) {
          notify('签到失败：HTTP ' + (isFinite(status) ? status : '未知'), '请检查连接或重新手动签到更新登录信息。');
          return;
        }
        let result;
        try { result = JSON.parse(text); } catch (_) {
          notify('响应格式不支持', '服务器未返回 JSON，可能需要重新登录，或接口已变化。');
          return;
        }
        const node = object(result) ? result[saved.responseKey] : null;
        if (!object(result) || number(result.code) !== 0 || !object(node) || number(node.code) !== 0) {
          const label = '顶层 code=' + codeLabel(result && result.code) + '；业务 code=' + codeLabel(node && node.code);
          notify('接口未确认成功', label + '。登录信息或请求签名可能已过期，请重新手动签到获取。');
          record(label);
          return;
        }
        const data = node.data;
        const spec = protocol(payload[saved.responseKey]);
        const ret = object(data) ? number(data[spec.field]) : null;
        if (ret === 0) {
          notify('签到成功', (spec.field === 'retCode' ? resultText(data) : '服务器已确认普通日签成功。') + ' ' + confirmCapture(saved));
          record('服务器返回 ' + spec.field + '=0。');
        } else if (ret === spec.duplicate) {
          notify('今日已签到', '服务器返回重复签到，无需再次操作。' + confirmCapture(saved));
          record('服务器返回 ' + spec.field + '=' + spec.duplicate + '。');
        } else {
          const label = spec.field + '=' + codeLabel(data && data[spec.field]);
          notify('接口未确认成功', label + '。请重新手动签到获取；若仍失败，可能需要适配当前接口。');
          record(label);
        }
      } catch (_) {
        notify('处理签到结果失败', '请重新获取请求。未将原始响应或凭据写入日志。');
      } finally { done(); }
    });
  }
  try {
    settings = argumentsConfig();
    trace('脚本已触发；阶段=' + (typeof $response !== 'undefined' ? '响应' : typeof $request !== 'undefined' ? '请求' : '手动或定时') + '；cookie=' + settings.cookie + '；protocol=' + settings.protocol);
    if (typeof $request === 'undefined' && settings.action === 'status') return statusOnly();
    if (typeof $response !== 'undefined' && typeof $request !== 'undefined') captureResponse($request, $response);
    else if (typeof $request !== 'undefined') capture($request);
    else run();
  } catch (_) {
    notify('脚本运行失败或参数无效', 'cookie=auto/true/false；protocol=auto/modern/legacy；notify=true/false。请检查脚本路径和参数。');
    done();
  }
})();
