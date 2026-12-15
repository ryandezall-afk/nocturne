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

// 1. Patch AndroidManifest.xml with REQUEST_INSTALL_PACKAGES and FileProvider for in-app APK updates
const manifestPath = path.join(androidRoot, 'AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  let manifestChanged = false;

  if (!manifest.includes('android.permission.REQUEST_INSTALL_PACKAGES')) {
    manifest = manifest.replace(
      /<application\b/,
      '    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n    <application'
    );
    manifestChanged = true;
  }

  if (!manifest.includes('androidx.core.content.FileProvider')) {
    const providerBlock = `
        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/file_paths" />
        </provider>
    </application>`;
    manifest = manifest.replace('</application>', providerBlock);
    manifestChanged = true;
  }

  if (manifestChanged) {
    fs.writeFileSync(manifestPath, manifest, 'utf8');
    console.log(`[patch-android-insets] Patched ${manifestPath} (REQUEST_INSTALL_PACKAGES + FileProvider)`);
  }
}

// 2. Ensure res/xml/file_paths.xml covers the cache/updates directory used by the in-app APK updater
const resXmlDir = path.join(androidRoot, 'res', 'xml');
fs.mkdirSync(resXmlDir, { recursive: true });
const filePathsXml = path.join(resXmlDir, 'file_paths.xml');
const filePathsContent = `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <cache-path name="updates" path="updates/" />
    <cache-path name="root_cache" path="." />
    <files-path name="updates_files" path="updates/" />
    <external-cache-path name="external_updates" path="updates/" />
</paths>
`;
fs.writeFileSync(filePathsXml, filePathsContent, 'utf8');
console.log(`[patch-android-insets] Wrote ${filePathsXml}`);

// 3. Patch MainActivity.kt for true edge-to-edge transparent status & navigation bars,
// WindowInsetsCompat CSS variables (--native-sat / --native-sab / --native-sal / --native-sar),
// and the native Android APK download + Package Installer bridge (__NOCTURNE_ANDROID_UPDATER__).
const mainActivityPath = findFileRecursive(path.join(androidRoot, 'java'), 'MainActivity.kt');
if (mainActivityPath) {
  const existing = fs.readFileSync(mainActivityPath, 'utf8');
  const pkgMatch = existing.match(/^package\s+[^\r\n]+/m);
  const pkgLine = pkgMatch ? pkgMatch[0] : 'package com.nocturne.app';

  const patchedKotlin = `${pkgLine}

import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

class NocturneUpdaterBridge(
  private val activity: MainActivity
) {
  companion object {
    private const val ALLOWED_PREFIX = "https://github.com/ryandezall-afk/nocturne/releases/download/"
    private const val MAX_REDIRECTS = 10
  }

  private fun isValidReleaseUrl(url: String): Boolean {
    if (!url.startsWith(ALLOWED_PREFIX) || url.length <= ALLOWED_PREFIX.length) return false
    return url.none { ch ->
      ch.isISOControl() || ch.isWhitespace() || ch in charArrayOf('\\'', '"', '\`', '$', ';', '&', '|', '<', '>', '\\\\')
    }
  }

  private fun sanitizeApkFilename(filename: String): String {
    val cleaned = filename.filter { it.isLetterOrDigit() || it == '.' || it == '-' || it == '_' }
    val base = if (cleaned.isBlank()) "Nocturne-android-arm64.apk" else cleaned
    return if (base.lowercase().endsWith(".apk")) base else "$base.apk"
  }

  @JavascriptInterface
  fun isAvailable(): Boolean = true

  @JavascriptInterface
  fun downloadAndInstallApk(url: String, filename: String): Boolean {
    if (!isValidReleaseUrl(url)) {
      activity.emitUpdateEvent("error", -1, "Invalid update URL: must be an official Nocturne GitHub Releases HTTPS URL.")
      return false
    }

    val safeName = sanitizeApkFilename(filename)
    Thread {
      var conn: HttpURLConnection? = null
      try {
        activity.emitUpdateEvent("downloading", 0, "Downloading $safeName...")

        val updatesDir = File(activity.cacheDir, "updates").apply { mkdirs() }
        updatesDir.listFiles()?.forEach { old ->
          if (old.isFile && old.name.endsWith(".apk")) {
            old.delete()
          }
        }
        val destFile = File(updatesDir, safeName)

        var currentUrl = url
        var redirects = 0
        while (true) {
          val nextConn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            instanceFollowRedirects = false
            connectTimeout = 20000
            readTimeout = 30000
            setRequestProperty("User-Agent", "Nocturne-Android-Updater")
            setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream, */*")
          }
          val status = nextConn.responseCode
          if (status in listOf(
              HttpURLConnection.HTTP_MOVED_PERM,
              HttpURLConnection.HTTP_MOVED_TEMP,
              HttpURLConnection.HTTP_SEE_OTHER,
              307,
              308
            )
          ) {
            val location = nextConn.getHeaderField("Location")
            nextConn.disconnect()
            if (location.isNullOrBlank() || redirects >= MAX_REDIRECTS) {
              throw IllegalStateException("Too many redirects while downloading update.")
            }
            currentUrl = URL(URL(currentUrl), location).toString()
            if (!currentUrl.startsWith("https://")) {
              throw SecurityException("Blocked non-HTTPS redirect during update download.")
            }
            redirects++
            continue
          }
          if (status !in 200..299) {
            nextConn.disconnect()
            throw IllegalStateException("Download failed with HTTP $status.")
          }
          conn = nextConn
          break
        }

        val activeConn = conn ?: throw IllegalStateException("Unable to connect to GitHub Releases.")
        val totalBytes = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
          activeConn.contentLengthLong
        } else {
          activeConn.contentLength.toLong()
        }

        var downloadedBytes = 0L
        var lastPct = -1
        var lastEmitAt = 0L

        activeConn.inputStream.use { input ->
          FileOutputStream(destFile).use { output ->
            val buffer = ByteArray(16 * 1024)
            while (true) {
              val read = input.read(buffer)
              if (read <= 0) break
              output.write(buffer, 0, read)
              downloadedBytes += read
              val now = System.currentTimeMillis()
              if (totalBytes > 0) {
                val pct = ((downloadedBytes * 100) / totalBytes).toInt().coerceIn(0, 100)
                if (pct != lastPct && (pct - lastPct >= 2 || now - lastEmitAt >= 150 || pct == 100)) {
                  lastPct = pct
                  lastEmitAt = now
                  activity.emitUpdateEvent("downloading", pct, "Downloading $pct%")
                }
              } else if (now - lastEmitAt >= 250) {
                lastEmitAt = now
                val mb = String.format("%.1f", downloadedBytes / (1024.0 * 1024.0))
                activity.emitUpdateEvent("downloading", -1, "Downloading (\${mb} MB)...")
              }
            }
            output.flush()
          }
        }

        if (!destFile.exists() || destFile.length() < 4) {
          destFile.delete()
          throw IllegalStateException("Downloaded APK file was empty or incomplete.")
        }

        val header = ByteArray(4)
        destFile.inputStream().use { it.read(header) }
        val isZipHeader =
          header[0] == 0x50.toByte() &&
          header[1] == 0x4B.toByte() &&
          header[2] == 0x03.toByte() &&
          header[3] == 0x04.toByte()
        if (!isZipHeader) {
          destFile.delete()
          throw IllegalStateException("Downloaded file is not a valid Android APK package.")
        }

        activity.runOnUiThread {
          activity.launchApkInstaller(destFile)
        }
      } catch (e: Exception) {
        val msg = e.message?.takeIf { it.isNotBlank() } ?: "Unable to download Android update."
        activity.emitUpdateEvent("error", -1, msg)
      } finally {
        conn?.disconnect()
      }
    }.start()

    return true
  }
}

class MainActivity : TauriActivity() {
  private var lastTopDp = 0
  private var lastBottomDp = 0
  private var lastLeftDp = 0
  private var lastRightDp = 0
  private var cachedWebView: WebView? = null
  private var pendingApkFile: File? = null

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

  private fun ensureWebViewSetup(): WebView? {
    val wv = cachedWebView ?: findWebView(window.decorView)?.also {
      cachedWebView = it
      it.addJavascriptInterface(NocturneUpdaterBridge(this), "__NOCTURNE_ANDROID_UPDATER__")
    }
    return wv
  }

  fun emitUpdateEvent(stage: String, progress: Int, message: String) {
    val wv = ensureWebViewSetup() ?: return
    val payload = JSONObject().apply {
      put("stage", stage)
      if (progress >= 0) put("progress", progress)
      put("message", message)
    }.toString()
    val js = "window.__NOCTURNE_UPDATE_EVENT__ && window.__NOCTURNE_UPDATE_EVENT__($payload);"
    wv.post { wv.evaluateJavascript(js, null) }
  }

  fun launchApkInstaller(apkFile: File) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
        pendingApkFile = apkFile
        emitUpdateEvent(
          "permission_required",
          100,
          "Allow Nocturne to install unknown apps in Android Settings, then return to finish installing."
        )
        val settingsIntent = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:$packageName")
        ).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        startActivity(settingsIntent)
        return
      }

      pendingApkFile = null
      val apkUri = FileProvider.getUriForFile(this, "$packageName.fileprovider", apkFile)
      val installIntent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(apkUri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      emitUpdateEvent("installing", 100, "Opening installer...")
      startActivity(installIntent)
    } catch (e: Exception) {
      pendingApkFile = null
      val msg = e.message?.takeIf { it.isNotBlank() } ?: "Unable to launch Android Package Installer."
      emitUpdateEvent("error", -1, msg)
    }
  }

  private fun pushSafeAreaCss() {
    val wv = ensureWebViewSetup() ?: return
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
    val pending = pendingApkFile
    if (pending != null && pending.exists()) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls()) {
        launchApkInstaller(pending)
      }
    }
  }
}
`;
  fs.writeFileSync(mainActivityPath, patchedKotlin, 'utf8');
  console.log(`[patch-android-insets] Patched ${mainActivityPath}`);
} else {
  console.warn('[patch-android-insets] MainActivity.kt not found under src-tauri/gen/android');
}

// 4. Patch themes.xml / styles.xml so status & nav bars are transparent with white icons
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
