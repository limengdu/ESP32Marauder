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

static unsigned step, updates, changed;
static int64_t begin;
static uint16_t *pixels;
static bool capture;

void bench_draw(const uint16_t *frame, const uint16_t *fast, int split, int end)
{
    if (capture) {
        memcpy(pixels, frame, split * WIDTH * 2);
        if (split < end) memcpy(pixels + split * WIDTH, fast, (end - split) * WIDTH * 2);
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
    if (step == 810 || step == 811) { *x=147; *y=28; return true; }
    if (step == 825 || step == 826) { *x=104; *y=72; return true; }
    if (step == 842 || step == 843) { *x=34; *y=27; return true; }
    if (step == 856 || step == 857) { *x=200; *y=260; return true; }
    if (step == 870 || step == 871) { *x=83; *y=100; return true; }
    if (step == 885 || step == 886) { *x=87; *y=117; return true; }
    if (step == 900 || step == 901) { *x=123; *y=260; return true; }
    if (step == 915 || step == 916) { *x=97; *y=259; return true; }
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

void bench_frame(JSContext *js, JSValue board, int64_t started)
{
    if (step == 640 || step == 278) {
        begin = started;
        capture = false;
        updates = 0;
    }
    updates += changed;
    changed = 0;
    if (step == 670 || step == 290) {
        capture = true;
        layers_wait();
        long us = esp_timer_get_time()-begin;
        printf("BENCH %s frames=%u us=%ld fps=%.1f\n", step==670?"scroll":"swipe", updates, us, updates*1e6/us);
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
        case 822: image="band"; break;
        case 839: image="details"; break;
        case 867: image="options"; break;
        case 882: image="duration"; break;
        case 932: image="timer"; break;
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
    if (step >= 917) {
        static int64_t timer_start;
        static int last = -1;
        JSValue value = JS_GetPropertyStr(js, board, "remaining");
        int32_t left = -1;
        JS_ToInt32(js, &left, value);
        JS_FreeValue(js, value);
        if (left != last) {
            layers_wait();
            const int64_t now = esp_timer_get_time();
            if (!timer_start) timer_start = now;
            printf("TIMER left=%ld elapsed_ms=%ld\n", (long)left, (long)((now-timer_start)/1000));
            if (last>0 && !left) puts("BENCH done");
            last = left;
        }
        if (step==950 && last==0) puts("BENCH done without timer");
    }
    step++;
}
