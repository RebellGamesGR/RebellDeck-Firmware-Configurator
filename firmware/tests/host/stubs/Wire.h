#pragma once
#include "Arduino.h"
struct FakeWire {
 std::vector<uint8_t> incoming;
 std::vector<uint8_t> outgoing;
 size_t cursor=0;
 int txStatus=0;
 void setSDA(int){} void setSCL(int){} void begin(){} void begin(int){} void setClock(int){}
 void onReceive(void(*)(int)){} void onRequest(void(*)()){}
 void beginTransmission(int){} int endTransmission(){return txStatus;}
 size_t write(const uint8_t*p,size_t n){outgoing.assign(p,p+n);return n;}
 int requestFrom(int,int){cursor=0;return static_cast<int>(incoming.size());}
 int available(){return static_cast<int>(incoming.size()-cursor);}
 int read(){return cursor<incoming.size()?incoming[cursor++]:-1;}
};
inline FakeWire Wire;
