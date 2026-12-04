use std::time::{Duration, Instant};

#[cfg(any(target_os = "macos", target_os = "linux"))]
use std::process::Command;

/// Decodes a UTF-16 NUL-terminated buffer into a Rust `String`.
pub fn parse_utf16_nul_terminated(buf: &[u16]) -> String {
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..len])
}

/// Returns `true` when the active Windows input desktop is the unlocked `"Default"` desktop.
pub fn is_default_windows_desktop(name: &str) -> bool {
    name.trim().eq_ignore_ascii_case("Default")
}

/// Parses `ioreg -n Root -d1` output on macOS for `"CGSSessionScreenIsLocked" = Yes`.
#[allow(dead_code)]
pub fn parse_macos_ioreg_locked(output: &str) -> bool {
    output.lines().any(|line| {
        let lower = line.to_ascii_lowercase();
        lower.contains("cgssessionscreenislocked") && lower.contains("yes")
    })
}

/// Parses `loginctl show-session <id> -p LockedHint --value` output on Linux.
#[allow(dead_code)]
pub fn parse_linux_locked_hint(output: &str) -> bool {
    output.trim().eq_ignore_ascii_case("yes")
}

/// Checks whether the OS session is currently locked/asleep without heavy polling.
pub struct LockStateChecker {
    #[allow(dead_code)]
    last_check: Option<Instant>,
    #[allow(dead_code)]
    last_locked: bool,
    #[allow(dead_code)]
    poll_interval: Duration,
}

impl Default for LockStateChecker {
    fn default() -> Self {
        Self::new(Duration::from_secs(3))
    }
}

impl LockStateChecker {
    pub fn new(poll_interval: Duration) -> Self {
        Self {
            last_check: None,
            last_locked: false,
            poll_interval,
        }
    }

    pub fn is_screen_locked(&mut self) -> bool {
        #[cfg(target_os = "windows")]
        {
            check_windows_screen_locked()
        }

        #[cfg(target_os = "macos")]
        {
            if let Some(last) = self.last_check
                && last.elapsed() < self.poll_interval
            {
                return self.last_locked;
            }
            let locked = Command::new("ioreg")
                .args(["-n", "Root", "-d1"])
                .output()
                .ok()
                .map(|out| parse_macos_ioreg_locked(&String::from_utf8_lossy(&out.stdout)))
                .unwrap_or(false);
            self.last_check = Some(Instant::now());
            self.last_locked = locked;
            locked
        }

        #[cfg(target_os = "linux")]
        {
            if let Some(last) = self.last_check
                && last.elapsed() < self.poll_interval
            {
                return self.last_locked;
            }
            let locked = std::env::var("XDG_SESSION_ID")
                .ok()
                .filter(|id| !id.trim().is_empty())
                .and_then(|id| {
                    Command::new("loginctl")
                        .args(["show-session", &id, "-p", "LockedHint", "--value"])
                        .output()
                        .ok()
                })
                .map(|out| parse_linux_locked_hint(&String::from_utf8_lossy(&out.stdout)))
                .unwrap_or(false);
            self.last_check = Some(Instant::now());
            self.last_locked = locked;
            locked
        }

        #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
        {
            false
        }
    }
}

#[cfg(target_os = "windows")]
fn check_windows_screen_locked() -> bool {
    use windows_sys::Win32::System::StationsAndDesktops::{
        CloseDesktop, DESKTOP_READOBJECTS, GetUserObjectInformationW, OpenInputDesktop, UOI_NAME,
    };

    let hdesk = unsafe { OpenInputDesktop(0, 0, DESKTOP_READOBJECTS) };
    if hdesk.is_null() {
        return true;
    }

    let mut buf = [0u16; 128];
    let mut needed: u32 = 0;
    let byte_len = std::mem::size_of_val(&buf) as u32;
    let ok = unsafe {
        GetUserObjectInformationW(hdesk, UOI_NAME, buf.as_mut_ptr().cast(), byte_len, &mut needed)
    };
    unsafe {
        CloseDesktop(hdesk);
    }

    if ok == 0 {
        return true;
    }
    let name = parse_utf16_nul_terminated(&buf);
    !is_default_windows_desktop(&name)
}

/// Computes elapsed idle duration from 32-bit Windows tick counts, handling 49.7-day rollover.
pub fn compute_windows_idle_duration(now_tick: u32, last_input_tick: u32) -> Duration {
    Duration::from_millis(u64::from(now_tick.wrapping_sub(last_input_tick)))
}

/// Parses `ioreg -c IOHIDSystem -d 4` output on macOS for `"HIDIdleTime" = <nanoseconds>`.
#[allow(dead_code)]
pub fn parse_macos_hid_idle_time(output: &str) -> Option<Duration> {
    for line in output.lines() {
        let lower = line.to_ascii_lowercase();
        if let Some(pos) = lower.find("hididletime") {
            let after_key = &line[pos + "hididletime".len()..];
            if let Some((_, rhs)) = after_key.split_once('=') {
                let token = rhs.trim().trim_end_matches([',', ';']).trim();
                if let Ok(nanos) = token.parse::<u64>() {
                    return Some(Duration::from_nanos(nanos));
                }
            }
        }
    }
    None
}

/// Parses plain millisecond idle output from `xprintidle` or `qdbus ... GetSessionIdleTime`.
#[allow(dead_code)]
pub fn parse_linux_xprintidle_ms(output: &str) -> Option<Duration> {
    output.trim().parse::<u64>().ok().map(Duration::from_millis)
}

/// Parses `gdbus` Mutter IdleMonitor output such as `(uint64 42500,)`.
#[allow(dead_code)]
pub fn parse_linux_mutter_idle_ms(output: &str) -> Option<Duration> {
    output
        .split_whitespace()
        .map(|tok| tok.trim_matches(|c: char| matches!(c, '(' | ')' | ',')))
        .find_map(|tok| tok.parse::<u64>().ok())
        .map(Duration::from_millis)
}

/// Queries OS-level keyboard/mouse user idle duration with lightweight rate limiting.
pub struct IdleStateChecker {
    #[allow(dead_code)]
    last_check: Option<Instant>,
    #[allow(dead_code)]
    last_idle: Option<Duration>,
    #[allow(dead_code)]
    poll_interval: Duration,
}

impl Default for IdleStateChecker {
    fn default() -> Self {
        Self::new(Duration::from_secs(1))
    }
}

impl IdleStateChecker {
    pub fn new(poll_interval: Duration) -> Self {
        Self {
            last_check: None,
            last_idle: None,
            poll_interval,
        }
    }

    pub fn idle_duration(&mut self) -> Option<Duration> {
        #[cfg(target_os = "windows")]
        {
            check_windows_idle_duration()
        }

        #[cfg(target_os = "macos")]
        {
            if let Some(last) = self.last_check
                && last.elapsed() < self.poll_interval
            {
                return self.last_idle;
            }
            let idle = Command::new("ioreg")
                .args(["-c", "IOHIDSystem", "-d", "4"])
                .output()
                .ok()
                .filter(|out| out.status.success())
                .and_then(|out| parse_macos_hid_idle_time(&String::from_utf8_lossy(&out.stdout)));
            self.last_check = Some(Instant::now());
            self.last_idle = idle;
            idle
        }

        #[cfg(target_os = "linux")]
        {
            if let Some(last) = self.last_check
                && last.elapsed() < self.poll_interval
            {
                return self.last_idle;
            }
            let idle = check_linux_idle_duration();
            self.last_check = Some(Instant::now());
            self.last_idle = idle;
            idle
        }

        #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
        {
            None
        }
    }
}

#[cfg(target_os = "windows")]
fn check_windows_idle_duration() -> Option<Duration> {
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

    let mut lii = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    let ok = unsafe { GetLastInputInfo(&mut lii) };
    if ok == 0 {
        return None;
    }
    let now_tick = unsafe { GetTickCount() };
    Some(compute_windows_idle_duration(now_tick, lii.dwTime))
}

#[cfg(target_os = "linux")]
fn check_linux_idle_duration() -> Option<Duration> {
    if let Ok(out) = Command::new("xprintidle").output()
        && out.status.success()
        && let Some(dur) = parse_linux_xprintidle_ms(&String::from_utf8_lossy(&out.stdout))
    {
        return Some(dur);
    }

    if let Ok(out) = Command::new("gdbus")
        .args([
            "call",
            "--session",
            "--dest",
            "org.gnome.Mutter.IdleMonitor",
            "--object-path",
            "/org/gnome/Mutter/IdleMonitor/Core",
            "--method",
            "org.gnome.Mutter.IdleMonitor.GetIdletime",
        ])
        .output()
        && out.status.success()
        && let Some(dur) = parse_linux_mutter_idle_ms(&String::from_utf8_lossy(&out.stdout))
    {
        return Some(dur);
    }

    if let Ok(out) = Command::new("qdbus")
        .args([
            "org.freedesktop.ScreenSaver",
            "/ScreenSaver",
            "GetSessionIdleTime",
        ])
        .output()
        && out.status.success()
        && let Some(dur) = parse_linux_xprintidle_ms(&String::from_utf8_lossy(&out.stdout))
    {
        return Some(dur);
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_utf16_and_identifies_default_desktop() {
        let default_buf: Vec<u16> = "Default\0extra".encode_utf16().collect();
        let name = parse_utf16_nul_terminated(&default_buf);
        assert_eq!(name, "Default");
        assert!(is_default_windows_desktop(&name));

        assert!(!is_default_windows_desktop("Winlogon"));
        assert!(!is_default_windows_desktop("Screen-saver"));
    }

    #[test]
    fn parses_macos_and_linux_lock_outputs() {
        let locked_ioreg = r#"    "CGSSessionScreenIsLocked" = Yes"#;
        let unlocked_ioreg = r#"    "CGSSessionScreenIsLocked" = No"#;
        assert!(parse_macos_ioreg_locked(locked_ioreg));
        assert!(!parse_macos_ioreg_locked(unlocked_ioreg));
        assert!(!parse_macos_ioreg_locked(""));

        assert!(parse_linux_locked_hint("yes\n"));
        assert!(!parse_linux_locked_hint("no\n"));
        assert!(!parse_linux_locked_hint(""));
    }

    #[test]
    fn computes_windows_idle_duration_including_rollover() {
        assert_eq!(
            compute_windows_idle_duration(5_000, 2_500),
            Duration::from_millis(2_500)
        );
        assert_eq!(
            compute_windows_idle_duration(1_000, u32::MAX - 499),
            Duration::from_millis(1_500)
        );
    }

    #[test]
    fn parses_macos_hid_idle_time_output() {
        let sample = r#"
    | |   "HIDIdleTime" = 4500000000
"#;
        assert_eq!(
            parse_macos_hid_idle_time(sample),
            Some(Duration::from_nanos(4_500_000_000))
        );
        assert_eq!(parse_macos_hid_idle_time(r#""OtherKey" = 123"#), None);
        assert_eq!(
            parse_macos_hid_idle_time(r#""HIDIdleTime" = invalid"#),
            None
        );
    }

    #[test]
    fn parses_linux_idle_outputs() {
        assert_eq!(
            parse_linux_xprintidle_ms("42500\n"),
            Some(Duration::from_millis(42_500))
        );
        assert_eq!(parse_linux_xprintidle_ms(""), None);
        assert_eq!(parse_linux_xprintidle_ms("not-a-number"), None);

        assert_eq!(
            parse_linux_mutter_idle_ms("(uint64 42500,)\n"),
            Some(Duration::from_millis(42_500))
        );
        assert_eq!(
            parse_linux_mutter_idle_ms("(uint32 0,)\n"),
            Some(Duration::from_millis(0))
        );
        assert_eq!(parse_linux_mutter_idle_ms(""), None);
        assert_eq!(parse_linux_mutter_idle_ms("(uint64 invalid,)"), None);
    }
}
