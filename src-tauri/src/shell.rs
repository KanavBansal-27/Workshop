//! Windows bits: the Start menu entry (so Windows search and app launchers can find Workshop) and
//! letting go of memory and GPU while the window is minimised.

#[cfg(windows)]
mod win {
    use std::path::{Path, PathBuf};
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL};
    use windows::core::{Interface, HSTRING, PCWSTR};
    use windows::Win32::Storage::FileSystem::WIN32_FIND_DATAW;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM_READ};
    use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};

    fn target(lnk: &Path) -> Option<PathBuf> {
        unsafe {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
            link.cast::<IPersistFile>().ok()?.Load(PCWSTR(HSTRING::from(lnk).as_ptr()), STGM_READ).ok()?;
            let mut buf = [0u16; 1024];
            link.GetPath(&mut buf, &mut WIN32_FIND_DATAW::default(), 0).ok()?;
            let n = buf.iter().position(|c| *c == 0)?;
            Some(PathBuf::from(String::from_utf16_lossy(&buf[..n]))).filter(|p| !p.as_os_str().is_empty())
        }
    }

    fn write(lnk: &Path, exe: &Path) -> windows::core::Result<()> {
        unsafe {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            link.SetPath(&HSTRING::from(exe))?;
            if let Some(dir) = exe.parent() { link.SetWorkingDirectory(&HSTRING::from(dir))?; }
            link.SetDescription(&HSTRING::from("See how anything works"))?;
            link.SetIconLocation(&HSTRING::from(exe), 0)?;
            link.cast::<IPersistFile>()?.Save(&HSTRING::from(lnk), true)
        }
    }

    /// Makes sure Start has a Workshop entry that opens a copy that exists. A working one (say from the installer) is left alone.
    pub fn start_menu() {
        let (Ok(exe), Some(roaming)) = (std::env::current_exe(), dirs::config_dir()) else { return };
        if cfg!(debug_assertions) || exe.components().any(|c| c.as_os_str() == "target") { return }
        let programs = roaming.join(r"Microsoft\Windows\Start Menu\Programs");
        std::thread::spawn(move || unsafe {
            if CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_err() { return }
            let spots = [programs.join("Workshop.lnk"), programs.join("Workshop").join("Workshop.lnk")];
            if !spots.iter().any(|l| l.is_file() && target(l).is_some_and(|t| t.is_file())) {
                if let Err(e) = write(&spots[0], &exe) { eprintln!("workshop: no Start menu entry: {e}"); }
            }
            CoUninitialize();
        });
    }

    /// Minimised: the page stops drawing and WebView2 gives memory back. Restored: everything as before.
    pub fn rest(window: &tauri::Window, resting: bool) {
        use tauri::Manager;
        let Some(w) = window.app_handle().get_webview_window(window.label()) else { return };
        let _ = w.with_webview(move |v| unsafe {
            let c = v.controller();
            let _ = c.SetIsVisible(!resting);
            if let Ok(core) = c.CoreWebView2().and_then(|w| w.cast::<ICoreWebView2_19>()) {
                let _ = core.SetMemoryUsageTargetLevel(if resting { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL });
            }
        });
    }
}

#[cfg(windows)]
pub use win::{rest, start_menu};
#[cfg(not(windows))]
pub fn start_menu() {}
#[cfg(not(windows))]
pub fn rest(_: &tauri::Window, _: bool) {}
