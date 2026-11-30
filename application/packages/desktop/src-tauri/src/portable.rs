use std::path::{Path, PathBuf};
use std::sync::OnceLock;

static PORTABLE: OnceLock<bool> = OnceLock::new();

/// True if the app was launched with a `portable.flag` file beside the executable.
pub fn is_portable_mode() -> bool {
    *PORTABLE.get_or_init(|| {
        if std::env::var_os("MYNOTES_PORTABLE").is_some() {
            return true;
        }
        if let Ok(exe) = std::env::current_exe() {
            return has_portable_flag(&exe);
        }
        false
    })
}

pub fn has_portable_flag(exe_path: &Path) -> bool {
    exe_path
        .parent()
        .map(|dir| dir.join("portable.flag").exists())
        .unwrap_or(false)
}

pub fn portable_data_dir(exe_path: &Path) -> Option<PathBuf> {
    if !has_portable_flag(exe_path) {
        return None;
    }
    Some(exe_path.parent()?.join("data"))
}

/// Must be called as early as possible in `main()` before Tauri/WebView2 initializes.
/// When `portable.flag` sits beside the executable, redirects all app data, config,
/// cache, and WebView2 profile paths into `<exe_dir>/data/` with zero OS install or registry writes.
pub fn configure_from_current_exe() {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let Some(data_dir) = portable_data_dir(&exe) else {
        return;
    };
    configure_for_data_dir(&data_dir);
}

pub fn configure_for_data_dir(data_dir: &Path) {
    let _ = std::fs::create_dir_all(data_dir);
    let webview_dir = data_dir.join("webview2");
    let config_dir = data_dir.join("config");
    let local_dir = data_dir.join("local");
    let cache_dir = data_dir.join("cache");
    for d in [&webview_dir, &config_dir, &local_dir, &cache_dir] {
        let _ = std::fs::create_dir_all(d);
    }

    // SAFETY: called single-threaded at process entry in main() before Tauri spawns threads.
    #[allow(unused_unsafe)]
    unsafe {
        std::env::set_var("MYNOTES_PORTABLE", "1");
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &webview_dir);
        std::env::set_var("APPDATA", &config_dir);
        std::env::set_var("LOCALAPPDATA", &local_dir);
        std::env::set_var("XDG_CONFIG_HOME", &config_dir);
        std::env::set_var("XDG_DATA_HOME", &local_dir);
        std::env::set_var("XDG_CACHE_HOME", &cache_dir);
    }
    let _ = PORTABLE.set(true);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portable_flag_resolves_adjacent_data_dir() {
        let tmp = std::env::temp_dir().join(format!("mynotes-portable-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        let fake_exe = tmp.join("my-notes.exe");
        std::fs::write(&fake_exe, b"exe").unwrap();

        assert!(!has_portable_flag(&fake_exe));
        assert!(portable_data_dir(&fake_exe).is_none());

        std::fs::write(tmp.join("portable.flag"), b"").unwrap();
        assert!(has_portable_flag(&fake_exe));
        let data = portable_data_dir(&fake_exe).unwrap();
        assert_eq!(data, tmp.join("data"));

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
