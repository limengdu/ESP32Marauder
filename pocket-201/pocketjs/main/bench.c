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

void bench_draw(const uint16_t *frame)
{
    if (capture) memcpy(pixels, frame, PIXELS * 2);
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
    if (step >= 192 && step <= 205) { *x = 214 - 15*(step-192); *y = 136; return true; }
    if (step == 222 || step == 223) { *x = 168; *y = 224; return true; }
    if (step == 241 || step == 242) { *x = 115; *y = 150; return true; }
    if (step == 260 || step == 261) { *x = 33; *y = 26; return true; }
    if (step == 288 || step == 289) { *x = 58; *y = 85; return true; }
    if (step == 312 || step == 313) { *x = 111; *y = 208; return true; }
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
        step == 219 || step == 237 || step == 253 || step == 276) {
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
    if (step == 310) dump("detail");
    if (step == 333) dump("timer");
    if (step >= 314) {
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
