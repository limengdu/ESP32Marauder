#include "bench.h"
#include "layers.h"
#include "display.h"
#include "esp_heap_caps.h"
#include "esp_err.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include <stdio.h>
#include <string.h>

static unsigned step, updates, changed, window_frames;
static int64_t begin, sum_tick, sum_touch, sum_draw;
static uint16_t *pixels;
static bool capture;

void bench_draw_strip(int y0, int y1, const uint16_t *src)
{
    if (capture && y0 >= 0 && y1 <= HEIGHT && y0 < y1) {
        memcpy(pixels + y0 * WIDTH, src, (y1 - y0) * WIDTH * 2);
    }
    changed = 1;
}

void bench_init(void)
{
    pixels = heap_caps_malloc(PIXELS*2, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    ESP_ERROR_CHECK(pixels ? ESP_OK : ESP_ERR_NO_MEM);
    capture = true;
}

bool bench_input(int *x, int *y)
{
    // Open and return from all twelve cards in reading order.
    if (step >= 80 && step < 80 + 6*32) {
        int n=(step-80)/32, t=(step-80)%32;
        if (t<2) { *x=n%2?169:66; *y=76+n/2*78; return true; }
        if (n==0 && t>=16 && t<=21) { *x=28+19*(t-16); *y=132; return true; }
        if (n!=0 && (t==16 || t==17)) { *x=34; *y=26; return true; }
    }
    if (step >= 278 && step <= 290) { *x=180-6*(step-278); *y=135; return true; }
    if (step >= 306 && step < 306 + 6*32) {
        int n=(step-306)/32, t=(step-306)%32;
        if (t<2) { *x=n%2?169:66; *y=76+n/2*78; return true; }
        if (t==16 || t==17) { *x=34; *y=26; return true; }
    }
    if (step >= 504 && step <= 516) { *x=63+6*(step-504); *y=118; return true; }
    if (step >= 530 && step <= 539) { *x=110; *y=82+7*(step-530); return true; }
    if (step >= 553 && step <= 559) { *x=70+2*(step-553); *y=168-3*(step-553); return true; }
    if (step >= 562 && step <= 565) { *x=115; *y=97+11*(step-562); return true; }
    if (step >= 579 && step <= 589) { *x=99; *y=85+6*(step-579); return true; }
    if (step >= 602 && step <= 607) { *x=120; *y=274-2*(step-602); return true; }
    if (step == 623 || step == 624) { *x=167; *y=225; return true; }
    if (step >= 640 && step <= 670) { *x=115; *y=237-6*(step-640); return true; }
    if (step >= 700 && step <= 710) { *x=22+15*(step-700); *y=154; return true; }
    if (step >= 725 && step <= 735) { *x=122; *y=202-7*(step-725); return true; }
    if (step == 750 || step == 751) { *x=110; *y=131; return true; }
    if (step >= 770 && step <= 775) { *x=120; *y=9+2*(step-770); return true; }
    if (step == 792 || step == 793) { *x=53; *y=76; return true; }
    if (step == 810 || step == 811) { *x=90; *y=260; return true; }
    if (step == 825 || step == 826) { *x=200; *y=260; return true; }
    if (step == 842 || step == 843) { *x=34; *y=27; return true; }
    if (step >= 860 && step <= 865) { *x=28+19*(step-860); *y=132; return true; }
    if (step == 880 || step == 881) { *x=169; *y=225; return true; }
    if (step == 898 || step == 899) { *x=105; *y=130; return true; }
    if (step == 915 || step == 916) { *x=147; *y=28; return true; }
    if (step == 930 || step == 931) { *x=196; *y=27; return true; }
    if (step == 945 || step == 946) { *x=34; *y=27; return true; }
    if (step == 960 || step == 961) { *x=200; *y=260; return true; }
    if (step == 975 || step == 976) { *x=204; *y=27; return true; }
    return false;
}

static void dump(const char *name)
{
    printf("IMAGE %s\n", name);
    for (int y = 0; y < HEIGHT; y++) {
        char line[WIDTH*6+1];
        int n = 0;
        for (int x = 0; x < WIDTH;) {
            uint16_t value = pixels[y*WIDTH+x];
            int end = x+1;
            while (end < WIDTH && pixels[y*WIDTH+end] == value) end++;
            n += snprintf(line+n, sizeof(line)-n, "%02x%04x", end-x, __builtin_bswap16(value));
            x = end;
        }
        printf("ROW %d %s\n", y, line);
        if (!(y%8)) vTaskDelay(1);
    }
    puts("ENDIMAGE");
}

void bench_frame(JSContext *js, JSValue board, int64_t started, int64_t tick_us, int64_t touch_us, int64_t draw_us)
{
    if (step == 640 || step == 278) {
        begin = started;
        capture = false;
        updates = 0;
        window_frames = 0;
        sum_tick = 0;
        sum_touch = 0;
        sum_draw = 0;
    }
    updates += changed;
    window_frames++;
    sum_tick += tick_us;
    sum_touch += touch_us;
    sum_draw += draw_us;
    changed = 0;
    if (step == 670 || step == 290) {
        capture = true;
        layers_wait();
        long us = esp_timer_get_time()-begin;
        double avg_tick = window_frames ? (sum_tick / 1000.0) / window_frames : 0.0;
        double avg_touch = window_frames ? (sum_touch / 1000.0) / window_frames : 0.0;
        double avg_draw = window_frames ? (sum_draw / 1000.0) / window_frames : 0.0;
        printf("BENCH %s frames=%u us=%ld fps=%.1f tick=%.1fms touch=%.1fms draw=%.1fms\n",
               step==670?"scroll":"swipe", updates, us, updates*1e6/us, avg_tick, avg_touch, avg_draw);
    }
    const char *image = NULL;
    static const char *names[] = {"wifi","dual","map","motion","ble","tools","signal","lan","gps","capture","console","device"};
    for (int i=0; i<12; i++) {
        if (step==(i<6?92:318)+(i%6)*32) image=names[i];
    }
    switch (step) {
        case 72: image="home"; break;
        case 302: image="page2"; break;
        case 550: image="quick"; break;
        case 575: image="closed"; break;
        case 599: image="again"; break;
        case 620: image="handle"; break;
        case 696: image="scrolled"; break;
        case 747: image="settings"; break;
        case 767: image="translated"; break;
        case 806: image="other"; break;
        case 822: image="inactive"; break;
        case 839: image="network"; break;
        case 856: image="return"; break;
        case 877: image="launcher"; break;
        case 893: image="directory"; break;
        case 911: image="history"; break;
        case 927: image="band"; break;
        case 942: image="search"; break;
        case 972: image="options"; break;
        case 994: image="finish"; break;
    }
    if (image) {
        JSValue value = JS_GetPropertyStr(js, board, "screen");
        const char *route = JS_ToCString(js, value);
        int32_t coords[3];
        const char *fields[] = {"x", "y", "language"};
        for (int i = 0; i < 3; i++) {
            JSValue v = JS_GetPropertyStr(js, board, fields[i]);
            JS_ToInt32(js, &coords[i], v);
            JS_FreeValue(js, v);
        }
        printf("CHECK %u %s x=%ld y=%ld lang=%ld\n", step, route, (long)coords[0], (long)coords[1], (long)coords[2]);
        JS_FreeCString(js, route);
        JS_FreeValue(js, value);
    }
    if (image) dump(image);
    if (step == 996) puts("BENCH done");
    step++;
}
