// The windows and the webview on Windows: Win32 and WebView2. The program asks through the service `design.host.Win`
// (windows.blood); what happens goes back through `design_win_event` there. Everything of the windows runs on the main
// thread; the gate and the bridges at the end have threads of their own and touch nothing else.
#define COBJMACROS
#define UNICODE
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <windowsx.h>
#include <objbase.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <shobjidl.h>
#include <wincrypt.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "WebView2.h"

void design_win_event(uint64_t list, int32_t kind, uint64_t number, const void *data, uint64_t length);
void design_pump(uint64_t list);
void design_work(uint64_t ctx);

// The kinds of `design_win_event`, as c.blood reads them; `TICK` is for windows.blood alone.
enum { ASK, SAID, LOADED, CLOSE, CHOSEN, PICTURE, RAN, TIMER, READY, TICK };
enum { MAIN, PLAYER, STUDIO };
// Our own messages, to the window that nobody sees.
enum { PUMP = WM_APP, CHOOSE };
#define TICK_TIMER ((UINT_PTR)1 << 62)
// The port of the gate, always the same: two starts shortly after each other share one browser, and have to agree about it.
#define GATE 47613

static uint64_t list, last_task;
static bool trying, dark_now, pump_held;
static int waiting;
static double studio_scale = 1;
static HWND messages;
static ICoreWebView2Environment *environment;
static struct { HWND window; ICoreWebView2Controller *controller; ICoreWebView2 *web; } shown[3];
// The requests that wait for their answer.
static struct task { uint64_t id; ICoreWebView2WebResourceRequestedEventArgs *args; ICoreWebView2Deferral *deferral; } *tasks;
static size_t task_count, task_room;
static volatile LONG outside;

static void say(int kind, uint64_t number, const void *data, size_t length) { design_win_event(list, kind, number, data, length); }

static wchar_t *wide(const char *s) {
    int n = MultiByteToWideChar(CP_UTF8, 0, s, -1, NULL, 0);
    wchar_t *w = malloc((n ? n : 1) * sizeof *w);
    w[0] = 0;
    MultiByteToWideChar(CP_UTF8, 0, s, -1, w, n);
    return w;
}
static char *narrow(const wchar_t *w) {
    int n = w ? WideCharToMultiByte(CP_UTF8, 0, w, -1, NULL, 0, NULL, NULL) : 0;
    char *s = malloc(n ? n : 1);
    s[0] = 0;
    if (n) WideCharToMultiByte(CP_UTF8, 0, w, -1, s, n, NULL, NULL);
    return s;
}
static void say_wide(int kind, uint64_t number, const wchar_t *w) {
    char *s = narrow(w);
    say(kind, number, s, strlen(s));
    free(s);
}

struct bytes { char *at; size_t length, room; };
static void more(struct bytes *to, const void *data, size_t n) {
    if (to->length + n > to->room) {
        to->room = (to->length + n) * 2 + 64;
        to->at = realloc(to->at, to->room);
    }
    memcpy(to->at + to->length, data, n);
    to->length += n;
}
// A text and the zero byte that ends it.
static void add_wide(struct bytes *to, const wchar_t *w) {
    char *s = narrow(w);
    more(to, s, strlen(s) + 1);
    free(s);
}

void design_win_copy(uint64_t from, uint8_t *into, uint64_t length) { memcpy(into, (const void *)from, length); }

// ---- the objects that the webview calls back on ----

// Each is this: the table of its functions first, then what it was made for.
struct called { const void *vtbl; LONG refs; const IID *iid; uint64_t n; bool *done; };

static HRESULT STDMETHODCALLTYPE called_query(struct called *c, REFIID iid, void **out) {
    if (!IsEqualIID(iid, &IID_IUnknown) && !IsEqualIID(iid, c->iid)) { *out = NULL; return E_NOINTERFACE; }
    *out = c;
    InterlockedIncrement(&c->refs);
    return S_OK;
}
static ULONG STDMETHODCALLTYPE called_add(struct called *c) { return InterlockedIncrement(&c->refs); }
static ULONG STDMETHODCALLTYPE called_release(struct called *c) {
    LONG left = InterlockedDecrement(&c->refs);
    if (!left) free(c);
    return left;
}
static void *called(const void *vtbl, const IID *iid, uint64_t n, bool *done) {
    struct called *c = malloc(sizeof *c);
    *c = (struct called){ vtbl, 1, iid, n, done };
    return c;
}
#define UNKNOWN (void *)called_query, (void *)called_add, (void *)called_release
#define LET(c) called_release((struct called *)(c))

// Runs the messages of the system until `done`. What the program would be called for waits until then.
static void wait_for(bool *done) {
    MSG m;
    waiting++;
    while (!*done && GetMessageW(&m, NULL, 0, 0) > 0) {
        TranslateMessage(&m);
        DispatchMessageW(&m);
    }
    waiting--;
    if (!waiting && pump_held) {
        pump_held = false;
        PostMessageW(messages, PUMP, 0, 0);
    }
}

static HRESULT STDMETHODCALLTYPE environment_made(void *self, HRESULT error, ICoreWebView2Environment *made) {
    if (made) {
        ICoreWebView2Environment_AddRef(made);
        environment = made;
    }
    *((struct called *)self)->done = true;
    return S_OK;
}
static const struct { void *query, *add, *release, *invoke; } environment_vtbl = { UNKNOWN, (void *)environment_made };

static HRESULT STDMETHODCALLTYPE controller_made(void *self, HRESULT error, ICoreWebView2Controller *made) {
    struct called *c = self;
    if (made) {
        ICoreWebView2Controller_AddRef(made);
        shown[c->n].controller = made;
    }
    *c->done = true;
    return S_OK;
}
static const struct { void *query, *add, *release, *invoke; } controller_vtbl = { UNKNOWN, (void *)controller_made };

static HRESULT STDMETHODCALLTYPE script_added(void *self, HRESULT error, LPCWSTR id) {
    *((struct called *)self)->done = true;
    return S_OK;
}
static const struct { void *query, *add, *release, *invoke; } script_vtbl = { UNKNOWN, (void *)script_added };

// ---- what the pages ask and say ----

static HRESULT STDMETHODCALLTYPE asked(void *self, ICoreWebView2 *sender, ICoreWebView2WebResourceRequestedEventArgs *args) {
    int which = (int)((struct called *)self)->n;
    ICoreWebView2WebResourceRequest *request = NULL;
    if (FAILED(ICoreWebView2WebResourceRequestedEventArgs_get_Request(args, &request))) return S_OK;
    struct bytes all = { 0 };
    LPWSTR text = NULL;
    ICoreWebView2WebResourceRequest_get_Uri(request, &text);
    add_wide(&all, text);
    CoTaskMemFree(text);
    ICoreWebView2HttpRequestHeaders *headers = NULL;
    ICoreWebView2WebResourceRequest_get_Headers(request, &headers);
    const wchar_t *const ours[] = { L"x-key", L"x-name" };
    for (int i = 0; i < 2; i++) {
        text = NULL;
        if (headers) ICoreWebView2HttpRequestHeaders_GetHeader(headers, ours[i], &text);
        add_wide(&all, text);
        CoTaskMemFree(text);
    }
    if (headers) ICoreWebView2HttpRequestHeaders_Release(headers);
    IStream *body = NULL;
    if (SUCCEEDED(ICoreWebView2WebResourceRequest_get_Content(request, &body)) && body) {
        char chunk[65536];
        ULONG n = 0;
        while (SUCCEEDED(body->lpVtbl->Read(body, chunk, sizeof chunk, &n)) && n) more(&all, chunk, n);
        IStream_Release(body);
    }
    ICoreWebView2WebResourceRequest_Release(request);
    ICoreWebView2Deferral *deferral = NULL;
    if (SUCCEEDED(ICoreWebView2WebResourceRequestedEventArgs_GetDeferral(args, &deferral))) {
        if (task_count == task_room) {
            task_room = task_room * 2 + 16;
            tasks = realloc(tasks, task_room * sizeof *tasks);
        }
        ICoreWebView2WebResourceRequestedEventArgs_AddRef(args);
        tasks[task_count++] = (struct task){ ++last_task, args, deferral };
        say(ASK, last_task * 4 + which, all.at, all.length);
    }
    free(all.at);
    return S_OK;
}
static const struct { void *query, *add, *release, *invoke; } asked_vtbl = { UNKNOWN, (void *)asked };

void design_win_respond(uint64_t id, int64_t status, const char *kind, const char *policy, const uint8_t *body, uint64_t length) {
    for (size_t i = 0; i < task_count; i++) {
        if (tasks[i].id != id) continue;
        struct task t = tasks[i];
        tasks[i] = tasks[--task_count];
        struct bytes headers = { 0 };
        more(&headers, "Content-Type: ", 14);
        more(&headers, kind, strlen(kind));
        if (*policy) {
            more(&headers, "\r\nContent-Security-Policy: ", 27);
            more(&headers, policy, strlen(policy));
        }
        more(&headers, "\r\nCache-Control: no-store", 26);
        wchar_t *all = wide(headers.at);
        IStream *stream = SHCreateMemStream(body, (UINT)length);
        ICoreWebView2WebResourceResponse *answer = NULL;
        ICoreWebView2Environment_CreateWebResourceResponse(environment, stream, (int)status, status < 400 ? L"OK" : L"Error", all, &answer);
        if (answer) {
            ICoreWebView2WebResourceRequestedEventArgs_put_Response(t.args, answer);
            ICoreWebView2WebResourceResponse_Release(answer);
        }
        ICoreWebView2Deferral_Complete(t.deferral);
        ICoreWebView2Deferral_Release(t.deferral);
        ICoreWebView2WebResourceRequestedEventArgs_Release(t.args);
        if (stream) IStream_Release(stream);
        free(all);
        free(headers.at);
        return;
    }
}

// Our own pages and nothing else: a page that was dropped on the window, or a link, goes nowhere.
static HRESULT STDMETHODCALLTYPE starting(void *self, ICoreWebView2 *sender, ICoreWebView2NavigationStartingEventArgs *args) {
    LPWSTR to = NULL;
    ICoreWebView2NavigationStartingEventArgs_get_Uri(args, &to);
    const wchar_t *ours = ((struct called *)self)->n == STUDIO ? L"http://design.localhost/still/" : L"http://design.localhost/";
    if (!to || (wcsncmp(to, ours, wcslen(ours)) && wcsncmp(to, L"about:", 6))) ICoreWebView2NavigationStartingEventArgs_put_Cancel(args, TRUE);
    CoTaskMemFree(to);
    return S_OK;
}
static const struct { void *query, *add, *release, *invoke; } starting_vtbl = { UNKNOWN, (void *)starting };

static HRESULT STDMETHODCALLTYPE new_window(void *self, ICoreWebView2 *sender, ICoreWebView2NewWindowRequestedEventArgs *args) {
    ICoreWebView2NewWindowRequestedEventArgs_put_Handled(args, TRUE);
    return S_OK;
}
static const struct { void *query, *add, *release, *invoke; } new_window_vtbl = { UNKNOWN, (void *)new_window };

static HRESULT STDMETHODCALLTYPE loaded(void *self, ICoreWebView2 *sender, ICoreWebView2NavigationCompletedEventArgs *args) {
    LPWSTR at = NULL;
    ICoreWebView2_get_Source(sender, &at);
    say_wide(LOADED, ((struct called *)self)->n, at);
    CoTaskMemFree(at);
    return S_OK;
}
static const struct { void *query, *add, *release, *invoke; } loaded_vtbl = { UNKNOWN, (void *)loaded };

static HRESULT STDMETHODCALLTYPE posted(void *self, ICoreWebView2 *sender, ICoreWebView2WebMessageReceivedEventArgs *args) {
    LPWSTR text = NULL;
    ICoreWebView2WebMessageReceivedEventArgs_TryGetWebMessageAsString(args, &text);
    say_wide(SAID, 0, text);
    CoTaskMemFree(text);
    return S_OK;
}
static const struct { void *query, *add, *release, *invoke; } posted_vtbl = { UNKNOWN, (void *)posted };

// ---- windows ----

static UINT dpi_of(HWND w) { UINT d = GetDpiForWindow(w); return d ? d : 96; }
static int in_dots(int points, UINT dpi) { return MulDiv(points, dpi, 96); }
static int frame_of(UINT dpi) { return GetSystemMetricsForDpi(SM_CXSIZEFRAME, dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi); }
// Windows 11 hides the top line of a window without a frame unless a dot or so is left.
static int top_of(UINT dpi) {
    LONG(WINAPI * version)(OSVERSIONINFOW *) = (void *)GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion");
    OSVERSIONINFOW v = { sizeof v };
    return version && !version(&v) && v.dwBuildNumber >= 22000 ? (dpi + 48) / 96 : 0;
}

static void fill(int which) {
    if (!shown[which].controller) return;
    RECT r;
    GetClientRect(shown[which].window, &r);
    ICoreWebView2Controller_put_Bounds(shown[which].controller, r);
}

// The canvas window has no frame of the system's: the page draws the bar and the buttons itself. Its sides stay, to pull at.
static void no_frame(HWND w, WPARAM wparam, LPARAM lparam) {
    RECT *r = wparam ? &((NCCALCSIZE_PARAMS *)lparam)->rgrc[0] : (RECT *)lparam;
    if (IsZoomed(w)) {
        // Over the whole screen but not over the bar of the system.
        MONITORINFO screen = { sizeof screen };
        if (!GetMonitorInfoW(MonitorFromRect(r, MONITOR_DEFAULTTONEAREST), &screen)) return;
        *r = screen.rcWork;
        for (UINT edge = ABE_LEFT; edge <= ABE_BOTTOM; edge++) {
            // A bar of the system that hides itself needs a line to come back over.
            APPBARDATA bar = { sizeof bar };
            bar.uEdge = edge;
            if (!SHAppBarMessage(ABM_GETAUTOHIDEBAR, &bar)) continue;
            if (edge == ABE_LEFT) r->left++;
            if (edge == ABE_TOP) r->top++;
            if (edge == ABE_RIGHT) r->right--;
            if (edge == ABE_BOTTOM) r->bottom--;
        }
        return;
    }
    UINT dpi = dpi_of(w);
    r->left += frame_of(dpi);
    r->top += top_of(dpi);
    r->right -= frame_of(dpi);
    r->bottom -= frame_of(dpi);
}

static LRESULT CALLBACK window_proc(HWND w, UINT message, WPARAM wparam, LPARAM lparam) {
    // Which of ours this is, known from its first message on.
    if (message == WM_NCCREATE) SetWindowLongPtrW(w, GWLP_USERDATA, (LONG_PTR)((CREATESTRUCTW *)lparam)->lpCreateParams);
    int which = (int)GetWindowLongPtrW(w, GWLP_USERDATA);
    bool ours = w == shown[which].window;
    switch (message) {
    case WM_NCCALCSIZE:
        if (which != MAIN) break;
        no_frame(w, wparam, lparam);
        return 0;
    case WM_SIZE:
        if (ours && shown[which].controller) {
            ICoreWebView2Controller_put_IsVisible(shown[which].controller, wparam != SIZE_MINIMIZED);
            fill(which);
        }
        return 0;
    case WM_MOVE:
        if (ours && shown[which].controller) ICoreWebView2Controller_NotifyParentWindowPositionChanged(shown[which].controller);
        break;
    case WM_SETFOCUS:
        if (ours && shown[which].controller) ICoreWebView2Controller_MoveFocus(shown[which].controller, COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        return 0;
    case WM_GETMINMAXINFO:
        if (which == MAIN) {
            UINT dpi = dpi_of(w);
            ((MINMAXINFO *)lparam)->ptMinTrackSize = (POINT){ in_dots(640, dpi) + 2 * frame_of(dpi), in_dots(400, dpi) + frame_of(dpi) };
            return 0;
        }
        break;
    case WM_DPICHANGED: {
        RECT *r = (RECT *)lparam;
        SetWindowPos(w, NULL, r->left, r->top, r->right - r->left, r->bottom - r->top, SWP_NOZORDER | SWP_NOACTIVATE);
        return 0;
    }
    case WM_ERASEBKGND: {
        // `--paper` in app.css: what a window shows before its page is there.
        RECT r;
        GetClientRect(w, &r);
        HBRUSH paper = CreateSolidBrush(dark_now && which == MAIN ? RGB(14, 14, 14) : RGB(255, 255, 255));
        FillRect((HDC)wparam, &r, paper);
        DeleteObject(paper);
        return 1;
    }
    case WM_CLOSE:
        // The program closes it, once the page has saved what was being typed.
        say(CLOSE, which, NULL, 0);
        return 0;
    }
    return DefWindowProcW(w, message, wparam, lparam);
}

// The webview of one of our windows, which is there when this returns.
static bool webview(int which) {
    bool done = false;
    void *made = called(&controller_vtbl, &IID_ICoreWebView2CreateCoreWebView2ControllerCompletedHandler, which, &done);
    if (SUCCEEDED(ICoreWebView2Environment_CreateCoreWebView2Controller(environment, shown[which].window, made))) wait_for(&done);
    LET(made);
    ICoreWebView2Controller *controller = shown[which].controller;
    if (!controller) return false;
    ICoreWebView2 *web = NULL;
    ICoreWebView2Controller_get_CoreWebView2(controller, &web);
    shown[which].web = web;

    ICoreWebView2Settings *settings = NULL;
    ICoreWebView2_get_Settings(web, &settings);
    ICoreWebView2Settings_put_IsStatusBarEnabled(settings, FALSE);
    ICoreWebView2Settings_put_IsZoomControlEnabled(settings, FALSE);
    ICoreWebView2Settings_put_AreDevToolsEnabled(settings, FALSE);
    ICoreWebView2Settings5 *five = NULL;
    if (SUCCEEDED(ICoreWebView2Settings_QueryInterface(settings, &IID_ICoreWebView2Settings5, (void **)&five))) {
        ICoreWebView2Settings5_put_IsPinchZoomEnabled(five, FALSE);
        ICoreWebView2Settings5_Release(five);
    }
    ICoreWebView2Settings6 *six = NULL;
    if (SUCCEEDED(ICoreWebView2Settings_QueryInterface(settings, &IID_ICoreWebView2Settings6, (void **)&six))) {
        ICoreWebView2Settings6_put_IsSwipeNavigationEnabled(six, FALSE);
        ICoreWebView2Settings6_Release(six);
    }
    ICoreWebView2Settings9 *nine = NULL;
    if (SUCCEEDED(ICoreWebView2Settings_QueryInterface(settings, &IID_ICoreWebView2Settings9, (void **)&nine))) {
        ICoreWebView2Settings9_put_IsNonClientRegionSupportEnabled(nine, TRUE);
        ICoreWebView2Settings9_Release(nine);
    }
    ICoreWebView2Settings_Release(settings);

    ICoreWebView2Controller2 *two = NULL;
    if (SUCCEEDED(ICoreWebView2Controller_QueryInterface(controller, &IID_ICoreWebView2Controller2, (void **)&two))) {
        ICoreWebView2Controller2_put_DefaultBackgroundColor(two, ((COREWEBVIEW2_COLOR){ 255, 255, 255, 255 }));
        ICoreWebView2Controller2_Release(two);
    }

    // Our own pages: `http://design.localhost/` is answered here and goes nowhere else.
    ICoreWebView2_22 *new = NULL;
    if (SUCCEEDED(ICoreWebView2_QueryInterface(web, &IID_ICoreWebView2_22, (void **)&new))) {
        ICoreWebView2_22_AddWebResourceRequestedFilterWithRequestSourceKinds(new, L"http://design.localhost/*",
            COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL);
        ICoreWebView2_22_Release(new);
    } else {
        ICoreWebView2_AddWebResourceRequestedFilter(web, L"http://design.localhost/*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
    }

    EventRegistrationToken token;
    void *c = called(&asked_vtbl, &IID_ICoreWebView2WebResourceRequestedEventHandler, which, NULL);
    ICoreWebView2_add_WebResourceRequested(web, c, &token);
    LET(c);
    c = called(&starting_vtbl, &IID_ICoreWebView2NavigationStartingEventHandler, which, NULL);
    ICoreWebView2_add_NavigationStarting(web, c, &token);
    LET(c);
    c = called(&new_window_vtbl, &IID_ICoreWebView2NewWindowRequestedEventHandler, which, NULL);
    ICoreWebView2_add_NewWindowRequested(web, c, &token);
    LET(c);
    c = called(&loaded_vtbl, &IID_ICoreWebView2NavigationCompletedEventHandler, which, NULL);
    ICoreWebView2_add_NavigationCompleted(web, c, &token);
    LET(c);
    if (which == STUDIO) {
        c = called(&posted_vtbl, &IID_ICoreWebView2WebMessageReceivedEventHandler, which, NULL);
        ICoreWebView2_add_WebMessageReceived(web, c, &token);
        LET(c);
        done = false;
        c = called(&script_vtbl, &IID_ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler, which, &done);
        if (SUCCEEDED(ICoreWebView2_AddScriptToExecuteOnDocumentCreated(web, L"window.ipc = { postMessage: s => window.chrome.webview.postMessage(s) };", c))) wait_for(&done);
        LET(c);
    }
    fill(which);
    ICoreWebView2Controller_put_IsVisible(controller, TRUE);
    return true;
}

static void make(int which, const wchar_t *name, DWORD extended, DWORD style, int x, int y, int width, int height) {
    shown[which].window = CreateWindowExW(extended, L"OctropyDesign", name, style, x, y, width, height, NULL, NULL, GetModuleHandleW(NULL), (void *)(INT_PTR)which);
}

static void navigate(int which, const char *url) {
    if (!shown[which].web) return;
    wchar_t *u = wide(url);
    ICoreWebView2_Navigate(shown[which].web, u);
    free(u);
}

void design_win_open_main(const char *name, const char *url) {
    wchar_t *title = wide(name);
    MONITORINFO screen = { sizeof screen };
    GetMonitorInfoW(MonitorFromPoint((POINT){ 0, 0 }, MONITOR_DEFAULTTOPRIMARY), &screen);
    make(MAIN, title, 0, WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN, CW_USEDEFAULT, CW_USEDEFAULT, 800, 600);
    free(title);
    HWND w = shown[MAIN].window;
    UINT dpi = dpi_of(w);
    int broad = screen.rcMonitor.right - screen.rcMonitor.left, high = screen.rcMonitor.bottom - screen.rcMonitor.top;
    // On a screen with less room it takes the whole of it, or its foot would lie behind the bar of the system.
    bool tight = broad < in_dots(1440, dpi) || high < in_dots(960, dpi);
    int cw = tight ? broad * 4 / 5 : in_dots(1440, dpi), ch = tight ? high * 4 / 5 : in_dots(900, dpi);
    int outer = cw + 2 * frame_of(dpi), tall = ch + frame_of(dpi) + top_of(dpi);
    int x = screen.rcWork.left + (screen.rcWork.right - screen.rcWork.left - outer) / 2;
    int y = screen.rcWork.top + (screen.rcWork.bottom - screen.rcWork.top - tall) / 2;
    // A test stays under everything and never takes the keyboard.
    SetWindowPos(w, trying ? HWND_BOTTOM : HWND_TOP, x > screen.rcWork.left ? x : screen.rcWork.left, y > screen.rcWork.top ? y : screen.rcWork.top,
        outer, tall, SWP_FRAMECHANGED | SWP_NOACTIVATE);
    ShowWindow(w, tight ? SW_SHOWMAXIMIZED : trying ? SW_SHOWNOACTIVATE : SW_SHOW);
    if (trying) SetWindowPos(w, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    if (!webview(MAIN)) return;
    if (!trying) ICoreWebView2Controller_MoveFocus(shown[MAIN].controller, COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    navigate(MAIN, url);
}

void design_win_open_player(const char *name, const char *url) {
    if (!shown[PLAYER].window) {
        wchar_t *title = wide(name);
        make(PLAYER, title, 0, WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN, CW_USEDEFAULT, CW_USEDEFAULT, 800, 600);
        free(title);
        HWND w = shown[PLAYER].window;
        UINT dpi = dpi_of(w);
        RECT r = { 0, 0, in_dots(1200, dpi), in_dots(860, dpi) };
        AdjustWindowRectExForDpi(&r, WS_OVERLAPPEDWINDOW, FALSE, 0, dpi);
        SetWindowPos(w, trying ? HWND_BOTTOM : HWND_TOP, 0, 0, r.right - r.left, r.bottom - r.top, SWP_NOMOVE | SWP_NOACTIVATE);
        ShowWindow(w, trying ? SW_SHOWNOACTIVATE : SW_SHOW);
        if (!webview(PLAYER)) return;
    } else if (!trying) SetForegroundWindow(shown[PLAYER].window);
    navigate(PLAYER, url);
}

// Windows draws nothing in a window that is hidden; so it stands beside every screen.
void design_win_open_studio(void) {
    if (shown[STUDIO].window) return;
    make(STUDIO, L"", WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, WS_POPUP, -30000, -30000, 800, 600);
    ShowWindow(shown[STUDIO].window, SW_SHOWNOACTIVATE);
    webview(STUDIO);
}

void design_win_close(int32_t which) {
    if (!shown[which].window) return;
    HWND w = shown[which].window;
    if (shown[which].controller) {
        ICoreWebView2Controller_Close(shown[which].controller);
        ICoreWebView2_Release(shown[which].web);
        ICoreWebView2Controller_Release(shown[which].controller);
    }
    shown[which].window = NULL;
    shown[which].controller = NULL;
    shown[which].web = NULL;
    DestroyWindow(w);
}

void design_win_load(int32_t which, const char *url) { navigate(which, url); }

static HRESULT STDMETHODCALLTYPE ran(void *self, HRESULT error, LPCWSTR result) {
    say_wide(RAN, ((struct called *)self)->n, SUCCEEDED(error) && result ? result : L"null");
    return S_OK;
}
static const struct { void *query, *add, *release, *invoke; } ran_vtbl = { UNKNOWN, (void *)ran };

void design_win_eval(int32_t which, const char *script) {
    if (!shown[which].web) return;
    wchar_t *s = wide(script);
    ICoreWebView2_ExecuteScript(shown[which].web, s, NULL);
    free(s);
}

void design_win_ask_eval(int32_t which, const char *script, uint64_t tag) {
    if (!shown[which].web) return;
    wchar_t *s = wide(script);
    void *c = called(&ran_vtbl, &IID_ICoreWebView2ExecuteScriptCompletedHandler, tag, NULL);
    ICoreWebView2_ExecuteScript(shown[which].web, s, c);
    LET(c);
    free(s);
}

void design_win_title(const char *text) {
    if (!shown[MAIN].window) return;
    wchar_t *t = wide(text);
    SetWindowTextW(shown[MAIN].window, t);
    free(t);
}

void design_win_theme(const char *look, bool dark) {
    if (!strcmp(look, "system")) {
        DWORD light = 1, size = sizeof light;
        RegGetValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", L"AppsUseLightTheme", RRF_RT_REG_DWORD, NULL, &light, &size);
        dark = !light;
    }
    dark_now = dark;
    if (shown[MAIN].window) InvalidateRect(shown[MAIN].window, NULL, TRUE);
}

void design_win_window(const char *what) {
    HWND w = shown[MAIN].window;
    if (!w) return;
    if (!strcmp(what, "zoom")) { ShowWindow(w, IsZoomed(w) ? SW_RESTORE : SW_MAXIMIZE); return; }
    if (!strcmp(what, "small")) { ShowWindow(w, SW_MINIMIZE); return; }
    static const struct { const char *name; WPARAM hit; } edges[] = {
        { "n", HTTOP }, { "s", HTBOTTOM }, { "e", HTRIGHT }, { "w", HTLEFT },
        { "ne", HTTOPRIGHT }, { "nw", HTTOPLEFT }, { "se", HTBOTTOMRIGHT }, { "sw", HTBOTTOMLEFT } };
    WPARAM hit = HTCAPTION;
    for (int i = 0; i < 8; i++)
        if (!strcmp(what, edges[i].name)) hit = edges[i].hit;
    // The system takes it from here, as if the frame had been taken hold of.
    POINT at;
    GetCursorPos(&at);
    ReleaseCapture();
    PostMessageW(w, WM_NCLBUTTONDOWN, hit, MAKELPARAM(at.x, at.y));
}

void design_win_front(void) {
    HWND w = shown[MAIN].window;
    if (!w) return;
    if (IsIconic(w)) ShowWindow(w, SW_RESTORE);
    // Who was asked by a second start of us is not the program the system lets take the front, until it has had a key: Alt,
    // which does nothing by itself.
    if (!trying && !SetForegroundWindow(w)) {
        INPUT alt[2] = { { .type = INPUT_KEYBOARD, .ki = { .wVk = VK_LMENU } }, { .type = INPUT_KEYBOARD, .ki = { .wVk = VK_LMENU, .dwFlags = KEYEVENTF_KEYUP } } };
        SendInput(2, alt, sizeof *alt);
        SetForegroundWindow(w);
    }
}

void design_win_fullscreen(void) {
    static WINDOWPLACEMENT before = { sizeof before };
    HWND w = shown[PLAYER].window;
    if (!w) return;
    LONG_PTR style = GetWindowLongPtrW(w, GWL_STYLE);
    MONITORINFO screen = { sizeof screen };
    if ((style & WS_CAPTION) && GetWindowPlacement(w, &before) && GetMonitorInfoW(MonitorFromWindow(w, MONITOR_DEFAULTTOPRIMARY), &screen)) {
        SetWindowLongPtrW(w, GWL_STYLE, style & ~WS_OVERLAPPEDWINDOW);
        SetWindowPos(w, HWND_TOP, screen.rcMonitor.left, screen.rcMonitor.top, screen.rcMonitor.right - screen.rcMonitor.left,
            screen.rcMonitor.bottom - screen.rcMonitor.top, SWP_FRAMECHANGED | (trying ? SWP_NOACTIVATE : 0));
    } else {
        SetWindowLongPtrW(w, GWL_STYLE, style | WS_OVERLAPPEDWINDOW);
        SetWindowPlacement(w, &before);
        SetWindowPos(w, NULL, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    }
}

// ---- the system's window for files ----

struct choice { uint64_t tag; int mode; wchar_t *name, *kinds; };

// Mode 0: files to open; 1: a name to save under; 2: a folder.
void design_win_choose(uint64_t tag, int32_t mode, const char *name, const char *kinds) {
    struct choice *c = malloc(sizeof *c);
    *c = (struct choice){ tag, mode, wide(name), wide(kinds) };
    // Later, so that the program is not held up in the middle of a step while it is open.
    PostMessageW(messages, CHOOSE, 0, (LPARAM)c);
}

static void add_item(struct bytes *to, IShellItem *item) {
    LPWSTR path = NULL;
    if (SUCCEEDED(IShellItem_GetDisplayName(item, SIGDN_FILESYSPATH, &path))) add_wide(to, path);
    CoTaskMemFree(path);
}

static void choose(struct choice *c) {
    struct bytes all = { 0 };
    IFileDialog *d = NULL;
    if (SUCCEEDED(CoCreateInstance(c->mode == 1 ? &CLSID_FileSaveDialog : &CLSID_FileOpenDialog, NULL, CLSCTX_INPROC_SERVER, &IID_IFileDialog, (void **)&d))) {
        DWORD options = 0;
        IFileDialog_GetOptions(d, &options);
        options |= FOS_FORCEFILESYSTEM | (c->mode == 2 ? FOS_PICKFOLDERS : c->mode == 0 ? FOS_ALLOWMULTISELECT : FOS_OVERWRITEPROMPT);
        IFileDialog_SetOptions(d, options);
        // "design, png" as *.design;*.png.
        wchar_t spec[512] = L"", first[64] = L"", *next = NULL, *copy = _wcsdup(c->kinds);
        for (wchar_t *k = wcstok_s(copy, L", ", &next); k; k = wcstok_s(NULL, L", ", &next)) {
            if (!first[0]) wcsncpy_s(first, 64, k, _TRUNCATE);
            if (spec[0]) wcsncat_s(spec, 512, L";", _TRUNCATE);
            wcsncat_s(spec, 512, L"*.", _TRUNCATE);
            wcsncat_s(spec, 512, k, _TRUNCATE);
        }
        free(copy);
        COMDLG_FILTERSPEC filter = { c->kinds, spec };
        if (spec[0]) IFileDialog_SetFileTypes(d, 1, &filter);
        if (c->mode == 1) {
            IFileDialog_SetFileName(d, c->name);
            if (first[0]) IFileDialog_SetDefaultExtension(d, first);
        }
        if (SUCCEEDED(IFileDialog_Show(d, shown[MAIN].window))) {
            IFileOpenDialog *open = NULL;
            IShellItem *item = NULL;
            IShellItemArray *items = NULL;
            if (c->mode == 0 && SUCCEEDED(IFileDialog_QueryInterface(d, &IID_IFileOpenDialog, (void **)&open))) {
                DWORD n = 0;
                if (SUCCEEDED(IFileOpenDialog_GetResults(open, &items))) IShellItemArray_GetCount(items, &n);
                for (DWORD i = 0; i < n; i++)
                    if (SUCCEEDED(IShellItemArray_GetItemAt(items, i, &item))) {
                        add_item(&all, item);
                        IShellItem_Release(item);
                    }
                if (items) IShellItemArray_Release(items);
                IFileOpenDialog_Release(open);
            } else if (SUCCEEDED(IFileDialog_GetResult(d, &item))) {
                add_item(&all, item);
                IShellItem_Release(item);
            }
        }
        IFileDialog_Release(d);
    }
    say(CHOSEN, c->tag, all.at, all.length);
    free(all.at);
    free(c->name);
    free(c->kinds);
    free(c);
}

// ---- pictures and PDFs of the studio's page ----

void design_win_studio_size(double width, double height, double scale) {
    if (!shown[STUDIO].window) return;
    studio_scale = scale;
    UINT dpi = dpi_of(shown[STUDIO].window);
    SetWindowPos(shown[STUDIO].window, NULL, 0, 0, (int)(width * dpi / 96 + 0.5), (int)(height * dpi / 96 + 0.5), SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
    fill(STUDIO);
}

// The answer is {"data": "..."} in base64; an empty one says that it did not work.
static HRESULT STDMETHODCALLTYPE drawn(void *self, HRESULT error, LPCWSTR result) {
    uint64_t tag = ((struct called *)self)->n;
    const wchar_t *from = SUCCEEDED(error) && result ? wcsstr(result, L"\"data\":\"") : NULL;
    BYTE *out = NULL;
    DWORD length = 0;
    if (from) {
        from += 8;
        const wchar_t *end = wcschr(from, L'"');
        DWORD n = end ? (DWORD)(end - from) : 0;
        if (n && CryptStringToBinaryW(from, n, CRYPT_STRING_BASE64, NULL, &length, NULL, NULL)) {
            out = malloc(length);
            if (!CryptStringToBinaryW(from, n, CRYPT_STRING_BASE64, out, &length, NULL, NULL)) length = 0;
        }
    }
    say(PICTURE, tag, out, out ? length : 0);
    free(out);
    return S_OK;
}
static const struct { void *query, *add, *release, *invoke; } drawn_vtbl = { UNKNOWN, (void *)drawn };

static HRESULT STDMETHODCALLTYPE ignored(void *self, HRESULT error, LPCWSTR result) { return S_OK; }
static const struct { void *query, *add, *release, *invoke; } ignored_vtbl = { UNKNOWN, (void *)ignored };

static void devtools(const wchar_t *what, const wchar_t *how, const void *vtbl, uint64_t tag) {
    void *c = called(vtbl, &IID_ICoreWebView2CallDevToolsProtocolMethodCompletedHandler, tag, NULL);
    ICoreWebView2_CallDevToolsProtocolMethod(shown[STUDIO].web, what, how, c);
    LET(c);
}
// Nothing behind the page, so that a frame without a colour of its own stays see-through.
static void see_through(void) { devtools(L"Emulation.setDefaultBackgroundColorOverride", L"{\"color\":{\"r\":0,\"g\":0,\"b\":0,\"a\":0}}", &ignored_vtbl, 0); }

void design_win_snapshot(double x, double y, double w, double h, double width, uint64_t tag) {
    if (!shown[STUDIO].web) { say(PICTURE, tag, NULL, 0); return; }
    wchar_t how[512];
    _snwprintf_s(how, 512, _TRUNCATE, L"{\"format\":\"png\",\"captureBeyondViewport\":true,\"clip\":{\"x\":%.17g,\"y\":%.17g,\"width\":%.17g,\"height\":%.17g,\"scale\":%.17g}}",
        x, y, w, h, studio_scale * 96 / dpi_of(shown[STUDIO].window));
    see_through();
    devtools(L"Page.captureScreenshot", how, &drawn_vtbl, tag);
}

// The page of paper is as large as the frame; a dot of the screen is 1/96 inch.
void design_win_pdf(double w, double h, uint64_t tag) {
    if (!shown[STUDIO].web) { say(PICTURE, tag, NULL, 0); return; }
    wchar_t how[512];
    _snwprintf_s(how, 512, _TRUNCATE, L"{\"printBackground\":true,\"paperWidth\":%.17g,\"paperHeight\":%.17g,\"marginTop\":0,\"marginBottom\":0,\"marginLeft\":0,\"marginRight\":0,\"pageRanges\":\"1\"}",
        w / 96, h / 96);
    see_through();
    devtools(L"Page.printToPDF", how, &drawn_vtbl, tag);
}

// ---- time, files and the rest of the system ----

void design_win_after(uint64_t ms, uint64_t tag) { SetTimer(messages, (UINT_PTR)tag + 1, (UINT)ms, NULL); }

// `TICK` every so many milliseconds, to look at the sockets; 0 for no more.
void design_win_tick(uint64_t ms) {
    if (ms) SetTimer(messages, TICK_TIMER, (UINT)ms, NULL);
    else KillTimer(messages, TICK_TIMER);
}

bool design_win_trash(const char *path) {
    wchar_t *w = wide(path);
    size_t n = wcslen(w);
    wchar_t *from = calloc(n + 2, sizeof *from);
    for (size_t i = 0; i < n; i++) from[i] = w[i] == L'/' ? L'\\' : w[i];
    SHFILEOPSTRUCTW how = { 0 };
    how.wFunc = FO_DELETE;
    how.pFrom = from;
    how.fFlags = FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT;
    bool done = SHFileOperationW(&how) == 0;
    free(from);
    free(w);
    return done;
}

void design_win_open_web(const char *url) {
    wchar_t *w = wide(url);
    ShellExecuteW(NULL, L"open", w, NULL, NULL, SW_SHOWNORMAL);
    free(w);
}

// 0: where documents go; 1: where programs keep their own things; 2: the fonts of the system. Gives the length, 0 when
// the system names none.
uint64_t design_win_folder(int32_t which, char *into, uint64_t room) {
    PWSTR folder = NULL;
    uint64_t n = 0;
    if (SUCCEEDED(SHGetKnownFolderPath(which == 0 ? &FOLDERID_Documents : which == 1 ? &FOLDERID_LocalAppData : &FOLDERID_Fonts, 0, NULL, &folder))) {
        char *s = narrow(folder);
        n = strlen(s);
        if (n <= room) memcpy(into, s, n);
        free(s);
    }
    CoTaskMemFree(folder);
    return n;
}

uint64_t design_win_born(const char *path) {
    wchar_t *w = wide(path);
    WIN32_FILE_ATTRIBUTE_DATA about;
    bool there = GetFileAttributesExW(w, GetFileExInfoStandard, &about);
    free(w);
    if (!there) return 0;
    ULONGLONG at = (ULONGLONG)about.ftCreationTime.dwHighDateTime << 32 | about.ftCreationTime.dwLowDateTime;
    // From hundreds of nanoseconds since 1601.
    return at > 116444736000000000ULL ? (at - 116444736000000000ULL) / 10000000 : 0;
}

static DWORD WINAPI work(void *ctx) {
    design_work((uint64_t)(uintptr_t)ctx);
    return 0;
}

static void apart(LPTHREAD_START_ROUTINE run, void *with) {
    HANDLE t = CreateThread(NULL, 0, run, with, 0, NULL);
    if (t) CloseHandle(t);
}

void design_win_later(uint64_t ctx) { apart(work, (void *)(uintptr_t)ctx); }

// ---- the gate ----

// Windows's webview already opens a connection before it asks whether a frame may go there, and the address alone tells
// something. So everything it wants from outside goes through this gate, which is shut unless a canvas is open that may load
// from the internet.
void design_win_outside(bool may) { InterlockedExchange(&outside, may); }

static SOCKET listen_on(u_short port, u_short *got) {
    SOCKET ear = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    struct sockaddr_in at = { .sin_family = AF_INET, .sin_port = htons(port) };
    at.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    int size = sizeof at;
    if (ear == INVALID_SOCKET) return ear;
    if (bind(ear, (struct sockaddr *)&at, size) || listen(ear, 64) || getsockname(ear, (struct sockaddr *)&at, &size)) {
        closesocket(ear);
        return INVALID_SOCKET;
    }
    if (got) *got = ntohs(at.sin_port);
    return ear;
}

static bool send_all(SOCKET to, const char *data, int n) {
    while (n > 0) {
        int went = send(to, data, n, 0);
        if (went <= 0) return false;
        data += went;
        n -= went;
    }
    return true;
}
static bool send_text(SOCKET to, const char *text) { return send_all(to, text, (int)strlen(text)); }

// "CONNECT host:port HTTP/1.1", and from then on whatever they say to each other. Nothing but that: only https.
static DWORD WINAPI through(void *with) {
    SOCKET near_ = (SOCKET)(uintptr_t)with, far_ = INVALID_SOCKET;
    DWORD patience = 10000;
    setsockopt(near_, SOL_SOCKET, SO_RCVTIMEO, (const char *)&patience, sizeof patience);
    char head[8193];
    int n = 0;
    while (n < 8192 && recv(near_, head + n, 1, 0) == 1) {
        n++;
        if (n >= 4 && !memcmp(head + n - 4, "\r\n\r\n", 4)) break;
    }
    head[n] = 0;
    if (strncmp(head, "CONNECT ", 8)) {
        send_text(near_, "HTTP/1.1 403 Only https\r\n\r\n");
        goto done;
    }
    char *host = head + 8, *end = strchr(host, ' ');
    if (end) *end = 0;
    char *port = strrchr(host, ':');
    struct addrinfo hints = { .ai_family = AF_UNSPEC, .ai_socktype = SOCK_STREAM }, *found = NULL;
    if (port) {
        *port++ = 0;
        if (*host == '[' && host[strlen(host) - 1] == ']') {
            host[strlen(host) - 1] = 0;
            host++;
        }
        getaddrinfo(host, port, &hints, &found);
    }
    for (struct addrinfo *a = found; a; a = a->ai_next) {
        far_ = socket(a->ai_family, a->ai_socktype, a->ai_protocol);
        if (far_ != INVALID_SOCKET && !connect(far_, a->ai_addr, (int)a->ai_addrlen)) break;
        if (far_ != INVALID_SOCKET) closesocket(far_);
        far_ = INVALID_SOCKET;
    }
    if (found) freeaddrinfo(found);
    if (far_ == INVALID_SOCKET) {
        send_text(near_, "HTTP/1.1 502 Not there\r\n\r\n");
        goto done;
    }
    send_text(near_, "HTTP/1.1 200 Go on\r\n\r\n");
    for (;;) {
        fd_set reading;
        FD_ZERO(&reading);
        FD_SET(near_, &reading);
        FD_SET(far_, &reading);
        if (select(0, &reading, NULL, NULL, NULL) <= 0) break;
        char data[16384];
        SOCKET from = FD_ISSET(near_, &reading) ? near_ : far_;
        int got = recv(from, data, sizeof data, 0);
        if (got <= 0 || !send_all(from == near_ ? far_ : near_, data, got)) break;
    }
done:
    closesocket(near_);
    if (far_ != INVALID_SOCKET) closesocket(far_);
    return 0;
}

static DWORD WINAPI gate(void *unused) {
    for (;;) {
        // An earlier start of ours may still be leaving. As long as nobody stands here nothing gets out at all.
        SOCKET ear = listen_on(GATE, NULL);
        while (ear != INVALID_SOCKET) {
            SOCKET one = accept(ear, NULL, NULL);
            if (one == INVALID_SOCKET) break;
            if (outside) apart(through, (void *)(uintptr_t)one);
            else closesocket(one);
        }
        if (ear != INVALID_SOCKET) closesocket(ear);
        Sleep(2000);
    }
}

// ---- bridges ----

// What Blood cannot read or wait for on Windows (a named pipe; standard input) is carried to a socket on this computer: one
// caller, who has to begin with the word, and then both ways until one of them ends.
struct bridge { SOCKET ear, near_; HANDLE from, to; bool overlapped; char word[80]; };

// One read or write of a handle, also of one that was opened for overlapping.
static DWORD transfer(HANDLE h, bool overlapped, bool writing, char *data, DWORD n) {
    OVERLAPPED one = { 0 };
    DWORD done = 0;
    if (overlapped) one.hEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
    BOOL going = writing ? WriteFile(h, data, n, overlapped ? NULL : &done, overlapped ? &one : NULL)
                         : ReadFile(h, data, n, overlapped ? NULL : &done, overlapped ? &one : NULL);
    if (overlapped) {
        if (!going && GetLastError() != ERROR_IO_PENDING) done = 0;
        else if (!GetOverlappedResult(h, &one, &done, TRUE)) done = 0;
        CloseHandle(one.hEvent);
    } else if (!going) done = 0;
    return done;
}

static DWORD WINAPI carry_in(void *with) {
    struct bridge *b = with;
    char data[65536];
    DWORD n;
    while ((n = transfer(b->from, b->overlapped, false, data, sizeof data)))
        if (!send_all(b->near_, data, (int)n)) break;
    shutdown(b->near_, SD_SEND);
    return 0;
}

static DWORD WINAPI crossing(void *with) {
    struct bridge *b = with;
    char data[65536];
    size_t want = strlen(b->word) + 1, have = 0;
    b->near_ = accept(b->ear, NULL, NULL);
    closesocket(b->ear);
    if (b->near_ == INVALID_SOCKET) return 0;
    while (have < want) {
        int got = recv(b->near_, data + have, (int)(want - have), 0);
        if (got <= 0) break;
        have += got;
    }
    if (have == want && !memcmp(data, b->word, want - 1) && data[want - 1] == '\n') {
        HANDLE reading = CreateThread(NULL, 0, carry_in, b, 0, NULL);
        if (b->to) {
            int got;
            while ((got = recv(b->near_, data, sizeof data, 0)) > 0) {
                for (int sent = 0; sent < got;) {
                    DWORD n = transfer(b->to, b->overlapped, true, data + sent, got - sent);
                    if (!n) goto ended;
                    sent += n;
                }
            }
        ended:
            CancelIoEx(b->from, NULL);
        }
        if (reading) {
            WaitForSingleObject(reading, INFINITE);
            CloseHandle(reading);
        }
    }
    closesocket(b->near_);
    if (b->to) CloseHandle(b->to);
    free(b);
    return 0;
}

// The port to call, for the pipe at `path`, or with no path for standard input; 0 when it cannot be had.
uint64_t design_win_bridge(const char *path, const char *word) {
    WSADATA wsa;
    WSAStartup(MAKEWORD(2, 2), &wsa);
    struct bridge *b = calloc(1, sizeof *b);
    strncpy_s(b->word, sizeof b->word, word, _TRUNCATE);
    if (*path) {
        wchar_t *p = wide(path);
        b->from = b->to = CreateFileW(p, GENERIC_READ | GENERIC_WRITE, 0, NULL, OPEN_EXISTING, FILE_FLAG_OVERLAPPED, NULL);
        free(p);
        b->overlapped = true;
    } else b->from = GetStdHandle(STD_INPUT_HANDLE);
    u_short port = 0;
    b->ear = b->from && b->from != INVALID_HANDLE_VALUE ? listen_on(0, &port) : INVALID_SOCKET;
    if (b->ear == INVALID_SOCKET) {
        if (b->to && b->to != INVALID_HANDLE_VALUE) CloseHandle(b->to);
        free(b);
        return 0;
    }
    apart(crossing, b);
    return port;
}

// ---- the application ----

static LRESULT CALLBACK messages_proc(HWND w, UINT message, WPARAM wparam, LPARAM lparam) {
    switch (message) {
    case PUMP:
        // Not from inside a wait of our own: the program may be in the middle of a step.
        if (waiting) pump_held = true;
        else design_pump(list);
        return 0;
    case CHOOSE:
        choose((struct choice *)lparam);
        return 0;
    case WM_TIMER:
        if (wparam == TICK_TIMER) say(TICK, 0, NULL, 0);
        else {
            KillTimer(w, wparam);
            say(TIMER, (uint64_t)wparam - 1, NULL, 0);
        }
        return 0;
    }
    return DefWindowProcW(w, message, wparam, lparam);
}

// Where the webview keeps its own things: with ours, not beside the program.
static void data_folder(wchar_t *out, size_t room) {
    wchar_t at[MAX_PATH] = L"";
    if (GetEnvironmentVariableW(L"DESIGN_HOME", at, MAX_PATH)) _snwprintf_s(out, room, _TRUNCATE, L"%ls\\.own\\webview", at);
    else {
        GetEnvironmentVariableW(L"LOCALAPPDATA", at, MAX_PATH);
        _snwprintf_s(out, room, _TRUNCATE, L"%ls\\Octropy Design\\webview", at);
    }
}

void design_win_begin(uint64_t the_list, bool is_trying) {
    list = the_list;
    trying = is_trying;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    OleInitialize(NULL);
    WSADATA wsa;
    WSAStartup(MAKEWORD(2, 2), &wsa);
    HINSTANCE self = GetModuleHandleW(NULL);
    // The icon stands beside the program.
    wchar_t path[MAX_PATH] = L"";
    GetModuleFileNameW(NULL, path, MAX_PATH);
    wchar_t *slash = wcsrchr(path, L'\\');
    if (slash) wcscpy_s(slash + 1, MAX_PATH - (slash + 1 - path), L"icon.ico");
    WNDCLASSEXW ours = { sizeof ours };
    ours.lpfnWndProc = window_proc;
    ours.hInstance = self;
    ours.hCursor = LoadCursorW(NULL, IDC_ARROW);
    ours.hIcon = LoadImageW(NULL, path, IMAGE_ICON, 0, 0, LR_LOADFROMFILE | LR_DEFAULTSIZE);
    ours.lpszClassName = L"OctropyDesign";
    RegisterClassExW(&ours);
    WNDCLASSEXW unseen = { sizeof unseen };
    unseen.lpfnWndProc = messages_proc;
    unseen.hInstance = self;
    unseen.lpszClassName = L"OctropyDesignMessages";
    RegisterClassExW(&unseen);
    messages = CreateWindowExW(0, unseen.lpszClassName, L"", 0, 0, 0, 0, 0, HWND_MESSAGE, NULL, self, NULL);

    apart(gate, NULL);
    // The webview's only way out is the gate, also for what stands on this computer.
    wchar_t words[256];
    _snwprintf_s(words, 256, _TRUNCATE, L"--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required "
        L"--proxy-server=127.0.0.1:%d --proxy-bypass-list=<-loopback>", GATE);
    SetEnvironmentVariableW(L"WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", words);
    wchar_t folder[MAX_PATH * 2];
    data_folder(folder, MAX_PATH * 2);
    bool done = false;
    void *made = called(&environment_vtbl, &IID_ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler, 0, &done);
    if (SUCCEEDED(CreateCoreWebView2EnvironmentWithOptions(NULL, folder, NULL, made))) wait_for(&done);
    LET(made);
    if (!environment) {
        if (!trying)
            MessageBoxW(NULL, L"Octropy Design needs Microsoft's WebView2, which belongs to Windows 10 and 11. Install it from microsoft.com and open this again.",
                L"Octropy Design", MB_ICONERROR);
        ExitProcess(1);
    }
}

void design_win_post(void) { PostMessageW(messages, PUMP, 0, 0); }

void design_win_run(void) {
    MSG m;
    while (GetMessageW(&m, NULL, 0, 0) > 0) {
        TranslateMessage(&m);
        DispatchMessageW(&m);
    }
}

void design_win_quit(void) {
    for (int i = 0; i < 3; i++) design_win_close(i);
    ExitProcess(0);
}
