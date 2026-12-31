# DURNITI panel — ভেতরে বসানো Windows app

এই ফোল্ডারে যা আছে:

| ফাইল | কী |
|---|---|
| `install-panel.bat` | গেমের `resources\app.asar` বদলে প্যানেল বসায় (আগেরটা `.orig` নামে ব্যাকআপ) |
| `restore-panel.bat` | ব্যাকআপ থেকে আগের অবস্থায় ফেরায় |
| `app.asar` | প্যাচ করা app (ভেতরে `main.js` + `durniti-panel.js`) |
| `app.asar.orig` | আসল, অপরিবর্তিত app (২য় ব্যাকআপ) |
| `durniti-panel.js` | আলাদা কপি — `resources\` এ রেখে দিলে ওটাই আগে লোড হয় (আপডেট সহজ) |

## কীভাবে কাজ করে

`main.js`-এ দুই লাইন যোগ করা হয়েছে:

```js
c.on('dom-ready', () => injectPanel(c));
c.on('did-finish-load', () => injectPanel(c));
```

`injectPanel` `durniti-panel.js` পড়ে `webContents.executeJavaScript(src, true)` দিয়ে পেজের **main world**-এ চালায়।
ফলে:

- hook **প্রতিবার** পেজ লোড হলে নিজেই বসে — "ফ্রি খেলুন" চাপে সাইট নেভিগেট করলেও আর মরে না (bookmarklet-এর সমস্যা শেষ)।
- প্যানেল/ইঞ্জিনের কোড asar-এর ভেতরে, তাই ইন্টারনেট ছাড়াও লোড হয় (গেমের কোড তো দূরের সার্ভার থেকেই আসে)।
- `resources\durniti-panel.js` ফাইলটা থাকলে সেটাই আগে পড়া হয় → নতুন ভার্সন এলে শুধু ওই একটা ফাইল কপি করলেই আপডেট, asar ছুঁতে হবে না।

## ইনস্টল

1. গেমটা একবার ইনস্টল + একবার চালাও (যাতে `resources` ফোল্ডার তৈরি হয়)।
2. গেম বন্ধ করো।
3. `install-panel.bat` ডাবল-ক্লিক (না পেলে `Call of Durniti.exe` টা ওই ফাইলের উপর ড্র্যাগ করো)।
4. গেম চালাও → ডান-বামে ছোট **D** বাটন → প্যানেল।

**উল্টো করতে:** `restore-panel.bat`.

## প্যানেলে যা দেখবে

- `src wire/ctl` · `en N` · `you pid/rows t…` · `in/act` · verdict (বাংলায় কারণ) · `LOCKED pid X · Nm`
- `AIM` ডিফল্টেই অন; `ESP`, `NR` (no recoil), TUNE স্লাইডার।

> শুধু এই অ্যাপেই প্যানেল চলবে — ব্রাউজারে `durniti.user.js` আলাদা। একসাথে দুটো নয়।
