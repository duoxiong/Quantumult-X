/*
脚本名称：中国移动（10086）自动抓包 + 410000 静默自动续登 + 信息组件聚合查询
适配版本：ChinaMobile iOS 12.5.x（已基于真实 HAR 抓包端到端验证）
核心能力：
1. 全自动捕获完整 Cookie（JSESSIONID + UID + ticketID）与 autoLogin 续登信封，无需手动填 BoxJS
2. 遇到 410000（30 分钟空闲过期）自动调用 /biz-orange/LN/uamrandcodelogin/autoLogin 静默换发新 Cookie 并重试查询
3. 无需 20 分钟高频定时保活（零后台耗电），按需查询自动续登，长期有效（validityTerm 约 182 天）
4. 提供 https://api.example.com/10086/query 实时聚合接口（实时话费余额 + 流量 + 语音 + 可用积分）
使用说明：覆盖上传至 GitHub 后，在 QX「重写 -> 规则」点「全部更新」，打开一次中国移动 App 首页即可
更新时间：2026-12-13（v4：补齐网关四件套签名头 x-token / x-sign / x-time / x-nonce 与 Cookie 头，彻底解决 autoLogin 950101 请求参数缺失）

============ Quantumult X 配置 =============
[MITM]
hostname = client.app.coc.10086.cn, clientaccess.10086.cn, api.example.com

[rewrite_local]
# 入口 1：静默续登请求体捕获（自动保存 devToken / caid / 完整 autoLogin 信封）
^https:\/\/client\.app\.coc\.10086\.cn\/biz-orange\/LN\/uamrandcodelogin\/autoLogin$ url script-request-body https://raw.githubusercontent.com/duoxiong/Quantumult-X/refs/heads/main/rewrite/Cmcc_Keepalive.js
# 入口 2：验证码登录 / 静默续登响应头捕获最新 Set-Cookie
^https:\/\/client\.app\.coc\.10086\.cn\/biz-orange\/LN\/(uamthreenetworklogin|uamrandcodelogin)\/(login|autoLogin)$ url script-response-header https://raw.githubusercontent.com/duoxiong/Quantumult-X/refs/heads/main/rewrite/Cmcc_Keepalive.js
# 入口 3：App 冷启动保活捕获完整 Cookie + 设备信封
^https:\/\/client\.app\.coc\.10086\.cn\/biz-orange\/DN\/refreshSession$ url script-request-body https://raw.githubusercontent.com/duoxiong/Quantumult-X/refs/heads/main/rewrite/Cmcc_Keepalive.js
# 入口 4：App 首页/下拉刷新三接口兜底捕获完整 Cookie + 设备信封
^https:\/\/clientaccess\.10086\.cn\/biz-orange\/(BN\/realFeeQuery\/getRealFee|BH\/newPlanRemainQry\/getNewPlanRemainQry|BN\/payFeesQuery\/getPayFeesQueryInfo)$ url script-request-body https://raw.githubusercontent.com/duoxiong/Quantumult-X/refs/heads/main/rewrite/Cmcc_Keepalive.js
# 本地聚合查询接口（供「信息组件」读取实时余额 + 流量 + 语音 + 积分；遇 410000 自动静默重登）
^https:\/\/api\.example\.com\/10086\/query$ url script-analyze-echo-response https://raw.githubusercontent.com/duoxiong/Quantumult-X/refs/heads/main/rewrite/Cmcc_Keepalive.js

[task_local]
# 可选：每天早上 8 点做一次轻量巡检（已支持按需自动续登，也可直接关闭本任务以实现零后台耗电）
0 8 * * * https://raw.githubusercontent.com/duoxiong/Quantumult-X/refs/heads/main/rewrite/Cmcc_Keepalive.js, tag=中国移动会话巡检, img-url=https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/92/8b/03/928b0371-20fc-288b-e4e4-05f48b7082c2/AppIcon-0-0-1x_U007emarketing-0-7-0-0-85-220.png/144x144.png, enabled=false
*/

const STORE_KEY = "unified_cmcc_session_v3"
const COOKIE_PREVIEW_KEY = "unified_cmcc_cookie"
const SALT = "Leadeon/SecurityOrganization"
const LK = "tVkdaRWRY0ZkV1Vr"
const LSK = "RYV0hCV1lV25KYVJ"
const LIV = "VjFSQ1ZtVkQxRTlQ"
const BK = "bAIgvwAuA4tbDr9d"
const BSK = "GS7VelkJl5IT1uwQ"
const BIV = "9791027341711819"
const RSA_N = BigInt(
  "0x968e9acf9e59b4e2e1bb24266ee39043788a45f788ecdc5c971f4964c3267cf20afd3b7f029b68a9a9b65d77d0306b8319df0c174f3dd82ef3894a6c38e23634f6095a81901ad7e6650911c0910f12c7de50a6fcee3ae3563cc5985c46a965db2af49e94f69b62f67ff3d5c0f79782572375e5f8b44aa43c0ca6d48e8a969beb"
)

// ============================================================
// 纯 JS 加密/解密/RSA/签名（零外部依赖，兼容 QX / Surge / Loon）
// ============================================================
function u8(s) {
  if (s instanceof Uint8Array) return s
  const o = []
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i)
    if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1)
      if (d >= 0xdc00 && d < 0xe000) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00)
        i++
      }
    }
    if (c < 0x80) o.push(c)
    else if (c < 0x800) o.push(0xc0 | (c >> 6), 0x80 | (c & 63))
    else if (c < 0x10000) o.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
    else o.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
  }
  return new Uint8Array(o)
}

function u8s(b) {
  let s = ""
  for (let i = 0; i < b.length; ) {
    const c = b[i++]
    let cp
    if (c < 0x80) cp = c
    else if (c < 0xe0) cp = ((c & 31) << 6) | (b[i++] & 63)
    else if (c < 0xf0) cp = ((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63)
    else cp = ((c & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63)
    if (cp > 0xffff) {
      cp -= 0x10000
      s += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023))
    } else s += String.fromCharCode(cp)
  }
  return s
}

function toHex(b) {
  let s = ""
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, "0")
  return s
}

const B64A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
function b64(b) {
  let s = "", i = 0
  for (; i + 2 < b.length; i += 3) {
    const n = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2]
    s += B64A[(n >> 18) & 63] + B64A[(n >> 12) & 63] + B64A[(n >> 6) & 63] + B64A[n & 63]
  }
  if (i < b.length) {
    const n = (b[i] << 16) | ((i + 1 < b.length ? b[i + 1] : 0) << 8)
    s += B64A[(n >> 18) & 63] + B64A[(n >> 12) & 63] + (i + 1 < b.length ? B64A[(n >> 6) & 63] : "=") + "="
  }
  return s
}

function b64dec(s) {
  s = String(s).replace(/[^A-Za-z0-9+/]/g, "")
  const out = []
  let buf = 0, bits = 0
  for (let i = 0; i < s.length; i++) {
    const idx = B64A.indexOf(s[i])
    if (idx < 0) continue
    buf = (buf << 6) | idx
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((buf >> bits) & 0xff)
    }
  }
  return new Uint8Array(out)
}

function md5hex(input) {
  const msg = u8(input)
  const S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21]
  const K = []
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476
  const ml = msg.length, withOne = ml + 1, total = withOne + ((56 - (withOne % 64) + 64) % 64) + 8
  const m = new Uint8Array(total)
  m.set(msg)
  m[ml] = 0x80
  const bitLen = ml * 8, dv = new DataView(m.buffer)
  dv.setUint32(total - 8, bitLen >>> 0, true)
  dv.setUint32(total - 4, Math.floor(bitLen / 4294967296) >>> 0, true)
  for (let off = 0; off < total; off += 64) {
    const M = []
    for (let i = 0; i < 16; i++) M[i] = dv.getUint32(off + i * 4, true)
    let A = a0, B = b0, C = c0, D = d0
    for (let i = 0; i < 64; i++) {
      let F, g
      if (i < 16) { F = (B & C) | (~B & D); g = i }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16 }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16 }
      else { F = C ^ (B | ~D); g = (7 * i) % 16 }
      F = (F + A + K[i] + M[g]) >>> 0
      A = D; D = C; C = B
      const rot = (F << S[i]) | (F >>> (32 - S[i]))
      B = (B + rot) >>> 0
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0
  }
  const out = new Uint8Array(16), o = new DataView(out.buffer)
  o.setUint32(0, a0, true); o.setUint32(4, b0, true); o.setUint32(8, c0, true); o.setUint32(12, d0, true)
  return toHex(out)
}

const ASB = (() => {
  const s = new Uint8Array(256)
  let p = 1, q = 1
  do {
    p = (p ^ (p << 1) ^ (p & 0x80 ? 0x11b : 0)) & 0xff
    q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 0xff
    if (q & 0x80) q ^= 0x09
    const x = q ^ ((q << 1) | (q >>> 7)) ^ ((q << 2) | (q >>> 6)) ^ ((q << 3) | (q >>> 5)) ^ ((q << 4) | (q >>> 4))
    s[p] = (x ^ 0x63) & 0xff
  } while (p !== 1)
  s[0] = 0x63
  return s
})()
const AISB = (() => {
  const inv = new Uint8Array(256)
  for (let i = 0; i < 256; i++) inv[ASB[i]] = i
  return inv
})()
function xt(a) { return ((a << 1) ^ (a & 0x80 ? 0x11b : 0)) & 0xff }
function mul(a, b) {
  let r = 0
  for (let i = 0; i < 8; i++) {
    if (b & 1) r ^= a
    const hi = a & 0x80
    a = (a << 1) & 0xff
    if (hi) a ^= 0x1b
    b >>= 1
  }
  return r & 0xff
}
function expand128(key) {
  const Nk = 4, Nr = 10, w = new Uint8Array(16 * (Nr + 1))
  w.set(key)
  const rcon = [0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36]
  let i = Nk
  const t = new Uint8Array(4)
  while (i < 4 * (Nr + 1)) {
    for (let k = 0; k < 4; k++) t[k] = w[(i - 1) * 4 + k]
    if (i % Nk === 0) {
      const tmp = t[0]
      t[0] = ASB[t[1]] ^ rcon[i / Nk - 1]; t[1] = ASB[t[2]]; t[2] = ASB[t[3]]; t[3] = ASB[tmp]
    }
    for (let k = 0; k < 4; k++) w[i * 4 + k] = w[(i - Nk) * 4 + k] ^ t[k]
    i++
  }
  return { w, Nr }
}
function shiftRows(s) {
  const t = [s[0],s[5],s[10],s[15],s[4],s[9],s[14],s[3],s[8],s[13],s[2],s[7],s[12],s[1],s[6],s[11]]
  for (let i = 0; i < 16; i++) s[i] = t[i]
}
function invShiftRows(s) {
  const t = [s[0],s[13],s[10],s[7],s[4],s[1],s[14],s[11],s[8],s[5],s[2],s[15],s[12],s[9],s[6],s[3]]
  for (let i = 0; i < 16; i++) s[i] = t[i]
}
function mixCols(s) {
  for (let c = 0; c < 4; c++) {
    const o = c * 4, a0 = s[o], a1 = s[o + 1], a2 = s[o + 2], a3 = s[o + 3]
    s[o] = xt(a0) ^ (xt(a1) ^ a1) ^ a2 ^ a3
    s[o + 1] = a0 ^ xt(a1) ^ (xt(a2) ^ a2) ^ a3
    s[o + 2] = a0 ^ a1 ^ xt(a2) ^ (xt(a3) ^ a3)
    s[o + 3] = (xt(a0) ^ a0) ^ a1 ^ a2 ^ xt(a3)
  }
}
function invMixCols(s) {
  for (let c = 0; c < 4; c++) {
    const o = c * 4, a0 = s[o], a1 = s[o + 1], a2 = s[o + 2], a3 = s[o + 3]
    s[o] = mul(a0, 14) ^ mul(a1, 11) ^ mul(a2, 13) ^ mul(a3, 9)
    s[o + 1] = mul(a0, 9) ^ mul(a1, 14) ^ mul(a2, 11) ^ mul(a3, 13)
    s[o + 2] = mul(a0, 13) ^ mul(a1, 9) ^ mul(a2, 14) ^ mul(a3, 11)
    s[o + 3] = mul(a0, 11) ^ mul(a1, 13) ^ mul(a2, 9) ^ mul(a3, 14)
  }
}
function encBlock(st, w, Nr) {
  const s = st.slice()
  for (let k = 0; k < 16; k++) s[k] ^= w[k]
  for (let r = 1; r < Nr; r++) {
    for (let k = 0; k < 16; k++) s[k] = ASB[s[k]]
    shiftRows(s); mixCols(s)
    for (let k = 0; k < 16; k++) s[k] ^= w[r * 16 + k]
  }
  for (let k = 0; k < 16; k++) s[k] = ASB[s[k]]
  shiftRows(s)
  for (let k = 0; k < 16; k++) s[k] ^= w[Nr * 16 + k]
  return s
}
function decBlock(st, w, Nr) {
  const s = st.slice()
  for (let k = 0; k < 16; k++) s[k] ^= w[Nr * 16 + k]
  for (let r = Nr - 1; r >= 1; r--) {
    invShiftRows(s)
    for (let k = 0; k < 16; k++) s[k] = AISB[s[k]]
    for (let k = 0; k < 16; k++) s[k] ^= w[r * 16 + k]
    invMixCols(s)
  }
  invShiftRows(s)
  for (let k = 0; k < 16; k++) s[k] = AISB[s[k]]
  for (let k = 0; k < 16; k++) s[k] ^= w[k]
  return s
}
function encB64(plainStr, keyText, ivText) {
  const plainBytes = u8(plainStr), { w, Nr } = expand128(u8(keyText)), iv = u8(ivText)
  const pad = 16 - (plainBytes.length % 16), buf = new Uint8Array(plainBytes.length + pad)
  buf.set(plainBytes)
  for (let i = plainBytes.length; i < buf.length; i++) buf[i] = pad
  const out = new Uint8Array(buf.length)
  let prev = iv
  for (let i = 0; i < buf.length; i += 16) {
    const blk = buf.subarray(i, i + 16).slice()
    for (let k = 0; k < 16; k++) blk[k] ^= prev[k]
    const ct = encBlock(blk, w, Nr)
    out.set(ct, i)
    prev = ct
  }
  return b64(out)
}
function decStr(b64str, keyText, ivText) {
  const cipherBytes = b64dec(b64str), { w, Nr } = expand128(u8(keyText)), iv = u8(ivText)
  const out = new Uint8Array(cipherBytes.length)
  let prev = iv
  for (let i = 0; i < cipherBytes.length; i += 16) {
    const blk = cipherBytes.subarray(i, i + 16), pt = decBlock(blk.slice(), w, Nr)
    for (let k = 0; k < 16; k++) pt[k] ^= prev[k]
    out.set(pt, i)
    prev = blk
  }
  const pad = out[out.length - 1]
  return u8s(out.slice(0, out.length - (pad > 0 && pad <= 16 ? pad : 0)))
}

// RSA-1024 PKCS#1 v1.5 实时加密手机号（用于 autoLogin 静默续登）
function modpow(b, e, m) {
  let r = 1n
  b %= m
  while (e > 0n) {
    if (e & 1n) r = (r * b) % m
    e >>= 1n
    b = (b * b) % m
  }
  return r
}
function cellNumFor(tel) {
  // 使用北京时间（与服务器时区一致，避免设备时区非东八区时被判过期）
  const d = new Date(Date.now() + 8 * 3600 * 1000)
  const p = (x) => String(x).padStart(2, "0")
  const m = u8(
    "leadeon" +
      tel +
      d.getUTCFullYear() +
      p(d.getUTCMonth() + 1) +
      p(d.getUTCDate()) +
      p(d.getUTCHours()) +
      p(d.getUTCMinutes()) +
      p(d.getUTCSeconds())
  )
  const eb = [0, 2]
  while (eb.length < 128 - m.length - 1) eb.push(1 + Math.floor(Math.random() * 255))
  eb.push(0, ...m)
  const h = modpow(BigInt("0x" + toHex(eb)), 65537n, RSA_N).toString(16).padStart(256, "0")
  const o = new Uint8Array(128)
  for (let i = 0; i < 128; i++) o[i] = parseInt(h.substr(i * 2, 2), 16)
  return b64(o)
}

// ============================================================
// Cookie 合并、去重与持久化（完整保留 JSESSIONID + UID + ticketID）
// ============================================================
function readStore() {
  try {
    const raw = $prefs.valueForKey(STORE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch (e) {
    return null
  }
}

function writeStore(obj) {
  try {
    $prefs.setValueForKey(JSON.stringify(obj), STORE_KEY)
    if (obj && obj.cookie) {
      $prefs.setValueForKey(String(obj.cookie), COOKIE_PREVIEW_KEY)
    }
  } catch (e) {}
}

function mergeCookies(oldCookie, setCookieHeader) {
  if (!setCookieHeader) return oldCookie || ""
  const map = {}
  const parsePart = (str) => {
    // 兼容多条 Set-Cookie 合并为一个逗号分隔字符串的情况（避免 Expires 里的星期逗号被误切）
    const cleaned = String(str || "").replace(/expires=[^;]+/gi, "")
    cleaned
      .split(/(?:;|,\s*(?=[A-Za-z0-9_.-]+=))/)
      .forEach((seg) => {
        const idx = seg.indexOf("=")
        if (idx <= 0) return
        const k = seg.slice(0, idx).trim()
        const v = seg.slice(idx + 1).trim()
        if (!k || /^(path|domain|expires|max-age|secure|httponly|samesite|comment|version)$/i.test(k)) return
        map[k] = v
      })
  }
  parsePart(oldCookie)
  parsePart(setCookieHeader)
  return Object.keys(map)
    .map((k) => `${k}=${map[k]}`)
    .join("; ")
}

function cookieFingerprint(cookieStr) {
  const jsid = /JSESSIONID=([^;\s]+)/i.exec(cookieStr || "")?.[1] || ""
  const uid = /UID=([^;\s]+)/i.exec(cookieStr || "")?.[1] || ""
  return `${jsid}|${uid}`
}

function headerGet(headers, name) {
  if (!headers) return ""
  const target = name.toLowerCase()
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === target) return headers[k]
  }
  return ""
}

function tryDecryptReqEnvelope(rawBody, isLoginHost) {
  const raw = String(rawBody || "").trim()
  if (!raw) return null
  const tries = isLoginHost ? [[LK, LIV], [BK, BIV]] : [[BK, BIV], [LK, LIV]]
  for (const [k, iv] of tries) {
    try {
      const plain = decStr(raw, k, iv)
      const obj = JSON.parse(plain)
      if (obj && obj.ak && obj.xk) return obj
    } catch (e) {}
  }
  return null
}

// ============================================================
// 核心请求封装 + 410000 静默自动续登（autoLogin）
// ============================================================
async function postCmcc(session, url, fullPayload, useCookie = true) {
  const isLoginHost = url.indexOf("client.app.coc.10086.cn") >= 0
  const reqK = isLoginHost ? LK : BK
  const resK = isLoginHost ? LSK : BSK
  const iv = isLoginHost ? LIV : BIV

  const plain = JSON.stringify(fullPayload)
  const enc = encB64(plain, reqK, iv)
  const xs = md5hex(`${url}_${plain}_${SALT}`)

  const effectiveCookie = useCookie && session.cookie ? session.cookie : ""
  const urlPath = url.replace(/^https?:\/\/[^/?#]+/i, "").split("?")[0]
  const xTime = String(Date.now())
  const xNonce = String(Math.floor(Math.random() * 100000000)).padStart(8, "0")
  const xk = String(
    (fullPayload && fullPayload.xk) ||
      (session.autoLoginEnv && session.autoLoginEnv.xk) ||
      (session.envelope && session.envelope.xk) ||
      ""
  )
  const xToken = encB64(`${xk}_${urlPath}_${xTime}_${xNonce}`, BK, BIV)
  const jsid = (/JSESSIONID=([^;\s]+)/i.exec(effectiveCookie) || [])[1] || "null"
  const xSign = md5hex(`${xToken}_${xTime}_${xNonce}_${jsid}`)

  const headers = {
    "User-Agent": session.ua || "ChinaMobile/12.5.9 (iPhone; iOS 27.0.1; Scale/3.00)",
    "Accept-Language": "zh-Hans-CN;q=1",
    "Content-Type": "application/Json",
    "x-qen": isLoginHost ? "14" : "2",
    "x-time": xTime,
    "x-nonce": xNonce,
    "x-token": xToken,
    "x-sign": xSign,
    xs,
    Cookie: effectiveCookie,
  }

  const resp = await $task.fetch({
    url,
    method: "POST",
    headers,
    body: enc,
  })

  const sc = headerGet(resp.headers, "set-cookie")
  if (sc && /JSESSIONID=/i.test(sc)) {
    session.cookie = mergeCookies(useCookie ? session.cookie : "", sc)
    session.updatedAt = Date.now()
    writeStore(session)
  }

  let parsed = null
  const raw = String(resp.body || "").trim()
  try {
    parsed = JSON.parse(decStr(raw, resK, iv))
  } catch (e) {
    try {
      parsed = JSON.parse(raw)
    } catch (e2) {
      throw new Error("响应解密失败")
    }
  }
  return { data: parsed, setCookie: sc }
}

/**
 * 静默自动续登（当 Cookie 空闲 30 分钟返回 410000 时自动换发新 JSESSIONID + UID + ticketID）
 */
async function autoRelogin(session) {
  const url = "https://client.app.coc.10086.cn/biz-orange/LN/uamrandcodelogin/autoLogin"
  const baseEnv = session.autoLoginEnv || session.envelope || {}
  const savedReqBody = (session.autoLoginReqBody && Object.assign({}, session.autoLoginReqBody)) || {}

  const payload = Object.assign(
    {
      packageName: "cn.10086.app",
      appKey: "",
      componentVersion: "1.0.0",
      componentID: "BI2021SI000024",
      baseFrameVersion: "1.0.0",
    },
    baseEnv,
    {
      tel: session.tel,
      // 真实 App 的 autoLogin 沿用上一次启动的 t（HAR 已验证），不再每次随机生成
      t: String((session.envelope && session.envelope.t) || baseEnv.t || md5hex(`${Date.now()}_${Math.random()}`)),
      reqBody: Object.assign(
        {
          imei: baseEnv.imei || "",
          channelId: "1",
          pageUrl: "overtime",
          reqSource: "init",
          // 与真实 App 一致的默认 caid（空字符串的 md5），未捕获到时不再退化成 "[]"
          caid: '[{"version":"20200930","caid":"d41d8cd98f00b204e9800998ecf8427e"}]',
          sendSmsFlag: "0",
        },
        savedReqBody,
        {
          cellNum: cellNumFor(session.tel),
          sysTime: String(Math.floor(Date.now() / 1000)),
        }
      ),
    }
  )

  const { data, setCookie } = await postCmcc(session, url, payload, false)
  const bodyCookie = data && data.rspBody && data.rspBody.cookie ? String(data.rspBody.cookie) : ""
  const effectiveCookie = setCookie && /JSESSIONID=/i.test(setCookie) ? setCookie : bodyCookie
  const ok = String(data && data.retCode) === "000000" && !!(effectiveCookie && /JSESSIONID=/i.test(effectiveCookie))
  if (ok) {
    session.cookie = mergeCookies("", effectiveCookie)
    session.lastAutoLoginAt = Date.now()
    session.lastKeepAliveAt = Date.now()
    writeStore(session)
    console.log(`[CMCC AutoLogin] 静默续登成功 (${session.tel.slice(-4)})`)
  } else {
    const hasCaid = Boolean(savedReqBody && savedReqBody.caid && savedReqBody.caid !== "[]")
    console.log(
      `[CMCC AutoLogin] 静默续登失败: ${data && data.retCode} ${data && data.retDesc} (hasAutoEnv=${Boolean(session.autoLoginEnv)}, hasCaid=${hasCaid}, hasImei=${Boolean(baseEnv.imei)})`
    )
  }
  return { ok, retCode: data && data.retCode, retDesc: data && data.retDesc }
}

async function keepAliveOrRelogin(session) {
  const url = "https://client.app.coc.10086.cn/biz-orange/DN/refreshSession"
  const payload = Object.assign({}, session.envelope, { reqBody: { cellNum: session.tel } })
  const { data } = await postCmcc(session, url, payload, true)
  const code = String(data && data.retCode)
  if (code === "000000") {
    session.lastKeepAliveAt = Date.now()
    writeStore(session)
    return { ok: true, mode: "refreshSession", retCode: code, retDesc: data && data.retDesc }
  }
  // 410000 或会话失效 -> 自动静默续登换新 Cookie
  const relogin = await autoRelogin(session)
  return {
    ok: relogin.ok,
    mode: "autoLogin",
    retCode: relogin.retCode,
    retDesc: relogin.retDesc,
  }
}

async function fetchThreeBiz(session) {
  const makePayload = () => Object.assign({}, session.envelope, { reqBody: { cellNum: session.tel } })
  const [feeWrap, planWrap, pointWrap] = await Promise.all([
    postCmcc(session, "https://clientaccess.10086.cn/biz-orange/BN/realFeeQuery/getRealFee", makePayload(), true).catch(() => null),
    postCmcc(session, "https://clientaccess.10086.cn/biz-orange/BH/newPlanRemainQry/getNewPlanRemainQry", makePayload(), true).catch(() => null),
    postCmcc(session, "https://clientaccess.10086.cn/biz-orange/BN/scoreQueryService/getScoreQuery", makePayload(), true).catch(() => null),
  ])
  return {
    feeRes: feeWrap && feeWrap.data,
    planRes: planWrap && planWrap.data,
    pointRes: pointWrap && pointWrap.data,
  }
}

const SESSION_STALE_MS = 20 * 60 * 1000

async function queryAllData(session) {
  const t0 = Date.now()
  const lastGood = Math.max(
    session.lastOkAt || 0,
    session.lastAutoLoginAt || 0,
    session.lastKeepAliveAt || 0,
    session.capturedAt || 0
  )
  const canRelogin = !!(session.tel && (session.autoLoginEnv || session.envelope))
  let source = "warm"
  let relogin = null
  const safeRelogin = async () => {
    try {
      return await autoRelogin(session)
    } catch (e) {
      return { ok: false, retCode: "EXC", retDesc: String((e && e.message) || e) }
    }
  }

  // 会话闲置超过 20 分钟：直接先续登，省掉一轮必然失败的并发查询（冷路径从 3 个串行阶段降为 2 个）
  if (canRelogin && (!lastGood || Date.now() - lastGood > SESSION_STALE_MS)) {
    relogin = await safeRelogin()
    if (relogin.ok) source = "relogin"
  }

  let { feeRes, planRes, pointRes } = await fetchThreeBiz(session)

  const isBad = (f, p) =>
    String((f && f.retCode) || "") !== "000000" ||
    String((p && p.retCode) || "") !== "000000" ||
    !(f && f.rspBody) ||
    !(p && p.rspBody)

  // 预判没触发、或预判续登失败但旧 Cookie 其实仍有效之外的失败：兜底再续登一次
  if (isBad(feeRes, planRes) && canRelogin && !relogin) {
    console.log(`[CMCC Query] 检测到会话过期 (${(feeRes && feeRes.retCode) || (planRes && planRes.retCode) || "无响应"})，触发自动静默续登...`)
    relogin = await safeRelogin()
    if (relogin.ok) {
      source = "relogin"
      const retry = await fetchThreeBiz(session)
      feeRes = retry.feeRes
      planRes = retry.planRes
      pointRes = retry.pointRes
    }
  }

  const fee = (feeRes && feeRes.rspBody) || null
  const planRaw = (planRes && planRes.rspBody) || null
  const plan = (planRaw && planRaw.newPlanRemainQryRes) || planRaw || null
  const point = (pointRes && pointRes.rspBody) || null
  const ok = !!(fee && plan)

  if (ok) {
    session.lastOkAt = Date.now()
    writeStore(session)
  }

  const retCode = (feeRes && feeRes.retCode) || (planRes && planRes.retCode) || ""
  const retDesc = (feeRes && feeRes.retDesc) || (planRes && planRes.retDesc) || ""
  let error
  if (!ok) {
    error =
      relogin && !relogin.ok
        ? `静默续登失败 ${relogin.retCode || ""} ${relogin.retDesc || ""}`.trim()
        : `查询失败 ${retCode || "无响应"} ${retDesc}`.trim()
  }

  return {
    ok,
    retCode,
    retDesc,
    error,
    source,
    relogin: relogin ? { ok: !!relogin.ok, retCode: relogin.retCode, retDesc: relogin.retDesc } : null,
    ms: Date.now() - t0,
    tel: session.tel,
    fee,
    plan,
    point,
    updatedAt: Date.now(),
  }
}

// ============================================================
// 入口路由：1. 登录/续登响应捕获  2. autoLogin 请求体捕获  3. 业务/保活请求捕获  4. 本地查询  5. 巡检任务
// ============================================================
;(async () => {
  const hasResp = typeof $response !== "undefined" && $response
  const isReq = typeof $request !== "undefined" && $request && $request.url
  const reqUrl = isReq ? String($request.url) : ""

  // 路由 1：登录或静默续登响应头捕获 Set-Cookie
  if (
    hasResp &&
    isReq &&
    /biz-orange\/LN\/(uamthreenetworklogin|uamrandcodelogin)\/(login|autoLogin)/i.test(reqUrl)
  ) {
    try {
      const sc = headerGet($response.headers, "set-cookie")
      if (sc && /JSESSIONID=/i.test(sc)) {
        const prev = readStore() || {}
        const nextCookie = mergeCookies("", sc)
        const changed = cookieFingerprint(prev.cookie) !== cookieFingerprint(nextCookie)
        const next = Object.assign({}, prev, {
          cookie: nextCookie,
          capturedAt: Date.now(),
          lastKeepAliveAt: Date.now(),
        })
        writeStore(next)
        if (changed) {
          $notify(
            "中国移动 Cookie 自动更新",
            "来源：App 登录/续登响应",
            "已保存最新会话 Cookie（支持 410000 静默自动续登）"
          )
        }
      }
    } catch (e) {
      console.log("[CMCC LoginCapture] 异常: " + e)
    }
    $done({})
    return
  }

  // 路由 2：静默续登请求体捕获（保存完整 devToken / caid / autoLoginEnv）
  if (!hasResp && isReq && /biz-orange\/LN\/uamrandcodelogin\/autoLogin/i.test(reqUrl)) {
    try {
      const ua = headerGet($request.headers, "user-agent")
      const obj = tryDecryptReqEnvelope($request.body, true)
      const validTel = obj && obj.tel && String(obj.tel) !== "99999999999" ? String(obj.tel) : ""
      if (obj && validTel) {
        const prev = readStore() || {}
        const autoLoginReqBody = Object.assign({}, obj.reqBody || {})
        delete autoLoginReqBody.cellNum
        delete autoLoginReqBody.sysTime
        const autoLoginEnv = Object.assign({}, obj)
        delete autoLoginEnv.reqBody
        const next = Object.assign({}, prev, {
          tel: validTel,
          ua: ua || prev.ua || "",
          envelope: prev.envelope || autoLoginEnv,
          autoLoginEnv,
          autoLoginReqBody,
          autoLoginCapturedAt: Date.now(),
        })
        const firstCapture = !prev.autoLoginCapturedAt || !prev.autoLoginReqBody || prev.autoLoginReqBody.caid !== autoLoginReqBody.caid
        writeStore(next)
        if (firstCapture) {
          $notify(
            "中国移动续登凭证捕获成功",
            `手机号尾号 ${validTel.slice(-4)}`,
            "已启用 410000 静默自动续登，无需高频后台保活"
          )
        }
      }
    } catch (e) {
      console.log("[CMCC AutoLoginCapture] 异常: " + e)
    }
    $done({})
    return
  }

  // 路由 3：App 启动（refreshSession）或首页查询自动捕获 Cookie + 设备信封
  if (
    !hasResp &&
    isReq &&
    /((client\.app\.coc\.10086\.cn\/biz-orange\/DN\/refreshSession)|(clientaccess\.10086\.cn\/biz-orange\/(BN\/realFeeQuery\/getRealFee|BH\/newPlanRemainQry\/getNewPlanRemainQry|BN\/payFeesQuery\/getPayFeesQueryInfo)))/i.test(
      reqUrl
    )
  ) {
    try {
      const cookie = headerGet($request.headers, "cookie")
      const ua = headerGet($request.headers, "user-agent")
      const isLoginHost = /client\.app\.coc\.10086\.cn/i.test(reqUrl)
      const obj = tryDecryptReqEnvelope($request.body, isLoginHost)
      const validTel = obj && obj.tel && String(obj.tel) !== "99999999999" ? String(obj.tel) : ""
      if (cookie && /JSESSIONID=/i.test(cookie) && obj && validTel) {
        const prev = readStore() || {}
        const nextCookie = mergeCookies("", cookie)
        const changed =
          cookieFingerprint(prev.cookie) !== cookieFingerprint(nextCookie) ||
          !prev.envelope ||
          prev.tel !== validTel
        const envelope = Object.assign({}, obj)
        delete envelope.reqBody
        const session = Object.assign({}, prev, {
          tel: validTel,
          cookie: nextCookie,
          ua: ua || prev.ua || "",
          envelope,
          capturedAt: Date.now(),
          lastKeepAliveAt: Date.now(),
        })
        writeStore(session)
        if (changed) {
          $notify(
            "中国移动会话自动捕获成功",
            `手机号尾号 ${validTel.slice(-4)}`,
            "已保存完整 Cookie 与设备信封，支持过期自动静默续登"
          )
        }
      }
    } catch (e) {
      console.log("[CMCC AutoCapture] 解析失败: " + e)
    }
    $done({})
    return
  }

  // 路由 4：响应信息组件的本地查询接口 https://api.example.com/10086/query
  if (!hasResp && isReq && /\/10086\/query/i.test(reqUrl)) {
    const session = readStore()
    if (!session || !session.envelope || !session.tel) {
      $done({
        status: "HTTP/1.1 200 OK",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: "尚未自动捕获中国移动会话，请打开一次中国移动 App 首页" }),
      })
      return
    }
    try {
      const data = await queryAllData(session)
      $done({
        status: "HTTP/1.1 200 OK",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify(data),
      })
    } catch (e) {
      $done({
        status: "HTTP/1.1 200 OK",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: String(e && e.message ? e.message : e) }),
      })
    }
    return
  }

  // 路由 5：定时巡检 / 手动运行（先 refreshSession，遇 410000 自动静默 autoLogin）
  const session = readStore()
  if (!session || !session.envelope || !session.tel) {
    console.log("[CMCC KeepAlive] 尚未捕获会话，跳过巡检")
    $done()
    return
  }
  try {
    const res = await keepAliveOrRelogin(session)
    if (res.ok) {
      console.log(`[CMCC KeepAlive] 续期成功 (${res.mode}, 尾号 ${session.tel.slice(-4)})`)
    } else {
      console.log(`[CMCC KeepAlive] 续期与静默重登均失败: ${res.retCode} ${res.retDesc}`)
      $notify("中国移动会话需刷新", `尾号 ${session.tel.slice(-4)}`, "请打开一次「中国移动」App 首页自动重新捕获")
    }
  } catch (e) {
    console.log("[CMCC KeepAlive] 异常: " + e)
  }
  $done()
})()