package com.durniti.gamepanel

import android.annotation.SuppressLint
import android.app.Activity
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout

/**
 * Durniti Panel: fullscreen landscape WebView for callofdurniti.com.
 *
 * Order is deliberate: the game loads first, and only after the main page
 * has finished loading (plus a small settle delay for the game engine)
 * is the encoded panel loader injected.
 */
class MainActivity : Activity() {

    private lateinit var webView: WebView
    private val handler = Handler(Looper.getMainLooper())
    private var injected = false

    private var fullscreenContainer: FrameLayout? = null
    private var fullscreenCallback: WebChromeClient.CustomViewCallback? = null

    private val injectRunnable = Runnable { injectPanel() }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#06120D"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                allowContentAccess = false
                allowFileAccess = false
                cacheMode = WebSettings.LOAD_DEFAULT
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                javaScriptCanOpenWindowsAutomatically = true
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            }
            if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
                WebView.setWebContentsDebuggingEnabled(true)
            }

            webChromeClient = object : WebChromeClient() {
                override fun onShowCustomView(
                    view: View?,
                    callback: CustomViewCallback?
                ) {
                    showFullscreen(view, callback)
                }

                override fun onHideCustomView() {
                    hideFullscreen()
                }
            }

            webViewClient = object : WebViewClient() {
                override fun onPageStarted(
                    view: WebView?,
                    url: String?,
                    favicon: Bitmap?
                ) {
                    super.onPageStarted(view, url, favicon)
                    injected = false
                    handler.removeCallbacks(injectRunnable)
                }

                override fun onPageFinished(view: WebView, url: String) {
                    super.onPageFinished(view, url)
                    val host = Uri.parse(url).host ?: ""
                    if (!injected && host.endsWith("callofdurniti.com")) {
                        injected = true
                        // Game first, then the encoded panel loader.
                        handler.postDelayed(injectRunnable, INJECT_DELAY_MS)
                    }
                }
            }

            loadUrl(GAME_URL)
        }

        setContentView(webView)
        hideSystemBars()
    }

    private fun injectPanel() {
        webView.evaluateJavascript(PanelScript.launcherJs(), null)
    }

    private fun showFullscreen(
        view: View?,
        callback: WebChromeClient.CustomViewCallback?
    ) {
        if (view == null || callback == null) {
            callback?.onCustomViewHidden()
            return
        }
        if (fullscreenContainer != null) {
            callback.onCustomViewHidden()
            return
        }
        val container = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            addView(
                view,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            )
        }
        fullscreenContainer = container
        fullscreenCallback = callback
        (window.decorView as ViewGroup).addView(container)
        hideSystemBars()
    }

    private fun hideFullscreen() {
        val container = fullscreenContainer ?: return
        container.removeAllViews()
        (container.parent as? ViewGroup)?.removeView(container)
        fullscreenContainer = null
        fullscreenCallback?.onCustomViewHidden()
        fullscreenCallback = null
        hideSystemBars()
    }

    private val isFullscreenShowing: Boolean
        get() = fullscreenContainer != null

    private fun hideSystemBars() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.insetsController?.apply {
                hide(WindowInsets.Type.systemBars())
                systemBarsBehavior =
                    WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            hideSystemBarsLegacy()
        }
    }

    @Suppress("DEPRECATION")
    private fun hideSystemBarsLegacy() {
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                View.SYSTEM_UI_FLAG_FULLSCREEN or
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            )
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemBars()
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        hideSystemBars()
    }

    override fun onPause() {
        webView.onPause()
        super.onPause()
    }

    @Suppress("OVERRIDE_DEPRECATION")
    override fun onBackPressed() {
        when {
            isFullscreenShowing -> hideFullscreen()
            webView.canGoBack() -> webView.goBack()
            else -> super.onBackPressed()
        }
    }

    override fun onDestroy() {
        handler.removeCallbacks(injectRunnable)
        webView.stopLoading()
        webView.loadUrl("about:blank")
        webView.destroy()
        super.onDestroy()
    }

    companion object {
        private const val GAME_URL = "https://callofdurniti.com/"
        private const val INJECT_DELAY_MS = 2000L
    }
}
