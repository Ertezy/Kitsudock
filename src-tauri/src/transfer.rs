//! Перенос настроек: сохранить их файлом и загрузить на другом компьютере или
//! после переустановки Windows.
//!
//! Файл — тот же `config.json`, но доверия ему меньше: его могли прислать. Он
//! называет, какие программы запускать, поэтому страница перед загрузкой
//! предупреждает, а здесь отбрасывается то, что сработало бы ещё до нажатия
//! «Играть»: пути не на диске этого компьютера и адрес данных не https.

use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf, Prefix};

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

/// Записывает баннеры файлом календаря. Содержимое собирает страница, поэтому
/// писать сюда можно только календарь и только под его именем: иначе этой дорогой
/// на диск лёг бы любой файл.
pub fn save_calendar(path: &Path, text: &str) -> Result<(), AppError> {
    let failed = |e: String| AppError::with(code::CALENDAR_SAVE_FAILED, e);
    let named = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("ics"));
    if !named || !text.starts_with("BEGIN:VCALENDAR\r\n") || text.len() as u64 > MAX_FILE {
        return Err(failed(path.display().to_string()));
    }
    fs::write(path, text).map_err(|e| failed(format!("{}: {e}", path.display())))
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
            if path.as_deref().is_some_and(|p| !is_on_a_drive(p)) {
                *path = None;
            }
        }
    }
    Ok(cfg)
}

/// Полный путь на диске с буквой (`D:\…`). Всё остальное из чужого файла не
/// берётся: обращение к пути на другой компьютер (`\\сервер\папка`,
/// `\??\UNC\…`) — даже проверка, есть ли файл, — стучится на чужой сервер и
/// представляется ему учётной записью Windows, а неполный путь привёл бы неведомо
/// куда. Перечислить дозволенное надёжнее, чем все виды сетевых путей. Сетевой
/// диск со своей буквой годится: его подключал сам человек.
fn is_on_a_drive(path: &Path) -> bool {
    path.is_absolute()
        && matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_)))
}

/// Куда ложится копия прежних настроек перед загрузкой: первое свободное имя.
/// Прежние копии не затираются — иначе вторая загрузка подряд стёрла бы
/// настоящие настройки, оставив копию первой загрузки.
pub fn backup_path(config: &Path) -> PathBuf {
    let named = |suffix: String| config.with_file_name(format!("config.json.before-import{suffix}"));
    std::iter::once(named(String::new()))
        .chain((2..).map(|n| named(format!("-{n}"))))
        .find(|path| !path.exists())
        .expect("имён бесконечно много")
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

    #[test]
    fn only_a_calendar_is_saved_and_only_under_its_name() {
        let dir = temp("calendar");
        let text = "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n";
        for name in ["run.bat", "config.json", "noext", "a.ics.exe"] {
            assert_eq!(save_calendar(&dir.join(name), text).unwrap_err().code, code::CALENDAR_SAVE_FAILED);
            assert!(!dir.join(name).exists());
        }
        assert!(save_calendar(&dir.join("bad.ics"), "@echo off").is_err());
        let good = dir.join("banners.ICS");
        save_calendar(&good, text).unwrap();
        assert_eq!(fs::read_to_string(&good).unwrap(), text);
        let _ = fs::remove_dir_all(&dir);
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
    fn only_full_paths_on_a_drive_are_taken() {
        for good in [r"D:\Games\a.exe", "c:/Games/a.exe"] {
            assert!(is_on_a_drive(Path::new(good)), "{good}");
        }
        for bad in [
            r"\\server\share\a.exe",
            "//server/share/a.exe",
            r"\??\UNC\server\share\a.exe",
            r"\\?\UNC\server\share\a.exe",
            r"\\.\pipe\a",
            r"\Games\a.exe",
            r"D:a.exe",
            r"..\a.exe",
            "a.exe",
            "",
        ] {
            assert!(!is_on_a_drive(Path::new(bad)), "{bad}");
        }
    }

    #[test]
    fn every_copy_of_the_old_settings_gets_its_own_name() {
        let dir = temp("backups");
        let config = dir.join("config.json");
        let first = backup_path(&config);
        fs::write(&first, "настоящие").unwrap();
        let second = backup_path(&config);
        assert_ne!(first, second);
        fs::write(&second, "после первой загрузки").unwrap();
        assert!(!backup_path(&config).exists());
        assert_eq!(fs::read_to_string(&first).unwrap(), "настоящие");
        let _ = fs::remove_dir_all(dir);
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
