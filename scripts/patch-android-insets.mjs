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

// 1. Patch MainActivity.kt to apply WindowInsetsCompat (systemBars + displayCutout + ime)
const mainActivityPath = findFileRecursive(path.join(androidRoot, 'java'), 'MainActivity.kt');
if (mainActivityPath) {
  const existing = fs.readFileSync(mainActivityPath, 'utf8');
  const pkgMatch = existing.match(/^package\s+[^\r\n]+/m);
  const pkgLine = pkgMatch ? pkgMatch[0] : 'package com.nocturne.app';

  const patchedKotlin = `${pkgLine}

import android.graphics.Color
import android.os.Bundle
import android.view.View
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    // Keep Nocturne's obsidian canvas behind the status bar, camera cutout, and nav bar
    window.decorView.setBackgroundColor(Color.parseColor("#0B0D17"))
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }

    // Apply system bars, display cutout (camera punch-hole), and keyboard insets as native
    // padding on android.R.id.content so WebView content never renders behind system UI.
    val contentView = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, windowInsets ->
      val insets = windowInsets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(contentView)
  }
}
`;
  fs.writeFileSync(mainActivityPath, patchedKotlin, 'utf8');
  console.log(`[patch-android-insets] Patched ${mainActivityPath}`);
} else {
  console.warn('[patch-android-insets] MainActivity.kt not found under src-tauri/gen/android');
}

// 2. Patch themes.xml / styles.xml so status & nav bars match Nocturne's dark theme
const resValuesDir = path.join(androidRoot, 'res', 'values');
for (const xmlName of ['themes.xml', 'styles.xml']) {
  const xmlPath = path.join(resValuesDir, xmlName);
  if (!fs.existsSync(xmlPath)) continue;
  let xml = fs.readFileSync(xmlPath, 'utf8');
  if (xml.includes('Theme.nocturne') && !xml.includes('android:statusBarColor')) {
    xml = xml.replace(
      /(<style[^>]*name="Theme\.nocturne"[^>]*>)/,
      `$1\n        <item name="android:windowBackground">#0B0D17</item>\n        <item name="android:statusBarColor">#0B0D17</item>\n        <item name="android:navigationBarColor">#0B0D17</item>\n        <item name="android:windowLightStatusBar">false</item>`
    );
    fs.writeFileSync(xmlPath, xml, 'utf8');
    console.log(`[patch-android-insets] Updated ${xmlPath}`);
  }
}
