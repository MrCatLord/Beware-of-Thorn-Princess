
/**
 * BiliDaily.js
 * Surge B站每日任务整合版
 *
 * 功能：
 * 1. 自动获取Cookie
 * 2. 登录状态检查
 * 3. 每日任务状态检查
 * 4. 自动获取热门视频
 * 5. 自动分享热门视频
 * 6. 自动投币热门视频（0-5）
 * 7. 直播签到
 * 8. 银瓜子兑换状态检查
 *
 * 兼容 Surge JavaScript 环境
 */

const STORE_KEY = "BILI_AUTO_COOKIE";

let navMid = 0;
let logs = [];

function log(msg) {
  logs.push(msg);
  console.log("[B站签到] " + msg);
}

function finish() {
  $done({});
}

function notify(title, body) {
  $notification.post("B站每日签到", title, body);
}

// ====================
// 参数解析
// ====================

function parseArgs() {
  const p = ($argument || "").split("|");

  return {
    mode: p[0] || "",

    capture: p[1] === "true",

    coinNum: Math.max(
      0,
      Math.min(5, parseInt(p[1], 10) || 0)
    ),

    watch: p[2] === "true",
    share: p[3] === "true",
    coin: p[4] === "true",
    live: p[5] === "true",
    silver: p[6] === "true"
  };
}

const cfg = parseArgs();

// ====================
// Cookie自动获取
// ====================


function saveCookie() {
  try {
    if (!$request || !$request.headers) {
      console.log("[B站Cookie] 请求信息不存在");
      $done({});
      return;
    }

    const url = $request.url || "";

    if (!url.includes(
      "api.bilibili.com/x/web-interface/nav"
    )) {
      $done({});
      return;
    }

    const headers = $request.headers;

    const raw =
      headers.Cookie ||
      headers.cookie ||
      "";

    const allowed = [
      "SESSDATA",
      "bili_jct",
      "DedeUserID",
      "DedeUserID__ckMd5",
      "sid"
    ];

    const result = [];

    raw.split(";").forEach(item => {
      const p = item.trim().split("=");
      const key = p.shift();

      if (allowed.includes(key) && p.length) {
        result.push(key + "=" + p.join("="));
      }
    });

    const cookie = result.join("; ");

    if (
      cookie.includes("SESSDATA=") &&
      cookie.includes("bili_jct=")
    ) {
      $persistentStore.write(
        cookie,
        "BILI_AUTO_COOKIE"
      );

      console.log("[B站Cookie] 获取并保存成功");
    } else {
      console.log(
        "[B站Cookie] 请求中没有完整Web登录Cookie"
      );
    }

  } catch (e) {
    console.log("[B站Cookie] 获取异常：" + e);
  }

  $done({});
}

// ====================
// HTTP请求
// ====================

function request(method, url, cookie, body) {
  return new Promise(resolve => {
    const options = {
      url: url,

      headers: {
        Cookie: cookie,
        "User-Agent": "Mozilla/5.0",
        Referer: "https://www.bilibili.com/"
      },

      timeout: 20000
    };

    if (body !== undefined) {
      options.headers["Content-Type"] =
        "application/x-www-form-urlencoded";

      options.body = body;
    }

    $httpClient[method](
      options,
      (error, response, data) => {
        if (error) {
          resolve({
            code: -1,
            message: String(error)
          });
          return;
        }

        try {
          resolve(JSON.parse(data));
        } catch (e) {
          resolve({
            code: -1,
            message: "JSON解析失败"
          });
        }
      }
    );
  });
}

function encode(data) {
  return Object.keys(data)
    .map(k =>
      encodeURIComponent(k) +
      "=" +
      encodeURIComponent(data[k])
    )
    .join("&");
}

function getCsrf(cookie) {
  const m = cookie.match(/bili_jct=([^;]+)/);

  return m ? m[1] : "";
}

// ====================
// 获取热门视频
// ====================

async function getPopularVideos(cookie) {
  const r = await request(
    "get",
    "https://api.bilibili.com/x/web-interface/popular?ps=50&pn=1",
    cookie
  );

  if (
    r.code !== 0 ||
    !r.data ||
    !r.data.list
  ) {
    log("热门视频获取失败：" + r.message);
    return [];
  }

  const videos = r.data.list.filter(v =>
    v.aid &&
    v.owner &&
    v.owner.mid !== 0 &&
    v.stat
  );

  log("成功获取热门视频：" + videos.length + "个");

  return videos;
}

// ====================
// 随机选择视频
// ====================

function shuffle(arr) {
  const list = arr.slice();

  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));

    [list[i], list[j]] =
      [list[j], list[i]];
  }

  return list;
}

// ====================
// 自动分享
// ====================

async function autoShare(cookie, videos) {
  if (!cfg.share) {
    log("分享任务已关闭");
    return;
  }

  if (!videos.length) {
    log("没有可分享的视频");
    return;
  }

  const video = shuffle(videos)[0];

  const r = await request(
    "post",
    "https://api.bilibili.com/x/web-interface/share/add",
    cookie,
    encode({
      aid: video.aid,
      csrf: getCsrf(cookie)
    })
  );

  if (r.code === 0) {
    log("分享成功：" + video.title);
  } else {
    log("分享失败：" + r.message);
  }
}

// ====================
// 自动投币
// ====================

async function autoCoin(cookie, videos) {
  if (!cfg.coin || cfg.coinNum <= 0) {
    log("投币任务已关闭");
    return;
  }

  const max = Math.min(
    5,
    Math.max(0, cfg.coinNum)
  );

  // 排除自己的投稿
  const candidates = shuffle(
    videos.filter(v =>
      v.owner.mid !== navMid
    )
  );

  let success = 0;

  for (const video of candidates) {
    if (success >= max) break;

    const r = await request(
      "post",
      "https://api.bilibili.com/x/web-interface/coin/add",
      cookie,
      encode({
        aid: video.aid,
        multiply: 1,
        select_like: 0,
        cross_domain: "true",
        csrf: getCsrf(cookie)
      })
    );

    if (r.code === 0) {
      success++;

      log(
        "投币成功：" +
        video.title +
        " AV" +
        video.aid
      );
    } else {
      log(
        "投币失败：" +
        video.title +
        "：" +
        r.message
      );
    }
  }

  log("投币完成：" + success + "/" + max);
}

// ====================
// 直播签到
// ====================

async function liveSign(cookie) {
  if (!cfg.live) {
    log("直播签到已关闭");
    return;
  }

  const r = await request(
    "get",
    "https://api.live.bilibili.com/xlive/web-ucenter/v1/sign/DoSign",
    cookie
  );

  if (r.code === 0) {
    log("直播签到成功");
  } else {
    log("直播签到：" + r.message);
  }
}

// ====================
// 银瓜子兑换状态
// ====================

async function silverCheck(cookie) {
  if (!cfg.silver) {
    log("银瓜子兑换已关闭");
    return;
  }

  const r = await request(
    "get",
    "https://api.live.bilibili.com/xlive/revenue/v1/wallet/getStatus",
    cookie
  );

  if (r.code === 0) {
    log(
      "银瓜子钱包状态：" +
      JSON.stringify(r.data)
    );
  } else {
    log("银瓜子状态查询失败：" + r.message);
  }
}

// ====================
// 每日任务查询
// ====================

async function checkReward(cookie) {
  const r = await request(
    "get",
    "https://api.bilibili.com/x/member/web/exp/reward",
    cookie
  );

  if (r.code !== 0) {
    log("每日任务查询失败：" + r.message);
    return;
  }

  const d = r.data;

  log("每日任务状态：");

  log("登录：" + (d.login ? "已完成" : "未完成"));
  log("观看：" + (d.watch ? "已完成" : "未完成"));
  log("分享：" + (d.share ? "已完成" : "未完成"));
  log("投币经验：" + d.coins);
}

// ====================
// 主任务
// ====================

async function main() {
  const cookie = $persistentStore.read(STORE_KEY);

  if (!cookie) {
    notify(
      "Cookie未获取",
      "请开启Cookie获取并登录B站"
    );

    finish();
    return;
  }

  const csrf = getCsrf(cookie);

  if (!csrf) {
    log("Cookie缺少CSRF");
    finish();
    return;
  }

  // 登录验证
  const nav = await request(
    "get",
    "https://api.bilibili.com/x/web-interface/nav",
    cookie
  );

  if (
    nav.code !== 0 ||
    !nav.data ||
    !nav.data.isLogin
  ) {
    notify(
      "登录失效",
      "请重新登录B站获取Cookie"
    );

    finish();
    return;
  }

  navMid = nav.data.mid;

  log("登录成功：" + nav.data.uname);
  log("硬币余额：" + nav.data.money);

  // 查询任务状态
  await checkReward(cookie);

  if (cfg.watch) {
    log("观看任务：请正常观看视频完成");
  }

  // 获取热门视频
  const videos = await getPopularVideos(cookie);

  // 自动分享
  await autoShare(cookie, videos);

  // 自动投币
  await autoCoin(cookie, videos);

  // 直播签到
  await liveSign(cookie);

  // 银瓜子钱包状态检查
  await silverCheck(cookie);

  // 再次检查任务
  await checkReward(cookie);

  notify(
    nav.data.uname + " 执行完毕",
    logs.slice(-8).join("\n")
  );

  finish();
}

// ====================
// 执行入口
// ====================

if (cfg.mode === "capture") {
  if (cfg.capture) {
    saveCookie();
  } else {
    finish();
  }
} else if (cfg.mode === "daily") {
  main().catch(error => {
    log("脚本异常：" + error);
    notify("执行异常", String(error));
    finish();
  });
} else {
  finish();
}