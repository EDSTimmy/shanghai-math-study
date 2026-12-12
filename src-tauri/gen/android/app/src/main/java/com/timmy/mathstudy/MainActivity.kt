package com.timmy.mathstudy

import android.os.Bundle
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  private var mainWebView: WebView? = null
  private var lastBackAtMs: Long = 0L

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    mainWebView = webView
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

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
