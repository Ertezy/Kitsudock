//! Папка снимков экрана игры. У каждой игры она своя и спрятана глубоко
//! (`…\ZenlessZoneZero Game\ScreenShot`, `…\Client\Saved\ScreenShot`), но зовётся
//! у всех одинаково — по имени она и ищется, от папки установки вглубь.

use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};

/// Глубже у известных игр папки снимков не бывает.
const MAX_DEPTH: usize = 5;
/// Сколько папок просмотреть, прежде чем сдаться: у игр их бывают тысячи.
const MAX_VISITED: usize = 3000;

fn is_screenshots(name: &str) -> bool {
    name.eq_ignore_ascii_case("screenshot") || name.eq_ignore_ascii_case("screenshots")
}

/// Ближайшая к `root` папка снимков, в которой что-то есть; все пустые — первая
/// из них. Ссылки на другие папки не обходятся: они могли бы увести по кругу.
pub fn find(root: &Path) -> Option<PathBuf> {
    let mut queue = VecDeque::from([(root.to_path_buf(), 0)]);
    let mut empty = None;
    let mut visited = 0;
    while let Some((dir, depth)) = queue.pop_front() {
        visited += 1;
        if visited > MAX_VISITED {
            break;
        }
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            if !entry.file_type().is_ok_and(|t| t.is_dir()) {
                continue;
            }
            let path = entry.path();
            if entry.file_name().to_str().is_some_and(is_screenshots) {
                if fs::read_dir(&path).is_ok_and(|mut inside| inside.next().is_some()) {
                    return Some(path);
                }
                empty.get_or_insert(path);
            } else if depth + 1 < MAX_DEPTH {
                queue.push_back((path, depth + 1));
            }
        }
    }
    empty
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kd-shots-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_folder_is_found_deep_inside_and_a_used_one_wins() {
        let root = root("deep");
        let empty = root.join("ScreenShot");
        let used = root.join("Wuthering Waves Game").join("Client").join("Saved").join("screenshots");
        fs::create_dir_all(&empty).unwrap();
        fs::create_dir_all(&used).unwrap();
        assert_eq!(find(&root), Some(empty));
        fs::write(used.join("1.png"), b"x").unwrap();
        assert_eq!(find(&root), Some(used));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_similar_name_a_file_and_a_too_deep_folder_do_not_count() {
        let root = root("none");
        fs::create_dir_all(root.join("ScreenShotTool")).unwrap();
        fs::write(root.join("screenshots"), b"file").unwrap();
        fs::create_dir_all(root.join("1").join("2").join("3").join("4").join("5").join("ScreenShot")).unwrap();
        assert_eq!(find(&root), None);
        assert_eq!(find(&root.join("missing")), None);
        let _ = fs::remove_dir_all(&root);
    }
}
