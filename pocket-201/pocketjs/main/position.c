#include "position.h"
#include <ctype.h>
#include <stdlib.h>
#include <string.h>

static bool digits(const char *value, size_t length)
{
    return strspn(value, "0123456789") == length && !value[length];
}

static bool decimal(const char *text, size_t length)
{
    if (!length || strspn(text, "0123456789") != length) return false;
    return !text[length] || (text[length] == '.' && text[length + 1] &&
           digits(text + length + 1, strlen(text + length + 1)));
}

static bool coordinate(const char *text, const char *side, bool lat, double *out)
{
    const int length = lat ? 4 : 5;
    if (!decimal(text, length) || strlen(side) != 1 || !strchr(lat ? "NS" : "EW", *side)) return false;
    const int degrees = atoi(text) / 100;
    const double minutes = strtod(text + length - 2, NULL);
    const double value = degrees + minutes / 60;
    if (minutes >= 60 || value > (lat ? 90 : 180)) return false;
    *out = (*side == 'S' || *side == 'W') ? -value : value;
    return true;
}

bool position_parse(char *line, position_t *fix)
{
    if (strncmp(line, "$GPGGA,", 7) && strncmp(line, "$GNGGA,", 7)) return false;
    char *end = strchr(line, '*');
    if (!end || strlen(end + 1) != 2 || !isxdigit((unsigned char)end[1]) ||
        !isxdigit((unsigned char)end[2])) return false;
    unsigned checksum = 0;
    for (char *p = line + 1; p < end; p++) checksum ^= (unsigned char)*p;
    if (checksum != strtoul(end + 1, NULL, 16)) return false;
    *end = 0;
    char *f[15] = {line};
    for (int i = 1; i < 15; i++) {
        char *next = strchr(f[i-1], ',');
        if (!next) return false;
        *next = 0;
        f[i] = next + 1;
    }
    position_t result = {0};
    if (!digits(f[6], 1) || !strchr("12345", *f[6]) ||
        !*f[7] || strlen(f[7]) > 2 || !digits(f[7], strlen(f[7])) || !atoi(f[7]) ||
        !decimal(f[1], 6) || atoi(f[1]) / 10000 >= 24 || atoi(f[1]) / 100 % 100 >= 60 ||
        atoi(f[1]) % 100 >= 60 ||
        !coordinate(f[2], f[3], true, &result.latitude) ||
        !coordinate(f[4], f[5], false, &result.longitude)) return false;
    result.satellites = atoi(f[7]);
    memcpy(result.utc, "00:00:00", 9);
    for (int i = 0; i < 3; i++) memcpy(result.utc + i * 3, f[1] + i * 2, 2);
    if (*f[9]) {
        const char *magnitude = f[9] + (*f[9] == '-');
        const size_t length = strspn(magnitude, "0123456789");
        if (length > 6 || !decimal(magnitude, length) || strcmp(f[10], "M")) return false;
        result.altitude = strtod(f[9], NULL);
        result.has_altitude = true;
    }
    *fix = result;
    return true;
}
