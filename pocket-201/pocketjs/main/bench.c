#include "bench.h"
#include "layers.h"
#include "network.h"
#include "esp_wifi.h"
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
    if (step == 85 || step == 86) { *x = 168; *y = 222; return true; }
    if (step >= 110 && step <= 140) { *x = 127; *y = 252 - 6*(step-110); return true; }
    if (step >= 165 && step <= 176) { *x = 22 + 17*(step-165); *y = 154; return true; }
    if (step >= 192 && step <= 205) { *x = 180 - 6*(step-192); *y = 136; return true; }
    if (step == 222 || step == 223) { *x = 168; *y = 224; return true; }
    if (step == 241 || step == 242) { *x = 115; *y = 150; return true; }
    if (step == 260 || step == 261) { *x = 33; *y = 26; return true; }
    if (step >= 282 && step <= 294) { *x=63+6*(step-282); *y=118; return true; }
    if (step >= 310 && step <= 320) { *x=110+3*(step-310); *y=120; return true; }
    if (step >= 336 && step <= 346) { *x=138; *y=82+7*(step-336); return true; }
    if (step == 364 || step == 365) { *x=120; *y=75; return true; }
    if (step == 381 || step == 382) { *x=110; *y=114; return true; }
    if (step == 393 || step == 394) { *x=108; *y=111; return true; }
    if (step == 400 || step == 401) { *x=47; *y=115; return true; }
    if (step == 411 || step == 412) { *x=198; *y=70; return true; }
    if (step == 418 || step == 419) { *x=81; *y=247; return true; }
    if (step == 426 || step == 427) { *x=80; *y=120; return true; }
    if (step == 435 || step == 436) { *x=198; *y=70; return true; }
    if (step == 444 || step == 445) { *x=118; *y=225; return true; }
    if (step == 455 || step == 456) { *x=30; *y=25; return true; }
    if (step >= 473 && step <= 483) { *x=89; *y=209-7*(step-473); return true; }
    if (step >= 500 && step <= 510) { *x=155; *y=208-7*(step-500); return true; }
    if (step == 528 || step == 529) { *x=113; *y=188; return true; }
    if (step == 537 || step == 538) { *x=114; *y=125; return true; }
    if (step >= 560 && step <= 570) { *x=75; *y=84+7*(step-560); return true; }
    if (step == 590 || step == 591) { *x = 58; *y = 85; return true; }
    if (step == 612 || step == 613) { *x = 111; *y = 208; return true; }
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
    if (step == 110 || step == 192) {
        begin = started;
        capture = false;
        updates = 0;
    }
    updates += changed;
    changed = 0;
    if (step == 140 || step == 205) {
        capture = true;
        layers_wait();
        long us = esp_timer_get_time()-begin;
        printf("BENCH %s frames=%u us=%ld fps=%.1f\n", step==140?"scroll":"swipe", updates, us, updates*1e6/us);
    }
    if (step == 72 || step == 101 || step == 147 || step == 161 || step == 188 ||
        step == 219 || step == 237 || step == 253 || step == 276 || step == 307 ||
        step == 333 || step == 360 || step == 378 || step == 470 || step == 497 ||
        step == 524 || step == 554 || step == 587) {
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
    if (step == 72) dump("home");
    if (step == 101) dump("tools");
    if (step == 161) dump("scrolled");
    if (step == 219) dump("page2");
    if (step == 237) dump("device");
    if (step == 253) dump("translated");
    if (step == 276) dump("english");
    if (step == 307) dump("first");
    if (step == 360) dump("quick");
    if (step == 378) dump("network");
    if (step == 408) dump("letters");
    if (step == 432) dump("numbers");
    if (step == 451) dump("invalid");
    if (step == 524) dump("settings");
    if (step == 534) dump("travel");
    if (step == 554) dump("chinese");
    if (step == 582) {
        bool ready = network_init();
        bool active = ready && esp_wifi_start() == ESP_OK;
        bool idle = active && esp_wifi_stop() == ESP_OK;
        printf("STATION init=%d started=%d stopped=%d\n", ready, active, idle);
    }
    if (step == 610) dump("detail");
    if (step == 633) dump("timer");
    if (step >= 614) {
        static int64_t timer_start;
        static int last = -1;
        JSValue value = JS_GetPropertyStr(js, board, "remaining");
        int32_t left = -1;
        JS_ToInt32(js, &left, value);
        JS_FreeValue(js, value);
        if ((timer_start || left > 0) && left != last && left >= 0 && last != 0) {
            layers_wait();
            const int64_t now = esp_timer_get_time();
            if (!timer_start && left > 0) timer_start = now;
            printf("TIMER left=%ld elapsed_ms=%ld\n", (long)left, (long)((now - timer_start) / 1000));
            if (timer_start && left == 0) puts("BENCH done");
            last = left;
        }
    }
    step++;
}
