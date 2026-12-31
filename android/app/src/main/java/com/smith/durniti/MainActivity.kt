// language: Kotlin, file: MainActivity.kt, target: Android 7.0+ (minSdk 24), WebView host for Call of Durniti
package com.smith.durniti

import android.annotation.SuppressLint
import android.content.pm.ActivityInfo
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.*
import android.app.Activity
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * Wraps play.callofdurniti.com in a WebView and injects durniti-core.js into the document
 * *before* any module script runs. That ordering matters: the engine patches
 * WebSocket.prototype.send at parse time, and the game opens its sockets a few hundred ms later.
 *
 * Injection path: shouldInterceptRequest rewrites the HTML shell and inlines the engine in <head>.
 * Everything else (JS, WASM, assets) is passed through untouched.
 */
class MainActivity : Activity() {

    private lateinit var web: WebView
    private val engine: String by lazy {
        assets.open("durniti-core.js").bufferedReader().use { it.readText() }
            .replace("</script", "<\\/script")
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        immersive()

        web = WebView(this)
        setContentView(web)
        WebView.setWebContentsDebuggingEnabled(true)

        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            useWideViewPort = true
            loadWithOverviewMode = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString = userAgentString.replace("; wv", "")
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)

        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                if (request == null || !request.isForMainFrame) return null
                val url = request.url.toString()
                if (!url.startsWith("https://callofdurniti.com") && !url.startsWith("https://play.callofdurniti.com")) return null
                return try { rewrite(url) } catch (e: Exception) { null }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                // late safety net only: if the HTML rewrite ever misses, at least install the engine
                view?.evaluateJavascript("(function(){if(!window.__DURNITI__){$engine}})();", null)
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onShowCustomView(v: View?, cb: CustomViewCallback?) { super.onShowCustomView(v, cb); immersive() }
            override fun onPermissionRequest(request: PermissionRequest?) { request?.deny() }
        }

        web.loadUrl("https://play.callofdurniti.com/")
    }

    /** Fetch the shell ourselves, inline the engine, hand the patched bytes back to the WebView. */
    private fun rewrite(url: String): WebResourceResponse? {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = 15000
        conn.readTimeout = 15000
        conn.instanceFollowRedirects = true
        conn.setRequestProperty("Accept", "text/html")
        conn.setRequestProperty("Accept-Encoding", "identity")
        if (conn.responseCode !in 200..299) return null

        val html = conn.inputStream.bufferedReader().use { it.readText() }
        if (!html.contains("<head", ignoreCase = true)) return null

        val tag = "<script>$engine</script>"
        val out = if (html.contains("</head>", ignoreCase = true))
            html.replaceFirst(Regex("</head>", RegexOption.IGNORE_CASE), "$tag</head>")
        else
            tag + html

        val headers = mutableMapOf("Content-Type" to "text/html; charset=utf-8")
        return WebResourceResponse(
            "text/html", "utf-8",
            200, "OK", headers, ByteArrayInputStream(out.toByteArray(Charsets.UTF_8))
        )
    }

    private fun immersive() {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_LAYOUT_STABLE)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (this::web.isInitialized && web.canGoBack()) web.goBack() else super.onBackPressed()
    }
}
