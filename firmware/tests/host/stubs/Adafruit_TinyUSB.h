#pragma once
#include "Arduino.h"
struct FakeUsbDevice {
 bool online=true;
 bool isInitialized(){return true;} void begin(int){}
 void setManufacturerDescriptor(const char*){} void setProductDescriptor(const char*){}
 void setSerialDescriptor(const char*){} bool mounted(){return online;}
 void detach(){} void attach(){} void task(){}
};
inline FakeUsbDevice TinyUSBDevice;
class Adafruit_USBD_MIDI {
public:
 std::deque<uint8_t> rx;
 std::vector<uint8_t> tx;
 size_t attempts=0;
 void setStringDescriptor(const char*){}
 bool begin(uint32_t=0){return true;}
 int available(){return static_cast<int>(rx.size());}
 int read(){if(rx.empty())return -1;int b=rx.front();rx.pop_front();return b;}
 bool acceptWrites=true;
 size_t write(uint8_t b){++attempts;if(!TinyUSBDevice.online||!acceptWrites)return 0;tx.push_back(b);return 1;}
 bool writePacket(const uint8_t p[4]){++attempts;if(!TinyUSBDevice.online||!acceptWrites)return false;tx.insert(tx.end(),p+1,p+4);return true;}
 void flush(){}
};
