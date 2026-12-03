#pragma once
#include "Arduino.h"
#define ST77XX_BLACK 0
#define ST77XX_WHITE 65535
#define ST77XX_RED 63488
#define ST77XX_GREEN 2016
#define ST77XX_CYAN 2047
#define ST77XX_YELLOW 65504
#define ST77XX_MAGENTA 63519
class Adafruit_ST7789 {
public:
 std::vector<std::string> prints;
 Adafruit_ST7789(int,int,int){}
 void init(int,int){} void setRotation(int){} void fillScreen(int){}
 void setTextWrap(bool){} void setTextSize(int){} void setTextColor(int){}
 void setCursor(int,int){} void fillRect(int,int,int,int,int){}
 void drawRect(int,int,int,int,int){}
 void fillRoundRect(int,int,int,int,int,int){} void drawRoundRect(int,int,int,int,int,int){}
 void print(const char *s){prints.push_back(s);}
 void print(char *s){prints.push_back(s);}
 void print(const __FlashStringHelper *s){prints.push_back(reinterpret_cast<const char*>(s));}
 template<class T> void print(T v){prints.push_back(std::to_string(v));}
};
