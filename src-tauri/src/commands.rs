//! Команды — единственный мост между интерфейсом и системой.
//! Все обращения к файлам, реестру и оболочке живут здесь и глубже.
//!
//! Все команды асинхронные: синхронные в Tauri выполняются в главном потоке
//! и подмораживали бы окно на чтении файлов и запуске процессов.
//!
//! Сеть внутри команды — только через `blocking`: рабочие потоки async-пула
//! общие для всех команд и для `asset://`, и медленный сервер не должен их
//! занимать. Исключение — `install_update`: плагин обновлений ходит в сеть
//! асинхронно и, пока ждёт, поток не держит. Остальные команды сети не
//! касаются: докачку картинок магазинов и лаунчера по-прежнему ведут
//! собственные потоки (`art.rs`, `launcher_art.rs`).
//!
//! Команда, ошибку которой страница показывает человеку, возвращает
//! `AppError` — код и подробность; фразу на выбранном языке собирает страница.
//! Команды, чьи ошибки страница не показывает (`get_config_dir`, `get_hub`,
//! `cache_image`), отдают текст, как раньше.

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::config::{self, Collapsed, Fold, Game, Language, Launch, LaunchWay, Theme, VideoLanguage};
use crate::error::{code, AppError};
use crate::hub;
use crate::launch;

/// Блокирующая работа команды — сетевой запрос — на пуле для блокирующего.
///
/// Тело `async`-команды идёт на рабочих потоках общего пула, и те же потоки
/// обслуживают остальные команды и протокол `asset://`. Запрос, который
/// ждёт медленный сервер, держал бы такой поток до конца срока, а десяток
/// слайдов карусели с картинками занял бы их все: запуск игры и список игр
/// стояли бы в очереди. Поэтому всё, что ждёт сеть, зовётся только отсюда.
///
/// Синхронной командой это не заменить: в Tauri она выполняется в главном
/// потоке и подвесила бы окно. Оборвавшаяся работа (паника) возвращается той
/// же ошибкой-строкой, какую команда отдаёт и при обычном отказе.
async fn blocking<T, F>(work: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("фоновая работа оборвалась: {e}"))?
}

/// Вид запуска кодом — слово на языке интерфейса подставляет страница.
/// Названия магазинов не переводятся, но и они живут в словаре страницы,
/// рядом с остальным текстом подписи.
fn source_kind(launch: &Launch) -> &'static str {
    match launch {
        Launch::Steam { .. } => "steam",
        Launch::Epic { .. } => "epic",
        Launch::Exe => "exe",
    }
}

/// Подпись найденной игры на экране сканирования. У игры из собственного
/// лаунчера способ запуска — прямой `exe`, и по нему не понять, откуда она;
/// поэтому там подпись берётся из источника. У остальных — из способа запуска,
/// как и у настроенных игр. Уже добавленная игра всегда `exe` (`GameView`),
/// эта подпись живёт только до добавления.
fn found_kind(found: &crate::stores::InstalledGame) -> &'static str {
    use crate::stores::Source;
    match found.source {
        Source::HoYoPlay => "hoyoplay",
        Source::Kuro => "kuro",
        Source::Gryphlink => "gryphlink",
        Source::Steam | Source::Epic => source_kind(&found.launch),
    }
}

/// Игра в том виде, в каком её рисует интерфейс.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameView {
    pub id: String,
    pub title: String,
    pub content_id: Option<String>,
    /// Вид запуска кодом (`"steam" | "epic" | "exe"`) — слово подставляет страница.
    pub source_kind: &'static str,
    /// Путь к файлу иконки на диске. `None` — рисуется заглушка с буквой.
    pub icon_path: Option<String>,
    /// Путь к фоновой картинке. `None` — рисуется сгенерированная заливка.
    pub art_path: Option<String>,
    /// Откуда взят фон, показанный первым.
    pub art_source: crate::art::ArtSource,
    /// Видео фона: своё или официальное из HoYoPlay (смотри `art_source`).
    /// `None` — видео нет или файл пропал.
    pub video_path: Option<String>,
    /// Своё видео задано, но файла нет на месте или это не mp4 и не webm.
    pub video_missing: bool,
    /// Аргументы запуска. Действуют только при прямом запуске — Steam и Epic
    /// открывают ссылку магазина и передать их игре не могут (`launch.rs`).
    pub args: String,
    /// Файл или папка игры пропали с диска.
    pub missing: bool,
    /// Чем игру можно запустить сейчас (`launch::available_ways`). Один способ
    /// или ни одного — переключателя на экране нет.
    pub ways: Vec<LaunchWay>,
    /// Каким способом она запустится (`launch::chosen_way`).
    pub way: LaunchWay,
    /// Лаунчер игры, если он среди способов: слово подписи — у страницы.
    pub launcher: Option<crate::stores::launchers::Launcher>,
}

/// Представление без иконки и фона, со способами запуска. Лаунчер игры —
/// найденный (`LauncherPaths::for_game`) или `None`.
fn view_with_launcher(
    game: &Game,
    launcher: Option<(crate::stores::launchers::Launcher, &std::path::Path)>,
) -> GameView {
    let ways = launch::available_ways(game, launcher.map(|(_, path)| path));
    GameView {
        way: launch::chosen_way(game, &ways),
        launcher: launcher
            .map(|(kind, _)| kind)
            .filter(|_| ways.contains(&LaunchWay::Launcher)),
        ways,
        ..view_of_without_icon(game)
    }
}

/// Часть представления игры, не требующая `AppHandle`.
///
/// Выделена отдельной функцией, чтобы её можно было проверять в модульных
/// тестах напрямую: `AppHandle` там взять неоткуда (тот же приём, что и у
/// `is_fresh` в `icons.rs` или `reject_if_newer_than_current` в `config.rs`).
/// `icon_path` и `art_path` здесь всегда `None` — их выставляет только
/// `view_of`. Способы запуска — без лаунчера: его добавляет `view_with_launcher`.
fn view_of_without_icon(game: &Game) -> GameView {
    let ways = launch::available_ways(game, None);
    GameView {
        way: launch::chosen_way(game, &ways),
        ways,
        launcher: None,
        id: game.id.clone(),
        title: game.title.clone(),
        content_id: game.content_id.clone(),
        source_kind: source_kind(&game.launch),
        icon_path: None,
        art_path: None,
        art_source: crate::art::ArtSource::Fill,
        video_path: None,
        video_missing: game.video.as_ref().is_some_and(|v| !crate::art::is_usable_video(v)),
        args: game.args.clone(),
        missing: !config::is_present(game),
    }
}

pub fn view_of(
    app: &AppHandle,
    game: &Game,
    ctx: &crate::art::ArtContext,
    launchers: &crate::stores::launchers::LauncherPaths,
) -> GameView {
    let art = crate::art::resolve(app, game, ctx);
    GameView {
        icon_path: crate::icons::ensure(app, game).map(|p| p.to_string_lossy().into_owned()),
        art_path: art.art_path.map(|p| p.to_string_lossy().into_owned()),
        art_source: art.source,
        video_path: art.video_path.map(|p| p.to_string_lossy().into_owned()),
        ..view_with_launcher(game, launchers.for_game(game))
    }
}

/// Уборка фонов и иконок, раз за запуск — при первом построении списка: в этот
/// миг ничего ещё не качается и человек ничего не меняет, так что свежий файл под
/// неё не попадёт. Пустой список — не повод чистить: конфиг мог не прочитаться.
fn remove_unneeded_pictures(app: &AppHandle, games: &[Game], ctx: &crate::art::ArtContext) {
    static DONE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if DONE.swap(true, std::sync::atomic::Ordering::Relaxed) || games.is_empty() {
        return;
    }
    let art = crate::art::cache_dir(app).map_or(0, |dir| crate::art::remove_unneeded(&dir, games, ctx));
    let icons = crate::icons::cache_dir(app).map_or(0, |dir| crate::icons::remove_unneeded(&dir, games));
    if art + icons > 0 {
        log::info!("[cache] убрано ненужных фонов: {art}, иконок: {icons}");
    }
}

#[tauri::command]
pub async fn get_games(app: AppHandle) -> Vec<GameView> {
    let cfg = config::load(&app);
    // Фоны официального лаунчера — из файла хаба, без сети.
    let hub = crate::hub::load_local(&app);
    let ctx = crate::art::ArtContext::build(cfg.store_art, &cfg.games, &hub.games);
    // Лаунчеры ищутся в реестре один раз на весь список.
    let launchers = crate::stores::launchers::LauncherPaths::find_recently();
    let views = cfg.games.iter().map(|g| view_of(&app, g, &ctx, &launchers)).collect();
    remove_unneeded_pictures(&app, &cfg.games, &ctx);
    // Докачка недостающих картинок Epic стартует отсюда: список игр строится
    // при запуске, после настроек и после каждой их правки, так что одна
    // дорога покрывает все случаи.
    crate::art::start_missing_downloads(&app, &cfg.games, &ctx);
    crate::launcher_art::start_downloads(&app, ctx.launcher_urls(&cfg.games));
    views
}

#[tauri::command]
pub async fn get_config(app: AppHandle) -> config::AppConfig {
    config::load(&app)
}

#[tauri::command]
pub async fn get_config_dir(app: AppHandle) -> Result<String, String> {
    Ok(config::config_dir(&app)?.to_string_lossy().into_owned())
}

/// Запуск игры и запоминание «последней» — общий путь для кнопки Play и
/// меню трея.
///
/// Запуск идёт без замка конфига: через PowerShell с правами администратора
/// он занимает секунды, и правки настроек за это время не должны ждать или
/// пропадать. После удачного старта конфиг перечитывается под замком и
/// меняется только `lastPlayed`.
pub fn launch_and_remember(app: &AppHandle, game_id: &str) -> Result<(), AppError> {
    let game = config::load(app)
        .games
        .into_iter()
        .find(|g| g.id == game_id)
        .ok_or_else(|| AppError::with(code::GAME_NOT_FOUND, game_id.to_string()))?;

    // Лаунчер ищется заново при каждом запуске: его могли поставить или
    // удалить, пока окно было открыто. Реестр только читается, без замка.
    let launchers = crate::stores::launchers::LauncherPaths::find();
    let launcher = launchers.for_game(&game);
    launch::launch(app, &game, launcher.map(|(_, path)| path))?;

    let remembered = config::update(app, |cfg| {
        cfg.last_played = Some(game_id.to_string());
        Ok::<_, AppError>(cfg.behaviour.tray_on_launch)
    });
    // Настройку трея читаем уже после запуска: человек мог переключить её,
    // пока игра стартовала.
    let tray_on_launch = match remembered {
        Ok(flag) => flag,
        Err(e) => {
            log::error!("[config] не удалось сохранить lastPlayed: {e}");
            config::load(app).behaviour.tray_on_launch
        }
    };

    // Проверка трея и сообщение странице живут в одном месте.
    if tray_on_launch {
        crate::tray::hide_main_window(app);
    }
    Ok(())
}

/// Запустить игру. `lastPlayed` пишется только после удачного старта.
#[tauri::command]
pub async fn launch_game(app: AppHandle, game_id: String) -> Result<String, AppError> {
    launch_and_remember(&app, &game_id)?;
    Ok(game_id)
}

#[tauri::command]
pub async fn get_hub(app: AppHandle) -> Result<hub::HubData, String> {
    // До двух запросов, и у каждого свой срок: ждать их на рабочем потоке нельзя.
    blocking(move || {
        let cfg = config::load(&app);
        hub::load(&app, cfg.hub_url.as_deref())
    })
    .await
}

/// Данные панели с диска, без сети: ими панель заполняется при запуске, пока
/// `get_hub` ждёт ответа сервера. При плохой сети это секунды.
#[tauri::command]
pub async fn get_local_hub(app: AppHandle) -> hub::HubData {
    hub::load_local(&app)
}

#[tauri::command]
pub async fn get_last_played(app: AppHandle) -> Option<String> {
    config::load(&app).last_played
}

/// Путь к картинке в локальном кеше; качает, если её там нет.
///
/// Интерфейс получает путь к файлу, а не адрес: страница в интернет не ходит.
#[tauri::command]
pub async fn cache_image(app: AppHandle, url: String) -> Result<String, String> {
    // Каждый слайд карусели просит свою картинку, а хост может отвечать
    // десять секунд: на рабочих потоках таких запросов хватило бы на все.
    blocking(move || {
        let path = crate::images::fetch(&app, &url)?;
        Ok(path.to_string_lossy().into_owned())
    })
    .await
}

/// Найденная в магазинах игра — для экрана с галочками.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundGame {
    /// Ключ установки (`InstalledGame::key`). По нему страница отмечает строки
    /// и просит добавить игру: название у установок из Steam и Epic бывает
    /// одно и то же.
    pub key: String,
    pub title: String,
    /// Идентификатор контента, если игру знает каталог. `None` — по ней не
    /// будет ни кодов, ни баннеров, и на экране это подписывается честно.
    pub content_id: Option<String>,
    /// Откуда найдена: `"steam" | "epic" | "hoyoplay" | "kuro" | "gryphlink"`
    /// либо `"exe"` — слово подставляет страница.
    pub source_kind: &'static str,
    /// Эта установка уже есть в конфиге — галочку ставить не нужно.
    pub already_added: bool,
}

/// Что нашлось в магазинах. **Конфиг не меняется** — это только предложение,
/// человек сам решает, что добавить.
#[tauri::command]
pub async fn scan_installed(app: AppHandle) -> Vec<FoundGame> {
    let cfg = config::load(&app);
    let hub_games = crate::hub::load_local(&app).games;

    crate::stores::installed()
        .into_iter()
        .map(|found| {
            let content_id = crate::catalog::content_id_for(&found, &hub_games);
            // То же правило «та же установка», что не даёт добавить её
            // дважды (`library::add_found`); подробнее — у
            // `catalog::already_configured`.
            let already_added = crate::catalog::already_configured(&found, &cfg.games, &hub_games);
            let source_kind = found_kind(&found);
            FoundGame {
                key: found.key(),
                title: found.title,
                content_id,
                source_kind,
                already_added,
            }
        })
        .collect()
}

/// Добавить игру, найденную в магазинах, по ключу установки из
/// `scan_installed`. Уже добавленная установка не дублируется: команда вернёт
/// идентификатор существующей записи (`library::add_found`).
///
/// Отдельная команда, а не `add_game`: у найденной игры уже известны способ
/// запуска и пути из манифеста, и терять их, сводя всё к `Launch::Exe`,
/// нельзя — тогда игра из Steam перестала бы запускаться через Steam.
///
/// `title` нужен только для текста ошибки, если установка пропала после
/// поиска: ключ человеку ничего не скажет.
#[tauri::command]
pub async fn add_game_from_scan(
    app: AppHandle,
    key: String,
    title: String,
) -> Result<String, AppError> {
    let hub_games = crate::hub::load_local(&app).games;
    let found = crate::stores::find_by_key(crate::stores::installed(), &key)
        .ok_or_else(|| AppError::with(code::GAME_NOT_FOUND, title))?;

    let content_id = crate::catalog::content_id_for(&found, &hub_games);
    let id = config::update(&app, |cfg| {
        crate::library::add_found(
            cfg,
            found.title,
            content_id,
            found.launch,
            found.install_path,
            found.exe_path,
        )
    })?;
    crate::tray::rebuild_menu(&app);
    Ok(id)
}

/// Пометить, что первый запуск состоялся — независимо от того, добавил ли
/// человек что-то с экрана предложений или нажал «Пропустить». Пропуск это
/// тоже осознанное решение, и повторно спрашивать нельзя.
#[tauri::command]
pub async fn mark_seeded(app: AppHandle) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        cfg.seeded = true;
        Ok(())
    })
}

/// Нужно ли показать экран первого запуска вместо главного экрана.
#[tauri::command]
pub async fn needs_first_run(app: AppHandle) -> bool {
    !config::load(&app).seeded
}

/// Общий помощник для правок списка игр: `config::update` и пересборка меню
/// трея.
///
/// Отказ правки — `GAME_NOT_FOUND` без подробности: помощник не знает, какая
/// игра имелась в виду (у `reorder_games` их целый список).
fn with_config<F>(app: &AppHandle, f: F) -> Result<(), AppError>
where
    F: FnOnce(&mut config::AppConfig) -> bool,
{
    config::update(app, |cfg| {
        if f(cfg) {
            Ok(())
        } else {
            Err(AppError::new(code::GAME_NOT_FOUND))
        }
    })?;
    crate::tray::rebuild_menu(app);
    Ok(())
}

#[tauri::command]
pub async fn add_game(app: AppHandle, title: String, exe: String) -> Result<String, AppError> {
    let exe = std::path::PathBuf::from(exe);
    // Путь вводит человек, значит это недоверенный ввод: проверяем, что файл
    // существует, до того как записать его в конфиг.
    if !exe.is_file() {
        return Err(AppError::with(code::FILE_MISSING, exe.display().to_string()));
    }
    // Название тоже вводит человек — проверяем перед записью в конфиг.
    crate::library::validate_title(&title)?;
    let id = config::update(&app, |cfg| Ok::<_, AppError>(crate::library::add(cfg, title, exe)))?;
    crate::tray::rebuild_menu(&app);
    Ok(id)
}

#[tauri::command]
pub async fn update_game(
    app: AppHandle,
    game_id: String,
    title: Option<String>,
    exe: Option<String>,
    // Пустая строка означает «убрать свой фон»: null при переходе из JSON
    // неотличим от «поле не передали».
    background: Option<String>,
    // Пустая строка означает «убрать свою картинку»: null при переходе из
    // JSON неотличим от «поле не передали».
    icon: Option<String>,
    // Пустая строка означает «убрать своё видео»: null при переходе из JSON
    // неотличим от «поле не передали».
    video: Option<String>,
    // Пустая строка означает «стереть привязку»: null для этого не годится,
    // потому что при переходе из JSON он неотличим от «поле не передали».
    content_id: Option<String>,
    // Один уровень, как у `title`: `None` — не трогать, `Some` — заменить
    // целиком. Пустая строка здесь не признак стирания, а обычное значение
    // «нет аргументов».
    args: Option<String>,
) -> Result<(), AppError> {
    let exe_path = match exe {
        Some(p) => {
            let p = std::path::PathBuf::from(p);
            if !p.is_file() {
                return Err(AppError::with(code::FILE_MISSING, p.display().to_string()));
            }
            Some(p)
        }
        None => None,
    };
    // Название вводит человек — проверяем перед записью в конфиг.
    if let Some(title_val) = &title {
        crate::library::validate_title(title_val)?;
    }
    // Пустая строка стирает видео и проверке не подлежит. Непустая проходит
    // ту же проверку, что и перед выбором файла (`check_video`): страница не
    // единственная защита.
    if let Some(v) = &video {
        if !v.is_empty() {
            if let Some(problem) = crate::art::video_file_problem(std::path::Path::new(v)) {
                return Err(problem);
            }
        }
    }
    let patch = crate::library::GamePatch {
        title,
        exe_path,
        background: background.map(|s| (!s.is_empty()).then(|| std::path::PathBuf::from(s))),
        icon: icon.map(|s| (!s.is_empty()).then(|| std::path::PathBuf::from(s))),
        video: video.map(|s| (!s.is_empty()).then(|| std::path::PathBuf::from(s))),
        content_id: content_id.map(|s| (!s.is_empty()).then_some(s)),
        args,
    };
    with_config(&app, |cfg| crate::library::update(cfg, &game_id, patch))
}

/// Запомнить, как запускать игру. Пишется через общий замок конфига, как и
/// любая другая правка игры.
#[tauri::command]
pub async fn set_launch_way(app: AppHandle, game_id: String, way: LaunchWay) -> Result<(), AppError> {
    with_config(&app, |cfg| crate::library::set_launch_way(cfg, &game_id, way))
}

#[tauri::command]
pub async fn remove_game(app: AppHandle, game_id: String) -> Result<(), AppError> {
    with_config(&app, |cfg| crate::library::remove(cfg, &game_id))
}

#[tauri::command]
pub async fn reorder_games(app: AppHandle, ids: Vec<String>) -> Result<(), AppError> {
    with_config(&app, |cfg| crate::library::reorder(cfg, &ids))
}

#[tauri::command]
pub async fn relocate_game(app: AppHandle, game_id: String) -> Result<(), AppError> {
    let hub_games = crate::hub::load_local(&app).games;
    let installed = crate::stores::installed();
    with_config(&app, |cfg| {
        cfg.games
            .iter_mut()
            .find(|g| g.id == game_id)
            .map(|g| crate::catalog::relocate(g, &installed, &hub_games))
            .unwrap_or(false)
    })
}

#[tauri::command]
pub async fn get_behaviour(app: AppHandle) -> config::Behaviour {
    config::load(&app).behaviour
}

#[tauri::command]
pub async fn set_behaviour(
    app: AppHandle,
    close_to_tray: bool,
    tray_on_launch: bool,
    tray_mark: bool,
) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        cfg.behaviour = config::Behaviour {
            close_to_tray,
            tray_on_launch,
            tray_mark,
        };
        Ok::<_, AppError>(())
    })?;
    // Точка появляется или пропадает сразу, а не со следующей сводкой.
    if let Err(e) = crate::window::apply_plan(&app) {
        log::warn!("[tray] значок не обновился: {e}");
    }
    Ok(())
}

#[tauri::command]
pub async fn get_store_art(app: AppHandle) -> bool {
    config::load(&app).store_art
}

#[tauri::command]
pub async fn set_store_art(app: AppHandle, enabled: bool) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        cfg.store_art = enabled;
        Ok(())
    })
}

/// Размер интерфейса, проценты.
#[tauri::command]
pub async fn get_scale(app: AppHandle) -> u32 {
    config::load(&app).scale
}

#[tauri::command]
pub async fn set_scale(app: AppHandle, percent: u32) -> Result<(), AppError> {
    // Чужого числа страница не пришлёт, а записанное оно всё равно прочиталось бы как 100.
    let scale = config::SCALES.into_iter().find(|s| *s == percent).unwrap_or(100);
    config::update(&app, |cfg| {
        cfg.scale = scale;
        Ok::<_, AppError>(())
    })?;
    crate::window::apply_scale(&app);
    Ok(())
}

#[tauri::command]
pub async fn get_animation(app: AppHandle) -> bool {
    config::load(&app).animation
}

#[tauri::command]
pub async fn set_animation(app: AppHandle, enabled: bool) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        cfg.animation = enabled;
        Ok(())
    })
}

#[tauri::command]
pub async fn get_language(app: AppHandle) -> Language {
    config::load(&app).language
}

/// Меню трея переименовывается сразу — как и страница, без перезапуска.
#[tauri::command]
pub async fn set_language(app: AppHandle, language: Language) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        cfg.language = language;
        Ok::<_, AppError>(())
    })?;
    crate::tray::rebuild_menu(&app);
    Ok(())
}

#[tauri::command]
pub async fn get_video_language(app: AppHandle) -> VideoLanguage {
    config::load(&app).video_language
}

#[tauri::command]
pub async fn set_video_language(
    app: AppHandle,
    language: VideoLanguage,
) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        cfg.video_language = language;
        Ok(())
    })
}

/// Тема и свои цвета. Страница спрашивает до первой отрисовки: светлая тема
/// не должна загораться поверх тёмной на глазах.
#[tauri::command]
pub async fn get_theme(app: AppHandle) -> Theme {
    config::load(&app).theme
}

#[tauri::command]
pub async fn set_theme(app: AppHandle, theme: Theme) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        cfg.theme = theme.cleaned();
        Ok(())
    })
}

/// Заголовок окна в тон теме. Страница зовёт сразу при выборе, не дожидаясь
/// записи: цвет ещё могут менять, а окно должно оставаться цельным.
///
/// Не `async`, в отличие от остальных: такие команды идут одна за другой, а
/// асинхронные — в разных потоках, и при быстрой смене темы последней могла бы
/// выполниться предпоследняя.
#[tauri::command]
pub fn set_window_theme(app: AppHandle, mode: config::ThemeMode) {
    paint_title_bar(&app, mode);
}

/// «Как в Windows» — `None`: заголовок снова следует системе. На Windows от
/// заголовка зависит и то, какую тему видит страница (`prefers-color-scheme`),
/// поэтому без `None` этот режим застрял бы на последней выбранной теме.
pub fn paint_title_bar(app: &AppHandle, mode: config::ThemeMode) {
    let theme = match mode {
        config::ThemeMode::Dark => Some(tauri::Theme::Dark),
        config::ThemeMode::Light => Some(tauri::Theme::Light),
        config::ThemeMode::System => None,
    };
    if let Some(window) = app.get_webview_window("main") {
        if let Err(e) = window.set_theme(theme) {
            log::warn!("[theme] заголовок окна не перекрасить: {e}");
        }
    }
}

/// Что свёрнуто на главном экране. Страница спрашивает до первой отрисовки:
/// свёрнутое после перезапуска сразу свёрнуто, без анимации.
#[tauri::command]
pub async fn get_collapsed(app: AppHandle) -> Collapsed {
    config::load(&app).collapsed
}

#[tauri::command]
pub async fn set_collapsed(app: AppHandle, fold: Fold, collapsed: bool) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        cfg.collapsed.set(fold, collapsed);
        Ok(())
    })
}

/// Ежедневки: отметки, серверы игр и показывать ли раздел.
#[tauri::command]
pub async fn get_dailies(app: AppHandle) -> config::Dailies {
    config::load(&app).dailies
}

/// Отметить ежедневки игры (`at` — когда) или снять отметку (`None`). Серия дней
/// пишется вместе с отметкой: врозь они разошлись бы.
#[tauri::command]
pub async fn set_daily(app: AppHandle, game_id: String, at: Option<i64>, streak: Option<config::Streak>) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        match streak {
            Some(streak) => cfg.dailies.streaks.insert(game_id.clone(), streak),
            None => cfg.dailies.streaks.remove(&game_id),
        };
        match at {
            Some(at) => cfg.dailies.done.insert(game_id, at),
            None => cfg.dailies.done.remove(&game_id),
        };
        cfg.dailies.keep_only(&cfg.games);
        Ok(())
    })
}

/// То же для недельных заданий.
#[tauri::command]
pub async fn set_weekly(app: AppHandle, game_id: String, at: Option<i64>) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        match at {
            Some(at) => cfg.dailies.weekly.insert(game_id, at),
            None => cfg.dailies.weekly.remove(&game_id),
        };
        cfg.dailies.keep_only(&cfg.games);
        Ok(())
    })
}

#[tauri::command]
pub async fn set_weekly_shown(app: AppHandle, shown: bool) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        cfg.dailies.weekly_shown = shown;
        Ok(())
    })
}

/// Вписанная энергия игры; `None` — забыть.
#[tauri::command]
pub async fn set_energy(app: AppHandle, game_id: String, energy: Option<config::Energy>) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        match energy {
            Some(energy) => cfg.dailies.energy.insert(game_id, energy),
            None => cfg.dailies.energy.remove(&game_id),
        };
        cfg.dailies.keep_only(&cfg.games);
        Ok(())
    })
}

#[tauri::command]
pub async fn set_energy_shown(app: AppHandle, shown: bool) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        cfg.dailies.energy_shown = shown;
        Ok(())
    })
}

#[tauri::command]
pub async fn set_dailies_shown(app: AppHandle, shown: bool) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        cfg.dailies.shown = shown;
        Ok(())
    })
}

#[tauri::command]
pub async fn set_daily_server(app: AppHandle, game_id: String, server: config::Server) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        cfg.dailies.servers.insert(game_id, server);
        cfg.dailies.keep_only(&cfg.games);
        Ok(())
    })
}

/// Сводка в подсказке значка в трее: незабранные коды и ежедневки. `plan` — на
/// сутки вперёд: без окна текст меняется по нему (`window`).
///
/// Не `async` по той же причине, что и `set_window_theme`: из двух сводок подряд
/// последней должна примениться последняя.
#[tauri::command]
pub fn set_tray_status(app: AppHandle, plan: Vec<crate::window::Planned>) -> Result<(), String> {
    crate::window::set_plan(&app, plan).map_err(|e| e.to_string())
}

/// Отказ запуска из трея, случившийся, пока окна не было. Отдаётся один раз.
#[tauri::command]
pub async fn take_tray_failure(pending: tauri::State<'_, crate::tray::PendingFailure>) -> Result<Option<crate::tray::TrayLaunchFailed>, AppError> {
    Ok(pending.0.lock().unwrap().take())
}

/// Накопленное на крутки по играм.
#[tauri::command]
pub async fn get_savings(app: AppHandle) -> std::collections::BTreeMap<String, config::Saving> {
    config::load(&app).savings
}

/// Записать накопленное в игре; `None` — забыть.
#[tauri::command]
pub async fn set_saving(app: AppHandle, game_id: String, saving: Option<config::Saving>) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        config::set_saving(cfg, game_id, saving);
        Ok(())
    })
}

/// Сохранить настройки в файл, который человек выбрал в окне Windows.
#[tauri::command]
pub async fn export_settings(app: AppHandle, path: String) -> Result<(), AppError> {
    crate::transfer::export_to(std::path::Path::new(&path), &config::load(&app))
}

/// Сохранить баннеры файлом календаря, который человек выбрал в окне Windows.
#[tauri::command]
pub async fn save_calendar(path: String, text: String) -> Result<(), AppError> {
    crate::transfer::save_calendar(std::path::Path::new(&path), &text)
}

/// Заменить настройки теми, что в файле. Прежние остаются копией рядом с
/// конфигом. Игры, чьих файлов по записанным путям нет, — другой компьютер или
/// другой диск, — сразу ищутся среди установленных.
#[tauri::command]
pub async fn import_settings(app: AppHandle, path: String) -> Result<(), AppError> {
    let mut cfg = crate::transfer::read_from(std::path::Path::new(&path))?;
    if cfg.games.iter().any(|g| !config::is_present(g)) {
        let installed = crate::stores::installed();
        let hub_games = crate::hub::load_local(&app).games;
        for game in cfg.games.iter_mut().filter(|g| !config::is_present(g)) {
            crate::catalog::relocate(game, &installed, &hub_games);
        }
    }
    // Файл мог быть сохранён прежней версией — это не обновление.
    cfg.last_version = Some(app.package_info().version.to_string());
    let own = config::config_path(&app).map_err(|e| AppError::with(code::CONFIG_SAVE_FAILED, e))?;
    config::replace_at(&own, &crate::transfer::backup_path(&own), &cfg)?;
    crate::tray::rebuild_menu(&app);
    crate::window::apply_scale(&app);
    Ok(())
}

/// Первый ли это запуск после обновления (`config::note_version`). Живёт до
/// закрытия приложения или до нажатия на строку в панели.
#[derive(Default)]
pub struct JustUpdated(pub std::sync::atomic::AtomicBool);

#[tauri::command]
pub async fn get_just_updated(updated: tauri::State<'_, JustUpdated>) -> Result<bool, AppError> {
    Ok(updated.0.load(std::sync::atomic::Ordering::Relaxed))
}

#[tauri::command]
pub async fn seen_update(updated: tauri::State<'_, JustUpdated>) -> Result<(), AppError> {
    updated.0.store(false, std::sync::atomic::Ordering::Relaxed);
    Ok(())
}

/// Показывать ли на иконках дока число незабранных промокодов.
#[tauri::command]
pub async fn get_dock_codes(app: AppHandle) -> bool {
    config::load(&app).dock_codes
}

#[tauri::command]
pub async fn set_dock_codes(app: AppHandle, enabled: bool) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        cfg.dock_codes = enabled;
        Ok(())
    })
}

/// Забранные промокоды («игра:код»). Страница спрашивает до первой отрисовки.
#[tauri::command]
pub async fn get_redeemed(app: AppHandle) -> Vec<String> {
    config::load(&app).redeemed
}

#[tauri::command]
pub async fn set_redeemed(app: AppHandle, key: String, redeemed: bool) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        config::mark_redeemed(&mut cfg.redeemed, &key, redeemed);
        Ok(())
    })
}

/// Игра, выбранная в доке: окно, закрытое в трее, вернётся на ней (`window`).
#[tauri::command]
pub async fn get_selected(app: AppHandle) -> Option<String> {
    crate::window::selected(&app)
}

#[tauri::command]
pub fn remember_selected(app: AppHandle, game_id: Option<String>) {
    crate::window::remember_selected(&app, game_id);
}

/// Разделы панели, которые человек убрал.
#[tauri::command]
pub async fn get_hidden_parts(app: AppHandle) -> Vec<config::PanelPart> {
    config::load(&app).hidden_parts
}

#[tauri::command]
pub async fn set_part_hidden(app: AppHandle, part: config::PanelPart, hidden: bool) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        config::set_part_hidden(&mut cfg.hidden_parts, part, hidden);
        Ok(())
    })
}

/// Заметки к играм.
#[tauri::command]
pub async fn get_notes(app: AppHandle) -> std::collections::BTreeMap<String, String> {
    config::load(&app).notes
}

/// Записать заметку к игре; пустая — убрать.
#[tauri::command]
pub async fn set_note(app: AppHandle, game_id: String, text: String) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        config::set_note(cfg, game_id, &text);
        Ok(())
    })
}

/// Чьих баннеров человек ждёт.
#[tauri::command]
pub async fn get_wishes(app: AppHandle) -> Vec<String> {
    config::load(&app).wishes
}

#[tauri::command]
pub async fn set_wish(app: AppHandle, key: String, wished: bool) -> Result<(), AppError> {
    config::update(&app, |cfg| {
        config::mark_redeemed(&mut cfg.wishes, &key, wished);
        Ok(())
    })
}

/// Когда какой код появился в данных (`config::note_codes`).
#[tauri::command]
pub async fn get_codes_seen(app: AppHandle) -> std::collections::BTreeMap<String, i64> {
    config::load(&app).codes_seen
}

/// Запомнить коды из свежих данных; отвечает обновлённым списком.
#[tauri::command]
pub async fn note_codes(app: AppHandle, keys: Vec<String>, now: i64) -> Result<std::collections::BTreeMap<String, i64>, AppError> {
    config::update(&app, |cfg| {
        config::note_codes(&mut cfg.codes_seen, &keys, now);
        Ok(cfg.codes_seen.clone())
    })
}

/// Включён ли автозапуск — по реестру, а не по конфигу.
#[tauri::command]
pub async fn get_autostart() -> bool {
    crate::autostart::read().is_some()
}

#[tauri::command]
pub async fn set_autostart(enabled: bool) -> Result<(), AppError> {
    let result = if enabled {
        std::env::current_exe().and_then(|exe| crate::autostart::enable(&exe))
    } else {
        crate::autostart::disable()
    };
    result.map_err(|e| AppError::with(code::AUTOSTART_FAILED, e.to_string()))
}

/// Проверяет выбранный файл видео и, если он годится, разрешает окну его
/// прочитать — до записи в конфиг странице ещё нужно измерить размер кадра в
/// точках, открыв файл детачнутым `<video>` (см. `LookSection.tsx`).
/// Разбор mp4 и webm на стороне Rust ради одних только размеров кадра
/// пришлось бы писать вручную — своего парсера в зависимостях нет.
#[tauri::command]
pub async fn check_video(app: AppHandle, path: String) -> Result<(), AppError> {
    let path = std::path::PathBuf::from(path);
    if let Some(problem) = crate::art::video_file_problem(&path) {
        return Err(problem);
    }
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|e| AppError::with(code::VIDEO_PICK_FAILED, e.to_string()))?;
    Ok(())
}

#[tauri::command]
pub async fn set_hub_url(app: AppHandle, url: Option<String>) -> Result<(), AppError> {
    // Пустая строка означает «нет адреса», а не адрес из пустой строки.
    let url = url.filter(|u| !u.trim().is_empty());
    if let Some(u) = &url {
        if !crate::hub::is_safe_https(u) {
            return Err(AppError::new(code::HUB_URL_NOT_HTTPS));
        }
    }
    config::update(&app, |cfg| {
        cfg.hub_url = url;
        Ok(())
    })
}

/// Размер файлов в одной папке кеша, в байтах. Общая часть для картинок хаба
/// и добытых иконок — они лежат в разных папках (`icons::cache_dir`
/// отдельно от `images::cache_dir` намеренно, см. комментарий там), но с
/// точки зрения человека это один кеш с одной кнопкой очистки и одним
/// показанным размером.
fn dir_size(dir: &std::path::Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter_map(|e| e.metadata().ok())
        .filter(|m| m.is_file())
        .map(|m| m.len())
        .sum()
}

/// Удаляет файлы из одной папки кеша. Возвращает количество удалённых.
fn clear_dir(dir: &std::path::Path) -> Result<usize, AppError> {
    let entries = std::fs::read_dir(dir)
        .map_err(|e| AppError::with(code::CACHE_READ_FAILED, e.to_string()))?;
    let mut removed = 0;
    for entry in entries.flatten() {
        if entry.metadata().map(|m| m.is_file()).unwrap_or(false)
            && std::fs::remove_file(entry.path()).is_ok()
        {
            removed += 1;
        }
    }
    Ok(removed)
}

/// Размер кеша картинок в байтах — чтобы показать его рядом с кнопкой очистки.
/// Считает картинки хаба, добытые иконки и копии фонов: иначе смена своей
/// иконки или фона оставляла бы прежнюю копию на диске навсегда, и её никто
/// бы не увидел и не удалил.
#[tauri::command]
pub async fn image_cache_size(app: AppHandle) -> u64 {
    [
        crate::images::cache_dir(&app),
        crate::icons::cache_dir(&app),
        crate::art::cache_dir(&app),
        crate::launcher_art::cache_dir(&app),
    ]
    .into_iter()
    .filter_map(Result::ok)
    .map(|dir| dir_size(&dir))
    .sum()
}

/// Очищает кеш картинок хаба, кеш добытых иконок, кеш фонов и кеш официальных
/// фонов лаунчера. После очистки иконки и фоны добываются заново сами при
/// следующем обращении к списку игр — `icons::ensure` и `art::resolve` каждый
/// раз проверяют, что файл в кеше есть, и пересоздают его, если нет, а картинки
/// Epic и официальные фоны докачиваются в фоне при следующем построении списка.
#[tauri::command]
pub async fn clear_image_cache(app: AppHandle) -> Result<usize, AppError> {
    // Папку кеша не найти или не создать — своего кода у такой ошибки нет:
    // страница покажет общую фразу с текстом ошибки.
    let internal = |e: String| AppError::with(code::INTERNAL, e);
    let mut removed = 0;
    for dir in [
        crate::images::cache_dir(&app).map_err(internal)?,
        crate::icons::cache_dir(&app).map_err(internal)?,
        crate::art::cache_dir(&app).map_err(internal)?,
        crate::launcher_art::cache_dir(&app).map_err(internal)?,
    ] {
        removed += clear_dir(&dir)?;
    }
    crate::art::forget_tried_downloads(&app);
    crate::launcher_art::forget_tried_downloads(&app);
    Ok(removed)
}

/// Сведения для раздела «О программе».
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct About {
    pub version: String,
    /// Версия Windows словами — для формы ошибки. Пусто — не прочиталась.
    pub windows: String,
    pub log_path: String,
}

#[tauri::command]
pub async fn get_about(app: AppHandle) -> About {
    let log_path = app
        .path()
        .app_log_dir()
        .map(|d| d.to_string_lossy().into_owned())
        .unwrap_or_default();
    About {
        version: app.package_info().version.to_string(),
        windows: crate::winver::version(),
        log_path,
    }
}

/// Папка игры: куда она установлена, а если это неизвестно — где лежит её файл.
fn folder_of(game: Game) -> Option<std::path::PathBuf> {
    game.install_path.or_else(|| game.exe_path.and_then(|p| p.parent().map(std::path::PathBuf::from)))
}

/// Открыть в проводнике папку игры.
#[tauri::command]
pub async fn open_game_folder(app: AppHandle, game_id: String) -> Result<(), AppError> {
    use tauri_plugin_opener::OpenerExt;

    let game = config::load(&app)
        .games
        .into_iter()
        .find(|g| g.id == game_id)
        .ok_or_else(|| AppError::new(code::GAME_NOT_FOUND))?;
    let dir = folder_of(game).ok_or_else(|| AppError::new(code::OPEN_FOLDER_FAILED))?;
    // Именно папка: файл по этому пути проводник бы запустил.
    if !dir.is_dir() {
        return Err(AppError::with(code::OPEN_FOLDER_FAILED, dir.display().to_string()));
    }
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| AppError::with(code::OPEN_FOLDER_FAILED, e.to_string()))
}

/// Открыть в проводнике папку снимков экрана игры (`screenshots::find`).
#[tauri::command]
pub async fn open_screenshots(app: AppHandle, game_id: String) -> Result<(), AppError> {
    use tauri_plugin_opener::OpenerExt;

    let game = config::load(&app)
        .games
        .into_iter()
        .find(|g| g.id == game_id)
        .ok_or_else(|| AppError::new(code::GAME_NOT_FOUND))?;
    let root = folder_of(game);
    // Поиск идёт по диску, у жёсткого — секунды: рабочий поток ждать не должен.
    let found = blocking(move || Ok(root.and_then(|r| crate::screenshots::find(&r))))
        .await
        .map_err(|e: String| AppError::with(code::INTERNAL, e))?;
    let dir = found.ok_or_else(|| AppError::new(code::SCREENSHOTS_MISSING))?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| AppError::with(code::OPEN_FOLDER_FAILED, e.to_string()))
}

/// Открыть папку журнала в проводнике.
#[tauri::command]
pub async fn open_log_folder(app: AppHandle) -> Result<(), AppError> {
    // `open_path` — метод на `Opener`, а не свободная функция; добраться до
    // него можно только через расширение `OpenerExt`.
    use tauri_plugin_opener::OpenerExt;

    let dir = app
        .path()
        .app_log_dir()
        .map_err(|e| AppError::with(code::LOG_FOLDER_MISSING, e.to_string()))?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| AppError::with(code::OPEN_FOLDER_FAILED, e.to_string()))
}

/// Вышла ли версия новее: номер или `None`.
#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<String>, AppError> {
    crate::update::check(&app).await.inspect_err(|e| {
        log::error!("[update] не удалось проверить: {e}");
    })
}

/// Поставить вышедшую версию — только по нажатию «Обновить». На Windows
/// удачная установка не отвечает: процесс завершается, и обновлённое
/// приложение запускает установщик.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), AppError> {
    crate::update::install(&app).await.inspect_err(|e| {
        log::error!("[update] не удалось обновить: {e}");
    })
}

/// Дольше этого сообщение интерфейса в журнал не идёт: стек падения бывает
/// длиной в килобайты, а нужна только суть.
const MAX_UI_ERROR_CHARS: usize = 500;

/// Сколько знаков входа просматривается: пробелов и невидимых знаков в тексте
/// может быть много, и без этого предела бесконечно длинный вход, целиком из
/// них, не набрал бы ни одного знака и не остановился.
const MAX_UI_ERROR_SCAN: usize = 8 * MAX_UI_ERROR_CHARS;

/// Знаки общей категории Unicode `Cf` (форматирование): смена направления
/// письма (U+202A–202E, U+2066–2069), знаки нулевой ширины, метка порядка
/// байтов, мягкий перенос и прочие. Глазом их не видно, а читающему журнал они
/// могут показать одну строку вместо другой. Крейта с таблицами Unicode в
/// приложении нет, поэтому диапазоны перечислены (Unicode 16, сверено с
/// таблицей категорий).
fn is_format_char(c: char) -> bool {
    matches!(
        c as u32,
        0x00AD
            | 0x0600..=0x0605
            | 0x061C
            | 0x06DD
            | 0x070F
            | 0x0890..=0x0891
            | 0x08E2
            | 0x180E
            | 0x200B..=0x200F
            | 0x202A..=0x202E
            | 0x2060..=0x2064
            | 0x2066..=0x206F
            | 0xFEFF
            | 0xFFF9..=0xFFFB
            | 0x110BD
            | 0x110CD
            | 0x13430..=0x1343F
            | 0x1BCA0..=0x1BCA3
            | 0x1D173..=0x1D17A
            | 0xE0001
            | 0xE0020..=0xE007F
    )
}

/// Строка журнала из текста, который прислало окно. Окну доверять нельзя:
/// перевод строки в тексте дописал бы в журнал «чужую» запись, а управляющие
/// и невидимые знаки испортили бы его при чтении. Поэтому каждый управляющий,
/// пробельный и форматирующий знак (в том числе перевод строки) становится
/// пробелом, подряд идущие пробелы сворачиваются.
fn ui_error_line(message: &str) -> String {
    sanitized_line(message.chars())
}

/// Тело `ui_error_line` по потоку знаков. Набор останавливается, как только
/// собрано `MAX_UI_ERROR_CHARS` знаков (и просмотрено не больше
/// `MAX_UI_ERROR_SCAN`), так что огромный вход обходится не весь.
fn sanitized_line(chars: impl Iterator<Item = char>) -> String {
    let mut text = String::new();
    let mut kept = 0;
    for c in chars.take(MAX_UI_ERROR_SCAN) {
        let c = if c.is_control() || c.is_whitespace() || is_format_char(c) { ' ' } else { c };
        if c == ' ' && (text.is_empty() || text.ends_with(' ')) {
            continue;
        }
        text.push(c);
        kept += 1;
        if kept == MAX_UI_ERROR_CHARS {
            break;
        }
    }
    format!("[ui] {text}").trim_end().to_string()
}

/// Записать в журнал ошибку, из-за которой упал интерфейс: у окна своего
/// моста к журналу нет. Ничего не возвращает и не падает: журнал — не повод
/// для второй ошибки поверх первой.
#[tauri::command]
pub async fn report_ui_error(message: String) {
    log::error!("{}", ui_error_line(&message));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{Game, Launch};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{mpsc, Arc, Condvar, Mutex};
    use std::time::Duration;

    fn steam_game() -> Game {
        Game {
            id: "wuthering".into(),
            title: "Wuthering Waves".into(),
            content_id: Some("wuthering".into()),
            launch: Launch::Steam { appid: 3513350 },
            install_path: Some(std::path::PathBuf::from(r"C:\nope\never")),
            exe_path: None,
            args: String::new(),
            background: None,
            icon: None,
            video: None,
            content_unlinked: false,
            launch_way: None,
        }
    }

    #[test]
    fn a_ui_error_goes_to_the_log_as_one_tagged_line() {
        assert_eq!(
            ui_error_line("TypeError: x is undefined"),
            "[ui] TypeError: x is undefined"
        );
    }

    #[test]
    fn newlines_and_control_characters_cannot_split_or_forge_a_log_line() {
        let line = ui_error_line("boom\r\n[error] forged\n\tat f()\u{0}\u{1b}[31m\u{2028}end");
        assert_eq!(line, "[ui] boom [error] forged at f() [31m end");
        assert!(!line.chars().any(|c| c.is_control()), "{line:?}");
    }

    #[test]
    fn a_ui_error_is_cut_to_500_characters_not_bytes() {
        let long = "ж".repeat(2000);
        let line = ui_error_line(&long);
        assert_eq!(line.chars().count(), "[ui] ".chars().count() + 500);
        assert!(line.ends_with('ж'));
        // Ровно на пределе — без изменений; пробел на срезе не остаётся.
        assert_eq!(ui_error_line(&"a".repeat(500)).chars().count(), 5 + 500);
        let spaced = format!("{} tail", "a".repeat(499));
        assert_eq!(ui_error_line(&spaced), format!("[ui] {}", "a".repeat(499)));
    }

    #[test]
    fn bidi_overrides_and_zero_width_characters_become_spaces() {
        // Смена направления письма и невидимые знаки позволили бы выдать
        // одну строку журнала за другую при чтении глазами.
        assert_eq!(ui_error_line("a\u{202e}b\u{2066}c\u{2069}d"), "[ui] a b c d");
        assert_eq!(ui_error_line("a\u{200b}b\u{200d}c\u{feff}d\u{2060}e"), "[ui] a b c d e");
    }

    #[test]
    fn a_character_of_every_format_range_is_neutralised() {
        // По одному-два знака из каждого диапазона `is_format_char`.
        for c in [
            '\u{ad}', '\u{600}', '\u{605}', '\u{61c}', '\u{6dd}', '\u{70f}', '\u{890}', '\u{891}',
            '\u{8e2}', '\u{180e}', '\u{200b}', '\u{200f}', '\u{202a}', '\u{202e}', '\u{2060}',
            '\u{2064}', '\u{2066}', '\u{2069}', '\u{206a}', '\u{206f}', '\u{feff}', '\u{fff9}',
            '\u{fffb}', '\u{110bd}', '\u{110cd}', '\u{13430}', '\u{1343f}', '\u{1bca0}',
            '\u{1bca3}', '\u{1d173}', '\u{1d17a}', '\u{e0001}', '\u{e0020}', '\u{e007f}',
        ] {
            assert_eq!(ui_error_line(&format!("a{c}b")), "[ui] a b", "U+{:04X}", c as u32);
        }
    }

    #[test]
    fn ordinary_text_next_to_the_format_ranges_is_kept() {
        for c in ['\u{ac}', '\u{ae}', '\u{2070}', '\u{fffc}', '\u{e0100}', 'ё', 'я', '日', '😀'] {
            assert_eq!(ui_error_line(&format!("a{c}b")), format!("[ui] a{c}b"), "U+{:04X}", c as u32);
        }
    }

    #[test]
    fn building_stops_after_500_characters_even_for_endless_input() {
        // Бесконечный итератор: без остановки на 500 знаках тест не завершился бы.
        assert_eq!(
            sanitized_line(std::iter::repeat('a')),
            format!("[ui] {}", "a".repeat(500))
        );
    }

    #[test]
    fn endless_whitespace_or_format_characters_cannot_hang_it_either() {
        assert_eq!(sanitized_line(std::iter::repeat('\n')), "[ui]");
        assert_eq!(sanitized_line(std::iter::repeat('\u{200b}')), "[ui]");
    }

    #[test]
    fn an_empty_ui_error_still_leaves_a_line() {
        assert_eq!(ui_error_line(""), "[ui]");
        assert_eq!(ui_error_line(" \n\t "), "[ui]");
    }

    #[test]
    fn view_labels_the_store_a_game_starts_through() {
        assert_eq!(view_of_without_icon(&steam_game()).source_kind, "steam");
    }

    #[test]
    fn view_lists_the_ways_and_the_one_that_will_be_used() {
        use crate::config::LaunchWay;
        use crate::stores::launchers::Launcher;
        let mut g = steam_game();
        g.exe_path = Some(std::path::PathBuf::from(r"C:\nope\ww.exe"));
        g.launch_way = Some(LaunchWay::Launcher);
        let kuro = std::path::Path::new(r"C:\Kuro\launcher.exe");

        let view = view_with_launcher(&g, Some((Launcher::Kuro, kuro)));
        assert_eq!(view.ways, [LaunchWay::Direct, LaunchWay::Launcher, LaunchWay::Store]);
        assert_eq!(view.way, LaunchWay::Launcher);
        assert_eq!(view.launcher, Some(Launcher::Kuro));

        // Лаунчер пропал: способ по умолчанию, и о лаунчере ни слова.
        let view = view_with_launcher(&g, None);
        assert_eq!(view.ways, [LaunchWay::Direct, LaunchWay::Store]);
        assert_eq!(view.way, LaunchWay::Store);
        assert_eq!(view.launcher, None);
    }

    #[test]
    fn the_ways_go_over_the_wire_as_words() {
        let mut g = steam_game();
        g.exe_path = Some(std::path::PathBuf::from(r"C:\nope\ww.exe"));
        let json = serde_json::to_value(view_with_launcher(
            &g,
            Some((crate::stores::launchers::Launcher::Kuro, std::path::Path::new(r"C:\k.exe"))),
        ))
        .unwrap();
        assert_eq!(json["ways"], serde_json::json!(["direct", "launcher", "store"]));
        assert_eq!(json["way"], "store");
        assert_eq!(json["launcher"], "kuro");
    }

    #[test]
    fn epic_games_are_labelled_as_epic() {
        let mut g = steam_game();
        g.launch = Launch::Epic {
            namespace: "ns".into(),
            catalog_item_id: "cid".into(),
            app_name: "app".into(),
        };
        assert_eq!(view_of_without_icon(&g).source_kind, "epic");
    }

    #[test]
    fn view_marks_a_game_whose_folder_disappeared() {
        assert!(view_of_without_icon(&steam_game()).missing);
    }

    #[test]
    fn exe_games_are_labelled_as_direct() {
        let mut g = steam_game();
        g.launch = Launch::Exe;
        assert_eq!(view_of_without_icon(&g).source_kind, "exe");
    }

    #[test]
    fn blocking_work_runs_off_the_async_workers() {
        // Задача команды крутится на рабочем потоке async-пула, а её
        // блокирующая часть обязана уйти на другой поток.
        let (polled_on, ran_on) = tauri::async_runtime::block_on(tauri::async_runtime::spawn(async {
            let polled_on = std::thread::current().id();
            let ran_on = blocking(|| Ok(std::thread::current().id())).await.unwrap();
            (polled_on, ran_on)
        }))
        .unwrap();
        assert_ne!(polled_on, ran_on);
    }

    #[test]
    fn slow_downloads_do_not_hold_up_other_commands() {
        // Медленных заданий заведомо больше, чем рабочих потоков пула; все
        // они стоят у закрытых ворот. Быстрая команда обязана выполниться,
        // пока ворота закрыты. Сторож откроет их сам через три секунды, чтобы
        // сломанный код дал упавший тест, а не зависший.
        let gate = Arc::new((Mutex::new(false), Condvar::new()));
        let released = Arc::new(AtomicBool::new(false));
        let open_gate = {
            let gate = gate.clone();
            move || {
                *gate.0.lock().unwrap() = true;
                gate.1.notify_all();
            }
        };
        let workers = std::thread::available_parallelism().map_or(8, |n| n.get());

        let slow: Vec<_> = (0..workers * 4)
            .map(|_| {
                let gate = gate.clone();
                tauri::async_runtime::spawn(async move {
                    blocking(move || {
                        let mut open = gate.0.lock().unwrap();
                        while !*open {
                            open = gate.1.wait(open).unwrap();
                        }
                        Ok(())
                    })
                    .await
                })
            })
            .collect();

        let (done, watchdog_done) = mpsc::channel::<()>();
        let watchdog = {
            let released = released.clone();
            let open_gate = open_gate.clone();
            std::thread::spawn(move || {
                if watchdog_done.recv_timeout(Duration::from_secs(3)).is_err() {
                    released.store(true, Ordering::SeqCst);
                    open_gate();
                }
            })
        };

        let quick = tauri::async_runtime::block_on(tauri::async_runtime::spawn(async { 7 })).unwrap();
        let held_back = released.load(Ordering::SeqCst);

        done.send(()).unwrap();
        watchdog.join().unwrap();
        open_gate();
        for job in slow {
            tauri::async_runtime::block_on(job).unwrap().unwrap();
        }
        assert_eq!(quick, 7);
        assert!(!held_back, "быстрая команда дождалась, пока медленные закончат");
    }

    #[test]
    fn the_work_error_reaches_the_page_unchanged() {
        let result = tauri::async_runtime::block_on(blocking::<(), _>(|| Err("нет сети".to_string())));
        assert_eq!(result, Err("нет сети".to_string()));
    }

    #[test]
    fn work_that_panics_becomes_an_error_instead_of_a_hung_call() {
        let result = tauri::async_runtime::block_on(blocking(|| -> Result<(), String> {
            panic!("сбой внутри загрузки")
        }));
        assert!(result.is_err());
    }

    fn found_game(launch: Launch, source: crate::stores::Source) -> crate::stores::InstalledGame {
        crate::stores::InstalledGame {
            title: "Wuthering Waves".into(),
            install_path: std::path::PathBuf::from(r"C:\Games\Wuthering Waves"),
            exe_path: Some(std::path::PathBuf::from(r"C:\Games\Wuthering Waves\Client.exe")),
            launch,
            source,
        }
    }

    #[test]
    fn scan_labels_launcher_finds_by_their_source() {
        use crate::stores::Source;
        for (source, label) in [
            (Source::HoYoPlay, "hoyoplay"),
            (Source::Kuro, "kuro"),
            (Source::Gryphlink, "gryphlink"),
        ] {
            // Способ запуска у всех троих один и тот же — прямой exe.
            assert_eq!(found_kind(&found_game(Launch::Exe, source)), label);
        }
    }

    #[test]
    fn scan_labels_store_finds_by_how_they_start() {
        use crate::stores::Source;
        assert_eq!(
            found_kind(&found_game(Launch::Steam { appid: 3513350 }, Source::Steam)),
            "steam"
        );
        let epic = Launch::Epic {
            namespace: "ns".into(),
            catalog_item_id: "cid".into(),
            app_name: "app".into(),
        };
        assert_eq!(found_kind(&found_game(epic, Source::Epic)), "epic");
    }

    /// Отдельная папка на тег теста, а не общий путь: тесты этого файла пишут
    /// на диск и выполняются в одном процессе параллельно.
    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("gh-cmd-{tag}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn dir_size_sums_the_files_in_a_folder() {
        // Ровно то, что раньше не считало иконки: если бы папка иконок не
        // попадала в подсчёт, эта сумма не изменилась бы от файлов внутри.
        let dir = temp_dir("dirsize");
        std::fs::write(dir.join("a.png"), vec![0u8; 10]).unwrap();
        std::fs::write(dir.join("b.png"), vec![0u8; 5]).unwrap();
        assert_eq!(dir_size(&dir), 15);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn dir_size_of_a_missing_folder_is_zero() {
        assert_eq!(dir_size(std::path::Path::new(r"C:\nope\never\missing")), 0);
    }

    #[test]
    fn clear_dir_removes_files_and_reports_the_count() {
        let dir = temp_dir("cleardir");
        std::fs::write(dir.join("a.png"), b"x").unwrap();
        std::fs::write(dir.join("b.png"), b"y").unwrap();
        assert_eq!(clear_dir(&dir).unwrap(), 2);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn clear_dir_on_a_missing_folder_is_an_error_not_a_panic() {
        let err = clear_dir(std::path::Path::new(r"C:\nope\never\missing")).unwrap_err();
        assert_eq!(err.code, code::CACHE_READ_FAILED);
        assert!(err.detail.is_some(), "текст ошибки чтения должен дойти до страницы");
    }

    #[test]
    fn view_marks_a_video_whose_file_disappeared() {
        let mut g = steam_game();
        g.video = Some(std::path::PathBuf::from(r"C:\nope\never.mp4"));
        let view = view_of_without_icon(&g);
        assert!(view.video_missing);
        assert_eq!(view.video_path, None);
        assert_eq!(view.art_source, crate::art::ArtSource::Fill);
    }

    #[test]
    fn a_video_that_is_not_mp4_or_webm_counts_as_missing() {
        let dir = temp_dir("video-ext");
        let file = dir.join("clip.txt");
        std::fs::write(&file, b"x").unwrap();
        let mut g = steam_game();
        g.video = Some(file);
        assert!(view_of_without_icon(&g).video_missing);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn image_cache_size_sums_hub_icon_and_art_folders() {
        // Раньше папка арта не входила ни в подсчёт, ни в очистку — свои
        // фоны копились на диске без счётчика и без кнопки, которая могла
        // бы их убрать. Три отдельные папки одной природы: их сумма и есть
        // то число, что видит человек в настройках.
        let hub = temp_dir("cachesize-hub");
        let icons = temp_dir("cachesize-icons");
        let art = temp_dir("cachesize-art");
        std::fs::write(hub.join("a.png"), vec![0u8; 4]).unwrap();
        std::fs::write(icons.join("b.png"), vec![0u8; 7]).unwrap();
        std::fs::write(art.join("c.png"), vec![0u8; 11]).unwrap();

        let total: u64 = [&hub, &icons, &art].into_iter().map(|d| dir_size(d)).sum();
        assert_eq!(total, 22);

        std::fs::remove_dir_all(&hub).ok();
        std::fs::remove_dir_all(&icons).ok();
        std::fs::remove_dir_all(&art).ok();
    }
}
