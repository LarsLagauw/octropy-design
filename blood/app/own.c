// Our own pages and files, inside the program, so that it needs nothing beside it.
#include <stddef.h>
#include <string.h>

static const unsigned char index_html[] = {
#embed "../../web/index.html"
};
static const unsigned char player_html[] = {
#embed "../../web/player.html"
};
static const unsigned char inspect_js[] = {
#embed "../../web/inspect.js"
};
static const unsigned char icons_bin[] = {
#embed "../../web/icons.bin"
};
static const unsigned char app_css[] = {
#embed "../../web/app.css"
};
static const unsigned char frame_js[] = {
#embed "../../web/frame.js"
};
static const unsigned char fonts_inter_woff2[] = {
#embed "../../web/fonts/inter.woff2"
};
static const unsigned char fonts_geist_mono_woff2[] = {
#embed "../../web/fonts/geist-mono.woff2"
};
static const unsigned char app_js[] = {
#embed "../../web/app.js"
};
static const unsigned char base_js[] = {
#embed "../../web/base.js"
};
static const unsigned char view_js[] = {
#embed "../../web/view.js"
};
static const unsigned char pick_js[] = {
#embed "../../web/pick.js"
};
static const unsigned char hands_js[] = {
#embed "../../web/hands.js"
};
static const unsigned char guides_js[] = {
#embed "../../web/guides.js"
};
static const unsigned char path_js[] = {
#embed "../../web/path.js"
};
static const unsigned char edits_js[] = {
#embed "../../web/edits.js"
};
static const unsigned char commands_js[] = {
#embed "../../web/commands.js"
};
static const unsigned char layers_js[] = {
#embed "../../web/layers.js"
};
static const unsigned char fields_js[] = {
#embed "../../web/fields.js"
};
static const unsigned char design_js[] = {
#embed "../../web/design.js"
};
static const unsigned char sizes_js[] = {
#embed "../../web/sizes.js"
};
static const unsigned char icons_js[] = {
#embed "../../web/icons.js"
};
static const unsigned char parts_js[] = {
#embed "../../web/parts.js"
};
static const unsigned char tokens_js[] = {
#embed "../../web/tokens.js"
};
static const unsigned char play_js[] = {
#embed "../../web/play.js"
};
static const unsigned char together_js[] = {
#embed "../../web/together.js"
};
static const unsigned char files_js[] = {
#embed "../../web/files.js"
};
static const unsigned char export_js[] = {
#embed "../../web/export.js"
};
static const unsigned char import_js[] = {
#embed "../../web/import.js"
};
static const unsigned char fonts_js[] = {
#embed "../../web/fonts.js"
};
static const unsigned char find_js[] = {
#embed "../../web/find.js"
};
static const unsigned char crop_js[] = {
#embed "../../web/crop.js"
};
static const unsigned char history_js[] = {
#embed "../../web/history.js"
};
static const unsigned char agents_js[] = {
#embed "../../web/agents.js"
};
static const unsigned char player_js[] = {
#embed "../../web/player.js"
};
static const unsigned char run_js[] = {
#embed "../../web/run.js"
};
static const unsigned char comments_js[] = {
#embed "../../web/comments.js"
};
static const unsigned char guide_md[] = {
#embed "guide.md"
};

static const unsigned char tools_txt[] = {
#embed "tools.txt"
};

static const struct { const char *name; const unsigned char *bytes; size_t size; } all[] = {
    { "index.html", index_html, sizeof index_html },
    { "player.html", player_html, sizeof player_html },
    { "inspect.js", inspect_js, sizeof inspect_js },
    { "icons.bin", icons_bin, sizeof icons_bin },
    { "app.css", app_css, sizeof app_css },
    { "frame.js", frame_js, sizeof frame_js },
    { "fonts/inter.woff2", fonts_inter_woff2, sizeof fonts_inter_woff2 },
    { "fonts/geist-mono.woff2", fonts_geist_mono_woff2, sizeof fonts_geist_mono_woff2 },
    { "app.js", app_js, sizeof app_js },
    { "base.js", base_js, sizeof base_js },
    { "view.js", view_js, sizeof view_js },
    { "pick.js", pick_js, sizeof pick_js },
    { "hands.js", hands_js, sizeof hands_js },
    { "guides.js", guides_js, sizeof guides_js },
    { "path.js", path_js, sizeof path_js },
    { "edits.js", edits_js, sizeof edits_js },
    { "commands.js", commands_js, sizeof commands_js },
    { "layers.js", layers_js, sizeof layers_js },
    { "fields.js", fields_js, sizeof fields_js },
    { "design.js", design_js, sizeof design_js },
    { "sizes.js", sizes_js, sizeof sizes_js },
    { "icons.js", icons_js, sizeof icons_js },
    { "parts.js", parts_js, sizeof parts_js },
    { "tokens.js", tokens_js, sizeof tokens_js },
    { "play.js", play_js, sizeof play_js },
    { "together.js", together_js, sizeof together_js },
    { "files.js", files_js, sizeof files_js },
    { "export.js", export_js, sizeof export_js },
    { "import.js", import_js, sizeof import_js },
    { "fonts.js", fonts_js, sizeof fonts_js },
    { "find.js", find_js, sizeof find_js },
    { "crop.js", crop_js, sizeof crop_js },
    { "history.js", history_js, sizeof history_js },
    { "agents.js", agents_js, sizeof agents_js },
    { "player.js", player_js, sizeof player_js },
    { "run.js", run_js, sizeof run_js },
    { "comments.js", comments_js, sizeof comments_js },
    { "guide.md", guide_md, sizeof guide_md },
    { "tools.txt", tools_txt, sizeof tools_txt },
};

/// The size of the file of this name, or -1; when it fits it is copied into `out`.
long long design_own(const char *name, unsigned char *out, size_t room) {
    for (size_t i = 0; i < sizeof all / sizeof all[0]; i++) {
        if (strcmp(all[i].name, name) != 0) continue;
        if (all[i].size <= room) memcpy(out, all[i].bytes, all[i].size);
        return (long long)all[i].size;
    }
    return -1;
}
