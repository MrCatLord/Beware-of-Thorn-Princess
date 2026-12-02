/**
 * B站每日签到 - Surge
 * 功能：登录(签到) / 观看 / 分享 / 投币，自动完成每日经验任务 (满 65 经验)
 *
 * 参数 (在模块里改，不要直接改这里)：
 *   CaptureCookie - 是否开启抓取 Cookie：true / false
 *   CoinCount     - 每日投币数量：0-5，0 = 不投币
 *   Notify        - 是否发送通知：true / false
 *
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
    if (cookie && cookie.includes("SESSDATA")) {
      const old = $persistentStore.read(STORE_KEY);
      if (old !== cookie) {
        $persistentStore.write(cookie, STORE_KEY);
        if (cookie.includes("bili_jct")) {
          notify("B站 Cookie 抓取成功 ✅", "完整 Cookie 已保存，可在模块里关闭抓取开关");
        } else {
          notify("B站 Cookie 已抓到但不完整 ⚠️", "缺 bili_jct，投币/分享会失败。请改用 Safari 打开 bilibili.com 网页版登录后刷新");
        }
      }
    } else {
      // 自检：脚本被触发了、但这次请求没带登录 Cookie。每天只提醒一次，避免刷屏
      const today = new Date().toDateString();
      if ($persistentStore.read("bili_debug_day") !== today) {
        $persistentStore.write(today, "bili_debug_day");
        notify("B站抓取脚本已触发，但没拿到登录 Cookie", "这说明模块/MITM 在工作，只是当前请求未登录。请用 Safari 打开 bilibili.com 登录并刷新，不要用 App");
      }
      console.log("B站抓取触发 URL: " + ($request.url || "") + " | Cookie头: " + (cookie ? cookie.slice(0, 80) : "(空)"));
    }
    $done({});
  }
}
// ---------- 模式2：定时/手动签到任务 ----------
else {
  // 一进来就通知：手动运行时先看到这条，说明脚本确实被启动了
  // v1 没这条 + 默认超时只有几秒，任务没跑完就被杀掉，看起来就像“没反应”
  notify("B站签到已启动", "正在执行，请稍等…");
  const cookie = $persistentStore.read(STORE_KEY);
  console.log("B站签到启动, Cookie长度: " + (cookie ? cookie.length : 0));
  if (!cookie) {
    notify("B站每日签到失败", "未读到 Cookie。注意：要在模块的脚本列表里运行，不要在脚本编辑器里点测试运行（测试运行读不到正式存储）");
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

  // 3. 选一个视频用于观看/分享/投币（排行榜只请求一次，复用给投币，避免超时）
  let video = null;
  let candidates = [];
  if (!r.watch || !r.share || alreadyCoined < COIN) {
    const rank = await req({ url: "https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all", headers });
    candidates = (rank.data && rank.data.list) || [];
    console.log("排行榜 code=" + rank.code + " 数量=" + candidates.length);
    if (candidates.length) {
      video = candidates[Math.floor(Math.random() * Math.min(10, candidates.length))];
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
    if (!candidates.length) candidates = [video];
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
