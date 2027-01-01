//! Жизнь главного окна: спрятанное надолго — закрывается совсем и создаётся
//! заново, когда его попросят.
//!
//! Окно — это встроенный браузер, и спрятанным он держит сотни мегабайт, пока
//! человек играет. Создаётся же оно за доли секунды. Без окна остаётся работа,
//! которую делала страница:
//!
//! - подсказка значка: страница заранее отдаёт её на сутки вперёд
//!   (`TrayPlan`), и текст меняется по часам отсюда;
//! - свежие данные: раз в три часа окно ненадолго создаётся спрятанным, само
//!   всё проверяет и закрывается снова.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager, WebviewWindowBuilder};

use crate::{commands, config, tray};

/// Через сколько спрятанное окно закрывается. В отладочной сборке — быстро,
/// чтобы это было видно без долгого ожидания.
const RELEASE_AFTER: Duration = Duration::from_secs(if cfg!(debug_assertions) { 20 } else { 300 });
/// Как часто без окна проверяются данные, секунд — тот же срок, что у открытой
/// страницы.
const REFRESH_EVERY: i64 = if cfg!(debug_assertions) { 60 } else { 3 * 60 * 60 };
/// Сколько живёт окно, созданное ради проверки: она занимает секунды.
const REFRESH_STAY: Duration = Duration::from_secs(if cfg!(debug_assertions) { 15 } else { 60 });
const TICK: Duration = Duration::from_secs(if cfg!(debug_assertions) { 5 } else { 30 });

/// Сводка наперёд: с какого времени (unix-секунды) какой текст и нужна ли точка
/// на значке.
pub type Planned = (i64, String, bool);

/// Состояние главного окна.
#[derive(Default)]
pub struct Life {
    /// Растёт при каждом показе и скрытии: отложенное закрытие срабатывает,
    /// только если с тех пор ничего не изменилось.
    epoch: AtomicU64,
    /// Окно закрыто нами, приложение живёт в трее.
    released: AtomicBool,
    /// Окно создаётся прямо сейчас: второй щелчок не должен создать второе.
    creating: AtomicBool,
    /// Его попросили показать — в том числе пока оно создавалось ради проверки.
    wanted: AtomicBool,
    /// Каким окно было, когда его закрыли: развёрнутое возвращается развёрнутым.
    /// Размер и место помнит плагин, а это — нет (см. `window_state_flags`).
    maximized: AtomicBool,
    /// Окно создано заново и человеку ещё не показано.
    fresh: AtomicBool,
    /// Игра, выбранная в доке. Живёт, пока живо приложение: новый запуск, как и
    /// раньше, открывается на последней запущенной.
    selected: Mutex<Option<String>>,
    /// Подсказка и точка значка наперёд.
    plan: Mutex<Vec<Planned>>,
}

/// Текст и точка, которые должны стоять в `now`: последние из наступивших.
fn planned(plan: &[Planned], now: i64) -> (&str, bool) {
    plan.iter().rev().find(|(from, ..)| *from <= now).map_or(("", false), |(_, text, mark)| (text.as_str(), *mark))
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

/// Запоминает подсказку наперёд и сразу ставит нынешнюю.
pub fn set_plan(app: &AppHandle, plan: Vec<Planned>) -> tauri::Result<()> {
    *app.state::<Life>().plan.lock().unwrap() = plan;
    apply_plan(app)
}

/// Ставит подсказку и точку, которые положены сейчас.
pub fn apply_plan(app: &AppHandle) -> tauri::Result<()> {
    let (text, mark) = {
        let life = app.state::<Life>();
        let plan = life.plan.lock().unwrap();
        let (text, mark) = planned(&plan, now());
        (text.to_string(), mark)
    };
    // Конфиг читается, только когда точка вообще нужна.
    tray::set_status(app, &text, mark && config::load(app).behaviour.tray_mark)
}

/// Во сколько раз на самом деле увеличить страницу. Она рассчитана на окно не
/// меньше `min`: увеличенной, ей нужно окно во столько же раз больше, и на
/// маленький экран оно не поместится — тогда увеличение меньше выбранного.
fn fitting(wanted: f64, screen: (f64, f64), min: (f64, f64)) -> f64 {
    wanted.min((screen.0 / min.0).min(screen.1 / min.1)).max(wanted.min(1.0))
}

/// Ставит выбранный размер интерфейса и под него — наименьший размер окна.
pub fn apply_scale(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return };
    let conf = app.config().app.windows.first().expect("окно описано в tauri.conf.json");
    let min = (conf.min_width.unwrap_or(conf.width), conf.min_height.unwrap_or(conf.height));
    let wanted = f64::from(config::load(app).scale) / 100.0;
    let zoom = match window.current_monitor() {
        Ok(Some(monitor)) => {
            let screen = monitor.work_area().size.to_logical::<f64>(monitor.scale_factor());
            fitting(wanted, (screen.width, screen.height), min)
        }
        _ => wanted,
    };
    let least = tauri::LogicalSize::new(min.0 * zoom, min.1 * zoom);
    let sized = window.set_zoom(zoom).and_then(|()| window.set_min_size(Some(least))).and_then(|()| {
        // Открытое окно само до нового наименьшего размера не растёт.
        let now = window.inner_size()?.to_logical::<f64>(window.scale_factor()?);
        if window.is_maximized()? || (now.width >= least.width && now.height >= least.height) {
            return Ok(());
        }
        window.set_size(tauri::LogicalSize::new(now.width.max(least.width), now.height.max(least.height)))
    });
    if let Err(e) = sized {
        log::warn!("[window] размер интерфейса не поставлен: {e}");
    }
}

/// Показали или спрятали: прежнее отложенное закрытие больше не действует.
fn bump(app: &AppHandle) -> u64 {
    app.state::<Life>().epoch.fetch_add(1, Ordering::SeqCst) + 1
}

/// Окно показано — закрывать нечего. Созданное заново возвращается таким, каким
/// его прятали; разворачивать раньше показа нельзя: это само по себе показ.
pub fn shown(app: &AppHandle, window: &tauri::WebviewWindow) {
    bump(app);
    let life = app.state::<Life>();
    if life.fresh.swap(false, Ordering::SeqCst) && life.maximized.load(Ordering::SeqCst) {
        let _ = window.maximize();
    }
}

/// Окно спрятано: если его не вернут за `RELEASE_AFTER`, оно закроется. Первый
/// запуск не трогаем: выбранное на его экране ещё нигде не записано.
pub fn hidden(app: &AppHandle) {
    release_after(app, RELEASE_AFTER, true);
}

/// `seen` — человек это окно видел, и его вид надо запомнить; окно ради проверки
/// не показывалось, и запоминать у него нечего.
fn release_after(app: &AppHandle, delay: Duration, seen: bool) {
    let epoch = bump(app);
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(delay);
        if app.tray_by_id("main").is_none() || !config::load(&app).seeded {
            return;
        }
        // В главном потоке: там же показывают окно по щелчку на значок, и между
        // проверкой и закрытием показ уже не вклинится.
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || release(&handle, epoch, seen));
    });
}

fn release(app: &AppHandle, epoch: u64, seen: bool) {
    let life = app.state::<Life>();
    if life.epoch.load(Ordering::SeqCst) != epoch {
        return;
    }
    let Some(window) = app.get_webview_window("main") else { return };
    if window.is_visible().unwrap_or(true) {
        return;
    }
    if seen {
        life.maximized.store(window.is_maximized().unwrap_or(false), Ordering::SeqCst);
    }
    life.released.store(true, Ordering::SeqCst);
    if let Err(e) = window.destroy() {
        life.released.store(false, Ordering::SeqCst);
        log::warn!("[window] спрятанное окно не закрылось: {e}");
    }
}

/// Страница сообщает, какая игра выбрана.
pub fn remember_selected(app: &AppHandle, game_id: Option<String>) {
    *app.state::<Life>().selected.lock().unwrap() = game_id;
}

/// Игра, на которой окно закрыли; `None` — приложение только что запущено.
pub fn selected(app: &AppHandle) -> Option<String> {
    app.state::<Life>().selected.lock().unwrap().clone()
}

/// Последнее окно закрылось. Закрыли его мы — приложение остаётся в трее.
pub fn keeps_running(app: &AppHandle) -> bool {
    app.state::<Life>().released.load(Ordering::SeqCst)
}

/// Закрытое окно попросили показать.
pub fn bring_back(app: &AppHandle) {
    app.state::<Life>().wanted.store(true, Ordering::SeqCst);
    recreate(app);
}

/// Создаёт закрытое окно заново: попросили показать — показывает, нет — оставляет
/// спрятанным на `REFRESH_STAY`. Из обработчика событий окно создавать нельзя —
/// WebView2 повиснет, — поэтому всегда в своём потоке.
fn recreate(app: &AppHandle) {
    if app.state::<Life>().creating.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let conf = app.config().app.windows.first().cloned().expect("окно описано в tauri.conf.json");
        // Фокуса при создании нет (`focus` в tauri.conf.json): человек может быть в
        // игре, а окно нужно лишь для проверки. Показанное по просьбе получит его в
        // `tray::restore`.
        let built = WebviewWindowBuilder::from_config(&app, &conf).and_then(|b| b.build());
        let life = app.state::<Life>();
        life.creating.store(false, Ordering::SeqCst);
        match built {
            Ok(_) => {
                life.released.store(false, Ordering::SeqCst);
                life.fresh.store(true, Ordering::SeqCst);
                commands::paint_title_bar(&app, config::load(&app).theme.window_mode());
                apply_scale(&app);
                if life.wanted.swap(false, Ordering::SeqCst) {
                    tray::restore(&app);
                } else {
                    release_after(&app, REFRESH_STAY, false);
                }
            }
            Err(e) => log::error!("[window] не удалось создать окно заново: {e}"),
        }
    });
}

/// Часы для закрытого окна: подсказка значка по плану и проверка данных.
pub fn start_clock(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut shown: Option<(String, bool)> = None;
        let mut since = now();
        loop {
            std::thread::sleep(TICK);
            let life = app.state::<Life>();
            if !life.released.load(Ordering::SeqCst) {
                shown = None;
                since = now();
                continue;
            }
            let due = {
                let plan = life.plan.lock().unwrap();
                let (text, mark) = planned(&plan, now());
                Some((text.to_string(), mark))
            };
            if due != shown {
                let _ = apply_plan(&app);
                shown = due;
            }
            // По часам, а не по числу проверок: пока компьютер спал, их не было, а
            // данные старели.
            if now() - since >= REFRESH_EVERY {
                since = now();
                recreate(&app);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_interface_grows_only_as_far_as_the_screen_allows() {
        let min = (940.0, 600.0);
        assert_eq!(fitting(1.25, (1920.0, 1040.0), min), 1.25);
        // Ноутбук 1366×768: по высоте помещается, по ширине тоже, с запасом.
        assert_eq!(fitting(1.25, (1366.0, 728.0), min), 728.0 / 600.0);
        // Экран меньше окна: увеличивать нечего, но и мельче обычного не делаем.
        assert_eq!(fitting(1.25, (800.0, 560.0), min), 1.0);
        assert_eq!(fitting(0.9, (1920.0, 1040.0), min), 0.9);
        assert_eq!(fitting(0.9, (800.0, 560.0), min), 0.9);
    }

    #[test]
    fn the_planned_text_is_the_latest_that_has_begun() {
        let plan = vec![(100, "утро".to_string(), false), (200, "день".to_string(), true), (300, String::new(), false)];
        assert_eq!(planned(&plan, 50), ("", false));
        assert_eq!(planned(&plan, 100), ("утро", false));
        assert_eq!(planned(&plan, 299), ("день", true));
        assert_eq!(planned(&plan, 9999), ("", false));
        assert_eq!(planned(&[], 100), ("", false));
    }
}
