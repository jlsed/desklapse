use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri_plugin_shell::ShellExt;

/// Indicates how the FFmpeg binary was resolved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FfmpegSource {
    Custom,
    Bundled,
    Unavailable,
}

/// Result of resolving the FFmpeg sidecar or custom override binary.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegResolution {
    pub source: FfmpegSource,
    pub path: Option<String>,
    pub available: bool,
    pub detail: String,
}

/// Pure helper that resolves FFmpeg from an optional custom path or a bundled sidecar path.
pub fn resolve_ffmpeg_path(
    custom_override: Option<&Path>,
    bundled_candidate: Option<&Path>,
) -> FfmpegResolution {
    if let Some(custom) = custom_override
        && custom.is_file()
    {
        return FfmpegResolution {
            source: FfmpegSource::Custom,
            path: Some(custom.to_string_lossy().into_owned()),
            available: true,
            detail: "Using custom FFmpeg binary override.".to_string(),
        };
    }

    if let Some(bundled) = bundled_candidate
        && bundled.is_file()
    {
        return FfmpegResolution {
            source: FfmpegSource::Bundled,
            path: Some(bundled.to_string_lossy().into_owned()),
            available: true,
            detail: "Using bundled FFmpeg sidecar.".to_string(),
        };
    }

    FfmpegResolution {
        source: FfmpegSource::Unavailable,
        path: None,
        available: false,
        detail: "FFmpeg binary not found in custom override or bundled sidecar.".to_string(),
    }
}

/// Returns the expected bundled sidecar binary path next to the current executable, if resolvable.
fn bundled_sidecar_candidate() -> Option<PathBuf> {
    let exe_dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    let binary_name = if cfg!(target_os = "windows") {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    Some(exe_dir.join(binary_name))
}

/// Resolves FFmpeg for the running Tauri app, checking any custom override first and
/// verifying Tauri's `externalBin` sidecar registration as fallback.
pub fn resolve_ffmpeg_for_app(
    app: &tauri::AppHandle,
    custom_override: Option<&str>,
) -> FfmpegResolution {
    let custom_path = custom_override
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from);

    let bundled_candidate = bundled_sidecar_candidate();
    let resolved = resolve_ffmpeg_path(custom_path.as_deref(), bundled_candidate.as_deref());

    if resolved.available {
        return resolved;
    }

    // Fallback check through Tauri's shell sidecar API in case the sidecar is registered
    // without a matching file next to the test/dev executable.
    if app.shell().sidecar("ffmpeg").is_ok() {
        return FfmpegResolution {
            source: FfmpegSource::Bundled,
            path: Some("sidecar://ffmpeg".to_string()),
            available: true,
            detail: "Bundled FFmpeg sidecar registered via Tauri shell.".to_string(),
        };
    }

    resolved
}

/// Pure helper that resolves an executable FFmpeg file path for spawning `std::process::Command`.
pub fn resolve_ffmpeg_executable_from_paths(
    custom_override: Option<&Path>,
    bundled_candidate: Option<&Path>,
) -> Result<PathBuf, String> {
    let resolution = resolve_ffmpeg_path(custom_override, bundled_candidate);
    match resolution.path {
        Some(path) if resolution.available => Ok(PathBuf::from(path)),
        _ => Err(
            "FFmpeg binary was not found. Configure a valid custom FFmpeg path or verify the bundled sidecar in Settings & Diagnostics."
                .to_string(),
        ),
    }
}

/// Resolves an on-disk FFmpeg executable path for spawning export worker processes.
pub fn resolve_ffmpeg_executable(
    _app: &tauri::AppHandle,
    custom_override: Option<&str>,
) -> Result<PathBuf, String> {
    let custom_path = custom_override
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from);
    let bundled_candidate = bundled_sidecar_candidate();
    resolve_ffmpeg_executable_from_paths(custom_path.as_deref(), bundled_candidate.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_test_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock before unix epoch")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("desklapse_test_{label}_{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn prefers_valid_custom_override_over_bundled() {
        let dir = temp_test_dir("custom_wins");
        let custom = dir.join("custom-ffmpeg");
        let bundled = dir.join("bundled-ffmpeg");
        fs::write(&custom, b"custom").expect("write custom");
        fs::write(&bundled, b"bundled").expect("write bundled");

        let res = resolve_ffmpeg_path(Some(&custom), Some(&bundled));
        assert_eq!(res.source, FfmpegSource::Custom);
        assert!(res.available);
        assert_eq!(res.path.as_deref(), Some(custom.to_string_lossy().as_ref()));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn falls_back_to_bundled_when_custom_missing() {
        let dir = temp_test_dir("fallback");
        let missing = dir.join("does-not-exist");
        let bundled = dir.join("bundled-ffmpeg");
        fs::write(&bundled, b"bundled").expect("write bundled");

        let res = resolve_ffmpeg_path(Some(&missing), Some(&bundled));
        assert_eq!(res.source, FfmpegSource::Bundled);
        assert!(res.available);
        assert_eq!(
            res.path.as_deref(),
            Some(bundled.to_string_lossy().as_ref())
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn reports_unavailable_when_neither_exists() {
        let dir = temp_test_dir("unavailable");
        let missing_custom = dir.join("missing-custom");
        let missing_bundled = dir.join("missing-bundled");

        let res = resolve_ffmpeg_path(Some(&missing_custom), Some(&missing_bundled));
        assert_eq!(res.source, FfmpegSource::Unavailable);
        assert!(!res.available);
        assert!(res.path.is_none());

        let err = resolve_ffmpeg_executable_from_paths(
            Some(&missing_custom),
            Some(&missing_bundled),
        )
        .unwrap_err();
        assert!(err.contains("Settings & Diagnostics"));

        let valid = dir.join("valid-ffmpeg");
        fs::write(&valid, b"ok").expect("write valid");
        assert_eq!(
            resolve_ffmpeg_executable_from_paths(Some(&valid), None).expect("resolved"),
            valid
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
