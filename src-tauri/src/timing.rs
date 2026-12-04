use chrono::{DateTime, Local, Timelike};
use image::RgbaImage;
use std::time::Duration;

const SECONDS_PER_DAY: u32 = 86_400;

/// Parses `"H:MM"` or `"HH:MM"` into `(hour, minute)` with `hour < 24` and `minute < 60`.
pub fn parse_hh_mm(input: &str) -> Option<(u32, u32)> {
    let trimmed = input.trim();
    let (h_str, m_str) = trimmed.split_once(':')?;
    if h_str.is_empty()
        || h_str.len() > 2
        || m_str.len() != 2
        || !h_str.bytes().all(|b| b.is_ascii_digit())
        || !m_str.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }

    let hour: u32 = h_str.parse().ok()?;
    let minute: u32 = m_str.parse().ok()?;
    if hour >= 24 || minute >= 60 {
        return None;
    }
    Some((hour, minute))
}

/// Normalizes a time string to `"HH:MM"`, or returns `fallback` when invalid.
pub fn normalize_hh_mm(input: &str, fallback: &str) -> String {
    if let Some((hour, minute)) = parse_hh_mm(input) {
        format!("{hour:02}:{minute:02}")
    } else {
        fallback.to_string()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScheduleWindowState {
    Active {
        remaining_until_end: Duration,
        end_time_label: String,
    },
    WaitingForStart {
        wait_duration: Duration,
        start_time_label: String,
        end_time_label: String,
    },
}

/// Evaluates whether `now_secs_since_midnight` falls inside `[start_hh_mm, end_hh_mm)`.
/// Supports both same-day (`09:00`–`17:00`) and overnight (`22:00`–`02:00`) windows.
pub fn evaluate_schedule_window_at(
    now_secs_since_midnight: u32,
    start_hh_mm: &str,
    end_hh_mm: &str,
) -> Result<ScheduleWindowState, String> {
    let (sh, sm) = parse_hh_mm(start_hh_mm)
        .ok_or_else(|| format!("Invalid schedule start time: '{start_hh_mm}'."))?;
    let (eh, em) = parse_hh_mm(end_hh_mm)
        .ok_or_else(|| format!("Invalid schedule end time: '{end_hh_mm}'."))?;

    let start_secs = sh * 3600 + sm * 60;
    let end_secs = eh * 3600 + em * 60;
    if start_secs == end_secs {
        return Err("Schedule start and end times must be different.".to_string());
    }

    let now = now_secs_since_midnight.min(SECONDS_PER_DAY - 1);
    let start_label = format!("{sh:02}:{sm:02}");
    let end_label = format!("{eh:02}:{em:02}");

    if start_secs < end_secs {
        if now >= start_secs && now < end_secs {
            Ok(ScheduleWindowState::Active {
                remaining_until_end: Duration::from_secs(u64::from(end_secs - now)),
                end_time_label: end_label,
            })
        } else {
            let wait_secs = if now < start_secs {
                start_secs - now
            } else {
                SECONDS_PER_DAY - now + start_secs
            };
            Ok(ScheduleWindowState::WaitingForStart {
                wait_duration: Duration::from_secs(u64::from(wait_secs)),
                start_time_label: start_label,
                end_time_label: end_label,
            })
        }
    } else if now >= start_secs {
        Ok(ScheduleWindowState::Active {
            remaining_until_end: Duration::from_secs(u64::from(SECONDS_PER_DAY - now + end_secs)),
            end_time_label: end_label,
        })
    } else if now < end_secs {
        Ok(ScheduleWindowState::Active {
            remaining_until_end: Duration::from_secs(u64::from(end_secs - now)),
            end_time_label: end_label,
        })
    } else {
        Ok(ScheduleWindowState::WaitingForStart {
            wait_duration: Duration::from_secs(u64::from(start_secs - now)),
            start_time_label: start_label,
            end_time_label: end_label,
        })
    }
}

/// Evaluates a schedule window against a `chrono::DateTime<Local>`.
pub fn evaluate_schedule_window(
    now: DateTime<Local>,
    start_hh_mm: &str,
    end_hh_mm: &str,
) -> Result<ScheduleWindowState, String> {
    evaluate_schedule_window_at(now.num_seconds_from_midnight(), start_hh_mm, end_hh_mm)
}

#[inline]
fn mix_u64(mut h: u64, word: u64) -> u64 {
    h ^= word;
    h = h.wrapping_mul(0x9e37_79b9_7f4a_7c15);
    h ^ (h >> 29)
}

/// Computes a fast 64-bit exact pixel-buffer fingerprint without allocating.
pub fn compute_image_fingerprint(img: &RgbaImage) -> u64 {
    let mut hash = 0xcbf2_9ce4_8422_2325u64;
    hash = mix_u64(hash, u64::from(img.width()));
    hash = mix_u64(hash, u64::from(img.height()));

    let raw = img.as_raw();
    let mut chunks = raw.chunks_exact(8);
    for chunk in &mut chunks {
        let word = u64::from_le_bytes(chunk.try_into().expect("chunk length is 8"));
        hash = mix_u64(hash, word);
    }

    let rem = chunks.remainder();
    if !rem.is_empty() {
        let mut tail = [0u8; 8];
        tail[..rem.len()].copy_from_slice(rem);
        hash = mix_u64(hash, u64::from_le_bytes(tail));
    }

    hash = (hash ^ (hash >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    hash ^ (hash >> 31)
}

/// Computes a combined fingerprint across all captured monitors in a single tick.
pub fn compute_tick_fingerprint(frames: &[(&str, &RgbaImage)]) -> u64 {
    let mut hash = 0x517c_c1b7_2722_0a95u64;
    hash = mix_u64(hash, frames.len() as u64);
    for (device_name, img) in frames {
        for byte in device_name.as_bytes() {
            hash = mix_u64(hash, u64::from(*byte));
        }
        hash = mix_u64(hash, compute_image_fingerprint(img));
    }
    hash
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    #[test]
    fn parses_and_normalizes_hh_mm() {
        assert_eq!(parse_hh_mm("00:00"), Some((0, 0)));
        assert_eq!(parse_hh_mm("23:59"), Some((23, 59)));
        assert_eq!(parse_hh_mm("9:05"), Some((9, 5)));
        assert_eq!(parse_hh_mm("24:00"), None);
        assert_eq!(parse_hh_mm("09:60"), None);
        assert_eq!(parse_hh_mm("9:5"), None);
        assert_eq!(parse_hh_mm("abc"), None);

        assert_eq!(normalize_hh_mm("9:05", "09:00"), "09:05");
        assert_eq!(normalize_hh_mm("24:00", "09:00"), "09:00");
    }

    #[test]
    fn evaluates_same_day_and_overnight_windows() {
        let h = |hour: u32, min: u32| hour * 3600 + min * 60;

        // Same-day 09:00 - 17:00
        assert_eq!(
            evaluate_schedule_window_at(h(8, 30), "09:00", "17:00").unwrap(),
            ScheduleWindowState::WaitingForStart {
                wait_duration: Duration::from_secs(1800),
                start_time_label: "09:00".to_string(),
                end_time_label: "17:00".to_string(),
            }
        );
        assert_eq!(
            evaluate_schedule_window_at(h(12, 0), "09:00", "17:00").unwrap(),
            ScheduleWindowState::Active {
                remaining_until_end: Duration::from_secs(5 * 3600),
                end_time_label: "17:00".to_string(),
            }
        );
        assert_eq!(
            evaluate_schedule_window_at(h(18, 0), "09:00", "17:00").unwrap(),
            ScheduleWindowState::WaitingForStart {
                wait_duration: Duration::from_secs(15 * 3600),
                start_time_label: "09:00".to_string(),
                end_time_label: "17:00".to_string(),
            }
        );

        // Overnight 22:00 - 02:00
        assert_eq!(
            evaluate_schedule_window_at(h(21, 0), "22:00", "02:00").unwrap(),
            ScheduleWindowState::WaitingForStart {
                wait_duration: Duration::from_secs(3600),
                start_time_label: "22:00".to_string(),
                end_time_label: "02:00".to_string(),
            }
        );
        assert_eq!(
            evaluate_schedule_window_at(h(23, 0), "22:00", "02:00").unwrap(),
            ScheduleWindowState::Active {
                remaining_until_end: Duration::from_secs(3 * 3600),
                end_time_label: "02:00".to_string(),
            }
        );
        assert_eq!(
            evaluate_schedule_window_at(h(1, 0), "22:00", "02:00").unwrap(),
            ScheduleWindowState::Active {
                remaining_until_end: Duration::from_secs(3600),
                end_time_label: "02:00".to_string(),
            }
        );

        assert!(evaluate_schedule_window_at(h(9, 0), "09:00", "09:00").is_err());
    }

    #[test]
    fn compute_image_fingerprint_detects_single_pixel_and_dimension_changes() {
        let img1 = RgbaImage::from_pixel(16, 16, Rgba([10, 20, 30, 255]));
        let img2 = RgbaImage::from_pixel(16, 16, Rgba([10, 20, 30, 255]));
        assert_eq!(
            compute_image_fingerprint(&img1),
            compute_image_fingerprint(&img2)
        );

        let mut img_changed = img1.clone();
        img_changed.put_pixel(15, 15, Rgba([11, 20, 30, 255]));
        assert_ne!(
            compute_image_fingerprint(&img1),
            compute_image_fingerprint(&img_changed)
        );

        let img_different_dims = RgbaImage::from_pixel(16, 17, Rgba([10, 20, 30, 255]));
        assert_ne!(
            compute_image_fingerprint(&img1),
            compute_image_fingerprint(&img_different_dims)
        );
    }
}
