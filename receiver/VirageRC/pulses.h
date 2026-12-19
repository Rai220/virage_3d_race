#pragma once
#include <stdint.h>
struct Pulse {
  uint32_t rise=0, last=0;
  uint16_t width=0;
  uint8_t consecutive=0;
  bool waiting=false;

  inline __attribute__((always_inline)) void edge(uint32_t now, bool high) {
    if (high) {
      rise=now;
      waiting=true;
      return;
    }
    const uint32_t d=now-rise;
    if (!waiting || d<800 || d>2200) {
      consecutive=0;
    } else {
      const uint32_t period=now-last;
      if (period<2500 || period>40000) consecutive=0;
      if (consecutive<3) ++consecutive;
      width=d;
      last=now;
    }
    waiting=false;
  }
  uint16_t read(uint32_t now) {
    if (now-last>80000) consecutive=0;
    return consecutive>=3 ? width : 0;
  }
};

inline int8_t axis(uint16_t width) {
  return (int(width)-1500)*127/700;
}
inline void writeIBus(uint8_t* out, uint16_t x, uint16_t y) {
  out[0]=32; out[1]=0x40;
  for (int k=0;k<14;k++) {
    // Zero at either input marks an invalid frame for the simulator.
    const uint16_t v=k==0 ? x : k==1 ? y : 1500;
    out[2+k*2]=v&255; out[3+k*2]=v>>8;
  }
  uint16_t sum=0xffff;
  for (int k=0;k<30;k++) sum-=out[k];
  out[30]=sum&255; out[31]=sum>>8;
}
