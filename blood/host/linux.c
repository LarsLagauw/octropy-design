// The window and the webview on Linux: GTK 3 and WebKitGTK. The program asks through the service `design.host.Gtk`
// (linux.blood); what happens goes back through `design_linux_event` there. Everything runs on the main thread.
#define _GNU_SOURCE
#include <fcntl.h>
#include <glib-unix.h>
#include <gtk/gtk.h>
#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>
#include <webkit2/webkit2.h>

void design_linux_event(uint64_t list, int32_t kind, uint64_t number, const void *data, uint64_t length);
void design_pump(uint64_t list);
void design_work(uint64_t ctx);

// The kinds of `design_linux_event`, as linux.blood reads them.
enum { ASK, SAID, LOADED, CLOSE, CHOSEN, PICTURE, RAN, TIMER, READY };
enum { MAIN, PLAYER, STUDIO };

static uint64_t list, last_task;
static bool trying;
static double studio_scale = 1;
static WebKitWebContext *context;
static struct { GtkWidget *window; WebKitWebView *view; } shown[3];
// The requests that wait for their answer, and the source of each file number that is watched.
static GHashTable *tasks, *watched;

static void say(int kind, uint64_t number, const void *data, size_t length) { design_linux_event(list, kind, number, data, length); }
static void say_text(int kind, uint64_t number, const char *text) { say(kind, number, text, text ? strlen(text) : 0); }
static void add(GByteArray *to, const char *text) {
    if (text) g_byte_array_append(to, (const guint8 *)text, strlen(text));
    g_byte_array_append(to, (const guint8 *)"", 1);
}
static int which_view(WebKitWebView *view) { return view == shown[PLAYER].view ? PLAYER : view == shown[STUDIO].view ? STUDIO : MAIN; }

void design_gtk_copy(uint64_t from, uint8_t *into, uint64_t length) { memcpy(into, (const void *)from, length); }

// ---- what the pages ask and say ----

// A page asked for an address of ours: the address and our two headers, each with a zero byte after it, then the body.
static void asked(WebKitURISchemeRequest *request, gpointer unused) {
    SoupMessageHeaders *headers = webkit_uri_scheme_request_get_http_headers(request);
    GByteArray *all = g_byte_array_new();
    add(all, webkit_uri_scheme_request_get_uri(request));
    add(all, headers ? soup_message_headers_get_one(headers, "x-key") : NULL);
    add(all, headers ? soup_message_headers_get_one(headers, "x-name") : NULL);
    GInputStream *body = webkit_uri_scheme_request_get_http_body(request);
    if (body) {
        guint8 chunk[65536];
        gssize n;
        while ((n = g_input_stream_read(body, chunk, sizeof chunk, NULL, NULL)) > 0) g_byte_array_append(all, chunk, n);
        g_object_unref(body);
    }
    uint64_t task = ++last_task;
    g_hash_table_insert(tasks, GSIZE_TO_POINTER(task), g_object_ref(request));
    say(ASK, task * 4 + which_view(webkit_uri_scheme_request_get_web_view(request)), all->data, all->len);
    g_byte_array_free(all, TRUE);
}

void design_gtk_respond(uint64_t task, int64_t status, const char *kind, const char *policy, const uint8_t *body, uint64_t length) {
    WebKitURISchemeRequest *request = g_hash_table_lookup(tasks, GSIZE_TO_POINTER(task));
    if (!request) return;
    GBytes *bytes = g_bytes_new(body, length);
    GInputStream *in = g_memory_input_stream_new_from_bytes(bytes);
    WebKitURISchemeResponse *answer = webkit_uri_scheme_response_new(in, length);
    SoupMessageHeaders *headers = soup_message_headers_new(SOUP_MESSAGE_HEADERS_RESPONSE);
    soup_message_headers_append(headers, "Content-Type", kind);
    if (*policy) soup_message_headers_append(headers, "Content-Security-Policy", policy);
    soup_message_headers_append(headers, "Cache-Control", "no-store");
    webkit_uri_scheme_response_set_status(answer, status, NULL);
    webkit_uri_scheme_response_set_content_type(answer, kind);
    webkit_uri_scheme_response_set_http_headers(answer, headers);
    webkit_uri_scheme_request_finish_with_response(request, answer);
    g_object_unref(answer);
    g_object_unref(in);
    g_bytes_unref(bytes);
    g_hash_table_remove(tasks, GSIZE_TO_POINTER(task));
}

// Our own pages and nothing else: a page that was dropped on the window, or a link, goes nowhere.
static gboolean may_go(WebKitWebView *view, WebKitPolicyDecision *decision, WebKitPolicyDecisionType type, gpointer studio) {
    if (type == WEBKIT_POLICY_DECISION_TYPE_RESPONSE) return FALSE;
    WebKitNavigationAction *action = webkit_navigation_policy_decision_get_navigation_action(WEBKIT_NAVIGATION_POLICY_DECISION(decision));
    const char *to = webkit_uri_request_get_uri(webkit_navigation_action_get_request(action));
    if (type == WEBKIT_POLICY_DECISION_TYPE_NAVIGATION_ACTION
        && (g_str_has_prefix(to, studio ? "design://localhost/still/" : "design://localhost/") || g_str_has_prefix(to, "about:")))
        webkit_policy_decision_use(decision);
    else
        webkit_policy_decision_ignore(decision);
    return TRUE;
}

static void load_changed(WebKitWebView *view, WebKitLoadEvent event, gpointer unused) {
    if (event == WEBKIT_LOAD_FINISHED) say_text(LOADED, which_view(view), webkit_web_view_get_uri(view));
}

static void posted(WebKitUserContentManager *contents, WebKitJavascriptResult *result, gpointer unused) {
    char *text = jsc_value_to_string(webkit_javascript_result_get_js_value(result));
    say_text(SAID, 0, text);
    g_free(text);
}

// ---- windows ----

static WebKitWebView *webview(int which) {
    WebKitUserContentManager *contents = webkit_user_content_manager_new();
    WebKitWebsitePolicies *policies = webkit_website_policies_new_with_policies("autoplay", WEBKIT_AUTOPLAY_ALLOW, NULL);
    WebKitWebView *view = g_object_new(WEBKIT_TYPE_WEB_VIEW, "web-context", context, "user-content-manager", contents, "website-policies", policies, NULL);
    WebKitSettings *settings = webkit_web_view_get_settings(view);
    webkit_settings_set_enable_webgl(settings, TRUE);
    webkit_settings_set_enable_webaudio(settings, TRUE);
    webkit_settings_set_enable_page_cache(settings, TRUE);
    WebKitInputMethodContext *input = webkit_web_view_get_input_method_context(view);
    if (input) webkit_input_method_context_set_enable_preedit(input, FALSE);
    webkit_web_view_set_background_color(view, &(GdkRGBA){ 1, 1, 1, 1 });
    g_signal_connect(view, "decide-policy", G_CALLBACK(may_go), GINT_TO_POINTER(which == STUDIO));
    g_signal_connect(view, "load-changed", G_CALLBACK(load_changed), NULL);
    if (which == STUDIO) {
        g_signal_connect(contents, "script-message-received::ipc", G_CALLBACK(posted), NULL);
        webkit_user_content_manager_register_script_message_handler(contents, "ipc");
        WebKitUserScript *script = webkit_user_script_new("window.ipc = { postMessage: s => window.webkit.messageHandlers.ipc.postMessage(s) };",
            WEBKIT_USER_CONTENT_INJECT_TOP_FRAME, WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_START, NULL, NULL);
        webkit_user_content_manager_add_script(contents, script);
        webkit_user_script_unref(script);
    }
    g_object_unref(policies);
    g_object_unref(contents);
    return view;
}

// The program closes it, once the page has saved what was being typed.
static gboolean closing(GtkWidget *window, GdkEvent *event, gpointer which) {
    say(CLOSE, GPOINTER_TO_INT(which), NULL, 0);
    return TRUE;
}

static GtkWindow *make(int which, const char *name, int width, int height) {
    GtkWindow *window = GTK_WINDOW(gtk_window_new(GTK_WINDOW_TOPLEVEL));
    gtk_window_set_title(window, name);
    gtk_window_set_default_size(window, width, height);
    // A test stays under everything and never takes the keyboard.
    if (trying) {
        gtk_window_set_keep_below(window, TRUE);
        gtk_window_set_focus_on_map(window, FALSE);
    }
    g_signal_connect(window, "delete-event", G_CALLBACK(closing), GINT_TO_POINTER(which));
    shown[which].window = GTK_WIDGET(window);
    shown[which].view = webview(which);
    gtk_container_add(GTK_CONTAINER(window), GTK_WIDGET(shown[which].view));
    return window;
}

void design_gtk_open_main(const char *name, const char *url) {
    GdkDisplay *display = gdk_display_get_default();
    GdkMonitor *monitor = gdk_display_get_primary_monitor(display);
    if (!monitor) monitor = gdk_display_get_monitor(display, 0);
    GdkRectangle screen = { 0, 0, 1440, 960 };
    if (monitor) gdk_monitor_get_geometry(monitor, &screen);
    // On a screen with less room it takes the whole of it, or its foot would lie behind the bar of the system.
    bool small = screen.width < 1440 || screen.height < 960;
    GtkWindow *window = make(MAIN, name, small ? screen.width * 4 / 5 : 1440, small ? screen.height * 4 / 5 : 900);
    gtk_window_set_geometry_hints(window, NULL, &(GdkGeometry){ .min_width = 640, .min_height = 400 }, GDK_HINT_MIN_SIZE);
    if (small) gtk_window_maximize(window);
    gtk_widget_show_all(GTK_WIDGET(window));
    if (!trying) gtk_widget_grab_focus(GTK_WIDGET(shown[MAIN].view));
    webkit_web_view_load_uri(shown[MAIN].view, url);
}

void design_gtk_open_player(const char *name, const char *url) {
    if (!shown[PLAYER].window) {
        gtk_widget_show_all(GTK_WIDGET(make(PLAYER, name, 1200, 860)));
        if (!trying) gtk_widget_grab_focus(GTK_WIDGET(shown[PLAYER].view));
    } else if (!trying) gtk_window_present(GTK_WINDOW(shown[PLAYER].window));
    webkit_web_view_load_uri(shown[PLAYER].view, url);
}

// Its window is never shown: nobody sees it draw.
void design_gtk_open_studio(void) {
    if (shown[STUDIO].window) return;
    gtk_window_set_decorated(make(STUDIO, "", 800, 600), FALSE);
    gtk_widget_show(GTK_WIDGET(shown[STUDIO].view));
}

void design_gtk_close(int32_t which) {
    if (!shown[which].window) return;
    GtkWidget *window = shown[which].window;
    shown[which].window = NULL;
    shown[which].view = NULL;
    gtk_widget_destroy(window);
}

void design_gtk_load(int32_t which, const char *url) {
    if (shown[which].view) webkit_web_view_load_uri(shown[which].view, url);
}

void design_gtk_eval(int32_t which, const char *script) {
    if (shown[which].view) webkit_web_view_evaluate_javascript(shown[which].view, script, -1, NULL, NULL, NULL, NULL, NULL);
}

static void ran(GObject *view, GAsyncResult *result, gpointer tag) {
    JSCValue *value = webkit_web_view_evaluate_javascript_finish(WEBKIT_WEB_VIEW(view), result, NULL);
    char *json = value ? jsc_value_to_json(value, 0) : NULL;
    say_text(RAN, GPOINTER_TO_SIZE(tag), json ? json : "null");
    g_free(json);
    if (value) g_object_unref(value);
}

void design_gtk_ask_eval(int32_t which, const char *script, uint64_t tag) {
    if (shown[which].view) webkit_web_view_evaluate_javascript(shown[which].view, script, -1, NULL, NULL, NULL, ran, GSIZE_TO_POINTER(tag));
}

void design_gtk_title(const char *text) {
    if (shown[MAIN].window) gtk_window_set_title(GTK_WINDOW(shown[MAIN].window), text);
}

// Whether the desktop is set to dark, as its portal says it.
static bool desktop_is_dark(void) {
    GDBusConnection *bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, NULL);
    if (!bus) return false;
    GVariant *answer = g_dbus_connection_call_sync(bus, "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop",
        "org.freedesktop.portal.Settings", "Read", g_variant_new("(ss)", "org.freedesktop.appearance", "color-scheme"),
        G_VARIANT_TYPE("(v)"), G_DBUS_CALL_FLAGS_NONE, 500, NULL, NULL);
    g_object_unref(bus);
    if (!answer) return false;
    GVariant *outer = NULL;
    g_variant_get(answer, "(v)", &outer);
    GVariant *inner = g_variant_is_of_type(outer, G_VARIANT_TYPE_VARIANT) ? g_variant_get_variant(outer) : g_variant_ref(outer);
    bool dark = g_variant_is_of_type(inner, G_VARIANT_TYPE_UINT32) && g_variant_get_uint32(inner) == 1;
    g_variant_unref(inner);
    g_variant_unref(outer);
    g_variant_unref(answer);
    return dark;
}

// The look of the desktop's title bar, and what the pages see of it.
void design_gtk_theme(const char *look, bool dark) {
    if (!strcmp(look, "system")) dark = desktop_is_dark();
    g_object_set(gtk_settings_get_default(), "gtk-application-prefer-dark-theme", (gboolean)dark, NULL);
}

void design_gtk_window(const char *what) {
    if (!shown[MAIN].window) return;
    GtkWindow *window = GTK_WINDOW(shown[MAIN].window);
    if (!strcmp(what, "zoom")) {
        if (gtk_window_is_maximized(window)) gtk_window_unmaximize(window);
        else gtk_window_maximize(window);
        return;
    }
    if (!strcmp(what, "small")) { gtk_window_iconify(window); return; }
    int x = 0, y = 0;
    gdk_device_get_position(gdk_seat_get_pointer(gdk_display_get_default_seat(gdk_display_get_default())), NULL, &x, &y);
    // In the order of GdkWindowEdge.
    static const char *const edges[] = { "nw", "n", "ne", "w", "e", "sw", "s", "se" };
    for (int i = 0; i < 8; i++)
        if (!strcmp(what, edges[i])) { gtk_window_begin_resize_drag(window, i, 1, x, y, GDK_CURRENT_TIME); return; }
    gtk_window_begin_move_drag(window, 1, x, y, GDK_CURRENT_TIME);
}

void design_gtk_front(void) {
    if (!shown[MAIN].window) return;
    gtk_window_deiconify(GTK_WINDOW(shown[MAIN].window));
    if (!trying) gtk_window_present(GTK_WINDOW(shown[MAIN].window));
}

void design_gtk_fullscreen(void) {
    GtkWidget *window = shown[PLAYER].window;
    if (!window) return;
    GdkWindow *real = gtk_widget_get_window(window);
    if (real && (gdk_window_get_state(real) & GDK_WINDOW_STATE_FULLSCREEN)) gtk_window_unfullscreen(GTK_WINDOW(window));
    else gtk_window_fullscreen(GTK_WINDOW(window));
}

static void chosen(GtkNativeDialog *dialog, int answer, gpointer tag) {
    GByteArray *all = g_byte_array_new();
    if (answer == GTK_RESPONSE_ACCEPT) {
        GSList *files = gtk_file_chooser_get_filenames(GTK_FILE_CHOOSER(dialog));
        for (GSList *f = files; f; f = f->next) add(all, f->data);
        g_slist_free_full(files, g_free);
    }
    say(CHOSEN, GPOINTER_TO_SIZE(tag), all->data, all->len);
    g_byte_array_free(all, TRUE);
    g_object_unref(dialog);
}

// Mode 0: files to open; 1: a name to save under; 2: a folder.
void design_gtk_choose(uint64_t tag, int32_t mode, const char *name, const char *kinds) {
    GtkFileChooserNative *dialog = gtk_file_chooser_native_new(mode == 1 ? "Save File" : mode == 2 ? "Select Folder" : "Open File",
        shown[MAIN].window ? GTK_WINDOW(shown[MAIN].window) : NULL,
        mode == 1 ? GTK_FILE_CHOOSER_ACTION_SAVE : mode == 2 ? GTK_FILE_CHOOSER_ACTION_SELECT_FOLDER : GTK_FILE_CHOOSER_ACTION_OPEN, NULL, NULL);
    GtkFileChooser *chooser = GTK_FILE_CHOOSER(dialog);
    if (*kinds) {
        GtkFileFilter *filter = gtk_file_filter_new();
        gtk_file_filter_set_name(filter, kinds);
        char **each = g_strsplit(kinds, ", ", -1);
        for (char **kind = each; *kind; kind++) {
            char *pattern = g_strconcat("*.", *kind, NULL);
            gtk_file_filter_add_pattern(filter, pattern);
            g_free(pattern);
        }
        g_strfreev(each);
        gtk_file_chooser_add_filter(chooser, filter);
    }
    if (mode == 1) {
        gtk_file_chooser_set_current_name(chooser, name);
        gtk_file_chooser_set_do_overwrite_confirmation(chooser, TRUE);
    }
    if (mode == 0) gtk_file_chooser_set_select_multiple(chooser, TRUE);
    g_signal_connect(dialog, "response", G_CALLBACK(chosen), GSIZE_TO_POINTER(tag));
    gtk_native_dialog_set_modal(GTK_NATIVE_DIALOG(dialog), TRUE);
    gtk_native_dialog_show(GTK_NATIVE_DIALOG(dialog));
}

// ---- pictures and PDFs of the studio's page ----

void design_gtk_studio_size(double width, double height, double scale) {
    if (!shown[STUDIO].view) return;
    WebKitWebView *view = shown[STUDIO].view;
    GtkWindow *window = GTK_WINDOW(shown[STUDIO].window);
    studio_scale = scale;
    webkit_web_view_set_background_color(view, &(GdkRGBA){ 0, 0, 0, 0 });
    webkit_web_view_set_zoom_level(view, scale);
    int w = lround(width * scale), h = lround(height * scale);
    gtk_widget_set_size_request(GTK_WIDGET(view), w, h);
    gtk_window_set_default_size(window, w, h);
    gtk_window_resize(window, w, h);
}

struct cut { uint64_t tag; double x, y; int wide, high; };

static cairo_status_t into_bytes(void *to, const unsigned char *data, unsigned int length) {
    g_byte_array_append(to, data, length);
    return CAIRO_STATUS_SUCCESS;
}

static void drawn(GObject *view, GAsyncResult *result, gpointer data) {
    struct cut *cut = data;
    cairo_surface_t *all = webkit_web_view_get_snapshot_finish(WEBKIT_WEB_VIEW(view), result, NULL);
    GByteArray *out = g_byte_array_new();
    if (all) {
        cairo_surface_t *part = cairo_image_surface_create(CAIRO_FORMAT_ARGB32, cut->wide, cut->high);
        cairo_t *pen = cairo_create(part);
        cairo_set_source_surface(pen, all, -cut->x, -cut->y);
        cairo_paint(pen);
        if (cairo_status(pen) != CAIRO_STATUS_SUCCESS || cairo_surface_write_to_png_stream(part, into_bytes, out) != CAIRO_STATUS_SUCCESS)
            g_byte_array_set_size(out, 0);
        cairo_destroy(pen);
        cairo_surface_destroy(part);
        cairo_surface_destroy(all);
    }
    say(PICTURE, cut->tag, out->data, out->len);
    g_byte_array_free(out, TRUE);
    g_free(cut);
}

// An empty answer says that it did not work.
void design_gtk_snapshot(double x, double y, double w, double h, double width, uint64_t tag) {
    if (!shown[STUDIO].view) { say(PICTURE, tag, NULL, 0); return; }
    struct cut *cut = g_new(struct cut, 1);
    *cut = (struct cut){ tag, x * studio_scale, y * studio_scale, lround(width), lround(h * studio_scale) };
    webkit_web_view_get_snapshot(shown[STUDIO].view, WEBKIT_SNAPSHOT_REGION_FULL_DOCUMENT, WEBKIT_SNAPSHOT_OPTIONS_TRANSPARENT_BACKGROUND, NULL, drawn, cut);
}

static void printed(WebKitPrintOperation *print, gpointer tag) {
    char *file = g_object_get_data(G_OBJECT(print), "design-file");
    char *bytes = NULL;
    gsize length = 0;
    g_file_get_contents(file, &bytes, &length, NULL);
    unlink(file);
    say(PICTURE, GPOINTER_TO_SIZE(tag), bytes, length);
    g_free(bytes);
    g_object_unref(print);
}

void design_gtk_pdf(double w, double h, uint64_t tag) {
    char *file = NULL;
    int made = shown[STUDIO].view ? g_file_open_tmp("octropy-design-XXXXXX.pdf", &file, NULL) : -1;
    if (made < 0) { say(PICTURE, tag, NULL, 0); return; }
    close(made);
    char *uri = g_filename_to_uri(file, NULL, NULL);
    GtkPrintSettings *settings = gtk_print_settings_new();
    gtk_print_settings_set_printer(settings, g_dgettext("gtk30", "Print to File"));
    gtk_print_settings_set(settings, GTK_PRINT_SETTINGS_OUTPUT_FILE_FORMAT, "pdf");
    gtk_print_settings_set(settings, GTK_PRINT_SETTINGS_OUTPUT_URI, uri);
    GtkPageSetup *page = gtk_page_setup_new();
    // A dot of the screen is 1/96 inch.
    GtkPaperSize *paper = gtk_paper_size_new_custom("frame", "Frame", w / 96.0 * 25.4, h / 96.0 * 25.4, GTK_UNIT_MM);
    gtk_page_setup_set_paper_size_and_default_margins(page, paper);
    gtk_page_setup_set_top_margin(page, 0, GTK_UNIT_MM);
    gtk_page_setup_set_bottom_margin(page, 0, GTK_UNIT_MM);
    gtk_page_setup_set_left_margin(page, 0, GTK_UNIT_MM);
    gtk_page_setup_set_right_margin(page, 0, GTK_UNIT_MM);
    WebKitPrintOperation *print = webkit_print_operation_new(shown[STUDIO].view);
    webkit_print_operation_set_print_settings(print, settings);
    webkit_print_operation_set_page_setup(print, page);
    g_object_set_data_full(G_OBJECT(print), "design-file", file, g_free);
    g_signal_connect(print, "finished", G_CALLBACK(printed), GSIZE_TO_POINTER(tag));
    webkit_print_operation_print(print);
    gtk_paper_size_free(paper);
    g_object_unref(page);
    g_object_unref(settings);
    g_free(uri);
}

// ---- time, files and the rest of the system ----

static gboolean timed(gpointer tag) {
    say(TIMER, GPOINTER_TO_SIZE(tag), NULL, 0);
    return G_SOURCE_REMOVE;
}

void design_gtk_after(uint64_t ms, uint64_t tag) { g_timeout_add(ms, timed, GSIZE_TO_POINTER(tag)); }

static gboolean ready(int fd, GIOCondition condition, gpointer key) {
    say(READY, GPOINTER_TO_SIZE(key), NULL, 0);
    return G_SOURCE_CONTINUE;
}

void design_gtk_watch(int32_t fd, bool write) {
    gpointer key = GSIZE_TO_POINTER((size_t)fd * 2 + write);
    if (g_hash_table_contains(watched, key)) return;
    guint source = g_unix_fd_add(fd, (write ? G_IO_OUT : G_IO_IN) | G_IO_HUP | G_IO_ERR, ready, key);
    g_hash_table_insert(watched, key, GUINT_TO_POINTER(source));
}

void design_gtk_unwatch(int32_t fd, bool write) {
    gpointer key = GSIZE_TO_POINTER((size_t)fd * 2 + write), source;
    if (!g_hash_table_lookup_extended(watched, key, NULL, &source)) return;
    g_source_remove(GPOINTER_TO_UINT(source));
    g_hash_table_remove(watched, key);
}

bool design_gtk_trash(const char *path) {
    GFile *file = g_file_new_for_path(path);
    bool done = g_file_trash(file, NULL, NULL);
    g_object_unref(file);
    return done;
}

void design_gtk_open_web(const char *url) { g_app_info_launch_default_for_uri(url, NULL, NULL); }

// 0: where documents go; 1: where programs keep their own things. Gives the length, 0 when the system names none.
uint64_t design_gtk_folder(int32_t which, char *into, uint64_t room) {
    const char *folder = which == 0 ? g_get_user_special_dir(G_USER_DIRECTORY_DOCUMENTS) : g_get_user_data_dir();
    if (!folder || (which == 0 && !strcmp(folder, g_get_home_dir()))) return 0;
    size_t length = strlen(folder);
    if (length <= room) memcpy(into, folder, length);
    return length;
}

uint64_t design_gtk_born(const char *path) {
    struct statx about;
    if (statx(AT_FDCWD, path, 0, STATX_BTIME, &about) || !(about.stx_mask & STATX_BTIME)) return 0;
    return about.stx_btime.tv_sec;
}

static gpointer work(gpointer ctx) {
    design_work(GPOINTER_TO_SIZE(ctx));
    return NULL;
}

void design_gtk_later(uint64_t ctx) { g_thread_unref(g_thread_new("design-work", work, GSIZE_TO_POINTER(ctx))); }

// ---- the application ----

void design_gtk_begin(uint64_t the_list, bool is_trying) {
    list = the_list;
    trying = is_trying;
    g_set_prgname("octropy-design");
    gtk_init(NULL, NULL);
    context = trying ? webkit_web_context_new_ephemeral() : webkit_web_context_new();
    webkit_web_context_set_use_system_appearance_for_scrollbars(context, FALSE);
    webkit_web_context_register_uri_scheme(context, "design", asked, NULL, NULL);
    webkit_security_manager_register_uri_scheme_as_secure(webkit_web_context_get_security_manager(context), "design");
    tasks = g_hash_table_new_full(g_direct_hash, g_direct_equal, NULL, g_object_unref);
    watched = g_hash_table_new(g_direct_hash, g_direct_equal);
    g_object_set(gtk_settings_get_default(), "gtk-application-prefer-dark-theme", FALSE, NULL);
}

static gboolean pump(gpointer unused) {
    design_pump(list);
    return G_SOURCE_REMOVE;
}

// As urgent as the watched files, or one that stays readable would keep it waiting for ever.
void design_gtk_post(void) { g_idle_add_full(G_PRIORITY_DEFAULT, pump, NULL, NULL); }

void design_gtk_run(void) { gtk_main(); }

void design_gtk_quit(void) { exit(0); }
