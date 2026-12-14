import fs from 'fs';
import path from 'path';

const androidRoot = path.resolve(process.cwd(), 'src-tauri', 'gen', 'android', 'app', 'src', 'main');

function findFileRecursive(dir, filename) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFileRecursive(full, filename);
      if (hit) return hit;
    } else if (entry.name === filename) {
      return full;
    }
  }
  return null;
}

if (!fs.existsSync(androidRoot)) {
  console.log('[patch-android-insets] src-tauri/gen/android not found; run `tauri android init` first.');
  process.exit(0);
}

// 1. Patch MainActivity.kt for true edge-to-edge transparent status & navigation bars
// and push exact WindowInsetsCompat values to CSS variables (--native-sat / --native-sab / --native-sal / --native-sar)
// without double-padding android.R.id.content.
const mainActivityPath = findFileRecursive(path.join(androidRoot, 'java'), 'MainActivity.kt');
if (mainActivityPath) {
  const existing = fs.readFileSync(mainActivityPath, 'utf8');
  const pkgMatch = existing.match(/^package\s+[^\r\n]+/m);
  const pkgLine = pkgMatch ? pkgMatch[0] : 'package com.nocturne.app';

  const patchedKotlin = `${pkgLine}

import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private var lastTopDp = 0
  private var lastBottomDp = 0
  private var lastLeftDp = 0
  private var lastRightDp = 0
  private var cachedWebView: WebView? = null

  private fun findWebView(view: View?): WebView? {
    if (view is WebView) return view
    if (view is ViewGroup) {
      for (i in 0 until view.childCount) {
        val found = findWebView(view.getChildAt(i))
        if (found != null) return found
      }
    }
    return null
  }

  private fun pushSafeAreaCss() {
    val wv = cachedWebView ?: findWebView(window.decorView)?.also { cachedWebView = it } ?: return
    val js = """
      (function(){
        var r = document.documentElement.style;
        r.setProperty('--native-sat', '\${lastTopDp}px');
        r.setProperty('--native-sab', '\${lastBottomDp}px');
        r.setProperty('--native-sal', '\${lastLeftDp}px');
        r.setProperty('--native-sar', '\${lastRightDp}px');
      })();
    """.trimIndent()
    wv.post { wv.evaluateJavascript(js, null) }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    // True edge-to-edge transparent system bars so Nocturne's dark aurora background
    // renders seamlessly behind the status bar, camera cutout, and gesture nav bar.
    WindowCompat.setDecorFitsSystemWindows(window, false)
    window.statusBarColor = Color.TRANSPARENT
    window.navigationBarColor = Color.TRANSPARENT
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isNavigationBarContrastEnforced = false
      window.isStatusBarContrastEnforced = false
    }

    window.decorView.setBackgroundColor(Color.parseColor("#0B0D17"))
    WindowCompat.getInsetsController(window, window.decorView)?.apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }

    val contentView = findViewById<View>(android.R.id.content)
    if (contentView != null) {
      ViewCompat.setOnApplyWindowInsetsListener(contentView) { _, windowInsets ->
        val bars = windowInsets.getInsets(
          WindowInsetsCompat.Type.systemBars() or
            WindowInsetsCompat.Type.displayCutout()
        )
        val density = resources.displayMetrics.density.coerceAtLeast(1f)
        lastTopDp = Math.ceil((bars.top / density).toDouble()).toInt()
        lastBottomDp = Math.ceil((bars.bottom / density).toDouble()).toInt()
        lastLeftDp = Math.ceil((bars.left / density).toDouble()).toInt()
        lastRightDp = Math.ceil((bars.right / density).toDouble()).toInt()
        pushSafeAreaCss()
        contentView.postDelayed({ pushSafeAreaCss() }, 400)
        contentView.postDelayed({ pushSafeAreaCss() }, 1200)
        windowInsets
      }
      ViewCompat.requestApplyInsets(contentView)
    }
  }

  override fun onResume() {
    super.onResume()
    pushSafeAreaCss()
  }
}
`;
  fs.writeFileSync(mainActivityPath, patchedKotlin, 'utf8');
  console.log(`[patch-android-insets] Patched ${mainActivityPath}`);
} else {
  console.warn('[patch-android-insets] MainActivity.kt not found under src-tauri/gen/android');
}

// 2. Patch themes.xml / styles.xml so status & nav bars are transparent with white icons
const resValuesDir = path.join(androidRoot, 'res', 'values');
for (const xmlName of ['themes.xml', 'styles.xml']) {
  const xmlPath = path.join(resValuesDir, xmlName);
  if (!fs.existsSync(xmlPath)) continue;
  let xml = fs.readFileSync(xmlPath, 'utf8');
  if (xml.includes('Theme.nocturne')) {
    if (xml.includes('android:statusBarColor')) {
      xml = xml.replace(
        /<item name="android:statusBarColor">[^<]*<\/item>/g,
        '<item name="android:statusBarColor">@android:color/transparent</item>'
      );
      xml = xml.replace(
        /<item name="android:navigationBarColor">[^<]*<\/item>/g,
        '<item name="android:navigationBarColor">@android:color/transparent</item>'
      );
      xml = xml.replace(
        /<item name="android:windowLightStatusBar">[^<]*<\/item>/g,
        '<item name="android:windowLightStatusBar">false</item>'
      );
    } else {
      xml = xml.replace(
        /(<style[^>]*name="Theme\.nocturne"[^>]*>)/,
        `$1\n        <item name="android:windowBackground">#0B0D17</item>\n        <item name="android:statusBarColor">@android:color/transparent</item>\n        <item name="android:navigationBarColor">@android:color/transparent</item>\n        <item name="android:windowLightStatusBar">false</item>`
      );
    }
    fs.writeFileSync(xmlPath, xml, 'utf8');
    console.log(`[patch-android-insets] Updated ${xmlPath}`);
  }
}
