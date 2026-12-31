# Aim lock কেন bite করছিল না — গেমের আসল কোড থেকে বিশ্লেষণ (v16)

তারিখ: ২০২৬-১২-৩১ · সাইট: `callofdurniti.com` · বান্ডেল: `/assets/index-BATu3FRV.js` (1.6 MB, minified) + `skins-5n187eCk.js` (socket.io)

---

## ১ · আসল ওয়্যার ফরম্যাট (গেমের নিজের কোড থেকে, অনুমান নয়)

**ফায়ার** — `tryFire()` (index.js):

```js
tryFire(e){
  let t=performance.now()/1e3, n=this.wOf(this.weapon);
  ...
  let r=this.yaw, i=this.pitch, o=this.onScreen();
  ...
  this.sendAct(`f`, [`f`, this.weapon, e, +r.toFixed(4), +i.toFixed(4)], this.weapon, o)
}
```

**sendAct** — সিকোয়েন্স বসিয়ে চ্যানেলে পাঠায়:

```js
sendAct(e,t,n,...r){
  let i=++this.sentN;
  this.sent.push({n:i,k:e,slot:n,at:performance.now()});
  if(this.sent.length>60) this.sent.shift();
  V.act([...t,i,...r])
}
```

তাই আসল প্যাকেট:

```
42["act",["f",weapon,alt,yaw,pitch,seq,onScreen]]
        ↑ 0  ↑1     ↑2  ↑3  ↑4   ↑5  ↑6
```

**ইনপুট ফ্রেম** — `sendCmd()`:

```js
let r = { seq: ++this.seq, mx:e, mz:t,
          yaw: +this.eyeYaw.toFixed(4), pitch: +this.eyePitch.toFixed(4), b:n };
...
V.input([r.seq, +r.mx.toFixed(2), +r.mz.toFixed(2), r.yaw, r.pitch, n])
```

```
42["in",[seq,mx,mz,yaw,pitch,buttons]]
```

আর `in`/`act` দুটোই যায় `t.emit('in'/'act', e)` দিয়ে → socket.io → engine.io → `ws.send("42[...]")`।
**আমাদের হুক ঠিক জায়গাতেই বসে** (WebSocket.prototype.send), তাই ইন্টারসেপ্ট ঠিক আছে।

## ২ · হিট কার সিদ্ধান্তে হয়? → সার্ভারের

পুরো ক্লায়েন্ট বান্ডেলে **একটাও raycast নেই** (`Raycaster`/`raycast`/`intersectObject` = ০)। ক্লায়েন্ট শুধু `f`/`w`/`r`/`i` পাঠায়, কোনো `hit`/`damage` ইভেন্ট পাঠায় না।
মানে: **সার্ভার ফায়ার প্যাকেটের yaw/pitch দিয়ে হিট ঠিক করে** — তাই প্যাকেট রিরাইট করাই সঠিক লিভার।

## ৩ · কিন্তু লক দেখা যাচ্ছিল না কেন

খেলা চলাকালীন এম কোড লক্ষ করো (update loop):

```js
o.position.set(...); o.rotation.set(this.eyePitch, this.eyeYaw, 0 + this.fp.lean + this.dizzy.roll);
```

আর:

```js
get eyeYaw(){ return this.yaw - this.climb.side }
get eyePitch(){ return Math.min(1.55, this.pitch + this.climb.up) }
```

অর্থাৎ চারটা আলাদা নাম্বার: `yaw/pitch` (প্লেয়ার), `eyeYaw/eyePitch` (recoil climb যোগ করা, ওয়্যারে যেটা যায়), `lookYaw/lookPitch` (স্মুথিং ডেল্টা)।
পুরোনো বিল্ডে **প্যাকেট রিরাইট হচ্ছিল, কিন্তু ক্যামেরা ঘুরছিল না** — তাই চোখে "lock hocche nah" মনে হচ্ছিল, আর কন্ট্রোলার অবজেক্ট (React fiber) না পেলে server-side aim-ও ক্যামেরার সাথে মিলত না।

এছাড়া দুইটা জিনিস ধরা পড়ল:

* গেমের নিজের **aim assist** আছে: `aimAssist()` — `N.aimAssist` সেটিং high/low, কোনো enemy `(7+3t)°`-এর মধ্যে থাকলে নিজে টেনে নেয়। (আমাদের লকের সাথে দ্বন্দ্ব করে না, বরং সাহায্য করে।)
* `tryFire()`-এ **`let r=this.yaw, i=this.pitch` ফাংশনের শুরুতে ক্যাপচার** হয় — তাই শটের ঠিক আগে yaw/pitch সেট করলে সেটাই প্যাকেটে যায়।

## ৪ · v16-এ কী ঠিক হলো

| সমস্যা | সমাধান |
|---|---|
| লক দেখা যেত না | **camera lock**: three.js-এর `updateMatrixWorld` wrapper-এ ক্যামেরার `rotation.set(pitch, yaw, 0, 'YXZ')` — ঠিক ম্যাট্রিক্স বানানোর আগে, শুধু যে ক্যামেরা এখন রেন্ডার হচ্ছে তার উপর |
| কন্ট্রোলার না পেলে কিছুই হতো না | camera lock-টা কন্ট্রোলার-নিরপেক্ষ, তাই `findCtl` fail করলেও লক চোখে দেখা যায় |
| ক্রসহেয়ার কয়েক ডিগ্রি সরে থাকলে শট miss | ফায়ারে **shot cone** `max(55°, aimFov)` — ট্রিগার টানলেই সামনের নিকটতম স্কালে যায়, আর `Δ°` রিপোর্ট হয় |
| বোঝা যেত না কাজ করছে কিনা | **diag strip**: `shots 41/41 onto the head · pulled 6.2° · view locked · hits 17` — `hits` আসে শত্রুর HP কমা দেখে (আসল প্রমাণ) |
| `lookYaw/lookPitch` sync | কন্ট্রোলারে `yaw/pitch/lookYaw/lookPitch` — চারটাই লেখা হয়, `eyeYaw/eyePitch` গেম নিজে derive করে |

## ৫ · কীভাবে নিজে যাচাই করবে

1. প্যানেল খোলো, উপরে **verdict** লাইন: `LOCK · pid 9 · 16m · Δ6.2° · hits 17`
2. নিচের **diag strip**:
   * `shots 12/12 onto the head` → প্রতিটা শট রিরাইট হচ্ছে
   * `pulled 6.2°` → ক্রসহেয়ার থেকে কত ডিগ্রি টানল
   * `view locked` → ক্যামেরা লক বসেছে
   * `hits 3` → শত্রুর HP পড়ছে = সার্ভার হিট মেনে নিচ্ছে
3. `shots X/Y` এ X < Y হলে → শত্রু FOV/রেঞ্জের বাইরে (Aim window / Max distance বাড়াও)
4. `hits 0` অথচ `shots > 0` → সার্ভার শট নিচ্ছে না (তখন D-GUARD বা রেঞ্জ/গান দেখতে হবে)

## ৬ · সত্যি সীমা

* একটাও ক্লায়েন্ট-সাইড raycast নেই, তাই "হিট হবে কি হবে না" ক্লায়েন্ট ঠিক করে না — সার্ভার করে।
* ম্যাগ খালি হলে শট যায় না (auto kill-এ R চাপতে হয়)।
* D-GUARD কখনো trip করলে (`verdict`-এ GUARD) পুরো aim বন্ধ হয়ে যায় — তখন প্যানেল রিলোড করতে হয়।
