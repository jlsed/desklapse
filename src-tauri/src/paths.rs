use serde::Serialize;
use std::path::PathBuf;
use tauri::Manager;

/// Standard OS-specific directories and key file paths for DeskLapse.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPaths {
    pub config_dir: PathBuf,
    pub data_dir: PathBuf,
    pub sessions_dir: PathBuf,
    pub exports_dir: PathBuf,
    pub settings_file: PathBuf,
}

/// Builds derived application paths from resolved config and data root directories.
pub fn build_app_paths(config_dir: PathBuf, data_dir: PathBuf) -> AppPaths {
    let sessions_dir = data_dir.join("sessions");
    let exports_dir = data_dir.join("exports");
    let settings_file = config_dir.join("settings.json");
    AppPaths {
        config_dir,
        data_dir,
        sessions_dir,
        exports_dir,
        settings_file,
    }
}

/// Resolves OS-standard `app_config_dir` and `app_data_dir` via Tauri's path resolver.
pub fn resolve_app_paths(app: &tauri::AppHandle) -> Result<AppPaths, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|err| format!("Failed to resolve app_config_dir: {err}"))?;
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("Failed to resolve app_data_dir: {err}"))?;

    Ok(build_app_paths(config_dir, data_dir))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_app_paths_derives_expected_subpaths() {
        let config = PathBuf::from("test-config");
        let data = PathBuf::from("test-data");
        let paths = build_app_paths(config.clone(), data.clone());

        assert_eq!(paths.config_dir, config);
        assert_eq!(paths.data_dir, data);
        assert_eq!(paths.sessions_dir, data.join("sessions"));
        assert_eq!(paths.exports_dir, data.join("exports"));
        assert_eq!(paths.settings_file, config.join("settings.json"));
    }
}
