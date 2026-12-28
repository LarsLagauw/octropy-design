//! Pictures and PDFs of frames: a second webview that nobody sees draws a frame by itself and gives the picture. It is only there
//! while there is something to draw. A frame that hangs costs no more than its own picture.
use crate::app::{App, HOME, serve_with};
use std::{
    collections::VecDeque,
    sync::Arc,
    time::{Duration, Instant},
};
use tao::{dpi::LogicalSize, event_loop::EventLoopWindowTarget, window::Window};
use wry::{BackgroundThrottlingPolicy, PageLoadEvent, WebView, WebViewBuilder};

use crate::app::Do;

pub type Done = Box<dyn FnOnce(Result<Vec<u8>, String>) + Send>;
pub struct Job {
    /// The address after `still/`: `<canvas>/<frame>`, with `?…`.
    pub what: String,
    /// The size of the page, and the part of it to take: x, y, w, h.
    pub size: (f64, f64),
    pub clip: [f64; 4],
    pub scale: f64,
    pub pdf: bool,
    /// No picture, but what an agent wants to know of it, as JSON. The text is a layer to look at only, or empty.
    pub look: Option<String>,
    pub done: Done,
}

struct Room {
    view: WebView,
    #[cfg(target_os = "linux")]
    room: gtk::OffscreenWindow,
    #[allow(dead_code)] // It has to live as long as the view.
    window: Window,
}
#[derive(Default)]
pub struct Studio {
    room: Option<Room>,
    jobs: VecDeque<Job>,
    /// Which picture is being made, since when. The number tells an old answer from the one we wait for.
    now: Option<(u64, Job, Instant)>,
    count: u64,
    idle: Option<Instant>,
}

const PATIENCE: Duration = Duration::from_secs(15);

impl Studio {
    pub fn add(&mut self, job: Job, app: &Arc<App>, events: &EventLoopWindowTarget<Do>) {
        self.jobs.push_back(job);
        self.next(app, events);
    }
    fn next(&mut self, app: &Arc<App>, events: &EventLoopWindowTarget<Do>) {
        if self.now.is_some() {
            return;
        }
        let Some(job) = self.jobs.pop_front() else {
            self.idle = Some(Instant::now());
            return;
        };
        self.idle = None;
        self.count += 1;
        if self.room.is_none() {
            match Room::new(app, events) {
                Ok(r) => self.room = Some(r),
                Err(e) => return (job.done)(Err(e.to_string())),
            }
        }
        let room = self.room.as_ref().unwrap();
        room.size(&job);
        let sign = if job.what.contains('?') { '&' } else { '?' };
        let url = format!("{HOME}still/{}{sign}n={}", job.what, self.count);
        self.now = Some((self.count, job, Instant::now()));
        if let Err(e) = room.view.load_url(&url) {
            self.finish(self.count, Err(e.to_string()), app, events);
        }
    }
    /// The page says that it is drawn: `n` = which.
    pub fn drawn(&mut self, n: u64, app: &Arc<App>) {
        let (Some((now, job, _)), Some(room)) = (&self.now, &self.room) else { return };
        if *now == n {
            let app = app.clone();
            if let Some(only) = &job.look {
                let script = format!("{}({})", include_str!("../web/inspect.js").trim(), serde_json::json!(only));
                let _ = room.view.evaluate_script_with_callback(&script, move |r| (app.tell)(Do::Shot(n, Ok(r.into_bytes()))));
                return;
            }
            room.take(job, Box::new(move |result| (app.tell)(Do::Shot(n, result))));
        }
    }
    pub fn finish(&mut self, n: u64, result: Result<Vec<u8>, String>, app: &Arc<App>, events: &EventLoopWindowTarget<Do>) {
        if self.now.as_ref().is_some_and(|(now, ..)| *now == n) {
            let (_, job, _) = self.now.take().unwrap();
            (job.done)(result);
            self.next(app, events);
        }
    }
    /// Looks after it now and then. Gives when to look again.
    pub fn look(&mut self, app: &Arc<App>, events: &EventLoopWindowTarget<Do>) -> Option<Instant> {
        if let Some((n, _, since)) = &self.now {
            let (n, end) = (*n, *since + PATIENCE);
            if Instant::now() < end {
                return Some(end);
            }
            self.room = None;
            self.finish(n, Err("The frame took too long to draw.".into()), app, events);
            return self.look(app, events);
        }
        let end = self.idle? + Duration::from_secs(20);
        if Instant::now() < end {
            return Some(end);
        }
        (self.room, self.idle) = (None, None);
        None
    }
}

impl Room {
    fn new(app: &Arc<App>, events: &EventLoopWindowTarget<Do>) -> Result<Room, Box<dyn std::error::Error>> {
        let window = tao::window::WindowBuilder::new().with_visible(false).with_focused(false).with_decorations(false).with_inner_size(LogicalSize::new(800.0, 600.0));
        // Windows draws nothing in a window that is hidden; so it stands beside every screen.
        #[cfg(windows)]
        let window = tao::platform::windows::WindowBuilderExtWindows::with_skip_taskbar(window.with_visible(true).with_position(tao::dpi::PhysicalPosition::new(-30000, -30000)), true);
        let window = window.build(events)?;
        let (ours, tell) = (app.clone(), app.clone());
        let builder = WebViewBuilder::new()
            .with_asynchronous_custom_protocol("design".into(), move |_, request, respond| serve_with(&ours, request, respond))
            .with_navigation_handler(|url| url.starts_with(&format!("{HOME}still/")) || url.starts_with("about:"))
            .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
            .with_background_throttling(BackgroundThrottlingPolicy::Disabled)
            .with_focused(false)
            .with_ipc_handler(move |r| if let Ok(n) = r.body().parse() { (tell.tell)(Do::Drawn(n)) })
            .with_on_page_load_handler({
                let app = app.clone();
                move |event, url| if let (PageLoadEvent::Finished, Some((_, n))) = (event, url.rsplit_once("n=")) { (app.tell)(Do::Loaded(n.parse().unwrap_or(0))) }
            });
        #[cfg(not(target_os = "linux"))]
        return Ok(Room { view: builder.build(&window)?, window });
        #[cfg(target_os = "linux")]
        {
            use gtk::prelude::*;
            use wry::WebViewBuilderExtUnix;
            let room = gtk::OffscreenWindow::new();
            let hold = gtk::Box::new(gtk::Orientation::Vertical, 0);
            room.add(&hold);
            let view = builder.build_gtk(&hold)?;
            room.show_all();
            Ok(Room { view, room, window })
        }
    }
}
impl Studio {
    /// All is loaded. Fonts and a last bit of drawing may still take a moment; then the page says its number.
    pub fn loaded(&self, n: u64) {
        if let Some(room) = &self.room {
            let _ = room.view.evaluate_script(&format!("document.fonts.ready.then(()=>setTimeout(()=>window.ipc.postMessage('{n}'),80))"));
        }
    }
}

/* ---- how each system does it ---- */

#[cfg(target_os = "macos")]
impl Room {
    fn size(&self, job: &Job) {
        use objc2::msg_send;
        use objc2_foundation::{NSNumber, NSPoint, NSRect, NSSize, ns_string};
        use wry::WebViewExtMacOS;
        let view = self.view.webview();
        let rect = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(job.size.0, job.size.1));
        unsafe {
            let _: () = msg_send![&*view, setFrame: rect];
            let _: () = msg_send![&*view, setValue: &*NSNumber::new_bool(false), forKey: ns_string!("drawsBackground")];
        }
    }
    fn take(&self, job: &Job, done: Done) {
        use block2::RcBlock;
        use objc2::{class, msg_send, rc::Retained, runtime::AnyObject};
        use objc2_foundation::{NSData, NSDictionary, NSNumber, NSPoint, NSRect, NSSize};
        use wry::WebViewExtMacOS;
        let view = self.view.webview();
        let [x, y, w, h] = job.clip;
        let rect = NSRect::new(NSPoint::new(x, y), NSSize::new(w, h));
        let done = std::sync::Mutex::new(Some(done));
        unsafe {
            if job.pdf {
                let config: Retained<AnyObject> = msg_send![class!(WKPDFConfiguration), new];
                let _: () = msg_send![&config, setRect: rect];
                let _: () = msg_send![&config, setAllowTransparentBackground: true];
                let block = RcBlock::new(move |data: *mut NSData, _: *mut AnyObject| if let Some(done) = done.lock().unwrap().take() {
                    done(Retained::retain(data).ok_or("The system gave no PDF.".into()).and_then(|d| crate::pdf::to_paper(&d.to_vec()).map_err(|e| e.to_string())));
                });
                let _: () = msg_send![&*view, createPDFWithConfiguration: &*config, completionHandler: &*block];
                return;
            }
            let give = move |data: Option<Retained<NSData>>| if let Some(done) = done.lock().unwrap().take() { done(data.map(|d| d.to_vec()).ok_or("The system gave no picture.".into())) };
            // The picture is as many dots wide as asked, also on a screen with two dots per point.
            let window: *mut AnyObject = msg_send![&*view, window];
            let dots: f64 = if window.is_null() { 1.0 } else { msg_send![window, backingScaleFactor] };
            let config: Retained<AnyObject> = msg_send![class!(WKSnapshotConfiguration), new];
            let _: () = msg_send![&config, setRect: rect];
            let _: () = msg_send![&config, setSnapshotWidth: &*NSNumber::new_f64((w * job.scale).round() / dots)];
            let block = RcBlock::new(move |image: *mut AnyObject, _: *mut AnyObject| {
                if image.is_null() {
                    return give(None);
                }
                let tiff: *mut AnyObject = msg_send![image, TIFFRepresentation];
                let bits: *mut AnyObject = msg_send![class!(NSBitmapImageRep), imageRepWithData: tiff];
                let none = NSDictionary::<AnyObject, AnyObject>::new();
                give(if bits.is_null() { None } else { msg_send![bits, representationUsingType: 4usize, properties: &*none] });
            });
            let _: () = msg_send![&*view, takeSnapshotWithConfiguration: &*config, completionHandler: &*block];
        }
    }
}

#[cfg(target_os = "linux")]
impl Room {
    fn size(&self, job: &Job) {
        use gtk::prelude::*;
        use webkit2gtk::WebViewExt;
        use wry::WebViewExtUnix;
        let (view, scale) = (self.view.webview(), if job.pdf { 1.0 } else { job.scale });
        view.set_background_color(&gtk::gdk::RGBA::new(0.0, 0.0, 0.0, 0.0));
        view.set_zoom_level(scale);
        let (w, h) = ((job.size.0 * scale).round() as i32, (job.size.1 * scale).round() as i32);
        view.set_size_request(w, h);
        self.room.set_default_size(w, h);
        self.room.resize(w, h);
    }
    fn take(&self, job: &Job, done: Done) {
        use gtk::cairo;
        use webkit2gtk::{PrintOperation, PrintOperationExt, SnapshotOptions, SnapshotRegion, WebViewExt};
        use wry::WebViewExtUnix;
        let view = self.view.webview();
        let [x, y, w, h] = job.clip;
        if job.pdf {
            let file = std::env::temp_dir().join(format!("octropy-design-{}.pdf", std::process::id()));
            let settings = gtk::PrintSettings::new();
            settings.set_printer("Print to File");
            settings.set("output-file-format", Some("pdf"));
            settings.set("output-uri", Some(&format!("file://{}", file.display())));
            let page = gtk::PageSetup::new();
            // A dot of the screen is 1/96 inch.
            page.set_paper_size_and_default_margins(&gtk::PaperSize::new_custom("frame", "Frame", w / 96.0 * 25.4, h / 96.0 * 25.4, gtk::Unit::Mm));
            for set in [gtk::PageSetup::set_top_margin, gtk::PageSetup::set_bottom_margin, gtk::PageSetup::set_left_margin, gtk::PageSetup::set_right_margin] {
                set(&page, 0.0, gtk::Unit::Mm);
            }
            let print = PrintOperation::new(&view);
            print.set_print_settings(&settings);
            print.set_page_setup(&page);
            let done = std::sync::Mutex::new(Some(done));
            print.connect_finished(move |_| if let Some(done) = done.lock().unwrap().take() {
                done(std::fs::read(&file).map_err(|e| e.to_string()));
                let _ = std::fs::remove_file(&file);
            });
            print.print();
            // It has to live until it is done.
            std::mem::forget(print);
            return;
        }
        let s = job.scale;
        view.snapshot(SnapshotRegion::FullDocument, SnapshotOptions::TRANSPARENT_BACKGROUND, None::<&gtk::gio::Cancellable>, move |result| {
            let picture = || -> Result<Vec<u8>, String> {
                let all = result.map_err(|e| e.to_string())?;
                let (wide, high) = ((w * s).round() as i32, (h * s).round() as i32);
                let part = cairo::ImageSurface::create(cairo::Format::ARgb32, wide, high).map_err(|e| e.to_string())?;
                let pen = cairo::Context::new(&part).map_err(|e| e.to_string())?;
                pen.set_source_surface(&all, -x * s, -y * s).map_err(|e| e.to_string())?;
                pen.paint().map_err(|e| e.to_string())?;
                let mut out = vec![];
                part.write_to_png(&mut out).map_err(|e| e.to_string())?;
                Ok(out)
            };
            done(picture());
        });
    }
}

#[cfg(windows)]
impl Room {
    fn size(&self, job: &Job) {
        let _ = self.view.set_bounds(wry::Rect { position: tao::dpi::LogicalPosition::new(0.0, 0.0).into(), size: LogicalSize::new(job.size.0, job.size.1).into() });
    }
    fn take(&self, job: &Job, done: Done) {
        use serde_json::{Value, json};
        use webview2_com::CallDevToolsProtocolMethodCompletedHandler as Handler;
        use windows::core::HSTRING;
        use wry::WebViewExtWindows;
        let [x, y, w, h] = job.clip;
        let (what, how) = if job.pdf {
            // The page of paper is as large as the frame; a dot of the screen is 1/96 inch.
            ("Page.printToPDF", json!({ "printBackground": true, "paperWidth": w / 96.0, "paperHeight": h / 96.0, "marginTop": 0, "marginBottom": 0, "marginLeft": 0, "marginRight": 0, "pageRanges": "1" }))
        } else {
            ("Page.captureScreenshot", json!({ "format": "png", "captureBeyondViewport": true, "clip": { "x": x, "y": y, "width": w, "height": h, "scale": job.scale / self.window.scale_factor() } }))
        };
        let view = self.view.webview();
        let ignore = Handler::create(Box::new(|_, _| Ok(())));
        let clear = json!({ "color": { "r": 0, "g": 0, "b": 0, "a": 0 } }).to_string();
        let answer = Handler::create(Box::new(move |error, text| {
            let data = serde_json::from_str::<Value>(&text).ok().and_then(|v| crate::canvas::base64(v["data"].as_str()?));
            done(data.ok_or_else(|| format!("The system gave no picture. {error:?}")));
            Ok(())
        }));
        unsafe {
            let _ = view.CallDevToolsProtocolMethod(&HSTRING::from("Emulation.setDefaultBackgroundColorOverride"), &HSTRING::from(clear), &ignore);
            let _ = view.CallDevToolsProtocolMethod(&HSTRING::from(what), &HSTRING::from(how.to_string()), &answer);
        }
    }
}
