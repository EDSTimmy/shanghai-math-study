package com.timmy.mathstudy

import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.annotation.Keep
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  private var mainWebView: WebView? = null
  private var lastBackAtMs: Long = 0L

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    mainWebView = webView
    webView.overScrollMode = View.OVER_SCROLL_NEVER
    webView.setBackgroundColor(Color.parseColor("#111318"))
    webView.addJavascriptInterface(SystemBarsBridge(), "MathStudySystemBars")
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
    )
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isNavigationBarContrastEnforced = false
    }
    window.decorView.setBackgroundColor(Color.parseColor("#111318"))

    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val wv = mainWebView
        if (wv == null) {
          handleTopLevelExit()
          return
        }
        wv.evaluateJavascript(
          "(function(){try{return(window.__MATHSTUDY_HANDLE_BACK__&&window.__MATHSTUDY_HANDLE_BACK__())?'handled':'exit';}catch(e){return 'exit';}})()"
        ) { result ->
          if (result == null || !result.contains("handled")) {
            handleTopLevelExit()
          }
        }
      }
    })
  }

  @Keep
  inner class SystemBarsBridge {
    @Keep
    @JavascriptInterface
    fun setSystemBars(isLight: Boolean, bgHex: String) {
      runOnUiThread {
        val ctrl = WindowInsetsControllerCompat(window, window.decorView)
        ctrl.isAppearanceLightStatusBars = isLight
        ctrl.isAppearanceLightNavigationBars = isLight
        try {
          val color = Color.parseColor(bgHex)
          window.decorView.setBackgroundColor(color)
          mainWebView?.setBackgroundColor(color)
        } catch (_: IllegalArgumentException) {
        }
      }
    }
  }

  private fun handleTopLevelExit() {
    val now = System.currentTimeMillis()
    if (now - lastBackAtMs < 2000L) {
      moveTaskToBack(true)
    } else {
      lastBackAtMs = now
      Toast.makeText(this, "再滑一次退出沪数研习", Toast.LENGTH_SHORT).show()
    }
  }
}
