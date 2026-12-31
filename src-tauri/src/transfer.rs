//! Перенос настроек: сохранить их файлом и загрузить на другом компьютере или
//! после переустановки Windows.
//!
//! Файл — тот же `config.json`, но доверия ему меньше: его могли прислать. Он
//! называет, какие программы запускать, поэтому страница перед загрузкой
//! предупреждает, а здесь отбрасывается то, что сработало бы ещё до нажатия
//! «Играть»: сетевые пути и адрес данных не https.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use crate::config::{self, AppConfig};
use crate::error::{code, AppError};

/// Настройки занимают несколько килобайт; файл больше мегабайта — не они.
const MAX_FILE: u64 = 1024 * 1024;

/// Записывает настройки в выбранный человеком файл.
pub fn export_to(path: &Path, cfg: &AppConfig) -> Result<(), AppError> {
    let failed = |e: String| AppError::with(code::CONFIG_SAVE_FAILED, e);
    let json = serde_json::to_string_pretty(cfg).map_err(|e| failed(e.to_string()))?;
    fs::write(path, json).map_err(|e| failed(format!("{}: {e}", path.display())))
}

/// Читает и проверяет файл настроек. Свои настройки при этом не тронуты:
/// негодный файл — ошибка, а не настройки «с чистого листа».
pub fn read_from(path: &Path) -> Result<AppConfig, AppError> {
    let unreadable = |e: std::io::Error| AppError::with(code::SETTINGS_FILE_BAD, e.to_string());
    let mut bytes = Vec::new();
    // Предел стоит на самом чтении, а не на размере из каталога: тот мог
    // измениться или соврать.
    fs::File::open(path)
        .and_then(|f| f.take(MAX_FILE + 1).read_to_end(&mut bytes))
        .map_err(unreadable)?;
    if bytes.len() as u64 > MAX_FILE {
        return Err(AppError::new(code::SETTINGS_FILE_BAD));
    }
    let text = String::from_utf8(bytes).map_err(|_| AppError::new(code::SETTINGS_FILE_BAD))?;
    parse(&text)
}

fn parse(text: &str) -> Result<AppConfig, AppError> {
    let bad = || AppError::new(code::SETTINGS_FILE_BAD);
    // Блокнот Windows дописывает в начало метку порядка байтов.
    let raw: serde_json::Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|_| bad())?;
    let version = raw.get("version").and_then(|v| v.as_u64()).ok_or_else(bad)?;
    if version > u64::from(config::CURRENT_VERSION) {
        return Err(AppError::new(code::SETTINGS_FILE_NEWER));
    }
    // Сохранять настройки файлом умеют только версии с текущей схемой.
    if version != u64::from(config::CURRENT_VERSION) {
        return Err(bad());
    }
    let listed = raw.get("games").and_then(|v| v.as_array()).ok_or_else(bad)?.len();
    let mut cfg = config::from_current(&raw);
    // Игры были, и ни одна не прочиталась — это не наш файл, а не пустой док.
    if listed > 0 && cfg.games.is_empty() {
        return Err(bad());
    }

    // Человек уже настраивал приложение: экран первого запуска не нужен, даже
    // если игр в файле нет.
    cfg.seeded = true;
    cfg.hub_url = cfg.hub_url.filter(|u| crate::hub::is_safe_https(u));
    let mut ids = std::collections::HashSet::new();
    cfg.games.retain(|g| !g.id.is_empty() && ids.insert(g.id.clone()));
    for game in &mut cfg.games {
        for path in [&mut game.exe_path, &mut game.install_path, &mut game.background, &mut game.icon, &mut game.video] {
            if path.as_deref().is_some_and(is_network_path) {
                *path = None;
            }
        }
    }
    Ok(cfg)
}

/// Путь на другой компьютер (`\\сервер\папка`) или к устройству (`\\.\…`).
/// Одно обращение к такому пути — даже проверка, есть ли файл, — стучится на
/// чужой сервер и представляется ему учётной записью Windows. Сетевой диск со
/// своей буквой сюда не попадает: его подключал сам человек.
fn is_network_path(path: &Path) -> bool {
    let text = path.to_string_lossy();
    let mut start = text.chars();
    matches!((start.next(), start.next()), (Some('\\' | '/'), Some('\\' | '/')))
}

/// Куда ложится копия прежних настроек перед загрузкой чужих.
pub fn backup_path(config: &Path) -> PathBuf {
    config.with_file_name("config.json.before-import")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{Game, Launch};

    fn temp(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("gh-transfer-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sample() -> AppConfig {
        let mut game = Game::manual("hsr".into(), "Honkai: Star Rail".into());
        game.exe_path = Some(PathBuf::from(r"D:\Games\StarRail.exe"));
        game.args = "-window".into();
        AppConfig {
            seeded: true,
            redeemed: vec!["hsr:FOX".into()],
            animation: false,
            games: vec![game],
            ..AppConfig::default()
        }
    }

    fn code_of(result: Result<AppConfig, AppError>) -> &'static str {
        result.expect_err("файл не должен приниматься").code
    }

    #[test]
    fn a_saved_file_loads_back_the_same() {
        let dir = temp("round");
        let file = dir.join("settings.json");
        export_to(&file, &sample()).unwrap();
        let back = read_from(&file).unwrap();
        assert_eq!(serde_json::to_value(&back).unwrap(), serde_json::to_value(sample()).unwrap());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_mark_that_notepad_adds_does_not_spoil_the_file() {
        let text = format!("\u{feff}{}", serde_json::to_string(&sample()).unwrap());
        assert_eq!(parse(&text).unwrap().games.len(), 1);
    }

    #[test]
    fn other_files_are_refused() {
        for text in [
            "",
            "not json",
            "[]",
            "{}",
            r#"{"version":3}"#,
            r#"{"version":3,"games":{}}"#,
            r#"{"version":3,"games":[{"name":"x"}]}"#,
            r#"{"version":2,"games":[]}"#,
            r#"{"games":[]}"#,
        ] {
            assert_eq!(code_of(parse(text)), code::SETTINGS_FILE_BAD, "{text}");
        }
        assert_eq!(code_of(parse(r#"{"version":4,"games":[]}"#)), code::SETTINGS_FILE_NEWER);
    }

    #[test]
    fn a_missing_or_huge_file_is_refused() {
        let dir = temp("huge");
        assert_eq!(code_of(read_from(&dir.join("none.json"))), code::SETTINGS_FILE_BAD);
        let file = dir.join("huge.json");
        fs::write(&file, vec![b' '; MAX_FILE as usize + 1]).unwrap();
        assert_eq!(code_of(read_from(&file)), code::SETTINGS_FILE_BAD);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn network_paths_and_an_unsafe_data_address_are_not_taken() {
        let mut cfg = sample();
        cfg.hub_url = Some("http://example.test/hub.json".into());
        cfg.games[0].background = Some(PathBuf::from(r"\\evil\share\a.png"));
        cfg.games[0].icon = Some(PathBuf::from("//evil/share/a.png"));
        cfg.games[0].video = Some(PathBuf::from(r"E:\Videos\a.mp4"));
        let read = parse(&serde_json::to_string(&cfg).unwrap()).unwrap();
        assert_eq!(read.hub_url, None);
        assert_eq!((&read.games[0].background, &read.games[0].icon), (&None, &None));
        assert_eq!(read.games[0].video, Some(PathBuf::from(r"E:\Videos\a.mp4")));
        assert_eq!(read.games[0].exe_path, Some(PathBuf::from(r"D:\Games\StarRail.exe")));
        assert_eq!(read.games[0].launch, Launch::Exe);
    }

    #[test]
    fn a_repeated_game_id_is_taken_once() {
        let mut cfg = sample();
        cfg.games.push(Game::manual("hsr".into(), "Copy".into()));
        let read = parse(&serde_json::to_string(&cfg).unwrap()).unwrap();
        assert_eq!(read.games.len(), 1);
        assert_eq!(read.games[0].title, "Honkai: Star Rail");
    }
}
