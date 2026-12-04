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
 // Faithful to the device side: payload bytes only, and a SysEx loses its F0
 // because the code index says a SysEx started. Tests feed raw bytes into rx and
 // get back the packets a host would have sent.
 std::deque<uint8_t> packets;
 void packetise(){
  if(rx.empty())return;
  uint8_t status=rx.front();
  if(status==0xf0){
   rx.pop_front();
   std::vector<uint8_t> payload;
   while(!rx.empty()){uint8_t b=rx.front();rx.pop_front();payload.push_back(b);if(b==0xf7)break;}
   for(size_t i=0;i<payload.size();i+=3){
    size_t remain=payload.size()-i;
    uint8_t cin = remain>3?0x04:(remain==3?0x07:(remain==2?0x06:0x05));
    uint8_t pkt[4]={cin,0,0,0};
    for(size_t k=0;k<3&&i+k<payload.size();++k)pkt[1+k]=payload[i+k];
    for(int k=0;k<4;++k)packets.push_back(pkt[k]);
   }
   return;
  }
  rx.pop_front();
  const uint8_t hi=status&0xf0;
  const int len=(hi==0xc0||hi==0xd0)?0:2;
  uint8_t pkt[4]={uint8_t(hi>>4),status,0,0};
  // Data bytes start at index 2: index 1 is the status byte itself.
  for(int k=0;k<len&&!rx.empty();++k){pkt[2+k]=rx.front();rx.pop_front();}
  for(int k=0;k<4;++k)packets.push_back(pkt[k]);
 }
 bool readPacket(uint8_t p[4]){
  if(packets.empty())packetise();
  if(packets.empty())return false;
  for(int i=0;i<4;++i){p[i]=packets.front();packets.pop_front();}
  return true;
 }
 void flush(){}
};
