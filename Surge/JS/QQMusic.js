/*
 * QQ 音乐普通每日积分签到
 * Version: 1.1.0
 * 支持 music.actCenter.DaysignactSvr / doSignIn 与旧积分接口。
 * 保存并重放真实请求，不自动构造登录或签名。
 * 抓取：登录 QQ 音乐后手动签到一次；定时：每天 09:05。
 * 单账号；新抓取会覆盖旧账号。凭据仅写入 Surge 本地存储。
 * 参考接口：https://github.com/chavyleung/scripts/tree/master/qqmusic
 * 原实现已于 2020 年停止维护；未验证当前客户端真实账号。
 */
(function () {
  'use strict';
  const TITLE = 'QQ 音乐签到';
  const KEY = 'minis.qqmusic.checkin.v1';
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
  let ended = false;

  function done() {
    if (!ended) { ended = true; $done({}); }
  }
  function notify(title, text) {
    $notification.post(TITLE, title, text || '');
  }
  function record(message) { console.log('[' + TITLE + '] ' + message); }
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
  function capture(request) {
    if (!ENDPOINT.test(request.url || '') || String(request.method).toUpperCase() !== 'POST') return done();
    const body = parseBody(request.body);
    if (!body) return done();
    const rpc = operation(body);
    if (!rpc.targets.length) return done();
    // 签名可能覆盖整个请求，既不拆分批量请求，也不重放其他业务操作。
    if (rpc.keys.length !== 1 || rpc.targets.length !== 1) {
      notify('未保存：签到与其他操作合并', '当前请求包含多个业务操作，无法安全单独重放。请尝试重新打开签到页；仍如此则需适配该版本。');
      return done();
    }
    const data = {
      version: 1,
      url: request.url,
      headers: cleanHeaders(request.headers),
      body: request.body,
      responseKey: rpc.targets[0],
      capturedAt: new Date().toISOString()
    };
    if (!$persistentStore.write(JSON.stringify(data), KEY)) {
      notify('保存失败', 'Surge 本地存储写入失败，请检查后重试。');
      return done();
    }
    notify('已保存签到请求', '单账号模式，已替换此前记录。请在 Surge 手动运行一次签到任务，确认返回“签到成功”或“今日已签到”。');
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
  function run() {
    const raw = $persistentStore.read(KEY);
    if (!raw) {
      notify('尚未获取签到请求', '启用模块及 MITM，登录 QQ 音乐后手动签到一次，再运行此任务。');
      return done();
    }
    let saved;
    try { saved = JSON.parse(raw); } catch (_) {
      notify('保存的数据损坏', '请重新打开 QQ 音乐并手动签到以更新。');
      return done();
    }
    const payload = object(saved) ? parseBody(saved.body) : null;
    const rpc = payload ? operation(payload) : null;
    if (!object(saved) || saved.version !== 1 || !ENDPOINT.test(saved.url || '') ||
        !object(saved.headers) || !rpc || rpc.keys.length !== 1 || rpc.targets.length !== 1 ||
        saved.responseKey !== rpc.targets[0]) {
      notify('保存的请求格式不支持', '请重新手动签到获取请求；若仍失败，当前 App 版本可能已更换接口。');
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
          notify('签到成功', spec.field === 'retCode' ? resultText(data) : '服务器已确认普通日签成功。');
          record('服务器返回 ' + spec.field + '=0。');
        } else if (ret === spec.duplicate) {
          notify('今日已签到', '服务器返回重复签到，无需再次操作。');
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
    if (typeof $request !== 'undefined') capture($request);
    else run();
  } catch (_) {
    notify('脚本运行失败', '请检查 Surge 配置与脚本版本，再重新获取请求。');
    done();
  }
})();
