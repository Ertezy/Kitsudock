//! Версия Windows словами — для формы ошибки: «Windows 11 26H2 (build
//! 26300.10251)». Берётся из реестра. Ничего о человеке и его компьютере здесь
//! нет.

/// С этой сборки начинается Windows 11: сама система до сих пор пишет в реестре
/// «Windows 10».
const FIRST_11_BUILD: u32 = 22000;

fn describe(build: Option<&str>, revision: Option<u32>, release: Option<&str>) -> String {
    let Some(build) = build.and_then(|b| b.trim().parse::<u32>().ok()) else {
        return String::new();
    };
    let name = if build >= FIRST_11_BUILD { "Windows 11" } else { "Windows 10" };
    let release = release.map(str::trim).filter(|r| !r.is_empty()).map(|r| format!(" {r}")).unwrap_or_default();
    let revision = revision.map(|r| format!(".{r}")).unwrap_or_default();
    format!("{name}{release} (build {build}{revision})")
}

/// Версия этой Windows; пустая строка — не прочиталась.
#[cfg(windows)]
pub fn version() -> String {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;
    let Ok(key) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion") else {
        return String::new();
    };
    let text = |name: &str| key.get_value::<String, _>(name).ok();
    describe(text("CurrentBuildNumber").as_deref(), key.get_value("UBR").ok(), text("DisplayVersion").as_deref())
}

#[cfg(not(windows))]
pub fn version() -> String {
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eleven_is_told_from_ten_by_the_build() {
        assert_eq!(describe(Some("26300"), Some(10251), Some("26H2")), "Windows 11 26H2 (build 26300.10251)");
        assert_eq!(describe(Some("22000"), None, None), "Windows 11 (build 22000)");
        assert_eq!(describe(Some("19045"), Some(1), Some(" ")), "Windows 10 (build 19045.1)");
    }

    #[test]
    fn an_unreadable_build_gives_nothing_rather_than_a_guess() {
        assert_eq!(describe(None, Some(1), Some("26H2")), "");
        assert_eq!(describe(Some("x"), None, None), "");
    }

    #[cfg(windows)]
    #[test]
    fn this_computer_has_a_version() {
        assert!(version().starts_with("Windows 1"), "{}", version());
    }
}
