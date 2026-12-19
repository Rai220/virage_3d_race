#include <cassert>
#include "../receiver/VirageRC/pulses.h"
int main(){
  Pulse p;
  uint32_t t = 0xffff5abc; // also exercise the micros() rollover
  for (unsigned i=0;i<5;i++, t+=20000) {
    p.edge(t,true);p.edge(t+1620,false);
    assert(p.read(t+3000)==(i>=2?1620:0));
  }
  assert(p.read(t+90000)==0);
  p.edge(t+91000,true);p.edge(t+91900,false);assert(p.read(t+92000)==0);
  assert(axis(800)==-127 && axis(1500)==0 && axis(2200)==127);
  uint8_t b[32];writeIBus(b,1200,1830);
  int sum=0;for(int i=0;i<30;i++)sum+=b[i];
  assert(sum+b[30]+256*b[31]==65535);
  assert(b[0]==32 && b[1]==64 && b[2]+256*b[3]==1200 && b[4]+256*b[5]==1830);
}
