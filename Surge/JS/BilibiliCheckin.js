/**
 * B站每日签到 - Surge
 * 功能：登录(签到) / 观看 / 分享 / 投币，自动完成每日经验任务 (满 65 经验)
 *
 * 参数 (在模块里改，不要直接改这里)：
 *   CaptureCookie - 是否开启抓取 Cookie：true / false
 *   CoinCount     - 每日投币数量：0-5，0 = 不投币
 *   Notify        - 是否发送通知：true / false
 *
 * 抓 Cookie：开启 CaptureCookie 后，打开 B站 App 或网页版并保持登录，
 * 命中 api.bilibili.com 时自动保存，成功会弹通知，之后可把开关关掉。
 */

const STORE_KEY = "bili_cookie";

// ---------- 参数解析 ----------
function parseArgs() {
  const def = { CaptureCookie: true, CoinCount: 5, Notify: true };
  if (typeof $argument === "undefined" || !$argument) return def;
  // Surge 传入形式1：JSON
  try {
    const j = JSON.parse($argument);
    return { ...def, ...j };
  } catch (e) {}
  // Surge 传入形式2：CoinCount=5&CaptureCookie=true&Notify=true
  const out = { ...def };
  String($argument).split("&").forEach((kv) => {
    const [k, v] = kv.split("=");
    if (k && v !== undefined) out[k.trim()] = v.trim();
  });
  return out;
}
const args = parseArgs();
const CAPTURE = String(args.CaptureCookie) === "true";
const NOTIFY = String(args.Notify) !== "false";
let COIN = parseInt(args.CoinCount, 10);
if (isNaN(COIN)) COIN = 5;
COIN = Math.max(0, Math.min(5, COIN));

function notify(title, body) {
  if (NOTIFY) $notification.post(title, "", body);
  console.log(`${title}: ${body}`);
}
function getCookieVal(cookie, name) {
  const m = cookie.match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return m ? m[1] : "";
}

// ---------- 模式1：抓取 Cookie ----------
if (typeof $request !== "undefined") {
  if (!CAPTURE) {
    $done({});
  } else {
    const headers = $request.headers || {};
    const cookie = headers["Cookie"] || headers["cookie"] || "";
    // 必须包含登录关键字段才保存，避免存到游客 Cookie
    if (cookie && cookie.includes("SESSDATA") && cookie.includes("bili_jct") && cookie.includes("DedeUserID")) {
      const old = $persistentStore.read(STORE_KEY);
      if (old !== cookie) {
        $persistentStore.write(cookie, STORE_KEY);
        notify("B站 Cookie 抓取成功", "已保存，可在模块里关闭抓取开关");
      }
    }
    $done({});
  }
}
// ---------- 模式2：定时签到任务 ----------
else {
  const cookie = $persistentStore.read(STORE_KEY);
  if (!cookie) {
    notify("B站每日签到失败", "未抓到 Cookie，请开启抓取开关后打开 B站 App/网页登录一次");
    $done();
  } else {
    main(cookie).then(() => $done()).catch((e) => {
      notify("B站每日签到失败", String(e && e.message ? e.message : e));
      $done();
    });
  }
}

function req(options) {
  return new Promise((resolve, reject) => {
    const method = (options.method || "GET").toLowerCase();
    $httpClient[method](options, (err, resp, data) => {
      if (err) return reject(err);
      try { resolve(JSON.parse(data)); }
      catch (e) { reject(new Error("接口返回解析失败")); }
    });
  });
}

async function main(cookie) {
  const csrf = getCookieVal(cookie, "bili_jct");
  if (!csrf) throw new Error("Cookie 缺少 bili_jct，请重新抓取");
  const headers = {
    Cookie: cookie,
    "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    Referer: "https://www.bilibili.com/",
  };

  // 1. 登录状态（访问 nav 即完成每日登录）
  const nav = await req({ url: "https://api.bilibili.com/x/web-interface/nav", headers });
  if (!nav.data || !nav.data.isLogin) throw new Error("Cookie 已失效，请重新抓取");
  const uname = nav.data.uname;
  const level = nav.data.level_info ? nav.data.level_info.current_level : "?";
  const coins = nav.data.money != null ? nav.data.money : "?";

  // 2. 查询今日经验完成情况
  let reward = await req({ url: "https://api.bilibili.com/x/member/web/exp/reward", headers });
  let r = reward.data || {};
  const logs = [];
  if (r.login) logs.push("登录✓");
  if (r.watch) logs.push("观看✓");
  if (r.share) logs.push("分享✓");
  const alreadyCoined = Math.floor((r.coins || 0) / 10);
  logs.push(`已投币 ${alreadyCoined}/${COIN}`);

  // 3. 选一个视频用于观看/分享/投币
  let video = null;
  if (!r.watch || !r.share || alreadyCoined < COIN) {
    const rank = await req({ url: "https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all", headers });
    const list = (rank.data && rank.data.list) || [];
    if (list.length) {
      // 投币要避开自己投过的，随机抽一个即可（接口会返回已投状态时自动跳过靠重试）
      video = list[Math.floor(Math.random() * Math.min(10, list.length))];
    }
  }

  if (video) {
    const pages = await req({ url: `https://api.bilibili.com/x/player/pagelist?bvid=${video.bvid}`, headers });
    const cid = pages.data && pages.data[0] ? pages.data[0].cid : video.cid;

    // 观看
    if (!r.watch) {
      await req({
        url: "https://api.bilibili.com/x/click-interface/web/heartbeat",
        method: "POST",
        headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
        body: `aid=${video.aid}&bvid=${video.bvid}&cid=${cid}&mid=${nav.data.mid}&csrf=${csrf}&played_time=30&realtime=30&start_ts=${Math.floor(Date.now()/1000)}&type=3&dt=2&play_type=1`,
      }).catch(() => {});
      logs.push("观看已提交");
    }
    // 分享
    if (!r.share) {
      const s = await req({
        url: "https://api.bilibili.com/x/web-interface/share/add",
        method: "POST",
        headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
        body: `bvid=${video.bvid}&csrf=${csrf}`,
      }).catch(() => null);
      if (s && s.code === 0) logs.push("分享✓");
    }
    // 投币
    let need = COIN - alreadyCoined;
    let idx = 0;
    const rank2 = await req({ url: "https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all", headers }).catch(() => null);
    const candidates = (rank2 && rank2.data && rank2.data.list) || [video];
    while (need > 0 && idx < candidates.length) {
      const v = candidates[idx++];
      const c = await req({
        url: "https://api.bilibili.com/x/web-interface/coin/add",
        method: "POST",
        headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
        body: `aid=${v.aid}&multiply=1&select_like=1&cross_domain=true&csrf=${csrf}`,
      }).catch(() => null);
      if (c && c.code === 0) { need--; logs.push(`投币✓ ${v.bvid}`); }
      // code -104 = 今日投币达上限，-111 csrf，34005 已投过 -> 换下一个/结束
      if (c && c.code === -104) break;
    }
    if (COIN === 0) logs.push("投币已关闭(0)");
  }

  // 4. 复查经验
  reward = await req({ url: "https://api.bilibili.com/x/member/web/exp/reward", headers });
  r = reward.data || {};
  const expToday = (r.login ? 5 : 0) + (r.watch ? 10 : 0) + (r.share ? 5 : 0) + (r.coins || 0);

  notify(
    "B站每日签到完成",
    `${uname} · Lv${level} · 硬币 ${coins}\n今日经验 ${expToday}/65\n${logs.join(" · ")}`
  );
}