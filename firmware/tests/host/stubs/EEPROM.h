#pragma once
#include "Arduino.h"
struct FakeEEPROM {
 std::array<uint8_t,2048> bytes{};
 int commits=0;
 bool commitOk=true;
 void begin(int){}
 template<class T>void get(int p,T &t){memcpy(&t,bytes.data()+p,sizeof(t));}
 template<class T>void put(int p,const T&t){memcpy(bytes.data()+p,&t,sizeof(t));}
 bool commit(){++commits;return commitOk;}
};
inline FakeEEPROM EEPROM;
