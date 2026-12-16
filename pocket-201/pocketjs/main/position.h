#pragma once
#include <stdbool.h>

typedef struct {
    double latitude, longitude, altitude;
    int satellites;
    bool has_altitude;
    char utc[9];
} position_t;

bool position_parse(char *line, position_t *fix);
