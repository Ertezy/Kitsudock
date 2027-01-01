//! Недавний ответ: то, что компьютер спрашивают дорого, а меняется оно редко.
//!
//! Список игр строится несколько раз подряд — при запуске, после докачки фонов,
//! после каждой правки в настройках, — и всякий раз ему нужно, что стоит в
//! магазинах, где лаунчеры и что в каталоге Epic. Это больше половины его работы.

use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Сколько ответ годится. Хватает на запуск и на череду правок, а только что
/// поставленная игра дольше этого незамеченной не останется.
const KEEP: Duration = Duration::from_secs(15);

pub struct Recent<T>(Mutex<Option<(Instant, T)>>);

impl<T: Clone> Recent<T> {
    pub const fn new() -> Self {
        Self(Mutex::new(None))
    }

    /// Недавний ответ, а нет его — новый. Замок держится и пока ответ ищется:
    /// второй спросивший подождёт его, а не станет искать то же самое рядом.
    pub fn get(&self, find: impl FnOnce() -> T) -> T {
        self.get_within(KEEP, find)
    }

    fn get_within(&self, keep: Duration, find: impl FnOnce() -> T) -> T {
        let mut slot = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((_, answer)) = slot.as_ref().filter(|(at, _)| at.elapsed() < keep) {
            return answer.clone();
        }
        let answer = find();
        *slot = Some((Instant::now(), answer.clone()));
        answer
    }

    /// Ответ, который только что нашли сами, — чтобы следующий спросивший не
    /// получил прежний.
    pub fn put(&self, answer: T) -> T {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some((Instant::now(), answer.clone()));
        answer
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_recent_answer_is_reused_and_an_old_one_is_found_again() {
        let recent = Recent::new();
        assert_eq!(recent.get(|| 1), 1);
        assert_eq!(recent.get(|| unreachable!("ответ ещё свежий")), 1);
        assert_eq!(recent.get_within(Duration::ZERO, || 2), 2);
        assert_eq!(recent.get(|| unreachable!("новый ответ тоже запомнен")), 2);
    }

    #[test]
    fn an_answer_found_elsewhere_replaces_the_recent_one() {
        let recent = Recent::new();
        recent.get(|| 1);
        assert_eq!(recent.put(5), 5);
        assert_eq!(recent.get(|| unreachable!("ответ только что положен")), 5);
    }
}
