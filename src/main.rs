//! Octropy Design: a canvas of HTML frames, drawn by the system's own webview. This file is the window.
#![cfg_attr(windows, windows_subsystem = "windows")]
mod agents;
mod app;
mod canvas;
mod doc;
mod fonts;
#[cfg(any(windows, test))]
mod gate;
mod log;
mod net;
mod pdf;
mod studio;
mod together;

use app::{App, Do, HOME, NAME, serve_with, trying};
use canvas::Canvas;
use std::{
    path::{Path, PathBuf},
    sync::Arc,
    time::Instant,
};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    window::WindowBuilder,
};
use wry::{BackgroundThrottlingPolicy, WebViewBuilder};

fn main() {
    let start = Instant::now();
    let args: Vec<String> = std::env::args().skip(1).collect();
    // `design --from <folder> <file>` makes a canvas of a folder with HTML files.
    let (from, file) = match args.as_slice() {
        [how, folder, file] if how == "--from" => (Some(folder), Some(PathBuf::from(file))),
        [file] => (None, Some(PathBuf::from(file))),
        _ => (None, None),
    };
    if args.first().is_some_and(|a| a == "mcp") {
        if let Err(e) = agents::pass_on() {
            eprintln!("{e}");
            std::process::exit(1);
        }
        return;
    }
    if let (Some(folder), Some(file)) = (from, &file) {
        return Canvas::open(file).and_then(|mut c| c.take_in(Path::new(folder))).unwrap_or_else(|e| panic!("{}: {e}", file.display()));
    }

    // A link comes in as octropy-design:…, a canvas as a file.
    #[allow(unused_mut)]
    let mut link = file.as_ref().and_then(|f| f.to_str()).filter(|f| f.starts_with("octropy-design:")).map(String::from);
    let file = file.filter(|_| link.is_none()).map(|f| std::path::absolute(&f).unwrap_or(f));
    if trying().is_none() && agents::shown_elsewhere(link.as_deref().or(file.as_ref().and_then(|f| f.to_str())).unwrap_or_default()) {
        return;
    }

    #[allow(unused_mut)]
    let mut events = EventLoopBuilder::<Do>::with_user_event().build();
    #[cfg(target_os = "macos")]
    if trying().is_some() {
        use tao::platform::macos::{ActivationPolicy, EventLoopExtMacOS};
        events.set_activation_policy(ActivationPolicy::Accessory);
    }
    let proxy = std::sync::Mutex::new(events.create_proxy());
    let app = Arc::new(App::new(file, start, Box::new(move |what| drop(proxy.lock().unwrap().send_event(what)))));
    // What the webview keeps for itself stands with our own things, not beside the program; and its only way out is our gate.
    #[cfg(windows)]
    unsafe {
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", app.keep.join("webview"));
        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", gate::words());
    }
    #[cfg(windows)]
    gate::stand({
        let app = app.clone();
        move || app.any_online()
    });
    example(&app.home);
    app.connect(false);
    if let Err(e) = agents::listen(&app) { eprintln!("agents cannot connect: {e}") }
    #[cfg(target_os = "macos")]
    let mut _bar = None;
    #[cfg(target_os = "macos")]
    muda::MenuEvent::set_event_handler(Some(Arc::new({
        let app = app.clone();
        move |e: muda::MenuEvent| (app.tell)(Do::Say(serde_json::json!({ "command": e.id.0 })))
    })));
    let window = WindowBuilder::new().with_title(NAME).with_inner_size(LogicalSize::new(1440.0, 900.0))
        .with_min_inner_size(LogicalSize::new(640.0, 400.0))
        .with_focused(trying().is_none()).with_always_on_bottom(trying().is_some()).build(&events).expect("a window");
    // The Mac and Linux take it from what is installed.
    #[cfg(windows)]
    if let Some(icon) = std::env::current_exe().ok().and_then(|p| <tao::window::Icon as tao::platform::windows::IconExtWindows>::from_path(p.with_file_name("icon.ico"), None).ok()) {
        window.set_window_icon(Some(icon));
    }
    let ours = app.clone();
    let builder = WebViewBuilder::new()
        .with_asynchronous_custom_protocol("design".into(), move |_, request, respond| serve_with(&ours, request, respond))
        .with_navigation_handler(|url| url.starts_with(HOME) || url.starts_with("about:"))
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
        .with_accept_first_mouse(true)
        .with_focused(trying().is_none())
        .with_background_throttling(if trying().is_some() { BackgroundThrottlingPolicy::Disabled } else { BackgroundThrottlingPolicy::Suspend })
        .with_incognito(trying().is_some())
        .with_url(HOME);
    #[cfg(not(target_os = "linux"))]
    let view = builder.build(&window).expect("a webview");
    #[cfg(target_os = "linux")]
    let view = {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        builder.build_gtk(window.default_vbox().unwrap()).expect("a webview")
    };
    // WebKit gives every part of a frame that can scroll a layer of its own, for smooth scrolling. Here frames do not scroll, and
    // those layers cost tens of megabytes.
    #[cfg(target_os = "macos")]
    unsafe {
        use objc2::{class, msg_send, runtime::AnyObject};
        use wry::WebViewExtMacOS;
        let config: *mut AnyObject = msg_send![&*view.webview(), configuration];
        let settings: *mut AnyObject = msg_send![config, preferences];
        let all: *mut AnyObject = msg_send![class!(WKPreferences), _internalDebugFeatures];
        let count: usize = if all.is_null() { 0 } else { msg_send![all, count] };
        for i in 0..count {
            let one: *mut AnyObject = msg_send![all, objectAtIndex: i];
            let key: *mut AnyObject = msg_send![one, key];
            let key: *const std::ffi::c_char = msg_send![key, UTF8String];
            if [c"AsyncOverflowScrollingEnabled", c"AsyncFrameScrollingEnabled"].contains(&std::ffi::CStr::from_ptr(key)) {
                let _: () = msg_send![settings, _setEnabled: false, forInternalDebugFeature: one];
            }
        }
    }
    // macOS gives a covered window no pictures to draw. Good, except for a test, which always runs in one.
    #[cfg(target_os = "macos")]
    if trying().is_some() {
        use wry::WebViewExtMacOS;
        let _: () = unsafe { objc2::msg_send![&*view.webview(), _setWindowOcclusionDetectionEnabled: false] };
        let _ = view.set_visible(false).and_then(|_| view.set_visible(true)); // It looks again whether it can be seen.
    }
    let mut studio = studio::Studio::default();
    #[cfg(target_os = "macos")]
    let mut ready = false;
    let mut player: Option<(tao::window::Window, wry::WebView)> = None;
    events.run(move |event, here, flow| {
        *flow = studio.look(&app, here).map_or(ControlFlow::Wait, ControlFlow::WaitUntil);
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, window_id, .. } if player.as_ref().is_some_and(|p| p.0.id() == window_id) => player = None,
            Event::UserEvent(Do::Quit) => *flow = ControlFlow::Exit,
            // The page may still hold a word that is being typed. If it does not answer it goes anyway.
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                (app.tell)(Do::Say(serde_json::json!({ "leave": true })));
                let app = app.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1500));
                    (app.tell)(Do::Quit);
                });
            }
            Event::UserEvent(Do::Play(url)) => match &player {
                Some((w, v)) => { let _ = v.load_url(&url); w.set_focus() }
                None => player = play(&app, here, &url),
            },
            Event::UserEvent(Do::Player(what)) => match &player {
                Some((w, _)) if what == "full" => w.set_fullscreen(if w.fullscreen().is_some() { None } else { Some(tao::window::Fullscreen::Borderless(None)) }),
                _ => player = None,
            },
            Event::UserEvent(Do::Title(name)) => window.set_title(&name),
            Event::UserEvent(Do::Say(what)) => drop(view.evaluate_script(&format!("heard({what})"))),
            Event::UserEvent(Do::Shoot(job)) => {
                studio.add(*job, &app, here);
                *flow = ControlFlow::Poll; // To look once more when it has to be ready.
            }
            Event::UserEvent(Do::Loaded(n)) => studio.loaded(n),
            Event::UserEvent(Do::Drawn(n)) => studio.drawn(n, &app),
            Event::UserEvent(Do::Shot(n, result)) => studio.finish(n, result, &app, here),
            #[cfg(target_os = "macos")]
            Event::UserEvent(Do::Menus(all)) => _bar = menus(&all).ok(),
            // A file or link was opened in the system.
            #[cfg(target_os = "macos")]
            Event::Opened { urls } => for url in urls {
                let what = url.to_file_path().map_or_else(|_| url.to_string(), |p| p.to_string_lossy().into());
                // Before the page is there it has to wait.
                if ready { (app.tell)(Do::Say(serde_json::json!({ "go to": what }))) } else { link = Some(what) }
            },
            #[cfg(target_os = "macos")]
            Event::UserEvent(Do::Drop(done)) => from_screen(done),
            #[cfg(not(target_os = "macos"))]
            Event::UserEvent(Do::Drop(done)) => done(None),
            Event::UserEvent(Do::Choose(ask, done)) => done(choose(&ask, &window)),
            Event::UserEvent(Do::Front) => {
                window.set_minimized(false);
                window.set_focus();
            }
            Event::UserEvent(Do::Ready) => {
                #[cfg(target_os = "macos")]
                { ready = true }
                if let Some(link) = link.take() { (app.tell)(Do::Say(serde_json::json!({ "go to": link }))) }
                if let Some(script) = trying().and_then(|p| std::fs::read_to_string(p).ok()) {
                    view.evaluate_script(&script).expect("the script");
                }
            }
            _ => {}
        }
    });
}

/// A prototype plays in a window and a process of its own: whatever its scripts do, the canvas goes on.
fn play(app: &Arc<App>, events: &tao::event_loop::EventLoopWindowTarget<Do>, url: &str) -> Option<(tao::window::Window, wry::WebView)> {
    let window = WindowBuilder::new().with_title(NAME).with_inner_size(LogicalSize::new(1200.0, 860.0)).with_focused(trying().is_none()).with_always_on_bottom(trying().is_some()).build(events).ok()?;
    let ours = app.clone();
    let builder = WebViewBuilder::new()
        .with_asynchronous_custom_protocol("design".into(), move |_, request, respond| serve_with(&ours, request, respond))
        .with_navigation_handler(|url| url.starts_with(HOME) || url.starts_with("about:"))
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
        .with_focused(trying().is_none())
        .with_incognito(trying().is_some())
        .with_url(url);
    #[cfg(not(target_os = "linux"))]
    let view = builder.build(&window).ok()?;
    #[cfg(target_os = "linux")]
    let view = {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        builder.build_gtk(window.default_vbox()?).ok()?
    };
    Some((window, view))
}

/// The system's own window for files: `save` = a name to begin with, `folder`, or files to open, of these `kinds`.
fn choose(ask: &serde_json::Value, window: &tao::window::Window) -> Vec<PathBuf> {
    let mut d = rfd::FileDialog::new().set_parent(window);
    let kinds: Vec<&str> = ask["kinds"].as_array().into_iter().flatten().filter_map(|k| k.as_str()).collect();
    if !kinds.is_empty() {
        d = d.add_filter(kinds.join(", "), &kinds);
    }
    match (ask["save"].as_str(), ask["folder"] == true) {
        (_, true) => d.pick_folder().into_iter().collect(),
        (Some(name), _) => d.set_file_name(name).save_file().into_iter().collect(),
        _ => d.pick_files().unwrap_or_default(),
    }
}

/// The system's own magnifying glass to pick a colour with.
#[cfg(target_os = "macos")]
fn from_screen(done: Box<dyn Fn(Option<String>) + Send>) {
    use block2::RcBlock;
    use objc2::{class, msg_send, rc::Retained, runtime::AnyObject};
    let block = RcBlock::new(move |colour: *mut AnyObject| {
        // SAFETY: the system gives a colour or nothing, on the main thread.
        let hex = unsafe {
            let space: Retained<AnyObject> = msg_send![class!(NSColorSpace), sRGBColorSpace];
            let colour: Option<Retained<AnyObject>> = colour.as_ref().and_then(|c| msg_send![c, colorUsingColorSpace: &*space]);
            colour.map(|c| {
                let [r, g, b]: [f64; 3] = [msg_send![&*c, redComponent], msg_send![&*c, greenComponent], msg_send![&*c, blueComponent]];
                format!("#{:02x}{:02x}{:02x}", (r * 255.0).round() as u8, (g * 255.0).round() as u8, (b * 255.0).round() as u8)
            })
        };
        done(hex);
    });
    // SAFETY: called on the main thread; the system keeps the block for as long as it needs it.
    unsafe {
        let sampler: Retained<AnyObject> = msg_send![class!(NSColorSampler), new];
        let _: () = msg_send![&*sampler, showSamplerWithSelectionHandler: &*block];
    }
}

/// The very first time there is an example to look at, which came with the program.
fn example(home: &Path) {
    if home.exists() {
        return;
    }
    let program = std::env::current_exe().unwrap_or_default();
    let places = ["Example.design", "Resources/Example.design", "share/octropy-design/Example.design"];
    let beside = program.ancestors().skip(1).take(3).flat_map(|d| places.map(|p| d.join(p))).find(|f| f.exists());
    let _ = std::fs::create_dir_all(home).and_then(|_| beside.map_or(Ok(0), |f| std::fs::copy(f, home.join("Example.design"))));
}

/// The menu bar of the Mac: the page says which commands there are. What the system does itself (copy, paste) stays with the system,
/// so that it also works in fields.
#[cfg(target_os = "macos")]
fn menus(all: &serde_json::Value) -> Result<muda::Menu, Box<dyn std::error::Error>> {
    use muda::{AboutMetadata, IsMenuItem, Menu, MenuItem, PredefinedMenuItem as Own, Submenu};
    let bar = Menu::new();
    let own = |name: &str| -> Option<Own> {
        Some(match name {
            "-" => Own::separator(),
            "about" => Own::about(None, Some(AboutMetadata { name: Some(NAME.into()), version: Some(env!("CARGO_PKG_VERSION").into()), ..Default::default() })),
            "hide" => Own::hide(None), "hideOthers" => Own::hide_others(None), "showAll" => Own::show_all(None), "services" => Own::services(None),
            "copy" => Own::copy(None), "cut" => Own::cut(None), "paste" => Own::paste(None), "all" => Own::select_all(None),
            "minimize" => Own::minimize(None), "zoom" => Own::maximize(None), "fullscreen" => Own::fullscreen(None),
            _ => return None,
        })
    };
    for menu in all.as_array().into_iter().flatten() {
        let sub = Submenu::new(menu["name"].as_str().unwrap_or_default(), true);
        for item in menu["items"].as_array().into_iter().flatten() {
            let one: Box<dyn IsMenuItem> = match own(item.as_str().unwrap_or_default()) {
                Some(o) => Box::new(o),
                None => Box::new(MenuItem::with_id(item["id"].as_str().unwrap_or_default(), item["name"].as_str().unwrap_or_default(), true, item["key"].as_str().and_then(|k| k.parse().ok()))),
            };
            sub.append(&*one)?;
        }
        bar.append(&sub)?;
    }
    bar.init_for_nsapp();
    Ok(bar)
}
