use serde::Serialize;
use std::path::{Path, PathBuf};

fn is_valid_release_url(url: &str) -> bool {
    const PREFIX: &str = "https://github.com/ryandezall-afk/nocturne/releases/download/";
    if !url.starts_with(PREFIX) || url.len() <= PREFIX.len() {
        return false;
    }
    !url.chars().any(|c| {
        c.is_control()
            || c.is_whitespace()
            || matches!(c, '\'' | '"' | '`' | '$' | ';' | '&' | '|' | '<' | '>' | '\\')
    })
}

#[tauri::command]
async fn download_and_install_update(
    app: tauri::AppHandle,
    url: String,
    filename: String,
) -> Result<String, String> {
    if !is_valid_release_url(&url) {
        return Err("Invalid update URL: must be an official Nocturne GitHub Releases HTTPS URL.".to_string());
    }
    let safe_name: String = filename
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' '))
        .collect();
    let final_name = if safe_name.trim().is_empty() {
        "Nocturne-update.bin".to_string()
    } else {
        safe_name
    };

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        const CREATE_NEW_PROCESS_GROUP: u32 = 0x00000200;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x01000000;

        let temp_dir = std::env::temp_dir();
        let dest = temp_dir.join(&final_name);
        let dest_str = dest.to_string_lossy().to_string();
        let url_clone = url.clone();
        let dest_clone = dest.clone();
        let dest_str_clone = dest_str.clone();

        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            let download_script = format!(
                "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri '{}' -OutFile '{}' -UseBasicParsing",
                url_clone.replace('\'', "''"),
                dest_str_clone.replace('\'', "''")
            );

            let output = Command::new("powershell")
                .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &download_script])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("Failed to download Windows update: {e}"))?;

            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                return Err(if stderr.is_empty() {
                    "Failed to download Windows installer.".to_string()
                } else {
                    format!("Failed to download Windows installer: {stderr}")
                });
            }

            let meta = std::fs::metadata(&dest_clone)
                .map_err(|_| "Downloaded Windows installer was not found.".to_string())?;
            if meta.len() == 0 {
                let _ = std::fs::remove_file(&dest_clone);
                return Err("Downloaded Windows installer was empty.".to_string());
            }
            Ok(())
        })
        .await
        .map_err(|e| format!("Update download task failed: {e}"))??;

        let pid = std::process::id();
        let current_exe = std::env::current_exe()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        let is_msi = final_name.to_ascii_lowercase().ends_with(".msi");
        let install_stmt = if is_msi {
            format!(
                "Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/i', '{}', '/passive', '/norestart') -Wait",
                dest_str.replace('\'', "''")
            )
        } else {
            format!(
                "Start-Process -FilePath '{}' -ArgumentList '/S' -Wait",
                dest_str.replace('\'', "''")
            )
        };

        let log_path = temp_dir.join("nocturne-updater.log");
        let ps1_path = temp_dir.join("nocturne-updater.ps1");
        let script_body = format!(
            "$ErrorActionPreference = 'Continue'\r\n\
             $log = '{}'\r\n\
             try {{\r\n\
               Wait-Process -Id {} -Timeout 20 -ErrorAction SilentlyContinue\r\n\
               Get-Process -Name 'nocturne' -ErrorAction SilentlyContinue | Wait-Process -Timeout 5 -ErrorAction SilentlyContinue\r\n\
               Start-Sleep -Milliseconds 500\r\n\
               {}\r\n\
               $exe = @(\"$env:LOCALAPPDATA\\Nocturne\\*.exe\", \"$env:ProgramFiles\\Nocturne\\*.exe\") | ForEach-Object {{ Get-Item $_ -ErrorAction SilentlyContinue }} | Where-Object {{ $_.Name -notlike '*uninstall*' }} | Select-Object -First 1 -ExpandProperty FullName\r\n\
               if (-not $exe) {{ $exe = '{}' }}\r\n\
               if ($exe -and (Test-Path $exe)) {{ Start-Process -FilePath $exe }}\r\n\
             }} catch {{\r\n\
               $_ | Out-String | Set-Content -Path $log -Encoding UTF8\r\n\
             }}\r\n",
            log_path.to_string_lossy().replace('\'', "''"),
            pid,
            install_stmt,
            current_exe.replace('\'', "''")
        );

        std::fs::write(&ps1_path, script_body)
            .map_err(|e| format!("Failed to write Windows updater script: {e}"))?;

        let ps1_str = ps1_path.to_string_lossy().to_string();
        let spawn_updater = |flags: u32| {
            Command::new("powershell")
                .args([
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-WindowStyle",
                    "Hidden",
                    "-File",
                    &ps1_str,
                ])
                .creation_flags(flags)
                .spawn()
        };

        spawn_updater(CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW | CREATE_BREAKAWAY_FROM_JOB)
            .or_else(|_| spawn_updater(CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW))
            .map_err(|e| format!("Failed to launch Windows installer: {e}"))?;

        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(200));
            app.exit(0);
        });

        return Ok(format!("Closing app and installing update: {final_name}"));
    }

    #[cfg(target_os = "macos")]
    {
        use std::process::Command;

        let dest = std::env::temp_dir().join(&final_name);
        let dest_str = dest.to_string_lossy().to_string();
        let status = Command::new("sh")
            .arg("-c")
            .arg("curl -fsSL \"$1\" -o \"$2\" && open \"$2\"")
            .arg("--")
            .arg(&url)
            .arg(&dest_str)
            .status()
            .map_err(|e| format!("Failed to launch macOS updater: {e}"))?;

        if !status.success() {
            return Err("Failed to download or open macOS DMG.".to_string());
        }
        return Ok(format!("Opened installer: {final_name}"));
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = (app, url, final_name);
        Err("DIRECT_DOWNLOAD_FALLBACK".to_string())
    }
}

fn resolve_nocturne_documents_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    let base = app
        .path()
        .document_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| format!("Unable to resolve persistent Documents folder: {e}"))?;
    let dir = base.join("Nocturne");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Unable to create Documents/Nocturne folder: {e}"))?;
    Ok(dir)
}

fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "nocturne-book.epub".to_string()
    } else {
        trimmed.to_string()
    }
}

#[derive(Serialize)]
struct ScannedDeviceFile {
    path: String,
    filename: String,
    format: String,
    size_bytes: u64,
}

#[tauri::command]
fn mirror_file_to_documents(
    app: tauri::AppHandle,
    filename: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let dir = resolve_nocturne_documents_dir(&app)?;
    let safe = sanitize_filename(&filename);
    let dest = dir.join(safe);
    std::fs::write(&dest, bytes)
        .map_err(|e| format!("Unable to save file to Documents/Nocturne: {e}"))?;
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
fn scan_documents_folder(app: tauri::AppHandle) -> Result<Vec<ScannedDeviceFile>, String> {
    let dir = resolve_nocturne_documents_dir(&app)?;
    let mut results = Vec::new();
    let entries = std::fs::read_dir(&dir)
        .map_err(|e| format!("Unable to read Documents/Nocturne folder: {e}"))?;

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_uppercase())
            .unwrap_or_default();
        if !matches!(ext.as_str(), "EPUB" | "CBZ" | "CBR" | "PDF" | "M4B" | "MP3") {
            continue;
        }
        let filename = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("unknown")
            .to_string();
        let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
        results.push(ScannedDeviceFile {
            path: path.to_string_lossy().to_string(),
            filename,
            format: ext,
            size_bytes,
        });
    }
    Ok(results)
}

#[tauri::command]
fn read_device_file(app: tauri::AppHandle, path: String) -> Result<Vec<u8>, String> {
    let dir = resolve_nocturne_documents_dir(&app)?;
    let canon_dir = std::fs::canonicalize(&dir)
        .map_err(|e| format!("Unable to resolve Documents/Nocturne: {e}"))?;
    let target = std::fs::canonicalize(Path::new(&path))
        .map_err(|e| format!("File not found: {e}"))?;
    if !target.starts_with(&canon_dir) {
        return Err("Access denied: file is outside Documents/Nocturne.".to_string());
    }
    std::fs::read(&target).map_err(|e| format!("Unable to read file: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
            download_and_install_update,
            mirror_file_to_documents,
            scan_documents_folder,
            read_device_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running Nocturne");
}
