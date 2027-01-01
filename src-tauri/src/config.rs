//! Пользовательские настройки: %APPDATA%\<identifier>\config.json
//!
//! Схема версии 3. От версии 1 к версии 2 игра стала записью в конфиге,
//! а не константой в коде, и `games` — упорядоченный массив, а не словарь.
//! Порядок значим: он задаёт док на главном экране, а словарь давал бы
//! случайный порядок при каждом запуске. Версия 3 добавляет `seeded` (был ли
//! уже первый запуск) и `behaviour` (настройки поведения окна).
//!
//! Запись атомарная: во временный файл рядом, затем переименование поверх.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::cell::Cell;
use std::sync::{Mutex, MutexGuard, PoisonError};
use tauri::{AppHandle, Manager};

pub const CURRENT_VERSION: u32 = 3;

/// Один замок на процесс для файла конфига. Команды асинхронные и идут
/// одновременно; без замка две правки вплотную читают один и тот же файл, и
/// записанная второй молча отменяет первую. Читает файл тоже только тот, кто
/// держит замок: чтение старого конфига само его переписывает (перенос
/// версий), а на Windows переименование поверх открытого файла не проходит.
static FILE_LOCK: Mutex<()> = Mutex::new(());

thread_local! {
    /// Держит ли этот поток `FILE_LOCK`. Замок не повторный: `load` или
    /// `update` изнутри `update` ждали бы сами себя вечно. Флаг превращает
    /// такую ошибку в немедленную панику в тестах и отладочной сборке.
    static HOLDS_FILE_LOCK: Cell<bool> = const { Cell::new(false) };
}

/// Взятый `FILE_LOCK`; при освобождении снимает флаг потока.
struct FileGuard {
    _guard: MutexGuard<'static, ()>,
}

impl Drop for FileGuard {
    fn drop(&mut self) {
        HOLDS_FILE_LOCK.with(|held| held.set(false));
    }
}

/// Упавший с паникой держатель замка не должен ронять приложение: файл
/// пишется атомарно, так что на диске всегда целый конфиг, и замок можно
/// брать дальше.
fn lock_file() -> FileGuard {
    debug_assert!(
        !HOLDS_FILE_LOCK.with(Cell::get),
        "замок конфига уже взят этим потоком: load или update внутри update"
    );
    let guard = FILE_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    HOLDS_FILE_LOCK.with(|held| held.set(true));
    FileGuard { _guard: guard }
}

/// Способ запуска определён в `stores`, потому что узнаём мы его из манифеста
/// магазина. Переэкспортируем, чтобы остальной код писал `config::Launch`.
pub use crate::stores::Launch;

/// Одна игра в списке пользователя.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    /// Стабильный идентификатор внутри конфига.
    pub id: String,
    pub title: String,
    /// Связь с контентом в файле хаба. `None` — игра добавлена вручную,
    /// новостей и кодов по ней не будет.
    #[serde(default)]
    pub content_id: Option<String>,
    pub launch: Launch,
    /// Папка установки — по ней проверяем, что игра не переехала.
    #[serde(default)]
    pub install_path: Option<PathBuf>,
    /// Исполняемый файл. Обязателен для `Launch::Exe`.
    #[serde(default)]
    pub exe_path: Option<PathBuf>,
    #[serde(default)]
    pub args: String,
    /// Картинка фона, подставленная пользователем.
    #[serde(default)]
    pub background: Option<PathBuf>,
    /// Картинка иконки, подставленная человеком. Перекрывает добытую из файла
    /// игры: это осознанный выбор, и автоматика его не трогает.
    #[serde(default)]
    pub icon: Option<PathBuf>,
    /// Своё видео фона. Важнее своей картинки и картинки магазина.
    #[serde(default)]
    pub video: Option<PathBuf>,
    /// Человек сам выбрал «нет данных» для этой игры. Пустой `content_id`
    /// бывает и у игры, которую каталог просто не узнал при добавлении, и
    /// такую сверка с магазинами при запуске привязывает заново; выбор
    /// человека она трогать не должна. Нет поля в файле — `false`.
    #[serde(default)]
    pub content_unlinked: bool,
    /// Как человек выбрал запускать игру. `None` — как было всегда: через
    /// магазин, если игра оттуда, иначе напрямую. Выбранный способ, который
    /// стал недоступен (лаунчер удалили), просто не действует, пока не вернётся:
    /// запуск берёт умолчание, а запись остаётся как есть (`launch::chosen_way`).
    /// Незнакомое значение — тоже `None`, а не потерянная игра.
    #[serde(default, deserialize_with = "lenient_way")]
    pub launch_way: Option<LaunchWay>,
}

/// Способ запуска на выбор человека. Какие из них доступны игре, решает
/// `launch::available_ways`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LaunchWay {
    /// Ссылкой Steam или Epic (`Launch::Steam`, `Launch::Epic`).
    Store,
    /// Файлом игры (`exe_path`) с её аргументами.
    Direct,
    /// Собственным лаунчером игры (`stores::launchers::Launcher`).
    Launcher,
}

fn lenient_way<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<LaunchWay>, D::Error> {
    let value = serde_json::Value::deserialize(d)?;
    Ok(serde_json::from_value(value).ok())
}

impl Game {
    /// Игра без привязки к каталогу контента — добавленная руками.
    /// Пока не вызывается за пределами тестов: конструктор для будущего экрана
    /// добавления вручную.
    #[allow(dead_code)]
    pub fn manual(id: String, title: String) -> Self {
        Self {
            id,
            title,
            content_id: None,
            launch: Launch::Exe,
            install_path: None,
            exe_path: None,
            args: String::new(),
            background: None,
            icon: None,
            video: None,
            content_unlinked: false,
            launch_way: None,
        }
    }
}

/// Настройки поведения окна.
///
/// Крестик по умолчанию прячет окно в трей. После запуска игры окно по
/// умолчанию остаётся: так другую игру можно запустить сразу, не доставая окно
/// из трея. Это умолчание действует с 0.1.1, первой публичной версии.
/// Размеры интерфейса на выбор, в процентах.
pub const SCALES: [u32; 4] = [90, 100, 110, 125];

fn full_size() -> u32 {
    100
}

/// Умолчания нужны только свежей установке и конфигу без блока поведения;
/// сохранённое человеком значение никогда не меняется.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Behaviour {
    /// Крестик прячет окно в трей, а не закрывает приложение.
    pub close_to_tray: bool,
    /// После удачного запуска игры окно уходит в трей.
    pub tray_on_launch: bool,
    /// Точка на значке в трее, когда что-то скоро пропадёт. Поле моложе блока:
    /// без умолчания старый конфиг потерял бы весь блок.
    #[serde(default = "on")]
    pub tray_mark: bool,
}

fn on() -> bool {
    true
}

impl Default for Behaviour {
    fn default() -> Self {
        Self {
            close_to_tray: true,
            tray_on_launch: false,
            tray_mark: true,
        }
    }
}

/// Язык интерфейса. По умолчанию английский — и для свежей установки, и для
/// конфига, где поля ещё нет.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    #[default]
    En,
    Ru,
    Zh,
    Ja,
    Ko,
}

/// Язык видео в панели. По умолчанию английский.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VideoLanguage {
    #[default]
    En,
    Ja,
}

/// Свёрнутое на главном экране: разделы боковой панели и столбик соцсетей.
/// Общее для всех игр. Нет блока или поля — развёрнуто.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Collapsed {
    pub dailies: bool,
    /// Сроки в других играх.
    pub soon: bool,
    pub codes: bool,
    pub banners: bool,
    pub videos: bool,
    /// Столбик соцсетей уехал за край сцены.
    pub socials: bool,
}

/// Что сворачивается — по одному: два нажатия вплотную не должны затирать
/// друг друга, поэтому страница шлёт одно поле, а не весь блок.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Fold {
    Dailies,
    Soon,
    Codes,
    Banners,
    Videos,
    Socials,
}

impl Collapsed {
    pub fn set(&mut self, fold: Fold, collapsed: bool) {
        let field = match fold {
            Fold::Dailies => &mut self.dailies,
            Fold::Soon => &mut self.soon,
            Fold::Codes => &mut self.codes,
            Fold::Banners => &mut self.banners,
            Fold::Videos => &mut self.videos,
            Fold::Socials => &mut self.socials,
        };
        *field = collapsed;
    }
}

/// Готовая тема. По умолчанию тёмная; «как в Windows» следует системе.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemeMode {
    #[default]
    Dark,
    Light,
    System,
}

/// Свои цвета поверх готовой темы, кодом `#rrggbb`. Нет поля — цвет темы.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ThemeColors {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bg: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub panel: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icons: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lines: Option<String>,
}

/// Тема интерфейса и свои цвета.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Theme {
    pub mode: ThemeMode,
    pub colors: ThemeColors,
}

fn is_hex_color(v: &str) -> bool {
    v.len() == 7 && v.starts_with('#') && v[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

/// Светлый ли это фон: относительная яркость по WCAG. Тот же порог, что на
/// странице (`shadeOfBg` в `lib/theme.ts`): заголовок окна и само окно не должны
/// разойтись. Не цвет — не светлый.
fn is_light(hex: &str) -> bool {
    if !is_hex_color(hex) {
        return false;
    }
    let part = |at: usize| {
        let v = f64::from(u8::from_str_radix(&hex[at..at + 2], 16).unwrap_or(0)) / 255.0;
        if v <= 0.03928 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }
    };
    0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5) > 0.4
}

impl Theme {
    /// Каким должен быть заголовок окна. Свой фон важнее выбранной темы: в
    /// тёмной теме со светлым фоном всё окно светлое.
    pub fn window_mode(&self) -> ThemeMode {
        match self.colors.bg.as_deref() {
            Some(bg) if is_light(bg) => ThemeMode::Light,
            Some(_) => ThemeMode::Dark,
            None => self.mode,
        }
    }

    /// Код не цвета выбрасывается, остальное приводится к строчным: в стили
    /// попадает только `#rrggbb`.
    pub fn cleaned(mut self) -> Self {
        let c = &mut self.colors;
        for field in [&mut c.bg, &mut c.panel, &mut c.text, &mut c.accent, &mut c.content, &mut c.icons, &mut c.lines] {
            *field = field.take().filter(|v| is_hex_color(v)).map(|v| v.to_ascii_lowercase());
        }
        self
    }
}

/// Сервер, на котором человек играет: от него зависит, когда начинается новый
/// игровой день. Сами часы сброса знает страница (`lib/dailies.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Server {
    Europe,
    America,
    Asia,
    /// Не следить за этой игрой: ежедневок в ней нет или они не нужны.
    Off,
}

/// Сколько дней подряд закрыты ежедневки и начало последнего из этих игровых
/// дней (unix-секунды). Считает страница (`lib/dailies.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Streak {
    pub count: u32,
    pub day: i64,
}

/// Энергия в игре (смола, заряд батареи…): сколько было, когда вписали, и
/// предел. Как она копится, знает страница (`lib/energy.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Energy {
    pub value: u32,
    pub cap: u32,
    pub at: i64,
}

/// Ежедневки: показывать ли раздел, когда какая игра отмечена (unix-секунды) и
/// на каком она сервере. Ключ — идентификатор игры дока. То же — для недельных
/// заданий: их строка включается отдельно.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Dailies {
    pub shown: bool,
    pub done: BTreeMap<String, i64>,
    #[serde(default)]
    pub streaks: BTreeMap<String, Streak>,
    #[serde(default)]
    pub weekly_shown: bool,
    #[serde(default)]
    pub weekly: BTreeMap<String, i64>,
    #[serde(default)]
    pub energy_shown: bool,
    #[serde(default)]
    pub energy: BTreeMap<String, Energy>,
    pub servers: BTreeMap<String, Server>,
}

impl Default for Dailies {
    fn default() -> Self {
        Dailies {
            shown: true,
            done: BTreeMap::new(),
            streaks: BTreeMap::new(),
            weekly_shown: false,
            weekly: BTreeMap::new(),
            energy_shown: false,
            energy: BTreeMap::new(),
            servers: BTreeMap::new(),
        }
    }
}

impl Dailies {
    /// Из файла поштучно: чужая запись пропускается, остальные остаются.
    fn from_raw(raw: Option<&serde_json::Value>) -> Self {
        let field = |name: &str| raw.and_then(|v| v.get(name));
        let entries = |name: &str| field(name).and_then(|v| v.as_object()).into_iter().flatten();
        Dailies {
            shown: field("shown").and_then(|v| v.as_bool()).unwrap_or(true),
            done: entries("done").filter_map(|(k, v)| Some((k.clone(), v.as_i64()?))).collect(),
            streaks: entries("streaks")
                .filter_map(|(k, v)| Some((k.clone(), serde_json::from_value(v.clone()).ok()?)))
                .collect(),
            weekly_shown: field("weeklyShown").and_then(|v| v.as_bool()).unwrap_or(false),
            weekly: entries("weekly").filter_map(|(k, v)| Some((k.clone(), v.as_i64()?))).collect(),
            energy_shown: field("energyShown").and_then(|v| v.as_bool()).unwrap_or(false),
            energy: entries("energy")
                .filter_map(|(k, v)| Some((k.clone(), serde_json::from_value(v.clone()).ok()?)))
                .collect(),
            servers: entries("servers")
                .filter_map(|(k, v)| Some((k.clone(), serde_json::from_value(v.clone()).ok()?)))
                .collect(),
        }
    }

    /// Убирает записи игр, которых больше нет: иначе они копились бы вечно.
    pub fn keep_only(&mut self, games: &[Game]) {
        let known = |id: &String| games.iter().any(|g| &g.id == id);
        self.done.retain(|id, _| known(id));
        self.streaks.retain(|id, _| known(id));
        self.weekly.retain(|id, _| known(id));
        self.energy.retain(|id, _| known(id));
        self.servers.retain(|id, _| known(id));
    }
}

/// Сколько человек накопил на крутки — вписывает он сам: в игровой аккаунт
/// приложение не входит. Прогноз считает страница (`lib/savings.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Saving {
    pub currency: u32,
    pub tickets: u32,
    /// Сколько валюты прибавляется за день.
    pub per_day: u32,
    /// Круток с последнего выпавшего гаранта; в прежних записях поля нет.
    #[serde(default)]
    pub pity: u32,
    /// Когда вписано, unix-секунды: от этого дня считается прибавка.
    pub at: i64,
}

/// Из файла поштучно: чужая запись пропускается, остальные остаются.
fn savings_from(raw: Option<&serde_json::Value>) -> BTreeMap<String, Saving> {
    raw.and_then(|v| v.as_object())
        .into_iter()
        .flatten()
        .filter_map(|(k, v)| Some((k.clone(), serde_json::from_value(v.clone()).ok()?)))
        .collect()
}

/// Записывает накопленное или убирает его (`None`), а заодно — записи игр,
/// которых больше нет.
pub fn set_saving(cfg: &mut AppConfig, game_id: String, saving: Option<Saving>) {
    match saving {
        Some(saving) => cfg.savings.insert(game_id, saving),
        None => cfg.savings.remove(&game_id),
    };
    let games = &cfg.games;
    cfg.savings.retain(|id, _| games.iter().any(|g| &g.id == id));
}

/// Сколько забранных кодов помнит конфиг. Коды живут недели, а отметки иначе
/// копились бы вечно; лишними становятся самые старые.
const MAX_REDEEMED: usize = 500;

/// Самая длинная отметка: «игра:код». Настоящие — в несколько раз короче.
const MAX_REDEEMED_LEN: usize = 200;

/// Отмечает код забранным или снимает отметку. Новая — всегда последняя, и при
/// переполнении уходит самая давняя.
pub fn mark_redeemed(list: &mut Vec<String>, key: &str, redeemed: bool) {
    list.retain(|k| k != key);
    if redeemed && !key.is_empty() && key.len() <= MAX_REDEEMED_LEN {
        list.push(key.to_string());
        let extra = list.len().saturating_sub(MAX_REDEEMED);
        list.drain(..extra);
    }
}

/// Раздел боковой панели, который можно убрать совсем (не свернуть — для этого
/// `Fold`). У ежедневок свой переключатель, рядом с их настройками.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PanelPart {
    Soon,
    Codes,
    Banners,
    Videos,
    Note,
}

/// Убирает раздел с панели или возвращает его.
pub fn set_part_hidden(list: &mut Vec<PanelPart>, part: PanelPart, hidden: bool) {
    list.retain(|p| *p != part);
    if hidden {
        list.push(part);
    }
}

/// Из файла поштучно: незнакомый раздел (из версии новее) пропускается.
fn hidden_from(raw: Option<&serde_json::Value>) -> Vec<PanelPart> {
    let mut list = Vec::new();
    for value in raw.and_then(|v| v.as_array()).into_iter().flatten() {
        if let Ok(part) = serde_json::from_value(value.clone()) {
            set_part_hidden(&mut list, part, true);
        }
    }
    list
}

/// Самая длинная заметка, в знаках. Столько же пускает поле (`lib/notes.ts`).
const MAX_NOTE: usize = 2000;

/// Записывает заметку; пустая — убирает её. Заодно уходят заметки игр, которых
/// больше нет.
pub fn set_note(cfg: &mut AppConfig, game_id: String, text: &str) {
    let text: String = text.trim_end().chars().take(MAX_NOTE).collect();
    if text.trim().is_empty() {
        cfg.notes.remove(&game_id);
    } else {
        cfg.notes.insert(game_id, text);
    }
    let games = &cfg.games;
    cfg.notes.retain(|id, _| games.iter().any(|g| &g.id == id));
}

/// Из файла поштучно: чужая запись пропускается, длинная обрезается.
fn notes_from(raw: Option<&serde_json::Value>) -> BTreeMap<String, String> {
    raw.and_then(|v| v.as_object())
        .into_iter()
        .flatten()
        .filter_map(|(k, v)| Some((k.clone(), v.as_str()?.chars().take(MAX_NOTE).collect())))
        .collect()
}

/// Сколько кодов помнит `codes_seen`. Живых кодов десятки, и тысячи хватает на
/// годы: забываются сначала те, которых в данных уже нет.
const MAX_CODES_SEEN: usize = 1000;

/// Запоминает коды, которых раньше не было. Самый первый список — точка отсчёта,
/// а не новинки: ему ставится ноль, иначе новыми назвались бы сразу все.
pub fn note_codes(seen: &mut BTreeMap<String, i64>, keys: &[String], now: i64) {
    let at = if seen.is_empty() { 0 } else { now };
    for key in keys.iter().filter(|k| !k.is_empty() && k.len() <= MAX_REDEEMED_LEN) {
        seen.entry(key.clone()).or_insert(at);
    }
    let extra = seen.len().saturating_sub(MAX_CODES_SEEN);
    if extra > 0 {
        let mut gone: Vec<(i64, String)> =
            seen.iter().filter(|(k, _)| !keys.contains(k)).map(|(k, at)| (*at, k.clone())).collect();
        gone.sort();
        for (_, key) in gone.into_iter().take(extra) {
            seen.remove(&key);
        }
    }
}

/// Из файла поштучно: чужая запись пропускается, остальные остаются.
fn codes_seen_from(raw: Option<&serde_json::Value>) -> BTreeMap<String, i64> {
    raw.and_then(|v| v.as_object())
        .into_iter()
        .flatten()
        .filter_map(|(k, v)| Some((k.clone(), v.as_i64()?)))
        .collect()
}

/// Отметки из файла: чужое пропускается поштучно, остальные остаются.
fn redeemed_from(raw: Option<&serde_json::Value>) -> Vec<String> {
    let mut list = Vec::new();
    for key in raw.and_then(|v| v.as_array()).into_iter().flatten() {
        if let Some(key) = key.as_str() {
            mark_redeemed(&mut list, key, true);
        }
    }
    list
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub version: u32,
    #[serde(default)]
    pub hub_url: Option<String>,
    /// Игра, открытая при следующем запуске. Пишется в момент удачного старта.
    #[serde(default)]
    pub last_played: Option<String>,
    /// Первый запуск уже состоялся. После этого пустой список игр остаётся
    /// пустым: человек, удаливший всё, сделал это осознанно, и возвращать
    /// игры автоматически — значит не слушаться его.
    #[serde(default)]
    pub seeded: bool,
    #[serde(default)]
    pub behaviour: Behaviour,
    /// Брать ли фоны из магазинов. Отсутствие поля означает «включено»: после
    /// обновления фоны появляются у всех, а выбора человека при этом не теряется
    /// — раньше этой настройки не было.
    #[serde(default = "enabled")]
    pub store_art: bool,
    /// Тумблер «Анимация»: видео фона, дрейф картинки, увеличение иконок в
    /// доке, поворот шестерёнки. Заменяет собой системную настройку Windows
    /// «уменьшить движение» — та на приложение больше не влияет. Отсутствие
    /// поля означает «включено», как приложение вело себя до тумблера.
    #[serde(default = "enabled")]
    pub animation: bool,
    /// Число незабранных промокодов на иконках дока. Нет поля — показывается.
    #[serde(default = "enabled")]
    pub dock_codes: bool,
    /// Язык интерфейса. Нет поля или незнакомое значение — английский.
    #[serde(default)]
    pub language: Language,
    /// Язык видео в панели. Нет поля или незнакомое значение — английский.
    #[serde(default)]
    pub video_language: VideoLanguage,
    /// Свёрнутые разделы панели и спрятанный столбик соцсетей.
    #[serde(default)]
    pub collapsed: Collapsed,
    /// Тема интерфейса и свои цвета.
    #[serde(default)]
    pub theme: Theme,
    /// Ежедневки: отметки и серверы игр.
    #[serde(default)]
    pub dailies: Dailies,
    /// Накопленное на крутки; ключ — идентификатор игры дока.
    #[serde(default)]
    pub savings: BTreeMap<String, Saving>,
    /// Разделы панели, которые человек убрал.
    #[serde(default)]
    pub hidden_parts: Vec<PanelPart>,
    /// Размер интерфейса в процентах, один из `SCALES`.
    #[serde(default = "full_size")]
    pub scale: u32,
    /// Заметки к играм; ключ — идентификатор игры дока.
    #[serde(default)]
    pub notes: BTreeMap<String, String>,
    /// Чьих баннеров человек ждёт: «игра:персонаж».
    #[serde(default)]
    pub wishes: Vec<String>,
    /// Когда какой промокод появился в данных впервые: «игра:код» → unix-секунды.
    #[serde(default)]
    pub codes_seen: BTreeMap<String, i64>,
    /// Версия приложения, которая запускалась последней, — чтобы после
    /// обновления один раз сказать, что нового.
    #[serde(default)]
    pub last_version: Option<String>,
    /// Промокоды, которые человек отметил забранными: «игра:код».
    #[serde(default)]
    pub redeemed: Vec<String>,
    #[serde(default)]
    pub games: Vec<Game>,
}

fn enabled() -> bool {
    true
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            version: CURRENT_VERSION,
            hub_url: None,
            last_played: None,
            // Свежая установка: первого запуска ещё не было.
            seeded: false,
            behaviour: Behaviour::default(),
            store_art: true,
            animation: true,
            dock_codes: true,
            dailies: Default::default(),
            savings: Default::default(),
            codes_seen: Default::default(),
            wishes: Vec::new(),
            notes: Default::default(),
            hidden_parts: Vec::new(),
            scale: full_size(),
            last_version: None,
            language: Language::En,
            video_language: VideoLanguage::En,
            collapsed: Collapsed::default(),
            theme: Theme::default(),
            redeemed: Vec::new(),
            games: Vec::new(),
        }
    }
}

/// %APPDATA%\<identifier> — создаётся, если её нет.
pub fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("не удалось определить папку конфига: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("не удалось создать {}: {e}", dir.display()))?;
    Ok(dir)
}

pub fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(config_dir(app)?.join("config.json"))
}

/// Перенос конфига версии 1 сразу до текущей версии.
///
/// В версии 1 игры лежали словарём, ключ был идентификатором из зашитого
/// каталога, а способ запуска — строкой `launchMode`. Appid и идентификаторы
/// Epic в конфиге не хранились, поэтому режимы `steam` и `epic` при переносе
/// падают до `Exe`: конкретика подтянется заново из манифестов магазинов.
///
/// Функция пишет `version: CURRENT_VERSION` напрямую, минуя промежуточную
/// версию 2: у человека, пришедшего с версии 1, уже есть игры, так что поля
/// уровня приложения, добавленные в версии 3, получают те же значения, что и
/// при переносе с версии 2 (см. `migrate_v2`).
pub fn migrate_v1(raw: &serde_json::Value) -> Option<AppConfig> {
    let games_obj = raw.get("games")?.as_object()?;
    let mut games = Vec::new();

    for (key, value) in games_obj {
        let Some(entry) = value.as_object() else {
            log::warn!("[config] пропускаю «{key}»: запись не объект");
            continue;
        };
        let args = entry
            .get("args")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let exe_path = entry
            .get("exePath")
            .and_then(|v| v.as_str())
            .map(PathBuf::from);
        let mode = entry.get("launchMode").and_then(|v| v.as_str());
        if entry.contains_key("launchMode") && mode.is_none() {
            log::warn!("[config] пропускаю «{key}»: launchMode не строка");
            continue;
        }

        games.push(Game {
            id: key.clone(),
            title: key.clone(),
            content_id: Some(key.clone()),
            launch: Launch::Exe,
            install_path: None,
            exe_path,
            args,
            background: None,
            icon: None,
            video: None,
            content_unlinked: false,
            launch_way: None,
        });
    }

    games.sort_by(|a, b| a.id.cmp(&b.id));

    Some(AppConfig {
        version: CURRENT_VERSION,
        hub_url: raw
            .get("hubUrl")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        last_played: None,
        // У человека уже есть игры — первый запуск для него состоялся.
        seeded: true,
        behaviour: Behaviour::default(),
        store_art: true,
        animation: true,
        dock_codes: true,
        dailies: Default::default(),
        savings: Default::default(),
        codes_seen: Default::default(),
        wishes: Vec::new(),
        notes: Default::default(),
        hidden_parts: Vec::new(),
        scale: full_size(),
        last_version: None,
        language: Language::En,
        video_language: VideoLanguage::En,
        collapsed: Collapsed::default(),
        theme: Theme::default(),
        redeemed: Vec::new(),
        games,
    })
}

/// Перенос конфига со второй версии на третью.
///
/// Игры переносятся дословно — это главное требование переноса. Прибавляются
/// только поля уровня приложения: `seeded` — включённым, ведь игры у человека
/// уже есть, а блок поведения — нынешними умолчаниями (`Behaviour`): окно
/// после запуска игры остаётся. Вторая версия публично не выходила, так что
/// чужих настроек это не меняет.
///
/// Разбор по одной записи, а не всем массивом.
///
/// `from_value::<Vec<Game>>` провалил бы всю миграцию из-за одной битой
/// записи, а дальше цепочка необратима: `load` вернул бы пустой конфиг,
/// `sync_games_with_stores` увидел бы пустой список и безусловно сохранил
/// его поверх файла человека. Пять настроенных игр исчезли бы молча.
///
/// Так же устроены соседи в этом файле — `migrate_v1` и ветка текущей
/// версии в `load`: битую запись пропускаем с записью в журнал, остальные
/// сохраняем.
pub fn migrate_v2(raw: &serde_json::Value) -> Option<AppConfig> {
    let raw_games = raw.get("games")?.as_array()?;
    let mut games = Vec::with_capacity(raw_games.len());
    for item in raw_games {
        match serde_json::from_value::<Game>(item.clone()) {
            Ok(game) => games.push(game),
            Err(e) => log::warn!("[config] пропускаю игру при переносе на v3: {e}"),
        }
    }

    Some(AppConfig {
        version: CURRENT_VERSION,
        hub_url: raw
            .get("hubUrl")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        last_played: raw
            .get("lastPlayed")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        // У человека уже есть игры — первый запуск для него состоялся.
        seeded: true,
        behaviour: Behaviour::default(),
        store_art: true,
        animation: true,
        dock_codes: true,
        dailies: Default::default(),
        savings: Default::default(),
        codes_seen: Default::default(),
        wishes: Vec::new(),
        notes: Default::default(),
        hidden_parts: Vec::new(),
        scale: full_size(),
        last_version: None,
        language: Language::En,
        video_language: VideoLanguage::En,
        collapsed: Collapsed::default(),
        theme: Theme::default(),
        redeemed: Vec::new(),
        games,
    })
}

/// Чтение настроек. Терпимое к поломкам: битая запись по одной игре
/// отбрасывается с записью в лог, остальной конфиг живёт. В `.broken`
/// уезжает файл, который либо не читается с диска, либо читается, но не
/// является JSON — в обоих случаях разобрать его как есть невозможно, и
/// оставлять нечитаемый файл под именем `config.json` означает, что
/// следующий запуск снова получит пустой конфиг вместо предупреждения.
///
/// Файл версии выше `CURRENT_VERSION` (например, записанный более новой
/// сборкой) читается как есть, без понижения `version` до `CURRENT_VERSION`:
/// `save` откажется писать такой конфиг обратно (см. ниже), так что файл
/// остаётся на диске нетронутым — как и подобает записи, которая не сломана
/// и не подлежит миграции.
pub fn load(app: &AppHandle) -> AppConfig {
    let Ok(path) = config_path(app) else {
        return AppConfig::default();
    };
    let _guard = lock_file();
    load_from(&path)
}

/// Чтение по готовому пути — сердцевина `load` и `update`, проверяемая без
/// `AppHandle`.
fn load_from(path: &Path) -> AppConfig {
    if !path.exists() {
        return AppConfig::default();
    }
    let text = match fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) => {
            log::error!("[config] {} — не читается ({e}), начинаю с чистого", path.display());
            let _ = fs::rename(path, path.with_file_name("config.json.broken"));
            return AppConfig::default();
        }
    };
    let Ok(raw) = serde_json::from_str::<serde_json::Value>(&text) else {
        log::error!("[config] {} — не JSON, начинаю с чистого", path.display());
        let _ = fs::rename(path, path.with_file_name("config.json.broken"));
        return AppConfig::default();
    };

    let version = raw.get("version").and_then(|v| v.as_u64()).unwrap_or(1) as u32;
    if version < 2 {
        return match migrate_v1(&raw) {
            Some(cfg) => {
                // Миграция должна пережить перезапуск сама по себе, а не
                // ждать, пока её случайно сохранит другой вызов (например,
                // sync_games_with_stores, если сверка с магазинами ничего
                // не поменяла). Без этого файл на диске остаётся версии 1
                // и мигрирует заново при каждом старте.
                if let Err(e) = save_to(path, &cfg) {
                    log::error!("[config] не удалось сохранить перенесённый конфиг: {e}");
                }
                cfg
            }
            None => {
                log::error!(
                    "[config] {} — не удалось перенести версию 1 (нет «games» или это не объект), начинаю с чистого",
                    path.display()
                );
                AppConfig::default()
            }
        };
    }

    if version < 3 {
        return match migrate_v2(&raw) {
            Some(cfg) => {
                // Та же причина, что и для версии 1: миграция должна
                // пережить перезапуск сама по себе.
                if let Err(e) = save_to(path, &cfg) {
                    log::error!("[config] не удалось сохранить перенесённый конфиг: {e}");
                }
                cfg
            }
            None => {
                log::error!(
                    "[config] {} — не удалось перенести версию 2 (нет «games» или записи не соответствуют схеме), начинаю с чистого",
                    path.display()
                );
                AppConfig::default()
            }
        };
    }

    if version > CURRENT_VERSION {
        log::warn!(
            "[config] {} — версия файла ({version}) новее, чем понимает эта сборка (умеет до {CURRENT_VERSION}); читаю как есть, не понижаю версию",
            path.display()
        );
    }

    assemble_current(&raw, version, games_from(&raw))
}

/// Записи игр поштучно: негодная пропускается, остальные остаются.
fn games_from(raw: &serde_json::Value) -> Vec<Game> {
    let mut games = Vec::new();
    for item in raw.get("games").and_then(|v| v.as_array()).into_iter().flatten() {
        match serde_json::from_value::<Game>(item.clone()) {
            Ok(game) => games.push(game),
            Err(e) => log::warn!("[config] отбрасываю запись игры: {e}"),
        }
    }
    games
}

/// Запоминает работающую версию и отвечает, сменилась ли она с прошлого запуска.
/// Свежая установка — не обновление: первого запуска там ещё не было. Нет
/// записи у того, кто уже пользовался, — он пришёл с версии, которая её не вела.
pub fn note_version(cfg: &mut AppConfig, current: &str) -> bool {
    let changed = cfg.last_version.as_deref() != Some(current);
    cfg.last_version = Some(current.to_string());
    changed && cfg.seeded
}

/// Конфиг текущей схемы из разобранного файла — для загрузки настроек
/// (`transfer`): поле чужого вида получает умолчание, как и у своего файла.
pub fn from_current(raw: &serde_json::Value) -> AppConfig {
    assemble_current(raw, CURRENT_VERSION, games_from(raw))
}

/// Заменяет весь конфиг. Прежний файл сначала копируется в `backup`: не
/// скопировался — ничего не меняется.
pub fn replace_at(path: &Path, backup: &Path, cfg: &AppConfig) -> Result<(), SaveFailed> {
    let _guard = lock_file();
    if path.exists() {
        fs::copy(path, backup).map_err(|e| SaveFailed(format!("копия {}: {e}", backup.display())))?;
    }
    save_to(path, cfg).map_err(SaveFailed)
}

/// Собирает `AppConfig` текущей версии из уже разобранного JSON.
///
/// Каждое поле читается из `raw` по отдельности, а не десериализуется целиком
/// через `serde`, — как и в миграциях выше, одна битая часть файла не должна
/// ронять остальной конфиг. Список игр разобран заранее вызывающей стороной
/// (`load`), тем же терпимым к поломкам способом.
///
/// Выделена отдельной чистой функцией, чтобы проверять её без `AppHandle` —
/// как и `recover_seeded` и `reject_if_newer_than_current` рядом.
fn assemble_current(raw: &serde_json::Value, version: u32, games: Vec<Game>) -> AppConfig {
    let seeded = raw.get("seeded").and_then(|v| v.as_bool()).unwrap_or(false);

    AppConfig {
        version,
        hub_url: raw
            .get("hubUrl")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        last_played: raw
            .get("lastPlayed")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        seeded: recover_seeded(seeded, &games),
        behaviour: raw
            .get("behaviour")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default(),
        // Читается здесь, поле за полем, как и всё остальное. Подставь сюда
        // умолчание безусловно — и выключенная человеком галочка включалась бы
        // при каждом чтении. Ровно так едва не случилось с блоком `look`.
        store_art: raw.get("storeArt").and_then(|v| v.as_bool()).unwrap_or(true),
        // Тот же приём, что и у `store_art` прямо выше: подставь сюда
        // умолчание безусловно — и выключенный человеком тумблер включался бы
        // при каждом чтении.
        animation: raw.get("animation").and_then(|v| v.as_bool()).unwrap_or(true),
        dock_codes: raw.get("dockCodes").and_then(|v| v.as_bool()).unwrap_or(true),
        // Незнакомое значение — английский, а не ошибка чтения всего конфига.
        language: raw
            .get("language")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default(),
        video_language: raw
            .get("videoLanguage")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default(),
        // Недостающее поле блока — развёрнуто; блок чужого вида — развёрнуто всё.
        collapsed: raw
            .get("collapsed")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default(),
        // Тема чужого вида — тёмная без своих цветов; код не цвета — цвет темы.
        theme: raw
            .get("theme")
            .and_then(|v| serde_json::from_value::<Theme>(v.clone()).ok())
            .map(Theme::cleaned)
            .unwrap_or_default(),
        dailies: Dailies::from_raw(raw.get("dailies")),
        savings: savings_from(raw.get("savings")),
        codes_seen: codes_seen_from(raw.get("codesSeen")),
        // Тот же список отметок, что у кодов: тот же потолок, те же проверки.
        wishes: redeemed_from(raw.get("wishes")),
        notes: notes_from(raw.get("notes")),
        hidden_parts: hidden_from(raw.get("hiddenParts")),
        scale: raw
            .get("scale")
            .and_then(|v| v.as_u64())
            .and_then(|v| SCALES.into_iter().find(|s| u64::from(*s) == v))
            .unwrap_or_else(full_size),
        last_version: raw.get("lastVersion").and_then(|v| v.as_str()).map(str::to_string),
        redeemed: redeemed_from(raw.get("redeemed")),
        // Блок `look` от прежней настройки цвета намеренно не читается. У тех,
        // кто успел его сохранить, он просто исчезнет при следующей записи
        // конфига, а игры и остальные настройки останутся как были.
        games,
    }
}

/// Восстанавливает `seeded` для конфигов версии 3, заполненных старым
/// автопосевом до появления этого поля: `seeded` тогда ещё ничего не
/// выставляла, так что на диске мог осесть файл с непустым списком игр и
/// `seeded: false`. Непустой список сам по себе означает, что настройка уже
/// происходила — без этой поправки такой человек увидел бы экран первого
/// запуска поверх уже готового списка.
///
/// Намеренно очищенный человеком список это не ломает: у него `seeded` уже
/// `true`, выставленный при завершении первичной настройки, и пустой список
/// остаётся пустым.
///
/// Выделена отдельной чистой функцией, чтобы проверять её без `AppHandle` —
/// как и `reject_if_newer_than_current` ниже.
fn recover_seeded(seeded: bool, games: &[Game]) -> bool {
    seeded || !games.is_empty()
}

/// Выделена из `save` отдельной чистой функцией, чтобы проверять её без
/// `AppHandle` — в модульных тестах его взять неоткуда.
fn reject_if_newer_than_current(version: u32) -> Result<(), String> {
    if version > CURRENT_VERSION {
        return Err(format!(
            "конфиг версии {version} новее, чем понимает эта сборка (умеет до версии {CURRENT_VERSION}); отказываюсь перезаписывать файл"
        ));
    }
    Ok(())
}

/// Атомарная запись: временный файл рядом, затем переименование поверх.
///
/// Отказывается писать конфиг версии выше `CURRENT_VERSION`: у этой сборки
/// нет схемы для полей, которых она не знает, и молча их отбросить значило
/// бы необратимо стереть данные более новой версии приложения.
///
/// Снаружи модуля не видна: писать конфиг можно только через `update`.
fn save_to(final_path: &Path, cfg: &AppConfig) -> Result<(), String> {
    reject_if_newer_than_current(cfg.version)?;
    let tmp_path = final_path.with_file_name("config.json.tmp");
    let json = serde_json::to_string_pretty(cfg).map_err(|e| format!("сериализация: {e}"))?;
    fs::write(&tmp_path, json)
        .map_err(|e| format!("запись {}: {e}", tmp_path.display()))?;
    fs::rename(&tmp_path, final_path).map_err(|e| {
        format!(
            "переименование {} -> {}: {e}",
            tmp_path.display(),
            final_path.display()
        )
    })?;
    Ok(())
}

/// Конфиг не записался; внутри — текст ошибки для подробности.
#[derive(Debug)]
pub struct SaveFailed(pub String);

impl From<SaveFailed> for crate::error::AppError {
    fn from(e: SaveFailed) -> Self {
        crate::error::AppError::with(crate::error::code::CONFIG_SAVE_FAILED, e.0)
    }
}

impl From<SaveFailed> for String {
    fn from(e: SaveFailed) -> Self {
        e.0
    }
}

/// Единственный путь записи конфига: прочитать, изменить, записать — всё под
/// одним замком (`FILE_LOCK`), так что одновременные правки не теряются.
///
/// `f` возвращает `Err` — файл не трогается, ошибка уходит вызывающему как
/// есть. Конфиг, который `f` оставила прежним, тоже не переписывается.
///
/// Внутри `f` нельзя звать `load`, `update` и то, что их зовёт (например,
/// `tray::rebuild_menu`): замок не повторный, и вызов ждал бы сам себя
/// (тесты и отладочная сборка вместо этого падают, см. `HOLDS_FILE_LOCK`).
/// И ничего долгого — запуск игры или сеть — тоже: остальные правки стоят.
pub fn update<T, E>(app: &AppHandle, f: impl FnOnce(&mut AppConfig) -> Result<T, E>) -> Result<T, E>
where
    E: From<SaveFailed>,
{
    let path = config_path(app).map_err(|e| E::from(SaveFailed(e)))?;
    update_at(&path, f)
}

/// Сердцевина `update` по готовому пути — проверяется без `AppHandle`.
fn update_at<T, E>(path: &Path, f: impl FnOnce(&mut AppConfig) -> Result<T, E>) -> Result<T, E>
where
    E: From<SaveFailed>,
{
    let _guard = lock_file();
    let mut cfg = load_from(path);
    let before = serde_json::to_value(&cfg).ok();
    let out = f(&mut cfg)?;
    if before.is_none() || before != serde_json::to_value(&cfg).ok() {
        save_to(path, &cfg).map_err(|e| E::from(SaveFailed(e)))?;
    }
    Ok(out)
}

/// Существует ли файл, которым игра запускается.
pub fn is_present(game: &Game) -> bool {
    match &game.launch {
        Launch::Exe => game
            .exe_path
            .as_deref()
            .map(Path::is_file)
            .unwrap_or(false),
        _ => game
            .install_path
            .as_deref()
            .map(Path::is_dir)
            .unwrap_or(true),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn launch_serialises_with_a_kind_tag() {
        let json = serde_json::to_string(&Launch::Steam { appid: 3513350 }).unwrap();
        assert_eq!(json, r#"{"kind":"steam","appid":3513350}"#);
    }

    #[test]
    fn epic_launch_uses_camel_case_fields() {
        let json = serde_json::to_string(&Launch::Epic {
            namespace: "ns".into(),
            catalog_item_id: "cid".into(),
            app_name: "app".into(),
        })
        .unwrap();
        assert_eq!(
            json,
            r#"{"kind":"epic","namespace":"ns","catalogItemId":"cid","appName":"app"}"#
        );
    }

    #[test]
    fn migrates_a_version_one_config() {
        let v1 = serde_json::json!({
            "version": 1,
            "hubUrl": "https://example.com/hub.json",
            "games": {
                "wuthering": { "launchMode": "steam", "exePath": null, "args": "" },
                "hsr": {
                    "launchMode": "exe",
                    "exePath": "C:\\Games\\HSR\\launcher.exe",
                    "args": "-dx12"
                }
            }
        });

        let cfg = migrate_v1(&v1).expect("миграция должна пройти");

        assert_eq!(cfg.version, CURRENT_VERSION);
        assert_eq!(cfg.hub_url.as_deref(), Some("https://example.com/hub.json"));
        assert_eq!(cfg.games.len(), 2);
        assert!(cfg.seeded);
        assert!(cfg.behaviour.close_to_tray);
        assert!(!cfg.behaviour.tray_on_launch);

        let hsr = cfg.games.iter().find(|g| g.id == "hsr").unwrap();
        assert_eq!(hsr.content_id.as_deref(), Some("hsr"));
        assert_eq!(hsr.args, "-dx12");
        assert!(matches!(hsr.launch, Launch::Exe));
        assert_eq!(hsr.exe_path.as_deref(), Some(Path::new(r"C:\Games\HSR\launcher.exe")));
    }

    #[test]
    fn migration_drops_a_broken_game_but_keeps_the_rest() {
        let v1 = serde_json::json!({
            "version": 1,
            "games": {
                "hsr": { "launchMode": "exe", "exePath": "C:\\ok.exe", "args": "" },
                "broken": { "launchMode": 42 }
            }
        });
        let cfg = migrate_v1(&v1).unwrap();
        assert_eq!(cfg.games.len(), 1);
        assert_eq!(cfg.games[0].id, "hsr");
    }

    #[test]
    fn v1_steam_mode_without_an_appid_becomes_exe() {
        // В v1 appid жил в коде, а не в конфиге. При миграции его взять
        // неоткуда, поэтому режим падает до «свой .exe» — путь пользователь
        // либо уже указал, либо укажет заново.
        let v1 = serde_json::json!({
            "version": 1,
            "games": { "wuthering": { "launchMode": "steam", "args": "" } }
        });
        let cfg = migrate_v1(&v1).unwrap();
        assert!(matches!(cfg.games[0].launch, Launch::Exe));
    }

    #[test]
    fn save_refuses_a_config_newer_than_this_build_understands() {
        // `save` delegates the check to `reject_if_newer_than_current`, since
        // `save` itself needs an `AppHandle` that unit tests have no way to
        // construct. This exercises the exact guard `save` runs first, before
        // any file is touched.
        let newer = CURRENT_VERSION + 1;
        let err = reject_if_newer_than_current(newer).expect_err("должен отказать");
        assert!(
            err.contains(&newer.to_string()),
            "ошибка должна называть версию файла: {err}"
        );
        assert!(
            err.contains(&CURRENT_VERSION.to_string()),
            "ошибка должна называть версию, которую понимает сборка: {err}"
        );

        assert!(reject_if_newer_than_current(CURRENT_VERSION).is_ok());
    }

    #[test]
    fn recover_seeded_marks_a_pre_seeded_field_config_as_already_seeded() {
        // `seed_games` появилась раньше поля `seeded` и никогда его не
        // выставляла — на диске мог осесть конфиг версии 3 с непустым
        // списком игр и `seeded: false`. Непустой список сам по себе
        // значит, что настройка уже прошла.
        let games = vec![Game::manual("a".into(), "Игра".into())];
        assert!(recover_seeded(false, &games));
    }

    #[test]
    fn recover_seeded_leaves_an_intentionally_emptied_list_alone() {
        // Человек, удаливший всё намеренно, уже получил `seeded: true` при
        // завершении первичной настройки — пустой список не должен снова
        // включать экран первого запуска.
        assert!(recover_seeded(true, &[]));
    }

    #[test]
    fn recover_seeded_keeps_a_genuinely_fresh_install_unseeded() {
        assert!(!recover_seeded(false, &[]));
    }

    #[test]
    fn games_keep_their_order_across_a_save_round_trip() {
        let cfg = AppConfig {
            version: 2,
            hub_url: None,
            last_played: None,
            seeded: false,
            behaviour: Behaviour::default(),
            store_art: true,
            animation: true,
            dock_codes: true,
            dailies: Default::default(),
            savings: Default::default(),
            codes_seen: Default::default(),
            wishes: Vec::new(),
            notes: Default::default(),
            hidden_parts: Vec::new(),
            scale: full_size(),
            last_version: None,
            language: Language::En,
            video_language: VideoLanguage::En,
            collapsed: Collapsed::default(),
            theme: Theme::default(),
            redeemed: Vec::new(),
            games: vec![
                Game::manual("b".into(), "Второй".into()),
                Game::manual("a".into(), "Первый".into()),
            ],
        };
        let json = serde_json::to_string(&cfg).unwrap();
        let back: AppConfig = serde_json::from_str(&json).unwrap();
        assert_eq!(back.games[0].id, "b");
        assert_eq!(back.games[1].id, "a");
    }

    const V2_SAMPLE: &str = r#"{
      "version": 2,
      "hubUrl": null,
      "lastPlayed": "genshin",
      "games": [
        {
          "id": "genshin",
          "title": "Genshin Impact",
          "contentId": "genshin",
          "launch": { "kind": "epic", "namespace": "n", "catalogItemId": "c", "appName": "a" },
          "installPath": "C:\\Games\\Genshin",
          "exePath": "C:\\Games\\Genshin\\launcher.exe",
          "args": "",
          "background": null
        },
        {
          "id": "wuthering",
          "title": "Wuthering Waves",
          "contentId": "wuthering",
          "launch": { "kind": "steam", "appid": 3513350 },
          "installPath": "D:\\Steam\\WW",
          "exePath": null,
          "args": "-window",
          "background": "C:\\my\\art.png"
        }
      ]
    }"#;

    #[test]
    fn migration_keeps_every_game_untouched() {
        // Это самая важная проверка переноса: у человека настроенные игры с
        // вручную выверенными путями, и потерять их нельзя.
        let raw: serde_json::Value = serde_json::from_str(V2_SAMPLE).unwrap();
        let cfg = migrate_v2(&raw).expect("миграция не должна проваливаться");

        assert_eq!(cfg.version, 3);
        assert_eq!(cfg.games.len(), 2);

        let g = &cfg.games[0];
        assert_eq!(g.id, "genshin");
        assert_eq!(g.title, "Genshin Impact");
        assert_eq!(g.content_id.as_deref(), Some("genshin"));
        assert_eq!(g.exe_path, Some(std::path::PathBuf::from(r"C:\Games\Genshin\launcher.exe")));
        assert_eq!(g.install_path, Some(std::path::PathBuf::from(r"C:\Games\Genshin")));

        let w = &cfg.games[1];
        assert_eq!(w.launch, Launch::Steam { appid: 3513350 });
        assert_eq!(w.args, "-window");
        assert_eq!(w.background, Some(std::path::PathBuf::from(r"C:\my\art.png")));
        assert_eq!(w.install_path, Some(std::path::PathBuf::from(r"D:\Steam\WW")));
    }

    #[test]
    fn migration_marks_an_existing_config_as_already_seeded() {
        // У человека уже есть игры — первый запуск для него состоялся.
        // Показать ему экран с галочками после обновления было бы враньём.
        let raw: serde_json::Value = serde_json::from_str(V2_SAMPLE).unwrap();
        let cfg = migrate_v2(&raw).unwrap();
        assert!(cfg.seeded);
    }

    #[test]
    fn migration_gives_a_v2_config_the_current_behaviour_defaults() {
        // В конфиге второй версии блока поведения нет, и перенос ставит
        // нынешние умолчания: крестик прячет окно в трей, а после запуска
        // игры окно остаётся. Вторая версия публично не выходила, так что
        // чужих настроек это не меняет.
        let raw: serde_json::Value = serde_json::from_str(V2_SAMPLE).unwrap();
        let cfg = migrate_v2(&raw).unwrap();
        assert!(cfg.behaviour.close_to_tray);
        assert!(!cfg.behaviour.tray_on_launch);
    }

    #[test]
    fn a_fresh_install_keeps_the_window_after_launching_a_game() {
        // Свежая установка: после «Играть» окно остаётся, и другую игру можно
        // запустить сразу, не доставая окно из трея. Крестик по-прежнему
        // прячет окно в трей.
        let cfg = AppConfig::default();
        assert!(cfg.behaviour.close_to_tray);
        assert!(!cfg.behaviour.tray_on_launch);
    }

    #[test]
    fn migration_preserves_last_played_and_hub_url() {
        let raw: serde_json::Value = serde_json::from_str(V2_SAMPLE).unwrap();
        let cfg = migrate_v2(&raw).unwrap();
        assert_eq!(cfg.last_played.as_deref(), Some("genshin"));
        assert_eq!(cfg.hub_url, None);
    }

    #[test]
    fn migration_v2_drops_a_broken_game_but_keeps_the_rest() {
        // Одна испорченная запись не имеет права унести с собой остальные:
        // дальше по цепочке пустой список молча перезапишет файл человека.
        let json = r#"{
          "version": 2,
          "games": [
            {"id":"a","title":"A","launch":{"kind":"exe"},"args":"","background":null},
            {"это":"не игра"},
            {"id":"b","title":"B","launch":{"kind":"exe"},"args":"","background":null}
          ]
        }"#;
        let raw: serde_json::Value = serde_json::from_str(json).unwrap();
        let cfg = migrate_v2(&raw).expect("миграция не должна проваливаться целиком");
        let ids: Vec<&str> = cfg.games.iter().map(|g| g.id.as_str()).collect();
        assert_eq!(ids, vec!["a", "b"]);
    }

    #[test]
    fn migration_refuses_a_file_whose_games_are_not_a_list() {
        let raw: serde_json::Value = serde_json::from_str(r#"{"version":2,"games":42}"#).unwrap();
        assert!(migrate_v2(&raw).is_none());
    }

    #[test]
    fn a_v3_config_round_trips_without_loss() {
        let cfg = AppConfig {
            version: 3,
            hub_url: Some("https://example.test/hub.json".into()),
            last_played: Some("zzz".into()),
            seeded: true,
            behaviour: Behaviour { close_to_tray: false, tray_on_launch: true, tray_mark: false },
            store_art: true,
            animation: true,
            dock_codes: true,
            dailies: Default::default(),
            savings: Default::default(),
            codes_seen: Default::default(),
            wishes: Vec::new(),
            notes: Default::default(),
            hidden_parts: Vec::new(),
            scale: full_size(),
            last_version: None,
            language: Language::En,
            video_language: VideoLanguage::En,
            collapsed: Collapsed::default(),
            theme: Theme::default(),
            redeemed: Vec::new(),
            games: vec![],
        };
        let text = serde_json::to_string(&cfg).unwrap();
        let back: AppConfig = serde_json::from_str(&text).unwrap();
        assert_eq!(back.version, 3);
        assert!(!back.behaviour.close_to_tray);
        assert!(back.behaviour.tray_on_launch);
        assert!(!back.behaviour.tray_mark);
        assert!(back.seeded);
    }

    #[test]
    fn a_config_missing_the_new_fields_still_loads() {
        // Файл, записанный до появления полей, не должен ронять разбор.
        let json = r#"{"version":3,"games":[]}"#;
        let cfg: AppConfig = serde_json::from_str(json).unwrap();
        assert!(!cfg.seeded);
        assert!(cfg.behaviour.close_to_tray);
        assert!(!cfg.behaviour.tray_on_launch);
    }

    #[test]
    fn a_config_without_the_icon_field_still_loads() {
        // Поле необязательное, и версия конфига ради него не поднимается:
        // старые файлы должны читаться без миграции.
        let json = r#"{"version":3,"games":[
          {"id":"a","title":"A","launch":{"kind":"exe"},"args":"","background":null}
        ]}"#;
        let cfg: AppConfig = serde_json::from_str(json).unwrap();
        assert_eq!(cfg.games[0].icon, None);
    }

    #[test]
    fn an_icon_path_survives_a_save_round_trip() {
        let mut cfg = AppConfig::default();
        let mut g = Game::manual("a".into(), "A".into());
        g.icon = Some(std::path::PathBuf::from(r"C:\my\icon.png"));
        cfg.games.push(g);
        let text = serde_json::to_string(&cfg).unwrap();
        let back: AppConfig = serde_json::from_str(&text).unwrap();
        assert_eq!(back.games[0].icon, Some(std::path::PathBuf::from(r"C:\my\icon.png")));
    }

    #[test]
    fn a_config_saved_with_the_old_colour_setting_keeps_its_games() {
        // Прежняя версия приложения сохраняла блок `look` с настройкой цвета.
        // Настройку убрали, но файлы с этим блоком уже лежат у людей, и в них
        // выверенные списки игр. Такой файл обязан читаться целиком, а сам
        // блок — просто не записываться обратно.
        let raw = serde_json::json!({
            "version": 3,
            "seeded": true,
            "behaviour": { "closeToTray": false, "trayOnLaunch": true },
            "look": { "accentHue": 162, "adaptFromArt": true },
            "games": []
        });
        let games = vec![Game::manual("genshin".into(), "Genshin Impact".into())];
        let cfg = assemble_current(&raw, 3, games);
        assert_eq!(cfg.games.len(), 1);
        assert_eq!(cfg.games[0].id, "genshin");
        assert!(cfg.seeded);
        assert!(!cfg.behaviour.close_to_tray);

        let text = serde_json::to_string(&cfg).unwrap();
        assert!(!text.contains("look"), "блок цвета не должен записываться обратно: {text}");
    }

    // Тесты ниже проверяют `assemble_current` напрямую — путь, которым
    // `load` на самом деле читает файл текущей версии. Тесты через
    // `serde_json::from_str::<AppConfig>` идут через выведенную реализацию
    // `Deserialize` с её собственными умолчаниями и ничего не говорят о ручной
    // сборке структуры в `load`/`assemble_current`, где умолчание для
    // `behaviour` может быть подставлено безусловно по ошибке.

    #[test]
    fn assemble_current_keeps_a_saved_behaviour_block_instead_of_the_default() {
        // Оба сохранённых значения — не умолчания: иначе тест не отличил бы
        // сохранённый блок от подставленного. Сохранённое «уходить в трей»
        // остаётся включённым и после смены умолчания.
        let raw = serde_json::json!({
            "version": 3,
            "games": [],
            "behaviour": { "closeToTray": false, "trayOnLaunch": true }
        });
        let cfg = assemble_current(&raw, 3, Vec::new());
        assert!(!cfg.behaviour.close_to_tray);
        assert!(cfg.behaviour.tray_on_launch);
        // Поля в сохранённом блоке ещё нет — умолчание, а остальное на месте.
        assert!(cfg.behaviour.tray_mark);
    }

    #[test]
    fn assemble_current_gives_the_current_defaults_when_the_behaviour_block_is_absent() {
        let raw = serde_json::json!({ "version": 3, "games": [] });
        let cfg = assemble_current(&raw, 3, Vec::new());
        assert!(cfg.behaviour.close_to_tray);
        assert!(!cfg.behaviour.tray_on_launch);
    }

    #[test]
    fn assemble_current_reads_hub_url_and_last_played_when_present() {
        let raw = serde_json::json!({
            "version": 3,
            "games": [],
            "hubUrl": "https://example.test/hub.json",
            "lastPlayed": "genshin"
        });
        let cfg = assemble_current(&raw, 3, Vec::new());
        assert_eq!(cfg.hub_url.as_deref(), Some("https://example.test/hub.json"));
        assert_eq!(cfg.last_played.as_deref(), Some("genshin"));
    }

    #[test]
    fn assemble_current_leaves_hub_url_and_last_played_empty_when_absent() {
        let raw = serde_json::json!({ "version": 3, "games": [] });
        let cfg = assemble_current(&raw, 3, Vec::new());
        assert_eq!(cfg.hub_url, None);
        assert_eq!(cfg.last_played, None);
    }

    #[test]
    fn assemble_current_keeps_seeded_true_with_an_empty_game_list() {
        // Человек, у которого настройка давно пройдена, но список игр он
        // осознанно очистил: на диске `seeded: true` при пустом `games`.
        // `recover_seeded` тут ничего не восстанавливает (флаг и так уже
        // `true`) — этот тест проверяет именно то, что `assemble_current`
        // доносит сохранённое значение до собранного конфига, а не теряет
        // его по пути от `raw`. Пять тестов выше на этот путь пустой список
        // передают вместе с отсутствующим/ложным `seeded`, поэтому жёсткое
        // `seeded: false` их не ловит.
        let raw = serde_json::json!({
            "version": 3,
            "games": [],
            "seeded": true
        });
        let cfg = assemble_current(&raw, 3, Vec::new());
        assert!(cfg.seeded);
    }

    #[test]
    fn assemble_current_keeps_a_saved_store_art_false() {
        let raw = serde_json::json!({ "version": 3, "games": [], "storeArt": false });
        let cfg = assemble_current(&raw, 3, Vec::new());
        assert!(
            !cfg.store_art,
            "выключенная галочка магазинов не должна включаться сама при чтении"
        );
    }

    #[test]
    fn assemble_current_turns_store_art_on_when_the_key_is_absent() {
        let raw = serde_json::json!({ "version": 3, "games": [] });
        let cfg = assemble_current(&raw, 3, Vec::new());
        assert!(cfg.store_art);
    }

    #[test]
    fn migrations_turn_store_art_on() {
        let v2 = serde_json::json!({ "version": 2, "games": [] });
        assert!(migrate_v2(&v2).expect("v2 переносится").store_art);
        let v1 = serde_json::json!({ "version": 1, "games": {} });
        assert!(migrate_v1(&v1).expect("v1 переносится").store_art);
    }

    #[test]
    fn assemble_current_keeps_a_saved_animation_false() {
        let raw = serde_json::json!({ "version": 3, "games": [], "animation": false });
        let cfg = assemble_current(&raw, 3, Vec::new());
        assert!(
            !cfg.animation,
            "выключенный тумблер анимации не должен включаться сам при чтении"
        );
    }

    #[test]
    fn assemble_current_turns_animation_on_when_the_key_is_absent() {
        let raw = serde_json::json!({ "version": 3, "games": [] });
        let cfg = assemble_current(&raw, 3, Vec::new());
        assert!(cfg.animation);
    }

    #[test]
    fn migrations_turn_animation_on() {
        let v2 = serde_json::json!({ "version": 2, "games": [] });
        assert!(migrate_v2(&v2).expect("v2 переносится").animation);
        let v1 = serde_json::json!({ "version": 1, "games": {} });
        assert!(migrate_v1(&v1).expect("v1 переносится").animation);
    }

    #[test]
    fn assemble_current_keeps_saved_languages() {
        let raw = serde_json::json!({ "version": 3, "games": [], "language": "ru", "videoLanguage": "ja" });
        let cfg = assemble_current(&raw, 3, Vec::new());
        assert_eq!(cfg.language, Language::Ru);
        assert_eq!(cfg.video_language, VideoLanguage::Ja);
        for (tag, lang) in [("zh", Language::Zh), ("ja", Language::Ja), ("ko", Language::Ko)] {
            let cfg = assemble_current(&serde_json::json!({ "version": 3, "games": [], "language": tag }), 3, Vec::new());
            assert_eq!(cfg.language, lang);
        }
    }

    #[test]
    fn assemble_current_uses_english_when_languages_are_absent_or_unknown() {
        let absent = assemble_current(&serde_json::json!({ "version": 3, "games": [] }), 3, Vec::new());
        assert_eq!((absent.language, absent.video_language), (Language::En, VideoLanguage::En));
        let odd = assemble_current(&serde_json::json!({ "version": 3, "games": [], "language": "fr", "videoLanguage": 7 }), 3, Vec::new());
        assert_eq!((odd.language, odd.video_language), (Language::En, VideoLanguage::En));
    }

    #[test]
    fn assemble_current_keeps_a_saved_theme_and_drops_bad_colours() {
        let raw = serde_json::json!({
            "version": 3,
            "games": [],
            "theme": { "mode": "light", "colors": { "accent": "#6AA8FF", "bg": "red", "text": "#12345" } }
        });
        let theme = assemble_current(&raw, 3, Vec::new()).theme;
        assert_eq!(theme.mode, ThemeMode::Light);
        assert_eq!(theme.colors.accent.as_deref(), Some("#6aa8ff"));
        assert_eq!((theme.colors.bg, theme.colors.text), (None, None));
    }

    #[test]
    fn assemble_current_uses_the_dark_theme_when_it_is_absent_or_odd() {
        for raw in [
            serde_json::json!({ "version": 3, "games": [] }),
            serde_json::json!({ "version": 3, "games": [], "theme": { "mode": "neon" } }),
            serde_json::json!({ "version": 3, "games": [], "theme": 7 }),
        ] {
            assert_eq!(assemble_current(&raw, 3, Vec::new()).theme, Theme::default());
        }
    }

    #[test]
    fn the_title_bar_follows_the_background_and_then_the_mode() {
        let theme = |mode, bg: Option<&str>| Theme {
            mode,
            colors: ThemeColors { bg: bg.map(Into::into), ..ThemeColors::default() },
        };
        for mode in [ThemeMode::Dark, ThemeMode::Light, ThemeMode::System] {
            assert_eq!(theme(mode, None).window_mode(), mode);
            // Те же цвета и ответы, что в `lib/theme.test.ts`.
            for light in ["#f4eef6", "#ffffff", "#e4d9eb", "#ffd166"] {
                assert_eq!(theme(mode, Some(light)).window_mode(), ThemeMode::Light, "{light}");
            }
            for dark in ["#0f0a12", "#1b1f2a", "#f56b76", "#6aa8ff"] {
                assert_eq!(theme(mode, Some(dark)).window_mode(), ThemeMode::Dark, "{dark}");
            }
        }
    }

    #[test]
    fn a_theme_without_own_colours_saves_only_its_mode() {
        let cfg = AppConfig { theme: Theme { mode: ThemeMode::System, ..Theme::default() }, ..AppConfig::default() };
        let json = serde_json::to_value(&cfg).unwrap();
        assert_eq!(json["theme"], serde_json::json!({ "mode": "system", "colors": {} }));
    }

    #[test]
    fn redeemed_codes_survive_a_reload_and_odd_entries_are_skipped() {
        let raw = serde_json::json!({ "version": 3, "games": [], "redeemed": ["hsr:A", 7, "", "zzz:B", "hsr:A"] });
        assert_eq!(assemble_current(&raw, 3, Vec::new()).redeemed, ["zzz:B", "hsr:A"]);
        let odd = serde_json::json!({ "version": 3, "games": [], "redeemed": "all" });
        assert!(assemble_current(&odd, 3, Vec::new()).redeemed.is_empty());

        let path = temp_config("redeemed");
        update_at(&path, |cfg| {
            mark_redeemed(&mut cfg.redeemed, "hsr:A", true);
            Ok::<_, String>(())
        })
        .unwrap();
        assert_eq!(load_from(&path).redeemed, ["hsr:A"]);
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn a_redeemed_mark_can_be_taken_back_and_the_oldest_give_way() {
        let mut list = Vec::new();
        for i in 0..MAX_REDEEMED + 2 {
            mark_redeemed(&mut list, &format!("hsr:{i}"), true);
        }
        assert_eq!(list.len(), MAX_REDEEMED);
        assert_eq!(list[0], "hsr:2");
        mark_redeemed(&mut list, "hsr:2", false);
        assert_eq!(list[0], "hsr:3");
        mark_redeemed(&mut list, &"x".repeat(MAX_REDEEMED_LEN + 1), true);
        assert_eq!(list.len(), MAX_REDEEMED - 1);
    }

    #[test]
    fn dailies_survive_a_reload_and_odd_entries_are_skipped() {
        let read = |raw: serde_json::Value| assemble_current(&raw, 3, Vec::new()).dailies;
        assert_eq!(read(serde_json::json!({ "version": 3 })), Dailies::default());
        assert_eq!(read(serde_json::json!({ "version": 3, "dailies": 7 })), Dailies::default());
        let kept = read(serde_json::json!({
            "version": 3,
            "dailies": { "shown": false, "done": { "hsr": 100, "zzz": "x" }, "servers": { "hsr": "asia", "zzz": "mars", "dota": "off" },
                         "streaks": { "hsr": { "count": 4, "day": 90 }, "zzz": { "count": -1, "day": 0 } },
                         "weeklyShown": true, "weekly": { "zzz": 70, "hsr": null },
                         "energyShown": true, "energy": { "hsr": { "value": 120, "cap": 300, "at": 50 }, "zzz": { "value": -1 } } }
        }));
        assert!(!kept.shown);
        assert_eq!(kept.done, BTreeMap::from([("hsr".to_string(), 100)]));
        assert!(kept.weekly_shown && kept.energy_shown);
        assert_eq!(kept.streaks, BTreeMap::from([("hsr".to_string(), Streak { count: 4, day: 90 })]));
        assert_eq!(kept.energy, BTreeMap::from([("hsr".to_string(), Energy { value: 120, cap: 300, at: 50 })]));
        assert_eq!(kept.weekly, BTreeMap::from([("zzz".to_string(), 70)]));
        assert_eq!(kept.servers, BTreeMap::from([("dota".to_string(), Server::Off), ("hsr".to_string(), Server::Asia)]));
        let cfg = AppConfig { dailies: kept.clone(), ..AppConfig::default() };
        assert_eq!(read(serde_json::to_value(&cfg).unwrap()), kept);
    }

    #[test]
    fn an_update_is_noticed_once_and_a_new_install_is_not_one() {
        let mut fresh = AppConfig::default();
        assert!(!note_version(&mut fresh, "0.1.9"));
        fresh.seeded = true;
        assert!(!note_version(&mut fresh, "0.1.9"));
        assert!(note_version(&mut fresh, "0.2.0"));
        assert!(!note_version(&mut fresh, "0.2.0"));

        // Настройки версии, которая номера ещё не записывала.
        let raw = serde_json::json!({ "version": 3, "games": [], "seeded": true });
        let mut old = assemble_current(&raw, 3, Vec::new());
        assert!(note_version(&mut old, "0.1.9"));
        let saved = serde_json::to_value(&old).unwrap();
        assert!(!note_version(&mut assemble_current(&saved, 3, Vec::new()), "0.1.9"));
    }

    #[test]
    fn savings_survive_a_reload_and_odd_or_orphaned_entries_go() {
        let read = |raw: serde_json::Value| assemble_current(&raw, 3, Vec::new()).savings;
        assert!(read(serde_json::json!({ "version": 3, "savings": [1] })).is_empty());
        let hsr = Saving { currency: 3200, tickets: 7, per_day: 60, pity: 0, at: 100 };
        let kept = read(serde_json::json!({ "version": 3, "savings": {
            "hsr": { "currency": 3200, "tickets": 7, "perDay": 60, "at": 100 },
            "zzz": { "currency": -5, "tickets": 0, "perDay": 0, "at": 100 },
            "genshin": "много"
        } }));
        assert_eq!(kept, BTreeMap::from([("hsr".to_string(), hsr)]));

        let mut cfg = AppConfig { savings: kept, games: vec![Game::manual("zzz".into(), "ZZZ".into())], ..AppConfig::default() };
        assert_eq!(read(serde_json::to_value(&cfg).unwrap()), cfg.savings);
        cfg.savings.insert("zzz".into(), Saving { pity: 40, ..hsr });
        assert_eq!(read(serde_json::to_value(&cfg).unwrap())["zzz"].pity, 40);
        // Игры `hsr` в списке нет — её запись уходит при первой же правке.
        set_saving(&mut cfg, "zzz".into(), Some(hsr));
        assert_eq!(cfg.savings.keys().collect::<Vec<_>>(), ["zzz"]);
        set_saving(&mut cfg, "zzz".into(), None);
        assert!(cfg.savings.is_empty());
    }

    #[test]
    fn a_code_is_new_only_when_it_joins_a_known_list() {
        let keys = |list: &[&str]| list.iter().map(|k| k.to_string()).collect::<Vec<_>>();
        let mut seen = BTreeMap::new();
        note_codes(&mut seen, &keys(&["hsr:A", "hsr:B"]), 100);
        assert!(seen.values().all(|at| *at == 0));
        note_codes(&mut seen, &keys(&["hsr:B", "hsr:C", "", &"x".repeat(MAX_REDEEMED_LEN + 1)]), 200);
        note_codes(&mut seen, &keys(&["hsr:C"]), 300);
        let expected = [("hsr:A", 0), ("hsr:B", 0), ("hsr:C", 200)];
        assert_eq!(seen, expected.iter().map(|(k, at)| (k.to_string(), *at)).collect());

        let cfg = AppConfig { codes_seen: seen.clone(), ..AppConfig::default() };
        assert_eq!(assemble_current(&serde_json::to_value(&cfg).unwrap(), 3, Vec::new()).codes_seen, seen);
        let odd = serde_json::json!({ "version": 3, "codesSeen": { "hsr:A": "вчера", "hsr:B": 5 } });
        assert_eq!(assemble_current(&odd, 3, Vec::new()).codes_seen, BTreeMap::from([("hsr:B".to_string(), 5)]));

        // Переполнение: уходят давние, которых в данных уже нет; живой остаётся.
        for i in 0..MAX_CODES_SEEN {
            note_codes(&mut seen, &keys(&["hsr:A", &format!("zzz:{i}")]), 1000 + i as i64);
        }
        assert_eq!(seen.len(), MAX_CODES_SEEN);
        assert!(seen.contains_key("hsr:A") && !seen.contains_key("hsr:B"));
    }

    #[test]
    fn wishes_survive_a_reload_and_odd_entries_are_skipped() {
        let raw = serde_json::json!({ "version": 3, "wishes": ["genshin:Varka", 7, "", "hsr:Ellen"] });
        let cfg = assemble_current(&raw, 3, Vec::new());
        assert_eq!(cfg.wishes, ["genshin:Varka", "hsr:Ellen"]);
        assert_eq!(assemble_current(&serde_json::to_value(&cfg).unwrap(), 3, Vec::new()).wishes, cfg.wishes);
    }

    #[test]
    fn notes_survive_a_reload_and_empty_long_or_orphaned_ones_are_handled() {
        let mut cfg = AppConfig { games: vec![Game::manual("zzz".into(), "ZZZ".into())], ..AppConfig::default() };
        set_note(&mut cfg, "zzz".into(), "докачать Элис\n  до 60  \n\n");
        assert_eq!(cfg.notes["zzz"], "докачать Элис\n  до 60");
        assert_eq!(assemble_current(&serde_json::to_value(&cfg).unwrap(), 3, Vec::new()).notes, cfg.notes);
        set_note(&mut cfg, "gone".into(), "чья-то");
        assert_eq!(cfg.notes.len(), 1);
        set_note(&mut cfg, "zzz".into(), &"я".repeat(MAX_NOTE + 5));
        assert_eq!(cfg.notes["zzz"].chars().count(), MAX_NOTE);
        set_note(&mut cfg, "zzz".into(), " \n ");
        assert!(cfg.notes.is_empty());
        let odd = serde_json::json!({ "version": 3, "notes": { "a": 5, "b": "ок" } });
        assert_eq!(assemble_current(&odd, 3, Vec::new()).notes, BTreeMap::from([("b".to_string(), "ок".to_string())]));
    }

    #[test]
    fn hidden_parts_survive_a_reload_and_unknown_ones_are_skipped() {
        let raw = serde_json::json!({ "version": 3, "hiddenParts": ["videos", "weather", 5, "videos", "note"] });
        let mut cfg = assemble_current(&raw, 3, Vec::new());
        assert_eq!(cfg.hidden_parts, [PanelPart::Videos, PanelPart::Note]);
        assert_eq!(assemble_current(&serde_json::to_value(&cfg).unwrap(), 3, Vec::new()).hidden_parts, cfg.hidden_parts);
        set_part_hidden(&mut cfg.hidden_parts, PanelPart::Videos, false);
        assert_eq!(cfg.hidden_parts, [PanelPart::Note]);
    }

    #[test]
    fn dailies_forget_games_that_are_gone() {
        let mut d = Dailies::default();
        for id in ["hsr", "gone"] {
            d.done.insert(id.into(), 1);
            d.servers.insert(id.into(), Server::Asia);
        }
        d.keep_only(&[Game::manual("hsr".into(), "Honkai: Star Rail".into())]);
        assert_eq!(d.done.keys().collect::<Vec<_>>(), ["hsr"]);
        assert_eq!(d.servers.keys().collect::<Vec<_>>(), ["hsr"]);
    }

    #[test]
    fn dock_codes_are_shown_until_turned_off() {
        let read = |raw: serde_json::Value| assemble_current(&raw, 3, Vec::new()).dock_codes;
        assert!(read(serde_json::json!({ "version": 3, "games": [] })));
        assert!(!read(serde_json::json!({ "version": 3, "games": [], "dockCodes": false })));
        let cfg = AppConfig { dock_codes: false, ..AppConfig::default() };
        assert!(!read(serde_json::to_value(&cfg).unwrap()));
    }

    #[test]
    fn languages_serialize_as_short_codes() {
        let cfg = AppConfig { language: Language::Ru, video_language: VideoLanguage::Ja, ..AppConfig::default() };
        let json = serde_json::to_value(&cfg).unwrap();
        assert_eq!(json["language"], "ru");
        assert_eq!(json["videoLanguage"], "ja");
        assert_eq!(cfg.version, CURRENT_VERSION);
    }

    /// Отдельная папка на тег теста: тесты идут в одном процессе параллельно.
    fn temp_config(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("gh-config-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir.join("config.json")
    }

    #[test]
    fn replacing_keeps_a_copy_of_the_old_settings() {
        let path = temp_config("replace");
        let backup = path.with_file_name("old.json");
        fs::write(&path, "прежнее").unwrap();
        let cfg = AppConfig { animation: false, ..AppConfig::default() };
        replace_at(&path, &backup, &cfg).unwrap();
        assert_eq!(fs::read_to_string(&backup).unwrap(), "прежнее");
        assert!(!load_from(&path).animation);

        // Копию положить некуда — прежние настройки остаются на месте.
        let nowhere = path.with_file_name("нет-папки").join("old.json");
        assert!(replace_at(&path, &nowhere, &AppConfig::default()).is_err());
        assert!(!load_from(&path).animation);
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn concurrent_updates_lose_nothing() {
        // Команды асинхронные и идут одновременно: запуск из трея и правка
        // настроек вплотную друг к другу. Каждая читает файл, меняет своё поле
        // и пишет целиком — без общего замка одна запись затирала бы другую.
        const ROUNDS: u32 = 40;
        let path = temp_config("concurrent");
        let games = {
            let path = path.clone();
            std::thread::spawn(move || {
                for i in 0..ROUNDS {
                    update_at(&path, |cfg| {
                        cfg.games.push(Game::manual(format!("g{i}"), format!("G{i}")));
                        Ok::<_, String>(())
                    })
                    .unwrap();
                }
            })
        };
        let counter = {
            let path = path.clone();
            std::thread::spawn(move || {
                for _ in 0..ROUNDS {
                    update_at(&path, |cfg| {
                        let n: u32 = cfg.hub_url.as_deref().map_or(0, |s| s.parse().unwrap());
                        cfg.hub_url = Some((n + 1).to_string());
                        Ok::<_, String>(())
                    })
                    .unwrap();
                }
            })
        };
        games.join().expect("поток игр не должен падать");
        counter.join().expect("поток счётчика не должен падать");

        let cfg = load_from(&path);
        assert_eq!(cfg.games.len(), ROUNDS as usize, "потерялись добавленные игры");
        assert_eq!(cfg.hub_url, Some(ROUNDS.to_string()), "потерялись приращения счётчика");
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    #[cfg(debug_assertions)]
    #[should_panic(expected = "замок конфига уже взят этим потоком")]
    fn reading_the_config_inside_an_update_fails_loudly() {
        // Замок не повторный: такой вызов в сборке без проверки ждал бы сам
        // себя вечно. Здесь он должен упасть сразу и с понятной причиной.
        let path = temp_config("reentry");
        let _ = update_at(&path, |_| update_at(&path, |_| Ok::<_, String>(())));
    }

    #[test]
    fn an_update_that_fails_leaves_the_file_alone() {
        let path = temp_config("update-err");
        update_at(&path, |cfg| {
            cfg.seeded = true;
            Ok::<_, String>(())
        })
        .unwrap();
        let err = update_at(&path, |cfg| {
            cfg.seeded = false;
            Err::<(), _>("нет такой игры".to_string())
        });
        assert_eq!(err, Err("нет такой игры".to_string()));
        assert!(load_from(&path).seeded);
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn an_update_that_changes_nothing_does_not_write() {
        let path = temp_config("update-noop");
        update_at(&path, |cfg| {
            cfg.seeded = true;
            Ok::<_, String>(())
        })
        .unwrap();
        let written = fs::metadata(&path).unwrap().modified().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        let id = update_at(&path, |_| Ok::<_, String>(7)).unwrap();
        assert_eq!(id, 7);
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), written);
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn a_game_saved_before_the_unlink_flag_loads_with_it_off() {
        // Поле необязательное, и версия конфига ради него не поднимается.
        let raw = serde_json::json!({
            "version": 3,
            "games": [
                {"id":"a","title":"A","contentId":null,"launch":{"kind":"exe"},"args":""}
            ]
        });
        let path = temp_config("unlink-old");
        fs::write(&path, raw.to_string()).unwrap();
        let cfg = load_from(&path);
        assert_eq!(cfg.games.len(), 1);
        assert!(!cfg.games[0].content_unlinked);

        let migrated = migrate_v2(&serde_json::from_str(V2_SAMPLE).unwrap()).unwrap();
        assert!(migrated.games.iter().all(|g| !g.content_unlinked));
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn the_unlink_flag_survives_a_save_round_trip() {
        let mut cfg = AppConfig::default();
        let mut g = Game::manual("a".into(), "A".into());
        g.content_unlinked = true;
        cfg.games.push(g);
        let path = temp_config("unlink-round-trip");
        save_to(&path, &cfg).unwrap();
        assert!(fs::read_to_string(&path).unwrap().contains("\"contentUnlinked\": true"));
        assert!(load_from(&path).games[0].content_unlinked);
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn a_game_saved_before_the_launch_choice_loads_with_the_default_way() {
        // Поле необязательное, и версия конфига ради него не поднимается.
        let raw = serde_json::json!({
            "version": 3,
            "games": [
                {"id":"a","title":"A","contentId":null,"launch":{"kind":"exe"},"exePath":"C:\\a.exe","args":""}
            ]
        });
        let path = temp_config("way-old");
        fs::write(&path, raw.to_string()).unwrap();
        let cfg = load_from(&path);
        assert_eq!(cfg.games.len(), 1);
        assert_eq!(cfg.games[0].launch_way, None);

        let migrated = migrate_v2(&serde_json::from_str(V2_SAMPLE).unwrap()).unwrap();
        assert!(migrated.games.iter().all(|g| g.launch_way.is_none()));
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn the_launch_choice_survives_a_save_round_trip_as_a_word() {
        let mut cfg = AppConfig::default();
        let mut g = Game::manual("a".into(), "A".into());
        g.launch_way = Some(LaunchWay::Launcher);
        cfg.games.push(g);
        let path = temp_config("way-round-trip");
        save_to(&path, &cfg).unwrap();
        assert!(fs::read_to_string(&path).unwrap().contains("\"launchWay\": \"launcher\""));
        assert_eq!(load_from(&path).games[0].launch_way, Some(LaunchWay::Launcher));
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn an_unknown_launch_choice_is_the_default_way_not_a_lost_game() {
        // Значение из будущей версии не должно стоить человеку игры в списке.
        let raw = serde_json::json!({
            "version": 3,
            "games": [
                {"id":"a","title":"A","launch":{"kind":"exe"},"launchWay":"cloud"},
                {"id":"b","title":"B","launch":{"kind":"exe"},"launchWay":7},
                {"id":"c","title":"C","launch":{"kind":"steam","appid":1},"launchWay":"direct"}
            ]
        });
        let path = temp_config("way-unknown");
        fs::write(&path, raw.to_string()).unwrap();
        let cfg = load_from(&path);
        let ways: Vec<_> = cfg.games.iter().map(|g| g.launch_way).collect();
        assert_eq!(ways, [None, None, Some(LaunchWay::Direct)]);
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn a_config_saved_before_folding_loads_with_everything_open() {
        // Поле необязательное, и версия конфига ради него не поднимается.
        let raw = serde_json::json!({ "version": 3, "games": [] });
        let path = temp_config("folds-old");
        fs::write(&path, raw.to_string()).unwrap();
        assert_eq!(load_from(&path).collapsed, Collapsed::default());
        assert!(!Collapsed::default().codes && !Collapsed::default().socials);

        let migrated = migrate_v2(&serde_json::from_str(V2_SAMPLE).unwrap()).unwrap();
        assert_eq!(migrated.collapsed, Collapsed::default());
        let v1 = serde_json::json!({ "version": 1, "games": {} });
        assert_eq!(migrate_v1(&v1).unwrap().collapsed, Collapsed::default());
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn a_partial_or_odd_fold_block_does_not_cost_the_rest() {
        let partial = serde_json::json!({ "version": 3, "games": [], "collapsed": { "banners": true } });
        let cfg = assemble_current(&partial, 3, Vec::new());
        assert_eq!(cfg.collapsed, Collapsed { banners: true, ..Collapsed::default() });

        // Чужой тип — всё развёрнуто, а остальной конфиг читается как был.
        let odd = serde_json::json!({ "version": 3, "games": [], "animation": false, "collapsed": "all" });
        let cfg = assemble_current(&odd, 3, Vec::new());
        assert_eq!(cfg.collapsed, Collapsed::default());
        assert!(!cfg.animation);
    }

    #[test]
    fn folding_goes_through_update_and_survives_a_reload() {
        let path = temp_config("folds-update");
        update_at(&path, |cfg| {
            cfg.collapsed.set(Fold::Codes, true);
            Ok::<_, String>(())
        })
        .unwrap();
        update_at(&path, |cfg| {
            cfg.collapsed.set(Fold::Socials, true);
            Ok::<_, String>(())
        })
        .unwrap();
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("\"collapsed\""), "поле должно писаться: {text}");
        let cfg = load_from(&path);
        assert_eq!(cfg.collapsed, Collapsed { codes: true, socials: true, ..Collapsed::default() });

        update_at(&path, |cfg| {
            cfg.collapsed.set(Fold::Codes, false);
            Ok::<_, String>(())
        })
        .unwrap();
        assert_eq!(load_from(&path).collapsed, Collapsed { socials: true, ..Collapsed::default() });
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn fold_names_are_short_words() {
        let fold: Fold = serde_json::from_str("\"videos\"").unwrap();
        assert_eq!(fold, Fold::Videos);
        assert!(serde_json::from_str::<Fold>("\"everything\"").is_err());
        let mut folds = Collapsed::default();
        for f in [Fold::Dailies, Fold::Soon, Fold::Codes, Fold::Banners, Fold::Videos, Fold::Socials] {
            folds.set(f, true);
        }
        assert_eq!(
            serde_json::to_value(folds).unwrap(),
            serde_json::json!({ "dailies": true, "soon": true, "codes": true, "banners": true, "videos": true, "socials": true })
        );
    }

    #[test]
    fn a_video_path_and_the_store_switch_survive_a_save_round_trip() {
        let mut cfg = AppConfig::default();
        let mut g = Game::manual("a".into(), "A".into());
        g.video = Some(std::path::PathBuf::from(r"D:\walls\a.mp4"));
        cfg.games.push(g);
        let text = serde_json::to_string(&cfg).unwrap();
        assert!(text.contains("\"storeArt\":true"), "поле должно писаться: {text}");
        let back: AppConfig = serde_json::from_str(&text).unwrap();
        assert_eq!(back.games[0].video, Some(std::path::PathBuf::from(r"D:\walls\a.mp4")));
    }

    #[test]
    fn the_scale_is_read_back_and_an_unknown_one_means_full_size() {
        let read = |scale: serde_json::Value| assemble_current(&serde_json::json!({ "version": 3, "games": [], "scale": scale }), 3, Vec::new()).scale;
        for scale in SCALES {
            assert_eq!(read(scale.into()), scale);
        }
        for odd in [serde_json::json!(5000), serde_json::json!(-1), serde_json::json!("125"), serde_json::Value::Null] {
            assert_eq!(read(odd), 100);
        }
        assert_eq!(assemble_current(&serde_json::json!({ "version": 3, "games": [] }), 3, Vec::new()).scale, 100);
    }
}
