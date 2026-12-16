#include "main/position.h"
#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

static bool parse(const char *body, position_t *fix)
{
    char line[128];
    unsigned sum = 0;
    for (const char *p=body; *p; ++p) sum ^= *p;
    snprintf(line, sizeof(line), "$%s*%02X", body, sum);
    return position_parse(line, fix);
}

int main(void)
{
    position_t pos;
    assert(parse("GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,", &pos));
    assert(fabs(pos.latitude - 48.1173) < 1e-6 && fabs(pos.longitude - 11.516667) < 1e-6);
    assert(pos.satellites == 8 && pos.has_altitude && pos.altitude == 545.4 && !strcmp(pos.utc,"12:35:19"));
    assert(parse("GNGGA,235959.9,3100.000,S,11500.000,W,2,12,0.9,,,,,,", &pos));
    assert(pos.latitude == -31 && pos.longitude == -115 && !pos.has_altitude);
    char bad[] = "$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*46";
    assert(!position_parse(bad,&pos));
    assert(!parse("GNGGA,000000,3100.000,S,11500.000,W,0,12,0.9,,,,,,", &pos));
    assert(!parse("GNGGA,000000,3100.000,S,11500.000,W,8,12,0.9,,,,,,", &pos));
    assert(!parse("GNGGA,240000,3100.000,S,11500.000,W,1,12,0.9,,,,,,", &pos));
    assert(!parse("GNGGA,001200,9060.000,S,11500.000,W,1,12,0.9,,,,,,", &pos));
    assert(!parse("GNGGA,001200,3100.000,S,18000.001,W,1,12,0.9,,,,,,", &pos));
    assert(!parse("GNGGA,001200,3100.000,S,11500.000,W,1,00,0.9,,,,,,", &pos));
    assert(!parse("GNGGA,001200,3100.000,S,11500.000,W,1,12,0.9,NaN,M,,,,", &pos));
    assert(!parse("GNGGA,001200,3100.000,S,11500.000,W,1,12", &pos));
    puts("Position parser tests passed");
}
