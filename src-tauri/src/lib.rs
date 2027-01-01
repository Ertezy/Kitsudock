mod art;
mod autostart;
mod catalog;
mod commands;
mod config;
mod error;
mod hub;
mod i18n;
mod ico;
mod icons;
mod images;
mod instance;
mod launch;
mod launcher_art;
mod library;
mod localcopy;
mod migrate;
mod pe;
mod recent;
mod screenshots;
mod stores;
mod storeart;
mod transfer;
mod tray;
mod update;
mod window;
mod winver;
mod vdf;

use std::sync::{Arc, Mutex};

use tauri::Manager;
use tauri_plugin_window_state::StateFlags;

/// Слот на время между стартом ответчика и появлением `AppHandle`: значок
/// трея и окно ещё не созданы, когда мог прийти первый запрос показать окно.
/// Пока `handle` нет, запрос откладывается в `pending` и выполняется, как
/// только `setup()` отдаст сюда `AppHandle`.
/// Что плагин окна хранит между запусками: размер и положение. Видимость и
/// «развёрнуто» решает код приложения (см. построитель в `run`).
fn window_state_flags() -> StateFlags {
    StateFlags::SIZE | StateFlags::POSITION
}

#[derive(Default)]
struct ShowSlot {
    handle: Option<tauri::AppHandle>,
    pending: bool,
}

/// Дополняет уже существующие записи данными из манифестов магазинов (важно
/// для тех, что перенеслись из v1 без данных о запуске: см.
/// `catalog::enrich_from_stores`). Список игр больше не заполняется здесь
/// автоматически — на первом запуске это делает экран с галочками, и
/// человек сам решает, что добавить.
fn sync_games_with_stores(app: &tauri::AppHandle) {
    let installed = stores::installed();
    // Остальное, о чём спросит первый список игр, ищется, пока открывается окно.
    std::thread::spawn(|| {
        stores::launchers::LauncherPaths::find_recently();
        storeart::epic_pictures_recently();
    });
    // Локальная копия, без сети: setup() выполняется до появления окна,
    // и сетевой запрос отсюда заставил бы окно ждать сеть.
    let hub_games = hub::load_local(app).games;

    // Ничего не дополнилось — `update` и не пишет файл.
    let synced = config::update(app, |cfg| {
        catalog::enrich_from_stores(&mut cfg.games, &installed, &hub_games);
        Ok::<_, String>(())
    });
    if let Err(e) = synced {
        log::error!("[setup] не удалось сохранить конфиг: {e}");
    }
}

/// Создаёт папки кеша картинок и разрешает окну читать именно их.
///
/// Те же папки названы в `assetProtocol.scope` (`tauri.conf.json`), но это
/// разрешение Tauri готовит раньше, чем папки появляются. На только что
/// установленном приложении их ещё нет, и до перезапуска окну отказывали во
/// всех картинках: первый запуск был без иконок, фона и баннеров. То же ждало
/// бы и каждую новую папку после обновления.
fn allow_cache_folders(app: &tauri::AppHandle) {
    let folders = [images::cache_dir(app), icons::cache_dir(app), art::cache_dir(app), launcher_art::cache_dir(app)];
    for folder in folders {
        let allowed = folder.and_then(|dir| {
            app.asset_protocol_scope()
                .allow_directory(&dir, false)
                .map_err(|e| format!("{}: {e}", dir.display()))
        });
        if let Err(e) = allowed {
            log::error!("[setup] окну не разрешить папку картинок: {e}");
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let identity = instance::current_identity();
    // Второй запуск передаёт просьбу показать окно первому и закрывается.
    let listener = match instance::claim(instance::PORT, &identity) {
        instance::Start::Handed => return,
        instance::Start::First(listener) => Some(listener),
        instance::Start::Alone => None,
    };
    let autostarted = autostart::launched_by(std::env::args());

    // Отвечать на просьбы показать окно начинаем сразу здесь, а не в конце
    // setup(): второй экземпляр ждёт ответа всего 500 мс (`instance::WAIT`),
    // а до трея и окна путь длиннее — WebView2, сканирование магазинов, чистка
    // кеша картинок. `AppHandle` появится только в setup(), поэтому до тех пор
    // запрос просто откладывается в `ShowSlot::pending`.
    let show_slot: Arc<Mutex<ShowSlot>> = Arc::default();
    if let Some(listener) = listener {
        let slot = show_slot.clone();
        instance::serve(listener, identity, move || {
            let mut slot = slot.lock().unwrap();
            match &slot.handle {
                Some(handle) => tray::restore(handle),
                None => slot.pending = true,
            }
        });
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // Видимость окна решает код приложения (старт в трей при автозапуске),
        // плагин хранит только размер и положение: сам восстановленный
        // «развёрнуто» на скрытом автозапуском окне на миг показал бы и
        // активировал его при входе в систему.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(window_state_flags())
                .build(),
        )
        .plugin(tauri_plugin_clipboard_manager::init())
        // Обновление только по кнопке (`update::install`): плагин сам ничего
        // не проверяет и не качает.
        .plugin(tauri_plugin_updater::Builder::new().build())
        // После обновления установщик запускает приложение с аргументами этого
        // процесса, а их плагин обновлений берёт из `Env`. Свой `Env` без
        // флага автозапуска (`update::restart_args`): Tauri заданный здесь не
        // заменяет своим. Флаг читается из `std::env::args` выше и в `setup`
        // не нужен.
        .manage({
            let mut env = tauri::Env::default();
            env.args_os = update::restart_args(env.args_os);
            env
        })
        .plugin(
            tauri_plugin_log::Builder::new()
                // В файл и в терминал сразу: файл нужен людям, терминал — нам
                // при разработке.
                .target(tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::LogDir { file_name: None },
                ))
                .target(tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::Stdout,
                ))
                // Журнал попадает к посторонним при разборе жалобы, поэтому
                // в нём только техническое: пути, коды ошибок, счётчики.
                .level(log::LevelFilter::Info)
                .max_file_size(512 * 1024)
                .build(),
        )
        .manage(art::StoreArtDownloads::default())
        .manage(launcher_art::LauncherArtDownloads::default())
        .manage(commands::JustUpdated::default())
        .manage(window::Life::default())
        .manage(tray::PendingFailure::default())
        .setup(move |app| {
            // Перенос со старой установки: до первого чтения конфига. Раньше
            // его никто не читает, а после первого же сохранения в новой
            // папке появится свой `config.json`, и переносить станет нечего.
            migrate::from_gacha_hub(&app.handle().clone());
            allow_cache_folders(&app.handle().clone());
            let version = app.package_info().version.to_string();
            match config::update(app.handle(), |cfg| Ok::<_, String>(config::note_version(cfg, &version))) {
                Ok(updated) => app.state::<commands::JustUpdated>().0.store(updated, std::sync::atomic::Ordering::Relaxed),
                Err(e) => log::error!("[setup] не удалось запомнить версию: {e}"),
            }
            sync_games_with_stores(&app.handle().clone());
            // Уборка кеша картинок при запуске: дёшево, и без неё папка
            // за год превращается в свалку.
            if let Ok(dir) = images::cache_dir(&app.handle().clone()) {
                let removed = images::evict(&dir, images::MAX_AGE);
                if removed > 0 {
                    log::info!("[images] убрано из кеша: {removed}");
                }
            }
            let handle = app.handle().clone();
            // Провал трея не должен мешать запуску: без значка крестик просто
            // закроет приложение вместо того, чтобы прятать его (см. tray.rs
            // и обработчик CloseRequested ниже).
            let tray_ok = match tray::setup(&handle) {
                Ok(()) => true,
                Err(e) => {
                    log::error!("[tray] не удалось создать значок в трее: {e}");
                    false
                }
            };
            // Отдаём AppHandle в слот и забираем просьбу показать окно, если
            // она успела прийти, пока ответчик ещё не мог её выполнить.
            let pending = {
                let mut slot = show_slot.lock().unwrap();
                slot.handle = Some(handle.clone());
                std::mem::take(&mut slot.pending)
            };
            // Заголовок — в тон теме, пока окно ещё скрыто: иначе у светлой темы
            // он на миг показался бы тёмным.
            commands::paint_title_bar(&handle, config::load(&handle).theme.window_mode());
            window::apply_scale(&handle);
            // Окно создаётся скрытым (tauri.conf.json). Показать его, если это
            // не автозапуск, если трея нет, или если во время старта уже
            // пришла просьба показать окно — иначе приложение было бы нечем
            // вернуть.
            if !autostarted || !tray_ok || pending {
                tray::restore(&handle);
            } else {
                window::hidden(&handle);
            }
            window::start_clock(&handle);
            if let Ok(exe) = std::env::current_exe() {
                autostart::refresh_path(&exe);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Крестик прячет окно, а не закрывает приложение, если так
                // настроено и окно есть чем вернуть (см. `tray::hide_main_window`).
                let cfg = crate::config::load(window.app_handle());
                if cfg.behaviour.close_to_tray && tray::hide_main_window(window.app_handle()) {
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_games,
            commands::get_config,
            commands::get_config_dir,
            commands::launch_game,
            commands::get_hub,
            commands::get_local_hub,
            commands::get_last_played,
            commands::cache_image,
            commands::scan_installed,
            commands::add_game,
            commands::add_game_from_scan,
            commands::mark_seeded,
            commands::needs_first_run,
            commands::update_game,
            commands::set_launch_way,
            commands::remove_game,
            commands::reorder_games,
            commands::relocate_game,
            commands::get_behaviour,
            commands::set_behaviour,
            commands::get_store_art,
            commands::set_store_art,
            commands::get_scale,
            commands::set_scale,
            commands::get_animation,
            commands::set_animation,
            commands::get_language,
            commands::set_language,
            commands::get_video_language,
            commands::set_video_language,
            commands::get_theme,
            commands::set_theme,
            commands::set_window_theme,
            commands::get_collapsed,
            commands::set_collapsed,
            commands::get_just_updated,
            commands::seen_update,
            commands::set_tray_status,
            commands::take_tray_failure,
            commands::get_selected,
            commands::remember_selected,
            commands::get_hidden_parts,
            commands::set_part_hidden,
            commands::get_notes,
            commands::set_note,
            commands::get_wishes,
            commands::set_wish,
            commands::get_codes_seen,
            commands::note_codes,
            commands::get_savings,
            commands::set_saving,
            commands::get_dailies,
            commands::set_daily,
            commands::set_dailies_shown,
            commands::set_weekly,
            commands::set_weekly_shown,
            commands::set_energy,
            commands::set_energy_shown,
            commands::set_daily_server,
            commands::export_settings,
            commands::save_calendar,
            commands::import_settings,
            commands::get_dock_codes,
            commands::set_dock_codes,
            commands::get_redeemed,
            commands::set_redeemed,
            commands::get_autostart,
            commands::set_autostart,
            commands::check_video,
            commands::set_hub_url,
            commands::image_cache_size,
            commands::clear_image_cache,
            commands::get_about,
            commands::open_log_folder,
            commands::open_game_folder,
            commands::open_screenshots,
            commands::report_ui_error,
            commands::check_update,
            commands::install_update
        ])
        .build(tauri::generate_context!())
        .expect("ошибка при запуске приложения")
        .run(|app, event| {
            // `code: None` — закрылось последнее окно, а не просьба выйти.
            if let tauri::RunEvent::ExitRequested { code: None, api, .. } = event {
                if window::keeps_running(app) {
                    api.prevent_exit();
                }
            }
        });
}
