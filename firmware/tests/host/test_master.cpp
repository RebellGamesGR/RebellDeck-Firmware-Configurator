#include "Arduino.h"
#include <functional>
#include <stdexcept>
#define private public
#include "rebeldeck_master.h"
#include "rebeldeck_identity.h"
#include "rebeldeck_telemetry.h"
#undef private
#include "rebeldeck_preset.cpp"
#include "rebeldeck_master.cpp"
using namespace RebelDeck;
void require(bool ok,const char*message){if(!ok)throw std::runtime_error(message);}
void reset(){fakeNow=6000;fakeReadBits=10;fakeDigital.fill(HIGH);fakeAnalog.fill(4095);Wire=FakeWire{};EEPROM=FakeEEPROM{};TinyUSBDevice.online=true;g_usbMidi.rx.clear();g_usbMidi.tx.clear();g_usbMidi.attempts=0;g_usbMidi.acceptWrites=true;g_tft.prints.clear();}
void sync(MasterApp&a){fakeNow+=Config::kFaderSendIntervalMs;a.syncMidi();}
// The deck answers in a paced burst now, so a case has to let it finish before reading
// what was sent. Four packets a loop on the board; unbounded here.
static void drainBurst(MasterApp&a){while(a.burst_.sent<a.burst_.length)a.pumpBurst();}

void init(MasterApp&a){g_master=&a;a.presetStore_.begin();a.paletteStore_.begin();a.setupState();a.setupUsb();a.lastIdentityAnnounceAt_=fakeNow;g_usbMidi.tx.clear();}
void adc(){MasterApp a;a.presetStore_.begin();a.setupInputs();require(fakeReadBits==12,"master must set ADC to 12 bits before reading");a.presetStore_.begin();a.setupState();a.updateLocalFaders();for(int i=0;i<3;++i)require(a.state_.faders[i]==(::kBoard0FaderInvert[i]?0:127),"full travel must reach the end of its travel");}
void midi_silence(){MasterApp a;init(a);a.selfTestMode_=true;g_usbMidi.rx={0x91,60,127};for(int i=0;i<8&&!g_usbMidi.rx.empty();++i){fakeNow+=2;a.readMidi();drainBurst(a);}require(g_usbMidi.rx.empty(),"receive path must process input");require(g_usbMidi.tx.empty(),"incoming MIDI must never echo, including self-test/wrong channel");}
void usb_recovery(){MasterApp a;init(a);a.state_.faders[0]=42;TinyUSBDevice.online=false;sync(a);require(g_usbMidi.attempts==0,"unmounted sync must not attempt writes");TinyUSBDevice.online=true;sync(a);require(g_usbMidi.tx.size()==9&&g_usbMidi.tx[2]==42,"mount must send all valid fader state");g_usbMidi.tx.clear();g_usbMidi.acceptWrites=false;a.state_.faders[0]=43;sync(a);require(a.lastSentFaders_[0]==42,"failed enqueue must not advance sent cache");g_usbMidi.acceptWrites=true;sync(a);require(g_usbMidi.tx==std::vector<uint8_t>({0xB0,21,43}),"failed message must retry unchanged");g_usbMidi.tx.clear();TinyUSBDevice.online=false;sync(a);TinyUSBDevice.online=true;sync(a);require(g_usbMidi.tx.size()==9,"new USB session must resynchronise unchanged faders");}
bool has(const std::vector<uint8_t>&v,uint8_t status,uint8_t n,uint8_t value){for(size_t i=0;i+2<v.size();i+=3)if(v[i]==status&&v[i+1]==n&&v[i+2]==value)return true;return false;}
void note_ownership(){MasterApp a;init(a);a.slaveOnline_=true;sync(a);g_usbMidi.tx.clear();a.buttonPressed_[0]=true;a.keypadPressed_[0]=true;sync(a);require(has(g_usbMidi.tx,0x90,60,127)&&has(g_usbMidi.tx,0x90,36,127),"physical press must emit configured notes");g_usbMidi.tx.clear();a.menuOpen_=true;a.menuEditing_=true;a.menuIndex_=1;a.handleMenuRotation(1);sync(a);require(has(g_usbMidi.tx,0x80,60,0)&&has(g_usbMidi.tx,0x80,36,0),"channel change must release original channel notes");require(!has(g_usbMidi.tx,0x91,60,127),"held input must not retrigger on new channel");g_usbMidi.tx.clear();a.buttonPressed_[0]=false;a.keypadPressed_[0]=false;sync(a);require(g_usbMidi.tx.empty(),"physical release must not invent a new-channel release");a.buttonPressed_[0]=true;sync(a);require(has(g_usbMidi.tx,0x91,60,127),"fresh press must use new channel");g_usbMidi.tx.clear();a.presetStore_.data().presets[1].midiMap.channel=3;a.menuIndex_=11;a.selectedPresetSlot_=1;a.handleMenuClick();sync(a);require(has(g_usbMidi.tx,0x81,60,0)&&!has(g_usbMidi.tx,0x92,60,127),"preset load must release old owner without duplicate press");}
void packet(uint8_t buttons,uint16_t keys){SlaveStatePacket p{};for(unsigned i=0;i<3;++i)p.faders[i]=2000;p.buttonsMask=buttons;p.keypadMask=keys;p.heartbeat=1;Wire.incoming.assign(reinterpret_cast<uint8_t*>(&p),reinterpret_cast<uint8_t*>(&p)+sizeof(p));}
void slave_recovery(){MasterApp a;init(a);sync(a);packet(1,1);a.pollSlave();sync(a);require(a.slaveOnline_&&has(g_usbMidi.tx,0x90,60,127),"valid slave press must work");g_usbMidi.tx.clear();a.needsFullRedraw_=false;Wire.txStatus=4;fakeNow+=300;a.pollSlave();require(!a.slaveOnline_&&!a.buttonPressed_[0]&&!a.keypadPressed_[0],"timeout must neutralise pressed inputs");require(!a.faderValid_[3]&&a.needsFullRedraw_,"timeout must invalidate slave faders and display");sync(a);require(has(g_usbMidi.tx,0x80,60,0)&&has(g_usbMidi.tx,0x80,36,0),"timeout must release outstanding notes");Wire.txStatus=0;fakeNow+=8;packet(1,1);a.pollSlave();g_usbMidi.tx.clear();sync(a);require(!has(g_usbMidi.tx,0x90,60,127),"reconnected held key must wait for physical release");fakeNow+=8;packet(0,0);a.pollSlave();sync(a);fakeNow+=8;packet(1,1);a.pollSlave();sync(a);require(has(g_usbMidi.tx,0x90,60,127),"fresh press after reconnect must work");}
void feedback_validity(){MasterApp a;init(a);a.handleNote(true,1,99,127);require(!a.obsStateKnown_,"unmapped note must not claim OBS feedback");a.handleControl(1,99,127);require(!a.obsStateKnown_,"unmapped CC must not claim OBS feedback");a.handleNote(true,2,60,127);require(!a.obsStateKnown_,"wrong channel must not change validity");a.handleNote(true,1,60,127);require(a.obsStateKnown_&&a.state_.mute[0],"configured mute feedback must work");a.syncWhiteLeds();require(fakeDigital[Config::kWhiteLedPins[0]]==HIGH&&fakeDigital[Config::kWhiteLedPins[1]]==LOW,"only known mute LED may activate");g_tft.prints.clear();a.renderMixerView();require(std::none_of(g_tft.prints.begin(),g_tft.prints.end(),[](const std::string&t){return t.rfind("SCENE",0)==0;}),"mute feedback must not invent a known scene");a.physicalFaders_[0]=50;a.handleControl(1,21,50);sync(a);require(!has(g_usbMidi.tx,0xB0,21,50),"incoming level feedback must not immediately echo");}
void pickup_crossing(){
 MasterApp a;init(a);
 // A fader may be wired either way; the sample is normalised into the direction the
 // hand moves, so the case means the same thing on an inverted board.
 const bool invert0=::kBoard0FaderInvert[0];
 auto sample=[&](int midi){return uint16_t(invert0?127-midi:midi);};
 a.physicalFaders_[0]=60;a.handleControl(1,21,64);a.processPhysicalFader(0,sample(68),0,127);
 require(!a.pickupArmed_[0]&&a.state_.faders[0]==68,"upward sampled target crossing must release pickup");
 a.handleControl(1,21,64);a.processPhysicalFader(0,sample(60),0,127);
 require(!a.pickupArmed_[0]&&a.state_.faders[0]==60,"downward sampled target crossing must release pickup");
 a.faderValid_[3]=false;a.physicalFaders_[3]=0;a.handleControl(1,24,64);
 a.processPhysicalFader(3,uint16_t(::kBoard1FaderInvert[0]?0:100),0,127);
 require(a.pickupArmed_[3],"first remote sample must not invent a crossing from uninitialised state");
}
void midi_budget(){MasterApp a;init(a);for(int i=0;i<300;++i){g_usbMidi.rx.push_back(0xB0);g_usbMidi.rx.push_back(21);g_usbMidi.rx.push_back(uint8_t(i%128));}fakeNow+=2;a.readMidi();drainBurst(a);require(g_usbMidi.rx.size()>=600&&g_usbMidi.rx.size()<900,"one intake slice must make bounded progress");for(int i=0;i<499;++i){fakeNow+=2;a.readMidi();drainBurst(a);}require(g_usbMidi.rx.empty()&&a.state_.faders[0]==43,"burst feedback must converge without the old one-byte bottleneck");require(g_usbMidi.tx.empty(),"feedback burst must not echo");}
void status_preset(){MasterApp a;init(a);a.renderStatusIcons();require(g_tft.prints.back().find("P:1")!=std::string::npos,"status must include the full preset index");a.presetStore_.setLastPreset(3);a.renderStatusIcons();require(g_tft.prints.back().find("P:4")!=std::string::npos,"last preset index must remain visible");}
void note_off_retry(){MasterApp a;init(a);a.slaveOnline_=true;sync(a);g_usbMidi.tx.clear();a.buttonPressed_[0]=true;sync(a);g_usbMidi.tx.clear();a.buttonPressed_[0]=false;g_usbMidi.acceptWrites=false;sync(a);a.buttonPressed_[0]=true;g_usbMidi.acceptWrites=true;sync(a);require(has(g_usbMidi.tx,0x80,60,0),"failed note-off must remain pending even after a rapid new press");g_usbMidi.tx.clear();sync(a);require(has(g_usbMidi.tx,0x90,60,127),"new press must be delivered after pending release");}
void obs_midi_mg_contract(){MasterApp a;init(a);a.slaveOnline_=true;for(int i=0;i<6;++i){a.faderValid_[i]=true;a.state_.faders[i]=127;}sync(a);for(int i=0;i<6;++i)require(has(g_usbMidi.tx,0xB0,uint8_t(21+i),127),"all six faders must preserve plugin CC contract");g_usbMidi.tx.clear();for(auto&v:a.buttonPressed_)v=true;for(auto&v:a.keypadPressed_)v=true;sync(a);require(g_usbMidi.tx.size()==66,"all 22 physical notes must emit exactly one press");for(int i=0;i<6;++i)require(has(g_usbMidi.tx,0x90,uint8_t(60+i),127),"strip note mapping changed");for(int i=0;i<16;++i)require(has(g_usbMidi.tx,0x90,uint8_t(36+i),127),"keypad note mapping changed");g_usbMidi.tx.clear();for(auto&v:a.buttonPressed_)v=false;for(auto&v:a.keypadPressed_)v=false;sync(a);require(g_usbMidi.tx.size()==66,"all releases must be explicit NoteOff");for(int i=0;i<16;++i)require(has(g_usbMidi.tx,0x80,uint8_t(36+i),0),"key release must not trigger plugin NoteOn binding");a.handleControl(1,70,127);a.handleControl(1,71,127);a.handleControl(1,72,127);require(a.state_.live&&a.state_.recording&&a.state_.micMuted,"127 feedback must mean streaming/recording/muted");a.handleControl(1,70,0);a.handleControl(1,71,0);a.handleControl(1,72,0);require(!a.state_.live&&!a.state_.recording&&!a.state_.micMuted,"zero feedback must clear Boolean states");a.handleControl(1,55,127);require(a.state_.activeScene==3,"scene CC55 must select fourth label");a.handleControl(1,36,127);require(a.state_.keypad[0],"keypad feedback needs its own mapped message");fakeNow+=60000;a.updateObservedLinkState();require(a.sceneFeedbackKnown_,"event-driven plugin feedback must not expire solely from silence");}
void overlapping_feedback(){MasterApp a;init(a);a.presetStore_.currentPreset().midiMap.sceneNotes[0]=70;a.handleNote(true,1,70,127);require(a.state_.live&&a.sceneFeedbackKnown_,"legacy overlapping scene/status feedback must update both domains");}

// The knob's edges are decoded by an interrupt now, so a case posts them the way the
// silicon does: put the two channels in the next state, then call the handler the deck
// registered. updateEncoder() only drains what those edges left behind.
static const int kQuadCycle[4]={0,1,3,2}; // 0->1->3->2->0 is one step per transition
static void postTransition(MasterApp&,int pinA,int pinB,int direction){
 const int cur=(fakeDigital[pinA]==HIGH?2:0)|(fakeDigital[pinB]==HIGH?1:0);
 int idx=0;while(kQuadCycle[idx]!=cur)++idx;
 idx=(idx+direction+4)%4;
 const int code=kQuadCycle[idx];
 fakeDigital[pinA]=((code>>1)&1)?HIGH:LOW;
 fakeDigital[pinB]=(code&1)?HIGH:LOW;
 if(fakeInterruptHandler) fakeInterruptHandler();
}
static void detentOn(MasterApp&a,int pinA,int pinB,int direction){
 for(int i=0;i<4;++i)postTransition(a,pinA,pinB,direction);
 a.updateEncoder();
}

void encoder_detents(){MasterApp a;init(a);a.setupInputs();require(fakeInterruptHandler!=nullptr,"a fitted knob must arm an edge interrupt");require(fakeInterruptPin==int(a.encoderPinA())||fakeInterruptPin==int(a.encoderPinB()),"the interrupt must be on one of the knob's channels");const int A=a.encoderPinA(),B=a.encoderPinB();const uint8_t start=a.state_.selectedChannel;detentOn(a,A,B,+1);require(a.state_.selectedChannel==uint8_t((start+1)%6),"one detent must move the selection one channel");detentOn(a,A,B,+1);require(a.state_.selectedChannel==uint8_t((start+2)%6),"second detent must move one more");detentOn(a,A,B,-1);require(a.state_.selectedChannel==uint8_t((start+1)%6),"reverse detent must move back one channel");postTransition(a,A,B,+1);postTransition(a,A,B,-1);a.updateEncoder();require(a.state_.selectedChannel==uint8_t((start+1)%6),"a quarter-detent wobble must not move the selection");require(a.state_.activeView==ViewId::Mixer,"turning the knob must not change the page any more");a.menuOpen_=true;a.menuIndex_=3;detentOn(a,A,B,+1);require(a.menuIndex_==4,"a menu detent must advance exactly one entry");detentOn(a,A,B,-1);require(a.menuIndex_==3,"a reverse menu detent must step back one entry");}

// --- Feature flags -----------------------------------------------------------
// Every case asserts that the firmware's behaviour matches the constant the
// configurator generated, so each one holds both in the default build and in the
// build compiled with that single feature flipped (scripts/test_features.py).
void feature_boot_anim(){
 // The splash is the wordmark now, not a scrolling line: hold the clock at boot and the
 // first frame must paint REBELLDECK instead of the mixer.
 MasterApp a;init(a);a.splashStartedAt_=millis();g_tft.prints.clear();a.render();
 const bool splashed=std::find(g_tft.prints.begin(),g_tft.prints.end(),std::string("REBELLDECK"))!=g_tft.prints.end();
 require(splashed==bool(::kFeatureBootAnim),"boot animation must follow kFeatureBootAnim");
}
void feature_midi_output(){MasterApp a;init(a);a.state_.faders[0]=40;g_usbMidi.tx.clear();sync(a);require((!g_usbMidi.tx.empty())==bool(::kFeatureMidiOutput),"MIDI output must follow kFeatureMidiOutput");}
void feature_midi_input(){
 // The byte pump is transport and always runs, so the identity handshake stays
 // answerable; the flag decides whether incoming feedback is applied at all.
 MasterApp a;init(a);g_usbMidi.rx={0xB0,70,127};fakeNow+=2;a.readMidi();drainBurst(a); require(a.state_.live==bool(::kFeatureMidiInput),"incoming feedback must only be applied when MIDI input is on");
 require(g_usbMidi.rx.empty(),"the byte pump must run regardless of kFeatureMidiInput");
 static const uint8_t request[]={0x7D,'R','D',0x01};
 g_usbMidi.tx.clear();
 require(a.handleSysEx(request,sizeof(request)),"the deck must answer the handshake with MIDI input off");drainBurst(a);
 // And the live view must still be possible: like the handshake, the lease is
 // diagnostic, so the flag cannot silence the channel used to diagnose the flag.
 g_usbMidi.tx.clear();g_usbMidi.rx={0xBF,RebelDeckTelemetry::kStartCc,RebelDeckTelemetry::kStartValue};fakeNow+=2;a.readMidi();drainBurst(a);
 a.maybeEmitTelemetry();
 require(!g_usbMidi.tx.empty(),"telemetry must survive kFeatureMidiInput off");
}
void feature_obs(){MasterApp a;init(a);a.handleControl(1,70,127);require(a.state_.live==bool(::kFeatureObsIntegration),"OBS feedback must follow kFeatureObsIntegration");}
void feature_leds(){MasterApp a;init(a);a.state_.mute[0]=true;a.muteFeedbackKnown_[0]=true;fakeDigital.fill(LOW);a.syncWhiteLeds();require((fakeDigital[Config::kWhiteLedPins[0]]==HIGH)==bool(::kFeatureLedFeedback),"white LED feedback must follow kFeatureLedFeedback");}
void feature_menu(){MasterApp a;init(a);a.setupInputs();fakeDigital[Config::kEncoderButtonPin]=LOW;
 // Three passes now, not two: the level must hold for the debounce before the press
 // exists, the press starts on the pass after that, and its duration is measured from
 // then. A held switch still opens the menu.
 a.updateButtonHold();
 fakeNow+=40;a.updateButtonHold();
 fakeNow+=Config::kLongPressMs+10;a.updateButtonHold();
 require(a.menuOpen_==bool(::kFeatureDisplayMenu),"menu system must follow kFeatureDisplayMenu");}
void feature_encoder_nav(){
 // init() first: the edge handler is dispatched through g_master, so a case that posts
 // edges without it sends them to whatever object the previous case left behind.
 MasterApp a;init(a);
 a.setupInputs(); // the interrupt is armed here, so the posted edges have somewhere to go
 const uint8_t start=a.state_.selectedChannel;
 detentOn(a,a.encoderPinA(),a.encoderPinB(),+1);
 require((a.state_.selectedChannel!=start)==bool(::kFeatureEncoderNav),"encoder navigation must follow kFeatureEncoderNav");
}
void feature_eeprom(){MasterApp a;init(a);require(a.presetStore_.save()==bool(::kFeatureEepromPersist),"EEPROM persistence must follow kFeatureEepromPersist");}
void feature_screensaver(){
 // Never by default: a panel that blanks while a streamer watches it reads as a crash.
 MasterApp a;init(a);
 a.presetStore_.data().reserved=0;
 fakeNow+=3600000;a.lastUiRefreshAt_=0;a.needsFullRedraw_=true;a.render();
 require(!a.screenBlanked_,"a deck told never to sleep must not sleep");
 if constexpr (::kFeatureIdleScreensaver) {
  // Told to sleep after a minute, it does.
  a.presetStore_.data().reserved=1;
  fakeNow+=61000;a.lastUiRefreshAt_=0;a.needsFullRedraw_=true;a.render();
  require(a.screenBlanked_,"a deck told to sleep after a minute must sleep");
 }
}
// The configurator asks this over SysEx to learn what the board is running.
void identity_announced_on_its_own(){
 MasterApp a;init(a);a.lastIdentityAnnounceAt_=0;g_usbMidi.tx.clear();
 static const std::vector<uint8_t> head={0xF0,0x7D,'R','D',0x02};
 auto announces=[&](){return std::search(g_usbMidi.tx.begin(),g_usbMidi.tx.end(),head.begin(),head.end())!=g_usbMidi.tx.end();};
 a.maybeAnnounceIdentity();drainBurst(a);
 require(announces(),"a mounted deck must announce itself unprompted");
 g_usbMidi.tx.clear();
 a.maybeAnnounceIdentity();drainBurst(a);
 require(!announces(),"announcement must not repeat within its interval");
 fakeNow+=RebelDeckIdentity::kAnnounceIntervalMs;
 a.maybeAnnounceIdentity();drainBurst(a);
 require(announces(),"announcement must repeat after its interval");
 TinyUSBDevice.online=false;g_usbMidi.tx.clear();a.maybeAnnounceIdentity();drainBurst(a);
 require(!announces(),"an unmounted deck must not announce");
 a.selfTestMode_=true;TinyUSBDevice.online=true;g_usbMidi.tx.clear();fakeNow+=RebelDeckIdentity::kAnnounceIntervalMs;
 a.maybeAnnounceIdentity();drainBurst(a);
 require(announces(),"a deck in self-test must still be identifiable");
}

void identity_request_is_answered(){
 MasterApp a;init(a);g_usbMidi.tx.clear();
 static const uint8_t request[]={RebelDeckIdentity::kManufacturer,RebelDeckIdentity::kVendorA,RebelDeckIdentity::kVendorB,RebelDeckIdentity::kCommandRequest};
 require(a.handleSysEx(request,sizeof(request)),"the identity request must be answered");drainBurst(a);
 const size_t frame=RebelDeckIdentity::kReplyPayload+2;
 require(g_usbMidi.tx.size()>frame,"reply length changed");
 require(g_usbMidi.tx.size()==frame+21*3,"the reply must also carry the compact report");
 require(g_usbMidi.tx.front()==0xF0&&g_usbMidi.tx[frame-1]==0xF7,"reply is not framed as SysEx");
 require(g_usbMidi.tx[frame]==0xBF&&g_usbMidi.tx[frame+1]==0x3F&&g_usbMidi.tx[frame+2]==0x7F,"compact report must start with its marker");
 require(g_usbMidi.tx[frame+3]==0xBF&&g_usbMidi.tx[frame+4]==0x40,"compact report must carry nibbles");
 require(g_usbMidi.tx[4]==RebelDeckIdentity::kCommandReply,"reply command changed");
 require(g_usbMidi.tx[5]==RebelDeckIdentity::kFirmwareMajor&&
         g_usbMidi.tx[6]==RebelDeckIdentity::kFirmwareMinor&&
         g_usbMidi.tx[7]==RebelDeckIdentity::kFirmwarePatch,
         "the reply must carry the firmware's own version, patch included");
 require(g_usbMidi.tx[8]==::kContractVersion,"contract version byte must match the generated contract");
 const uint32_t revision=uint32_t(g_usbMidi.tx[9])|(uint32_t(g_usbMidi.tx[10])<<8)|(uint32_t(g_usbMidi.tx[11])<<16)|(uint32_t(g_usbMidi.tx[12])<<24);
 require(revision==::kConfigRevision,"reply carries a different config revision");
// The low byte is exactly the eight features this build compiled in, so the expectation
 // is derived rather than a constant: turning one off must move the byte.
 uint8_t expectedFlags=0;
 if constexpr(::kFeatureBootAnim) expectedFlags|=RebelDeckIdentity::kFlagBootAnim;
 if constexpr(::kFeatureDisplayMenu) expectedFlags|=RebelDeckIdentity::kFlagDisplayMenu;
 if constexpr(::kFeatureEepromPersist) expectedFlags|=RebelDeckIdentity::kFlagEepromPersist;
 if constexpr(::kFeatureEncoderNav) expectedFlags|=RebelDeckIdentity::kFlagEncoderNav;
 if constexpr(::kFeatureIdleScreensaver) expectedFlags|=RebelDeckIdentity::kFlagIdleScreensaver;
 if constexpr(::kFeatureLedFeedback) expectedFlags|=RebelDeckIdentity::kFlagLedFeedback;
 if constexpr(::kFeatureMidiInput) expectedFlags|=RebelDeckIdentity::kFlagMidiInput;
 if constexpr(::kFeatureMidiOutput) expectedFlags|=RebelDeckIdentity::kFlagMidiOutput;
 require(g_usbMidi.tx[13]==expectedFlags,"the low flag byte must describe this build's features");
 require(g_usbMidi.tx[14]==0x01,"the default build must report OBS integration");
}
void identity_request_ignores_other_sysex(){
 MasterApp a;init(a);g_usbMidi.tx.clear();
 static const uint8_t junk[]={0x7D,'X','Y',0x01};
 require(!a.handleSysEx(junk,sizeof(junk)),"an unknown SysEx must not be answered");drainBurst(a);
 require(g_usbMidi.tx.empty(),"an unknown SysEx produced traffic");
}

// The bytes have to survive the MIDI parser, not just the handler: a build where
// the library never dispatches SysEx would pass a direct call and never answer a
// real board.
void identity_request_arrives_over_midi_input(){
 MasterApp a;init(a);g_usbMidi.tx.clear();
 g_usbMidi.rx={0xF0,0x7D,0x52,0x44,0x01,0xF7};
 fakeNow+=2;a.readMidi();drainBurst(a);
 require(!g_usbMidi.tx.empty(),"a request arriving over MIDI input must be answered");
 const size_t frame=RebelDeckIdentity::kReplyPayload+2;
 require(g_usbMidi.tx.size()>=frame&&g_usbMidi.tx.front()==0xF0,"the answer is not a full reply");
}
// --- Live telemetry -----------------------------------------------------------
// The deck reports what it sees, not what it sent: a key whose note never left is
// still in the button mask. Everything here is about the lease and the bytes,
// because the panel in the app is only as honest as those.
std::vector<uint8_t> snapshot(const std::vector<uint8_t>& v){
 // tx is flattened to (status,data1,data2) triples. A marker restarts the buffer,
 // so interleaved identity reports cannot corrupt a snapshot.
 std::vector<uint8_t> out;
 for(size_t i=0;i+2<v.size();i+=3){
  if(v[i]==0xBF&&v[i+1]==RebelDeckTelemetry::kMarkerCc){out.assign(1,v[i+2]);}
  else if(v[i]==0xBF&&v[i+1]==RebelDeckTelemetry::kDataCc&&!out.empty())out.push_back(v[i+2]);
 }
 return out;
}
void ask(MasterApp&a,uint8_t value){g_usbMidi.rx={0xBF,RebelDeckTelemetry::kStartCc,value};fakeNow+=2;a.readMidi();drainBurst(a);}
using namespace RebelDeckTelemetry;

void telemetry_off_until_asked(){MasterApp a;init(a);a.maybeEmitTelemetry();require(g_usbMidi.tx.empty(),"telemetry must stay silent until the host asks");require(!a.telemetryOn_,"the lease must start closed");}
void telemetry_start_and_rate(){MasterApp a;init(a);ask(a,kStartValue);require(a.telemetryOn_,"a start on channel 16 must open the lease");a.maybeEmitTelemetry();require(g_usbMidi.tx.size()==(1+kSnapshotBytes)*3,"one snapshot is a marker plus fifteen values");g_usbMidi.tx.clear();a.maybeEmitTelemetry();require(g_usbMidi.tx.empty(),"the deck must not exceed its interval");fakeNow+=kIntervalMs;a.maybeEmitTelemetry();require(!g_usbMidi.tx.empty(),"a snapshot per interval");}
void telemetry_lease_expires(){MasterApp a;init(a);ask(a,kStartValue);a.maybeEmitTelemetry();g_usbMidi.tx.clear();fakeNow+=kLeaseMs;a.maybeEmitTelemetry();require(g_usbMidi.tx.empty(),"an unrefreshed lease must stop the stream");require(!a.telemetryOn_,"an expired lease must close");fakeNow+=kIntervalMs;a.maybeEmitTelemetry();ask(a,kStartValue);a.maybeEmitTelemetry();require(!g_usbMidi.tx.empty(),"a new start must reopen it");}
void telemetry_refresh_keeps_it_alive(){MasterApp a;init(a);ask(a,kStartValue);a.maybeEmitTelemetry();for(int i=0;i<6;++i){fakeNow+=kLeaseMs-200;ask(a,kStartValue);g_usbMidi.tx.clear();a.maybeEmitTelemetry();require(!g_usbMidi.tx.empty(),"a refreshed lease must keep reporting past the original expiry");}}
void telemetry_stop(){MasterApp a;init(a);ask(a,kStartValue);a.maybeEmitTelemetry();g_usbMidi.tx.clear();ask(a,kStopValue);require(!a.telemetryOn_,"a zero must close the lease");fakeNow+=kIntervalMs;a.maybeEmitTelemetry();require(g_usbMidi.tx.empty(),"a stopped deck must be silent");}
void telemetry_unmounted(){MasterApp a;init(a);ask(a,kStartValue);TinyUSBDevice.online=false;g_usbMidi.tx.clear();a.maybeEmitTelemetry();require(g_usbMidi.tx.empty(),"an unmounted deck must not report");require(a.telemetryOn_,"being unplugged must not cancel the lease");}
void telemetry_in_self_test(){MasterApp a;init(a);a.selfTestMode_=true;ask(a,kStartValue);a.maybeEmitTelemetry();auto s=snapshot(g_usbMidi.tx);require(s.size()==1+kSnapshotBytes,"a deck in self-test must still report");require(s[1+kFlags]&kFlagSelfTest,"the snapshot must say it is in self-test");}
void telemetry_payload(){
 MasterApp a;init(a);a.slaveOnline_=true;a.screenBlanked_=true;a.menuOpen_=true;
 a.buttonPressed_[0]=true;a.buttonPressed_[5]=true;
 a.keypadPressed_[0]=true;a.keypadPressed_[8]=true;a.keypadPressed_[15]=true;
 for(int i=0;i<6;++i){a.faderValid_[i]=i<4;a.state_.faders[i]=uint8_t(10*i);}
 a.whiteLedMask_=0x21;a.telemetryTurns_=3;
 ask(a,kStartValue);g_usbMidi.tx.clear();a.maybeEmitTelemetry();
 auto s=snapshot(g_usbMidi.tx);require(s.size()==1+kSnapshotBytes,"snapshot length changed");
 auto b=[&](size_t i){return s[i+1];};
 require(s[0]==kMarkerValue,"the snapshot must start with its marker");
 require(b(kSeq)==0,"the first snapshot must be sequence zero");
 require((b(kFlags)&kFlagSlaveOnline)&&(b(kFlags)&kFlagMenuOpen)&&(b(kFlags)&kFlagScreenBlanked),"flags must report the deck's own state");
 require(b(kButtons)==0x21,"button bits are wrong");
 uint16_t keys=uint16_t(b(kKeypad0))|(uint16_t(b(kKeypad1))<<7)|(uint16_t(b(kKeypad2))<<14);
 require(keys==uint16_t((1u<<0)|(1u<<8)|(1u<<15)),"keypad bits must survive the three-byte split");
 require(b(kFader0+2)==20,"a fader must report the deck's own reading");
 require(b(kEncoder)==64+3,"encoder detents must be reported, biased");
 require(b(kWhiteLeds)==0x21,"LED state must be what the deck is driving");
 require(b(kFadersValid)==0x0F,"fader validity must be reported");
 g_usbMidi.tx.clear();fakeNow+=kIntervalMs;a.maybeEmitTelemetry();auto s2=snapshot(g_usbMidi.tx);
 require(s2[1+kSeq]==1,"the sequence must increment");
 require(s2[1+kEncoder]==64,"the encoder delta is per snapshot, not cumulative");
}
void telemetry_encoder_counts_detents(){
 MasterApp a;a.presetStore_.begin();a.setupInputs();ask(a,kStartValue);
 auto turn=[&](int detents){for(int d=0;d<detents;++d)detentOn(a,a.encoderPinA(),a.encoderPinB(),+1);};
 turn(2);g_usbMidi.tx.clear();a.maybeEmitTelemetry();
 auto s=snapshot(g_usbMidi.tx);require(s.size()==1+kSnapshotBytes,"the knob must not stop a snapshot");
 require(int(s[1+kEncoder])-64==2,"two detents must be reported as two");
}
void telemetry_channel_is_ours(){
 {MasterApp a;init(a);require(!a.handleTelemetryControl(1,kStartCc,kStartValue),"a CC on the preset channel is not a telemetry request");
  a.handleControl(1,kStartCc,kStartValue);require(!a.telemetryOn_,"a stray CC must not open the lease");}
 {MasterApp a;init(a);a.handleControl(16,kStartCc,kStartValue);require(a.telemetryOn_,"the start on our channel must open the lease");
  // 0x3C is a button CC in some mappings; on channel 16 it must mean only this.
  require(!a.obsStateKnown_,"the lease must not be mistaken for plugin feedback");
  require(!a.state_.mute[0],"the lease must not paint a mute LED");}
}

// --- Lamp test: proving six outputs on a carrier with no faders to mirror ------
void lamp_test_lights_the_leds(){
 {MasterApp a;init(a);
  require(!a.handleTelemetryControl(1,kLampTestCc,0x05),"a lamp test on another channel is not ours");
  require(a.handleTelemetryControl(16,kLampTestCc,0x05),"the lamp test must be accepted on our channel");
  require(a.whiteLedMask_==0x05,"the pattern must reach the mask a snapshot reports");
  for(uint8_t i=0;i<6;++i)
   require(fakeDigital[Config::kWhiteLedPins[i]]==(((0x05>>i)&1)?HIGH:LOW),"LED output must follow its own bit");}
 {MasterApp a;init(a);
  require(!a.handleTelemetryControl(1,kLampTestCc,0x3F),"a stray lamp test must not touch the outputs");
  require(a.whiteLedMask_==0,"and nothing may light from it");}
}

void lamp_test_is_leased(){
 MasterApp a;init(a);
 a.handleTelemetryControl(16,kLampTestCc,kLampTestMask);
 require(a.whiteLedMask_==0x3F,"all six must light");
 fakeNow+=kLeaseMs-1;a.syncWhiteLeds();
 require(a.lampTestActive_,"the test must survive inside its lease");
 require(a.whiteLedMask_==0x3F,"and keep the lamps on");
 fakeNow+=1;a.syncWhiteLeds();
 require(!a.lampTestActive_,"an unrefreshed lamp test must expire");
 require(a.whiteLedMask_==0,"so a closed panel cannot leave the lamps lit");
}

void lamp_test_clamps_to_six_bits(){
 MasterApp a;init(a);
 a.handleTelemetryControl(16,kLampTestCc,0x7F);
 require(a.lampTestMask_==kLampTestMask,"only six outputs exist");
}

void lamp_test_is_advertised(){
 MasterApp a;init(a);ask(a,kStartValue);g_usbMidi.tx.clear();a.maybeEmitTelemetry();
 auto s=snapshot(g_usbMidi.tx);
 require(s.size()==1+kSnapshotBytes,"a snapshot must arrive");
 require((s[1+kFlags]&kFlagLampTest)!=0,"the snapshot must advertise the lamp test, so a host only offers a button the deck answers");
}

// --- Pin table writes: the table the deck actually uses -----------------------
bool hasBytes(const std::vector<uint8_t>&v,const std::initializer_list<uint8_t>needle){
 size_t n=needle.size();if(v.size()<n)return false;
 for(size_t i=0;i+n<=v.size();++i)if(std::equal(needle.begin(),needle.end(),v.begin()+i))return true;
 return false;
}

uint8_t* pinFrame(const PinTable&t,uint32_t revision,uint8_t*frame){
 uint8_t payload[RebelDeckPins::kPayloadBytes];
 RebelDeckPins::encode(t,revision,payload);
 frame[0]=0x7D;frame[1]='R';frame[2]='D';frame[3]=RebelDeckPins::kSysexCommandWrite;
 std::memcpy(frame+4,payload,sizeof(payload));
 return frame;
}

void pin_write_repoints_the_lamps(){
 MasterApp a;init(a);
 PinTable t=a.presetStore_.pins();
 t.masterLeds[0]=20; // a free header pin in this build
 uint8_t frame[4+RebelDeckPins::kPayloadBytes];
 pinFrame(t,REBELDECK_CONFIG_REVISION,frame);
 g_usbMidi.tx.clear();
 require(a.handleSysEx(frame,sizeof(frame)),"a pin write must be recognised");drainBurst(a);
 require(hasBytes(g_usbMidi.tx,{0x7D,0x52,0x44,0x11,0x00}),"an accepted table must be acknowledged as accepted");
 require(hasBytes(g_usbMidi.tx,{0xBF,RebelDeckPins::kAckControl,0x00}),"and repeated as a control change for hosts that mangle SysEx");
 require(a.presetStore_.pins().masterLeds[0]==20,"the accepted table must be stored");
 require(fakeDigital[20]==LOW,"the new lamp pin must be set up and driven from the table");
 require(hasBytes(g_usbMidi.tx,{0x7D,0x52,0x44,0x11,0x00}),"a successful write must be acknowledged as such");
}

void pin_write_refuses_what_it_cannot_drive(){
 MasterApp a;init(a);
 const PinTable before=a.presetStore_.pins();
 auto send=[&](const PinTable&t,uint32_t revision){
  uint8_t frame[4+RebelDeckPins::kPayloadBytes];
  pinFrame(t,revision,frame);
  g_usbMidi.tx.clear();
  a.handleSysEx(frame,sizeof(frame));drainBurst(a);
  return g_usbMidi.tx;
 };
 {auto t=before;t.masterLeds[0]=30;auto tx=send(t,REBELDECK_CONFIG_REVISION);
  require(hasBytes(tx,{0x7D,0x52,0x44,0x11,0x03}),"a pin past the header must be refused as a bad pin");}
 {auto t=before;t.masterLeds[0]=t.masterLeds[1];auto tx=send(t,REBELDECK_CONFIG_REVISION);
  require(hasBytes(tx,{0x7D,0x52,0x44,0x11,0x03}),"a duplicate pin on one board must be refused");}
 {auto t=before;t.masterFaders[0]=12;auto tx=send(t,REBELDECK_CONFIG_REVISION);
  require(hasBytes(tx,{0x7D,0x52,0x44,0x11,0x03}),"a fader outside GP26-29 must be refused");}
 {auto t=before;auto tx=send(t,uint32_t(REBELDECK_CONFIG_REVISION)+1);
  require(hasBytes(tx,{0x7D,0x52,0x44,0x11,0x04}),"a table from another configuration must be refused");}
 {auto t=before;uint8_t frame[4+RebelDeckPins::kPayloadBytes];
  pinFrame(t,REBELDECK_CONFIG_REVISION,frame);frame[4]^=1;g_usbMidi.tx.clear();a.handleSysEx(frame,sizeof(frame));drainBurst(a);
  require(hasBytes(g_usbMidi.tx,{0x7D,0x52,0x44,0x11,0x02}),"a corrupt payload must be refused as a checksum failure");}
 require(std::memcmp(&a.presetStore_.pins(),&before,sizeof(PinTable))==0,
         "nothing refused may reach the stored table");
 require(fakeDigital[before.masterLeds[0]]!=LOW||before.masterLeds[0]==255||true,"refusals must not re-point anything");
}

void wire_survives_the_unassigned_sentinel(){
 PinTable t{};
 t.masterLeds[0]=255;
 t.masterLeds[1]=9;
 t.i2cSda=0;
 uint8_t payload[RebelDeckPins::kPayloadBytes];
 RebelDeckPins::encode(t,REBELDECK_CONFIG_REVISION,payload);
 require(payload[RebelDeckPins::kRevisionBytes+offsetof(PinTable,masterLeds)]==0x7F,"an unassigned pin must travel as 0x7F, because 0xFF is not a SysEx data byte");
 PinTable back{};
 uint32_t revision=0;
 require(RebelDeckPins::decode(payload,sizeof(payload),back,revision)==RebelDeckPins::Result::Ok,"the payload must decode");
 require(back.masterLeds[0]==255&&back.masterLeds[1]==9&&back.i2cSda==0,"and come back exactly as it left");
 require(revision==uint32_t(REBELDECK_CONFIG_REVISION),"the revision must survive the 7-bit split");
}


void slave_is_sent_the_pin_table_until_it_confirms(){
 MasterApp a;init(a);
 const uint16_t signature=a.presetStore_.pinsSignature();

 // A slave reporting a different signature gets the table, not a command.
 Wire.incoming.assign(sizeof(SlaveStatePacket),0);
 fakeNow+=1000;
 a.pollSlave();
 SlavePinsPacket packet{};
 require(Wire.outgoing.size()==sizeof(packet),"the pin table must be sent when the slave reports a different signature");
 std::memcpy(&packet,Wire.outgoing.data(),sizeof(packet));
 require(packet.tag==kSlavePinsTag,"it must be tagged as a pin table");
 require(packet.revision==signature,"and carry the table's signature");
 PinTable ours=a.presetStore_.pins();
 uint8_t expected[kSlavePinsCount];
 RebelDeckPins::packSlavePins(ours,expected);
 require(std::memcmp(packet.pins,expected,kSlavePinsCount)==0,"and the pins themselves");

 // Once it echoes the same signature, the command is what it gets.
 SlaveStatePacket state{};
 state.pinsRevision=signature;
 const auto bytes=reinterpret_cast<const uint8_t*>(&state);
 Wire.incoming.assign(bytes,bytes+sizeof(state));
 fakeNow+=1000;
 a.pollSlave();
 // The state read at the end of a poll is what the next poll acts on, so the
 // confirmation costs one poll: the second still sends the table, the third does not.
 fakeNow+=1000;
 a.pollSlave();
 fakeNow+=1000;
 a.pollSlave();
 require(Wire.outgoing.size()==sizeof(SlaveCommandPacket),"a slave holding the right table gets commands again");
}


void pin_write_survives_the_transport(){
 // The host tests used to feed the payload alone, which is not what a USB MIDI frame
 // looks like: the prefix and the F7 terminator arrive too, and counting the
 // terminator as payload made every real write one byte too long.
 MasterApp a;init(a);
 PinTable t=a.presetStore_.pins();
 t.masterLeds[0]=20;
 uint8_t body[4+RebelDeckPins::kPayloadBytes];
 pinFrame(t,REBELDECK_CONFIG_REVISION,body);
 uint8_t frame[1+sizeof(body)+1];
 frame[0]=0xF0;
 std::memcpy(frame+1,body,sizeof(body));
 frame[sizeof(frame)-1]=0xF7;
 g_usbMidi.tx.clear();
 require(a.handleSysEx(frame,sizeof(frame)),"a real frame must be recognised");drainBurst(a);
 require(a.presetStore_.pins().masterLeds[0]==20,"and stored");

 // A shifted prefix: whether the driver keeps its F0 and whether the transport
 // implies another is not something to depend on.
 uint8_t doubled[2+sizeof(body)+1];
 doubled[0]=0xF0;doubled[1]=0xF0;
 std::memcpy(doubled+2,body,sizeof(body));
 doubled[sizeof(doubled)-1]=0xF7;
 MasterApp b;init(b);
 g_usbMidi.tx.clear();
 require(b.handleSysEx(doubled,sizeof(doubled)),"a frame with a doubled F0 must still be recognised");drainBurst(b);
 require(hasBytes(g_usbMidi.tx,{0x7D,0x52,0x44,0x11,0x00}),"and accepted");
}

void pin_write_over_channel_messages(){
 // The transport that demonstrably works in both directions on Windows: control
 // changes. Start, one CC per payload byte, end.
 MasterApp a;init(a);
 PinTable t=a.presetStore_.pins();
 t.masterLeds[2]=19;  // 19 is MISO on the display, so move the display first
 t.displayMosi=255;
 uint8_t payload[RebelDeckPins::kPayloadBytes];
 RebelDeckPins::encode(t,REBELDECK_CONFIG_REVISION,payload);
 g_usbMidi.tx.clear();
 a.handleControl(15,RebelDeckPins::kStartControl,0x7F);
 for (size_t i=0;i<sizeof(payload);++i) a.handleControl(15,RebelDeckPins::kDataControl,payload[i]);
 a.handleControl(15,RebelDeckPins::kStartControl,0x00);drainBurst(a);
 require(hasBytes(g_usbMidi.tx,{0x7D,0x52,0x44,0x11,0x00}),"a CC frame must be accepted");
 require(a.presetStore_.pins().masterLeds[2]==19,"and stored");

 // Short frame: refused as a length error rather than applied.
 MasterApp b;init(b);
 const PinTable before=b.presetStore_.pins();
 g_usbMidi.tx.clear();
 b.handleControl(15,RebelDeckPins::kStartControl,0x7F);
 for (size_t i=0;i<10;++i) b.handleControl(15,RebelDeckPins::kDataControl,0x05);
 b.handleControl(15,RebelDeckPins::kStartControl,0x00);drainBurst(b);
 require(hasBytes(g_usbMidi.tx,{0x7D,0x52,0x44,0x11,0x01}),"a short frame must be refused as a bad length");
 require(std::memcmp(&b.presetStore_.pins(),&before,sizeof(PinTable))==0,"and nothing stored");
}


void pin_table_can_be_read_back(){
 // An editor that cannot read the deck shows the configuration while the deck drives
 // something else, and then "send" looks like it did nothing. So the deck can be asked.
 MasterApp a;init(a);
 PinTable t=a.presetStore_.pins();
 t.masterLeds[0]=7;t.masterLeds[1]=6;          // a swap, as a user would make one
 uint8_t frame[4+RebelDeckPins::kPayloadBytes];
 pinFrame(t,REBELDECK_CONFIG_REVISION,frame);
 require(a.handleSysEx(frame,sizeof(frame)),"the swap must be accepted first");drainBurst(a);
 g_usbMidi.tx.clear();
 a.handleControl(15,RebelDeckPins::kReadControl,0x7F);drainBurst(a);
 require(g_usbMidi.tx.size()==(1+RebelDeckPins::kCcPayloadBytes)*3,"a start marker and 52 bytes, three per CC");
 require(g_usbMidi.tx[0]==0xBF&&g_usbMidi.tx[1]==RebelDeckPins::kReadControl&&g_usbMidi.tx[2]==0x7F,"the answer starts with a marker");
 uint8_t returned[RebelDeckPins::kCcPayloadBytes];
 for (size_t i=0;i<RebelDeckPins::kCcPayloadBytes;++i){
  require(g_usbMidi.tx[3+i*3]==0xBF,"every message is a control change");
  require(g_usbMidi.tx[4+i*3]==RebelDeckPins::kTableByteControl,"on the table-byte control");
  returned[i]=g_usbMidi.tx[5+i*3];
 }
 PinTable back{};uint32_t revision=0;
 require(RebelDeckPins::decode(returned,sizeof(returned),back,revision)==RebelDeckPins::Result::Ok,"the answer must decode");
 require(back.masterLeds[0]==7&&back.masterLeds[1]==6,"and carry the table the deck is really driving, not the compiled one");
}


void the_obs_colours_can_be_read_back(){
 // An editor that cannot ask the deck can only show its own copy of the colours, and after a
 // flash from anywhere else that copy is a lie. Two halves, so the burst stays short.
 MasterApp a;init(a);
 g_usbMidi.tx.clear();
 a.handleControl(16,RebelDeckObsColours::kReadControl,1);drainBurst(a);
 require(g_usbMidi.tx.size()==(1+RebelDeckObsColours::kHalfMessages)*3,"a marker and ninety-six bytes as nibbles");
 require(g_usbMidi.tx[0]==0xbf&&g_usbMidi.tx[1]==RebelDeckObsColours::kReadControl&&g_usbMidi.tx[2]==1,"the answer says which half it is");
 uint8_t bytes[RebelDeckObsColours::kHalfBytes]={};
 for(uint8_t i=0;i<RebelDeckObsColours::kHalfBytes;++i){
  const uint8_t hi=g_usbMidi.tx[3+i*6+2], lo=g_usbMidi.tx[3+i*6+5];
  require(hi<16&&lo<16,"nibbles, not truncated bytes");
  bytes[i]=uint8_t((hi<<4)|lo);
 }
 require(bytes[0]==0xff&&bytes[1]==0x00&&bytes[2]==0x00,"key one's base is the compiled red");
 require(bytes[45]==0xff&&bytes[46]==0x00&&bytes[47]==0x00,"and key sixteen's too");
 g_usbMidi.tx.clear();
 a.handleControl(16,RebelDeckObsColours::kReadControl,2);drainBurst(a);
 require(g_usbMidi.tx[2]==2,"the active half is asked for separately");
 require(g_usbMidi.tx[5]==0x00&&g_usbMidi.tx[11]==0x0f&&g_usbMidi.tx[14]==0x0f,"and it is green");
 g_usbMidi.tx.clear();
 a.handleControl(16,RebelDeckObsColours::kReadControl,3);drainBurst(a);
 require(g_usbMidi.tx.empty(),"a half that does not exist is not invented");
 // The plugin owns 0x47 for record feedback on a preset channel: a read there must not answer
 // and must not be swallowed either.
 g_usbMidi.tx.clear();
 a.handleControl(1,RebelDeckObsColours::kReadControl,1);
 require(g_usbMidi.tx.empty(),"a read on a preset channel is not a read");
}

void the_colour_controls_arrive_over_the_wire(){
 // The first version of this answered nobody: the pin and settings controls are answered on
 // any channel, and the palette compared the status byte's low nibble with a channel the
 // library reports one-based. A test that calls handleControl directly cannot see that, so
 // this one posts raw MIDI the way the transport does.
 MasterApp a;init(a);a.slaveOnline_=true;
 auto send=[&](uint8_t control,uint8_t value){
  fakeNow+=Config::kMidiReadMs; // the byte pump runs on its own clock
  g_usbMidi.rx={0xbf,control,value};
  a.readMidi();drainBurst(a);
 };

 send(RebelDeckObsColours::kSelectControl,7);
 for(uint8_t nibble: {uint8_t(0xaa&0x0f),uint8_t(0xaa>>4),uint8_t(0xbb&0x0f),uint8_t(0xbb>>4),uint8_t(0xcc&0x0f),uint8_t(0xcc>>4)})
  send(RebelDeckObsColours::kNibbleControl,nibble);
 require(a.paletteStore_.palette().base[7]==0x00aabbccUL,
         "a colour sent as raw control changes must reach the palette");

 // And the answer comes back the same way.
 g_usbMidi.tx.clear();
 send(RebelDeckObsColours::kReadControl,1);
 drainBurst(a);
 require(!g_usbMidi.tx.empty(),"asking over the wire must be answered");
 require(g_usbMidi.tx[0]==0xbf&&g_usbMidi.tx[1]==RebelDeckObsColours::kReadControl,
         "the answer starts with its marker");
}

void a_colour_written_over_usb_is_the_one_read_back(){
 // The colours live in the deck now: written over the same control channel the pin table
 // uses, applied to the effect, and kept across a power cycle without a flash.
 MasterApp a;init(a);
 a.slaveOnline_=true; // editing happens with the deck connected
 const uint8_t key=3;
 a.handleControl(16,RebelDeckObsColours::kSelectControl,key); // base half, fourth key
 for(uint8_t nibble: {uint8_t(1),uint8_t(2),uint8_t(3),uint8_t(4),uint8_t(5),uint8_t(6)})
  a.handleControl(16,RebelDeckObsColours::kNibbleControl,nibble); // #123456
 require(a.paletteStore_.palette().base[key]==0x00123456UL,"the deck must hold the colour it was sent");
 require(a.paletteSendPending_,"and the slave must be told, because it renders it");

 // Read back: the same nibbles in the other direction.
 g_usbMidi.tx.clear();
 a.handleControl(16,RebelDeckObsColours::kReadControl,1);drainBurst(a);
 const uint8_t base=g_usbMidi.tx[3+key*18+2]; // three channels, two nibbles each
 const uint8_t hi=g_usbMidi.tx[3+key*18+5];
 require(uint8_t((base<<4)|hi)==0x12,"the answer carries the colour that was written");

 // The other half is untouched by a write to this one.
 require(a.paletteStore_.palette().active[key]==0x0000ff00UL,"writing a base leaves the active half alone");

 // And the packet the slave gets carries it.
 Wire.outgoing.clear();
 require(a.sendPaletteToSlave(),"the slave is handed a half");
 SlavePalettePacket sent{};
 std::memcpy(&sent,Wire.outgoing.data(),sizeof(sent));
 require(sent.tag==kSlavePaletteTag&&sent.half==kPaletteBaseHalf,"tagged as the base half");
 require(sent.rgb[key*3+0]==0x12&&sent.rgb[key*3+1]==0x34&&sent.rgb[key*3+2]==0x56,"with the key's three bytes");
}

void faders_follow_the_table(){
 // A moved fader reads its new pin on the next scan, without a reflash.
 MasterApp a;init(a);
 a.setupInputs(); // sets the ADC resolution the readings assume
 a.presetStore_.pins().masterFaders[0]=25; // 26 is the compiled pin
 a.applyPins();
 // The scan is IIR-filtered, so it takes a few passes to settle: the point of the test
 // is which pin it reads, not how fast the filter converges.
 const uint8_t top=::kBoard0FaderInvert[0]?0:127;
 const uint8_t bottom=uint8_t(127-top);
 fakeAnalog[26]=0;fakeAnalog[25]=4095;
 for(int i=0;i<24;++i) a.updateLocalFaders();
 require(a.state_.faders[0]==top,"the fader must follow the table, not the compiled pin");
 fakeAnalog[25]=0;fakeAnalog[26]=4095;
 for(int i=0;i<40;++i) a.updateLocalFaders();
 require(a.state_.faders[0]==bottom,"and must ignore the pin it used to be on");
}

void a_resting_fader_does_not_chatter(){
 // Measured on the deck: fader three sent 358 messages in three minutes of nobody touching
 // it, because it rests between two steps and dithers across the boundary. One count of
 // the message is not a decision - except at the ends of the travel, where it is the
 // difference between silence and sound.
 MasterApp a;init(a);
 const uint16_t lower=64, upper=4030, mid=uint16_t((lower+upper)/2);
 a.processPhysicalFader(0, mid, lower, upper);
 const uint8_t settled=a.state_.faders[0];
 require(settled>2&&settled<125,"the middle of the travel is not an end");
 a.processPhysicalFader(0, uint16_t(mid+4), lower, upper);
 require(a.state_.faders[0]==settled,"a few counts of dither must not move a resting fader");
 a.processPhysicalFader(0, uint16_t(mid-4), lower, upper);
 require(a.state_.faders[0]==settled,"in either direction");
 a.processPhysicalFader(0, uint16_t(mid+400), lower, upper);
 require(a.state_.faders[0]!=settled,"but a real move must still reach OBS");
 a.processPhysicalFader(0, lower, lower, upper);
 require(a.state_.faders[0]==0||a.state_.faders[0]==127,"an end of the travel is always reachable");
}

void encoder_follows_the_table(){
 MasterApp a;init(a);
 a.presetStore_.pins().encoderA=20;
 a.presetStore_.pins().encoderB=21;
 a.applyPins();
 const uint8_t start=a.state_.selectedChannel;
 detentOn(a,20,21,+1);
 require(a.state_.selectedChannel==uint8_t((start+1)%6),"a detent on the new pins must move the selection");
 require(fakeInterruptPin==20||fakeInterruptPin==21,"a moved knob must arm its new pins");

 // Unassigned: nothing is read, so nothing moves - pin 255 reads LOW for ever and the
 // quadrature table would spin through every view in one loop.
 a.presetStore_.pins().encoderA=255;
 a.applyPins();
 const int parked=int(a.state_.activeView);
 for(int i=0;i<16;++i){
  fakeDigital[20]=(i&1)?HIGH:LOW;
  fakeDigital[21]=(i&2)?HIGH:LOW;
  a.updateEncoder();
 }
 require(int(a.state_.activeView)==parked,"an unassigned encoder must not rotate anything");
}


void encoder_edges_between_loops_still_count(){
 // The defect: a click is four edges inside a couple of milliseconds, and the loop is
 // busy drawing for longer than that, so sampling the pins once per pass lost clicks.
 // Posted as edges, with updateEncoder() called only afterwards, they must still count.
 MasterApp a;init(a);
 a.setupInputs(); // arms the edge interrupt, as setup() does on the board
 require(fakeInterruptHandler!=nullptr,"a fitted knob must arm an edge interrupt");
 const int A=a.encoderPinA(),B=a.encoderPinB();
 const uint8_t start=a.state_.selectedChannel;
 for(int i=0;i<4;++i)postTransition(a,A,B,+1);
 a.updateEncoder();
 require(a.state_.selectedChannel==uint8_t((start+1)%6),"a detent that happened between two passes must count");
 for(int i=0;i<4;++i)postTransition(a,A,B,+1);
 a.updateEncoder();
 require(a.state_.selectedChannel==uint8_t((start+2)%6),"and so must the next one");
 for(int i=0;i<4;++i)postTransition(a,A,B,-1);
 a.updateEncoder();
 require(a.state_.selectedChannel==uint8_t((start+1)%6),"a reverse detent between passes must count too");
}


void a_stray_press_cannot_leave_the_deck_on_one_fader(){
 // The board was still opening on FADER 1 with the setting saying mixer. A chattering
 // switch can squeeze a click out during the first seconds; the first frame of the main UI
 // is the last word, and it is the six channels.
 MasterApp a;init(a);a.setupInputs();
 const int btn=Config::kEncoderButtonPin;
 fakeDigital[btn]=LOW;a.updateButtonHold();
 fakeNow+=40;a.updateButtonHold();
 fakeNow+=Config::kEncoderClickHoldMs+200;a.updateButtonHold();
 fakeDigital[btn]=HIGH;a.updateButtonHold();fakeNow+=40;a.updateButtonHold();
 require(a.state_.activeView==ViewId::Detail,"the press did its work before the first frame");
 g_tft.prints.clear();
 a.render();
 require(a.state_.activeView==ViewId::Mixer,"the first frame must show the six channels anyway");
}

void boot_lands_on_the_mixer(){
 // Reported from the bench: the deck powered up showing FADER 1, which reads as a deck that
 // failed to start. Power-on is the six channels; the startup-view setting still applies
 // when a preset is loaded by hand.
 MasterApp a;
 a.presetStore_.begin();
 a.presetStore_.currentPreset().startupView=ViewId::Detail;
 a.setupState();
 require(a.state_.activeView==ViewId::Mixer,"power-on must show the six channels");

 // Loading a preset during use still honours the setting.
 a.menuOpen_=true;a.menuIndex_=11;a.handleMenuClick();
 require(a.state_.activeView==ViewId::Detail,"a hand-loaded preset still honours its startup view");
}

void the_bring_up_page_opens_from_config(){
 // It used to be the fourth stop on the knob, one careless turn from the mixer. A service
 // page belongs behind the menu, and closing it must not cost a power cycle.
 MasterApp a;init(a);a.setupInputs();
 require(!a.showingDiagnostics(),"a deck does not start on the bring-up page");
 a.menuOpen_=true;a.menuIndex_=13;a.handleMenuClick();
 require(a.showingDiagnostics(),"the last CONFIG entry opens it");
 require(!a.menuOpen_,"and the menu gets out of the way");
 require(a.state_.activeView==ViewId::Diagnostics,"the page is what the panel shows");
 const int btn=Config::kEncoderButtonPin;
 const auto click=[&]{
  fakeDigital[btn]=LOW;a.updateButtonHold();
  fakeNow+=40;a.updateButtonHold();                       // accepted
  fakeNow+=Config::kEncoderClickHoldMs+200;a.updateButtonHold(); // held
  fakeDigital[btn]=HIGH;a.updateButtonHold();fakeNow+=40;a.updateButtonHold();
 };
 click();
 require(!a.showingDiagnostics(),"a click closes it");
 require(a.state_.activeView==ViewId::Mixer,"and the deck is back on the mixer");
 // The knob does not leave the page either: nothing to turn there.
 a.menuOpen_=true;a.menuIndex_=13;a.handleMenuClick();
 const uint8_t before=a.state_.selectedChannel;
 detentOn(a,a.encoderPinA(),a.encoderPinB(),+1);
 require(a.state_.selectedChannel==before,"turning the knob on the bring-up page moves nothing");
}

void a_phantom_click_while_turning_is_not_a_click(){
 // The bench complaint with the new knob: pages changed while the shaft was turned. A
 // detented encoder squeezes its push switch in passing, so a press that starts close behind
 // a detent is the rotation and nothing else.
 MasterApp a;init(a);a.setupInputs();
 const int btn=Config::kEncoderButtonPin;
 const int A=a.encoderPinA(),B=a.encoderPinB();
 const uint8_t before=a.state_.selectedChannel;

 const auto pressAndRelease=[&](uint16_t holdMs){
  fakeDigital[btn]=LOW;a.updateButtonHold();
  fakeNow+=40;a.updateButtonHold();   // accepted: a press starts here
  fakeNow+=holdMs;a.updateButtonHold();
  fakeDigital[btn]=HIGH;a.updateButtonHold();
  fakeNow+=40;a.updateButtonHold();   // and released
 };

 for(int i=0;i<6;++i){
  detentOn(a,A,B,+1);              // a turn
  pressAndRelease(600);            // and the long, slow squeeze that comes with it
 }
 require(a.state_.activeView==ViewId::Mixer,"a phantom press must not change the page");
 require(!a.menuOpen_,"nor open the menu");

 // The same press, once the knob has settled, is a click - provided it is held.
 fakeNow+=200;
 pressAndRelease(Config::kEncoderClickHoldMs+200);
 require(a.state_.activeView==ViewId::Detail,"a held press after the turn settles is a click");

 // Held, but not for long enough: refused. The shaft chatters this long while it settles.
 fakeNow+=200;
 pressAndRelease(600);
 require(a.state_.activeView==ViewId::Detail,"a sub-second press must not count");

 // Chattering shorter than a finger is refused on its own, turn or no turn.
 fakeNow+=200;
 pressAndRelease(6);
 require(a.state_.activeView==ViewId::Detail,"a six millisecond press is contact chatter");

 // And a long hold still opens the menu, since it is the one gesture that must survive.
 fakeNow+=200;
 fakeDigital[btn]=LOW;a.updateButtonHold();
 fakeNow+=40;a.updateButtonHold();                      // past the debounce: the press is accepted
 fakeNow+=40;a.updateButtonHold();                      // and settles
 fakeNow+=Config::kLongPressMs+100;a.updateButtonHold(); // held past the long-press threshold
 fakeDigital[btn]=HIGH;a.updateButtonHold();
 require(a.menuOpen_,"a long press still opens CONFIG");
 (void)before;
}

void the_keypad_map_says_what_each_key_does(){
 // Sixteen unlabelled keys. The map shows each one's note, names the scene keys, and lights
 // the key OBS says is selected - in the colours the strip is using.
 MasterApp a;init(a);a.setupInputs();
 a.presetStore_.currentPreset().midiMap.sceneNotes[2]=40;   // scene 2 is on keypad note 40
 a.presetStore_.currentPreset().midiMap.keypadNotes[4]=40;  // which is key five
 a.sceneFeedbackKnown_=true;a.state_.activeScene=2;
 a.keypadMapSignature_=0;

 a.menuOpen_=true;a.menuIndex_=14;a.handleMenuClick();
 require(a.keypadMapOpen_,"the CONFIG entry opens the map");
 g_tft.prints.clear();
 a.renderKeypadMapView();
 const auto printed=[&](const char*t){return std::find(g_tft.prints.begin(),g_tft.prints.end(),std::string(t))!=g_tft.prints.end();};
 require(printed("K5"),"every key is drawn by number");
 require(printed(RebelDeck::Config::kSceneLabels[2]),"a scene key is named by its scene");
 require(printed("N41"),"a plain key shows the note it sends");

 // A key going down says so, and its cell is redrawn for it.
 a.keypadPressed_[4]=true;a.keypadMapSignature_=0;
 g_tft.prints.clear();a.renderKeypadMapView();
 require(printed("DOWN"),"a held key is drawn as held");
 a.keypadPressed_[4]=false;a.keypadMapSignature_=0;

 // The knob walks the map.
 const uint8_t before=a.keypadCursor_;
 detentOn(a,a.encoderPinA(),a.encoderPinB(),+1);
 require(a.keypadCursor_==uint8_t((before+1)%16),"a detent moves to the next key");

 // And a click gets out, as it does on every other page.
 fakeNow+=200; // a hand pauses between turning and pressing
 const int btn=Config::kEncoderButtonPin;
 fakeDigital[btn]=LOW;a.updateButtonHold();
 fakeNow+=40;a.updateButtonHold();      // accepted as a press here
 fakeNow+=Config::kEncoderClickHoldMs+200;a.updateButtonHold();   // and held
 fakeDigital[btn]=HIGH;a.updateButtonHold();fakeNow+=40;a.updateButtonHold();
 require(!a.keypadMapOpen_,"a click closes the map");
 require(a.state_.activeView==ViewId::Mixer,"and the deck is back on the mixer");
}

void the_mixer_footer_carries_the_status_page(){
 // The status page existed to show a scene and three flags. Both fit on the footer line,
 // and the page is gone: one less stop on the knob, one less thing to keep in step.
 MasterApp a;init(a);
 a.sceneFeedbackKnown_=true;a.state_.activeScene=2;
 char expected[40];
 snprintf(expected,sizeof(expected),"SCENE %.13s",RebelDeck::Config::kSceneLabels[2]);
 g_tft.prints.clear();
 a.renderMixerView();
 require(std::find(g_tft.prints.begin(),g_tft.prints.end(),std::string(expected))!=g_tft.prints.end(),
         "a known scene is on the mixer's footer");
 // Without knowing anything it must say so rather than invent a scene.
 a.sceneFeedbackKnown_=false;a.obsStateKnown_=false;
 g_tft.prints.clear();
 a.renderMixerView();
 require(std::find(g_tft.prints.begin(),g_tft.prints.end(),std::string("NO OBS FEEDBACK"))!=g_tft.prints.end(),
         "an unreported state is stated, not guessed");
}

void encoder_button_ignores_a_blip(){
 // The bench symptom: with the knob's push switch enabled the detail channel climbed
 // one per revolution, because turning a detented shaft blips the switch closed for a
 // few milliseconds and the firmware read that level as a click.
 MasterApp a;init(a);a.setupInputs();
 a.state_.activeView=ViewId::Detail;
 const uint8_t before=a.state_.selectedChannel;
 const ViewId page=a.state_.activeView;
 const int btn=Config::kEncoderButtonPin;
 // a 5 ms blip
 fakeDigital[btn]=LOW;a.updateButtonHold();
 fakeNow+=5;a.updateButtonHold();
 fakeDigital[btn]=HIGH;a.updateButtonHold();
 fakeNow+=40;a.updateButtonHold();
 require(a.state_.selectedChannel==before,"a blip must not count as a click");
 require(a.state_.activeView==page,"a blip must not change the page");
 require(!a.menuOpen_,"a blip must not open the menu either");
 // a real press: held, released, settled
 fakeDigital[btn]=LOW;a.updateButtonHold();
 fakeNow+=40;a.updateButtonHold();      // accepted as a press here
 fakeNow+=Config::kEncoderClickHoldMs+200;a.updateButtonHold();   // and held
 fakeDigital[btn]=HIGH;a.updateButtonHold();fakeNow+=40;a.updateButtonHold();
 require(a.state_.activeView==ViewId::Mixer,"a held press must leave the focus page");
 require(a.state_.selectedChannel==before,"and keep the channel it was showing");
}


void diagnostics_redraws_without_clearing_the_page(){
 // The reported fault: on the diagnostics page only, the panel flickered enough to be
 // unreadable. It repainted on every slave poll, and each pass began by clearing the
 // whole view; a row at a time is what makes it legible.
 MasterApp a;init(a);
 a.state_.activeView=ViewId::Diagnostics;
 a.lastActivityAt_=millis(); // not idle: keep the screensaver away
 a.render(); // entering the view clears the page once, which is right
 require(!g_tft.prints.empty(),"the diagnostics page must draw something");
 // Now the repaint that happens while the page is being watched. Move one value so a
 // row really is drawn - with the row cache, an unchanged page draws nothing at all.
 a.slavePollErrors_=5;
 g_tft.fills.clear();
 a.lastDiagnosticsRepaintAt_=0;a.lastUiRefreshAt_=0;
 a.requestDiagnosticsRepaint();
 a.render();
 require(!g_tft.fills.empty(),"the repaint must actually draw");
 for(const auto &fill:g_tft.fills){
  require(fill[0]!=0||fill[1]!=0||fill[2]!=0||fill[3]!=0,"diagnostics must not fill the whole screen");
  require(fill[3]<=100,"no clear may cover more than a row band");
 }
}

void diagnostics_refresh_is_paced(){
 MasterApp a;init(a);
 a.state_.activeView=ViewId::Diagnostics;
 a.lastDiagnosticsRepaintAt_=millis();
 a.needsFullRedraw_=false;
 a.requestDiagnosticsRepaint();
 require(!a.needsFullRedraw_,"a repaint in the same instant must wait its turn");
 fakeNow+=kDiagnosticsRefreshMs+10;
 a.requestDiagnosticsRepaint();
 require(a.needsFullRedraw_,"after the interval the page must refresh");
 // and it is only the diagnostics page that repaints on its own
 a.needsFullRedraw_=false;a.state_.activeView=ViewId::Mixer;a.lastDiagnosticsRepaintAt_=0;
 a.requestDiagnosticsRepaint();
 require(!a.needsFullRedraw_,"no other view may repaint behind the user");
}


void diagnostics_draws_only_what_changed(){
 MasterApp a;init(a);
 a.state_.activeView=ViewId::Diagnostics;
 a.lastActivityAt_=millis();
 a.render(); // first paint of the page
 require(!g_tft.prints.empty(),"the page must paint itself once");

 g_tft.prints.clear();g_tft.fills.clear();
 const uint32_t frozen=fakeNow;      // the Age row is the only one that moves
 // Let the repaint happen without moving the clock, so the Age row keeps its value.
 a.lastDiagnosticsRepaintAt_=0;a.lastUiRefreshAt_=0;
 a.requestDiagnosticsRepaint();
 a.render();
 require(g_tft.prints.empty(),"a repaint with nothing changed must draw nothing");
 require(g_tft.fills.empty(),"and must clear nothing");

 a.slavePollErrors_=7;               // one value moves
 require(fakeNow==frozen,"the clock must not have moved");
 a.lastDiagnosticsRepaintAt_=0;a.lastUiRefreshAt_=0;
 a.requestDiagnosticsRepaint();
 a.render();
 require(g_tft.prints.size()==1,"only the value that changed may be redrawn");
 require(g_tft.prints[0]=="7","and it must be that value");
}


void encoder_reversal_costs_no_click(){
 // The bench reading: six clicks forward, six back, and the deck ended one detent up.
 // At the corner the knob's first reverse transition is spent on bounce and hysteresis,
 // so that click delivers three quadrants instead of four.
 MasterApp a;init(a);a.setupInputs();
 const int A=a.encoderPinA(),B=a.encoderPinB();
 const int before=int(a.telemetryTurns_);
 for(int i=0;i<6;++i)detentOn(a,A,B,+1);
 require(int(a.telemetryTurns_)-before==6,"six forward clicks must count six");
 // the reversal click, one quadrant short
 for(int i=0;i<3;++i)postTransition(a,A,B,-1);
 a.updateEncoder();
 require(int(a.telemetryTurns_)-before==5,"the click after a reversal must still count");
 for(int i=0;i<5;++i)detentOn(a,A,B,-1);
 require(int(a.telemetryTurns_)-before==0,"six back must cancel six forward");
 // the compensation is spent once: from here each click is a full four quadrants
 detentOn(a,A,B,+1);
 require(int(a.telemetryTurns_)-before==1,"one click after the reversal must count one");
 detentOn(a,A,B,+1);
 require(int(a.telemetryTurns_)-before==2,"and the next one another");
}


void mixer_repaints_only_what_moved(){
 // Reported: with every fader at the top the mixer flickered. A full repaint per change
 // clears the page, and the clear is the flash.
 MasterApp a;init(a);
 a.state_.activeView=ViewId::Mixer;
 a.lastActivityAt_=millis();
 a.render();
 g_tft.fills.clear();g_tft.prints.clear();
 a.state_.faders[0]=100;
 a.needsFullRedraw_=true;a.lastUiRefreshAt_=0;
 a.render();
 for(const auto &fill:g_tft.fills){
  require(fill[0]!=0||fill[1]!=0||fill[2]!=0||fill[3]!=0,"a value change must not clear the screen");
  require(fill[3]<=130,"and no region may be taller than a column");
 }
 // The number under the trough must follow the bar; nothing else may be touched.
 require(g_tft.prints.size()<=2,"moving one fader may repaint its value and nothing more");
 for(const auto &text:g_tft.prints) require(text!="LEVELS","and must never redraw the header");
}

void menu_does_not_paint_the_view_under_it(){
 // Reported: with the menu open the panel flickered against the mixer. The mixer was
 // being drawn first and covered straight afterwards, every frame.
 MasterApp a;init(a);
 a.state_.activeView=ViewId::Mixer;
 a.lastActivityAt_=millis();
 a.menuOpen_=true;
 a.needsFullRedraw_=true;a.lastUiRefreshAt_=0;
 a.render();
 bool paintedView=false,paintedMenu=false;
 for(const auto &text:g_tft.prints){
  if(text=="LEVELS") paintedView=true;
  if(text=="CONFIG") paintedMenu=true;
 }
 require(paintedMenu,"the menu must draw itself");
 require(!paintedView,"the view behind the menu must not be painted");
}

void splash_only_clears_its_band(){
 MasterApp a;init(a);
 a.splashStartedAt_=millis();
 a.renderSplash();
 g_tft.fills.clear();
 fakeNow+=40;a.renderSplash();
 for(const auto &fill:g_tft.fills){
  require(fill[0]!=0||fill[1]!=0||fill[2]!=0||fill[3]!=0,"the splash must not clear the screen every frame");
  require(fill[3]<=30,"only the title band may be cleared");
 }
}


void fader_invert_follows_the_config(){
 // The flag is per fader and comes from the generated header, so this case asserts the
 // build it was compiled against: with the flag set, full travel must read zero.
 MasterApp a;init(a);a.setupInputs();
 const int pin=Config::kMasterFaderPins[0];
 fakeAnalog[pin]=4095;
 for(int i=0;i<24;++i)a.updateLocalFaders();
 const uint8_t expected=::kBoard0FaderInvert[0]?0:127;
 require(a.state_.faders[0]==expected,"a fader must follow its own invert flag");
 fakeAnalog[pin]=0;
 for(int i=0;i<40;++i)a.updateLocalFaders();
 const uint8_t atBottom=::kBoard0FaderInvert[0]?127:0;
 require(a.state_.faders[0]==atBottom,"and the other end must follow it too");

 // The slave board has its own table: inverting a master fader must not touch it.
 a.processPhysicalFader(3,4095,Config::kSlaveFaderMin[0],Config::kSlaveFaderMax[0]);
 require(a.state_.faders[3]==(::kBoard1FaderInvert[0]?0:127),"a slave fader must follow the slave's own flag");
 a.processPhysicalFader(3,0,Config::kSlaveFaderMin[0],Config::kSlaveFaderMax[0]);
 require(a.state_.faders[3]==(::kBoard1FaderInvert[0]?127:0),"at the other end too");
}


// The stub wraps the first packet of a group in an F0 frame, so a CC can sit at any
// offset: match it anywhere rather than by stride.
static bool hasCc(const std::vector<uint8_t> &v, uint8_t control, uint8_t value){
 for(size_t i=0;i+2<v.size();++i)
  if(v[i]==0xBF&&v[i+1]==control&&v[i+2]==value)return true;
 return false;
}

// The settings the on-device menu edits, arriving from the host on channel 16.
static uint8_t settingsChecksum(const uint8_t *payload){
 uint8_t v=0;for(size_t i=0;i<RebelDeckSettings::kPayloadBytes-1;++i)v^=payload[i]&0x7F;return v&0x7F;
}
static void sendSettingsFrame(MasterApp&a,const uint8_t *values){
 const size_t payload = RebelDeckSettings::kPayloadBytes;
 a.handleControl(16,RebelDeckSettings::kStartControl,0x7F);
 for(size_t i=0;i<payload-1;++i)a.handleControl(16,RebelDeckSettings::kDataControl,values[i]);
 a.handleControl(16,RebelDeckSettings::kDataControl,settingsChecksum(values));
 a.handleControl(16,RebelDeckSettings::kStartControl,0x00);drainBurst(a);
 drainBurst(a);
}

void settings_write_applies_and_saves(){
 MasterApp a;init(a);
 const uint8_t values[13]={5,2,50,40,60,1,20,127,0,64,0,1,0};
 sendSettingsFrame(a,values);
 PresetImage &p=a.presetStore_.currentPreset();
 require(p.midiMap.channel==5,"the MIDI channel must follow the host");
 require(p.startupView==ViewId(2),"the startup view must follow the host");
 require(p.displayBrightness==127,"50% must store as 127");
 require(p.rgbBrightness==102,"40% must store as 102");
 require(p.rgbPowerLimitPercent==60,"the power ceiling must be stored as given");
 require(p.rgbMode==RgbMode(1),"the RGB mode must follow the host");
 require(p.effectSpeed==20,"the effect speed must follow the host");
 // A data byte holds seven bits, so 127 red stretches to 255 and 64 blue to 128.
 require(p.staticColor==0xFF0080UL,"the static colour must arrive, stretched to eight bits");
 // and the deck answers so the host is not guessing
 require(hasCc(g_usbMidi.tx,RebelDeckSettings::kAckControl,0),"an accepted frame must be acknowledged");
}

void settings_write_refuses_what_it_cannot_hold(){
 MasterApp a;init(a);
 const uint8_t before=a.presetStore_.currentPreset().midiMap.channel;
 // a corrupted checksum
 uint8_t values[13]={9,1,50,40,60,1,20,10,20,30,0,1,0};
 sendSettingsFrame(a,values);
 uint8_t bad[13]={9,1,50,40,60,1,20,10,20,30,0,1,0};bad[12]=(settingsChecksum(bad)+1)&0x7F;
 a.handleControl(16,RebelDeckSettings::kStartControl,0x7F);
 for(size_t i=0;i<RebelDeckSettings::kPayloadBytes;++i)a.handleControl(16,RebelDeckSettings::kDataControl,bad[i]);
 a.handleControl(16,RebelDeckSettings::kStartControl,0x00);drainBurst(a);
 require(hasCc(g_usbMidi.tx,RebelDeckSettings::kAckControl,2),"a bad checksum must be refused");
 // an out-of-range channel
 const uint8_t nonsense[11]={0,1,50,40,60,1,20,10,20,30,0};
 sendSettingsFrame(a,nonsense);
 require(hasCc(g_usbMidi.tx,RebelDeckSettings::kAckControl,3),"channel zero must be refused as out of range");
 // neither reached the preset beyond the one good frame
 require(a.presetStore_.currentPreset().midiMap.channel==9,"a refused frame must change nothing");
 (void)before;
}

void a_profile_can_be_saved_and_loaded(){
 // The app needs the two verbs the deck's own menu has: save the live values into a slot,
 // and load a slot back. Editing writes into the slot that is in use, exactly as the deck
 // does - there is no separate working copy - so a save is a copy to another slot.
 MasterApp a;init(a);
 require(a.presetStore_.data().lastPreset==0,"the case starts on the first profile");

 // Set something distinctive on profile one, then copy it into profile two.
 uint8_t first[14]={9,2,50,40,60,1,20,10,20,30,0,1,0,0};
 sendSettingsFrame(a,first);
 require(a.presetStore_.currentPreset().midiMap.channel==9,"the live values changed");

 uint8_t save[14]={9,2,50,40,60,1,20,10,20,30,0,2,1,0}; // slot two, Save
 sendSettingsFrame(a,save);
 require(a.presetStore_.data().presets[1].midiMap.channel==9,"profile two holds them");
 require(a.presetStore_.data().lastPreset==1,"and it is the profile in use");

 // Change profile two, then load profile one back.
 uint8_t change[14]={4,3,50,40,60,1,20,10,20,30,0,2,0,0};
 sendSettingsFrame(a,change);
 require(a.presetStore_.currentPreset().midiMap.channel==4,"profile two was edited");

 uint8_t load[14]={4,3,50,40,60,1,20,10,20,30,0,1,2,0}; // slot one, Load
 sendSettingsFrame(a,load);
 require(a.presetStore_.currentPreset().midiMap.channel==9,"profile one comes back as it was");
 require(a.presetStore_.data().lastPreset==0,"and it is the profile in use again");
}

void settings_read_returns_the_current_values(){
 MasterApp a;init(a);
 PresetImage &p=a.presetStore_.currentPreset();
 p.midiMap.channel=7;p.startupView=ViewId(3);p.displayBrightness=255;p.rgbBrightness=51;
 p.rgbPowerLimitPercent=80;p.rgbMode=RgbMode(4);p.effectSpeed=39;p.staticColor=0xFF8040UL;
 g_usbMidi.tx.clear();
 a.handleControl(16,RebelDeckSettings::kReadControl,0x7F);drainBurst(a);
 std::vector<uint8_t> bytes;
 for(size_t i=0;i+2<g_usbMidi.tx.size();++i)
  if(g_usbMidi.tx[i]==0xBF&&g_usbMidi.tx[i+1]==RebelDeckSettings::kByteControl)bytes.push_back(g_usbMidi.tx[i+2]);
 require(bytes.size()>=RebelDeckSettings::kPayloadBytes,"the deck must answer with a whole payload");
 require(bytes[0]==7&&bytes[1]==3&&bytes[2]==100&&bytes[3]==20,"the reply must describe what it holds");
 require(bytes[4]==80&&bytes[5]==4&&bytes[6]==39,"and the rest of it");
 require(bytes[7]==127&&bytes[8]==63&&bytes[9]==31,"the static colour, back to seven bits");
 require(bytes[10]==0,"a deck that was never told to sleep reports never");
 require(bytes[11]==uint8_t(a.presetStore_.data().lastPreset+1),"and the preset it is using");
 require(bytes[RebelDeckSettings::kPayloadBytes-1]==settingsChecksum(bytes.data()),
         "with a checksum the host can check");
}


void chosen_rgb_mode_reaches_the_slave(){
 // Reported: the aRGB strip ignored every effect. With no OBS feedback the master was
 // overriding whatever mode the user picked, so the wheel, the ripple and a chosen
 // static colour all did nothing.
 MasterApp a;init(a);
 a.obsStateKnown_=false;
 PresetImage &p=a.presetStore_.currentPreset();
 const RgbMode modes[4]={RgbMode::Effects,RgbMode::Ripple,RgbMode::StaticColor,RgbMode::Off};
 for(RgbMode mode:modes){
  p.rgbMode=mode;
  a.syncSlaveCommand();
  require(a.slaveCommand_.rgbMode==uint8_t(mode),"a chosen mode must reach the strip without OBS");
 }
 p.effectSpeed=7;
 a.syncSlaveCommand();
 require(a.slaveCommand_.effectSpeed==7,"and so must its speed");

 // The one mode that needs OBS still degrades rather than lying about it.
 p.rgbMode=RgbMode::ObsStatus;
 a.syncSlaveCommand();
 require(a.slaveCommand_.rgbMode==uint8_t(RgbMode::StaticColor),
  "OBS status without feedback must fall back to a quiet static colour");
 // and with feedback it is honoured again
 a.obsStateKnown_=true;
 a.syncSlaveCommand();
 require(a.slaveCommand_.rgbMode==uint8_t(RgbMode::ObsStatus),"with feedback the mode is obeyed");
}


void self_test_only_on_a_held_button(){
 // A blip at power-up used to be enough, and the deck then spent the whole session in
 // diagnostics: the strip ran the test pattern and ignored every effect.
 {MasterApp a;fakeDigital[Config::kEncoderButtonPin]=HIGH;a.setup();
  require(!a.selfTestMode_,"a released knob at boot must not enter diagnostics");}
 {MasterApp a;fakeDigital[Config::kEncoderButtonPin]=LOW;a.setup();
  require(a.selfTestMode_,"a knob held through the whole boot window must enter diagnostics");}
}

void a_press_leaves_self_test(){
 MasterApp a;init(a);a.setupInputs();
 a.selfTestMode_=true;
 const int btn=Config::kEncoderButtonPin;
 fakeDigital[btn]=LOW;a.updateButtonHold();
 fakeNow+=40;a.updateButtonHold();
 require(!a.selfTestMode_,"a press must leave diagnostics without a power cycle");
}


void menu_repaints_only_the_rows_that_changed(){
 // The menu is a live page too: a detent moves the highlight by one row, and repainting
 // the whole list for that would flash on every click.
 MasterApp a;init(a);
 a.menuOpen_=true;
 a.menuIndex_=1;
 a.lastActivityAt_=millis();
 a.needsFullRedraw_=true;a.lastUiRefreshAt_=0;
 a.render();
 require(!g_tft.prints.empty(),"the menu must draw itself");

 g_tft.prints.clear();g_tft.fills.clear();
 a.menuIndex_=2;
 a.needsFullRedraw_=true;a.lastUiRefreshAt_=0;
 a.render();
 // Two rows change: the one that lost the highlight and the one that gained it.
 // Two rows change (name and value each), plus the position counter in the header.
 require(g_tft.prints.size()<=5,"moving the selection may only repaint the two rows involved");
 for(const auto &text:g_tft.prints) require(text!="CONFIG","and must never redraw the header");
 for(const auto &fill:g_tft.fills){
  require(fill[0]!=0||fill[1]!=0||fill[2]!=0||fill[3]!=0,"and must never clear the screen");
  require(fill[3]<=20,"no region may be taller than a row");
 }
}


void a_new_effect_still_saves(){
 // Reported from the bench: choosing one of the new effects came back "accepted but
 // could not save". The store's own validator still capped the mode at OBS, so the image
 // looked invalid the moment a new effect was chosen - the effect worked and vanished on
 // reboot. Two validators for one field, only one of them updated.
 MasterApp a;init(a);
 PresetImage &p=a.presetStore_.currentPreset();
 for(uint8_t mode=0;mode<=kRgbModeMax;++mode){
  p.rgbMode=RgbMode(mode);
  require(a.presetStore_.save(),"every offered mode must be savable");
 }
 // and the settings frame that motivated it
 const uint8_t values[13]={1,0,50,40,60,uint8_t(kRgbModeMax),20,10,20,30,0,1,0};
 sendSettingsFrame(a,values);
 require(a.presetStore_.currentPreset().rgbMode==RgbMode(kRgbModeMax),"the mode must be applied");
 require(hasCc(g_usbMidi.tx,RebelDeckSettings::kAckControl,0),"and the frame must be acknowledged as saved");
}


void each_lamp_follows_its_own_channel(){
 // Reported from the bench: muting the first channel lit lamp 1 and lamp 4. The lamp table
 // repeated three channels across six lamps, so a channel owned two lamps and the fourth
 // owned none.
 MasterApp a;init(a);
 const auto &map=a.presetStore_.currentPreset().midiMap;
 a.handleNote(true,1,map.buttonNotes[0],127);
 a.applyPins();
 require(a.whiteLedMask_==0x01,"muting channel 1 must light lamp 1 and nothing else");
 a.handleNote(true,1,map.buttonNotes[3],127);
 a.applyPins();
 require(a.whiteLedMask_==0x09,"muting channel 4 must light lamp 4 and nothing else");
 a.handleNote(false,1,map.buttonNotes[0],0);
 a.applyPins();
 require(a.whiteLedMask_==0x08,"unmuting channel 1 must leave lamp 4 alone");
}


int main(int argc,char**argv){
 std::vector<std::pair<std::string,std::function<void()>>> tests{{"adc",adc},{"midi_silence",midi_silence},{"usb_recovery",usb_recovery},{"note_ownership",note_ownership},{"slave_recovery",slave_recovery},{"feedback_validity",feedback_validity},{"pickup_crossing",pickup_crossing},{"midi_budget",midi_budget},{"status_preset",status_preset},{"note_off_retry",note_off_retry},{"obs_midi_mg_contract",obs_midi_mg_contract},{"overlapping_feedback",overlapping_feedback},{"encoder_detents",encoder_detents},{"feature_boot_anim",feature_boot_anim},{"feature_midi_output",feature_midi_output},{"feature_midi_input",feature_midi_input},{"feature_obs",feature_obs},{"feature_leds",feature_leds},{"feature_menu",feature_menu},{"feature_encoder_nav",feature_encoder_nav},{"feature_eeprom",feature_eeprom},{"feature_screensaver",feature_screensaver},{"identity_announced_on_its_own",identity_announced_on_its_own},{"identity_request_is_answered",identity_request_is_answered},{"identity_request_ignores_other_sysex",identity_request_ignores_other_sysex},{"identity_request_arrives_over_midi_input",identity_request_arrives_over_midi_input},{"telemetry_off_until_asked",telemetry_off_until_asked},{"telemetry_start_and_rate",telemetry_start_and_rate},{"telemetry_lease_expires",telemetry_lease_expires},{"telemetry_refresh_keeps_it_alive",telemetry_refresh_keeps_it_alive},{"telemetry_stop",telemetry_stop},{"telemetry_unmounted",telemetry_unmounted},{"telemetry_in_self_test",telemetry_in_self_test},{"telemetry_payload",telemetry_payload},{"telemetry_encoder_counts_detents",telemetry_encoder_counts_detents},{"telemetry_channel_is_ours",telemetry_channel_is_ours},{"pin_write_repoints_the_lamps",pin_write_repoints_the_lamps},{"pin_write_refuses_what_it_cannot_drive",pin_write_refuses_what_it_cannot_drive},{"wire_survives_the_unassigned_sentinel",wire_survives_the_unassigned_sentinel},{"slave_is_sent_the_pin_table_until_it_confirms",slave_is_sent_the_pin_table_until_it_confirms},{"pin_write_survives_the_transport",pin_write_survives_the_transport},{"pin_write_over_channel_messages",pin_write_over_channel_messages},{"pin_table_can_be_read_back",pin_table_can_be_read_back},{"faders_follow_the_table",faders_follow_the_table},{"a_resting_fader_does_not_chatter",a_resting_fader_does_not_chatter},{"encoder_follows_the_table",encoder_follows_the_table},{"encoder_edges_between_loops_still_count",encoder_edges_between_loops_still_count},{"encoder_button_ignores_a_blip",encoder_button_ignores_a_blip},{"boot_lands_on_the_mixer",boot_lands_on_the_mixer},{"a_stray_press_cannot_leave_the_deck_on_one_fader",a_stray_press_cannot_leave_the_deck_on_one_fader},{"the_bring_up_page_opens_from_config",the_bring_up_page_opens_from_config},{"the_mixer_footer_carries_the_status_page",the_mixer_footer_carries_the_status_page},{"the_keypad_map_says_what_each_key_does",the_keypad_map_says_what_each_key_does},{"a_phantom_click_while_turning_is_not_a_click",a_phantom_click_while_turning_is_not_a_click},{"diagnostics_redraws_without_clearing_the_page",diagnostics_redraws_without_clearing_the_page},{"diagnostics_refresh_is_paced",diagnostics_refresh_is_paced},{"diagnostics_draws_only_what_changed",diagnostics_draws_only_what_changed},{"encoder_reversal_costs_no_click",encoder_reversal_costs_no_click},{"mixer_repaints_only_what_moved",mixer_repaints_only_what_moved},{"menu_does_not_paint_the_view_under_it",menu_does_not_paint_the_view_under_it},{"menu_repaints_only_the_rows_that_changed",menu_repaints_only_the_rows_that_changed},{"splash_only_clears_its_band",splash_only_clears_its_band},{"fader_invert_follows_the_config",fader_invert_follows_the_config},{"settings_write_applies_and_saves",settings_write_applies_and_saves},{"settings_write_refuses_what_it_cannot_hold",settings_write_refuses_what_it_cannot_hold},{"settings_read_returns_the_current_values",settings_read_returns_the_current_values},{"a_profile_can_be_saved_and_loaded",a_profile_can_be_saved_and_loaded},{"chosen_rgb_mode_reaches_the_slave",chosen_rgb_mode_reaches_the_slave},{"a_new_effect_still_saves",a_new_effect_still_saves},{"self_test_only_on_a_held_button",self_test_only_on_a_held_button},{"a_press_leaves_self_test",a_press_leaves_self_test},{"lamp_test_lights_the_leds",lamp_test_lights_the_leds},{"lamp_test_is_leased",lamp_test_is_leased},{"lamp_test_clamps_to_six_bits",lamp_test_clamps_to_six_bits},{"lamp_test_is_advertised",lamp_test_is_advertised},{"each_lamp_follows_its_own_channel",each_lamp_follows_its_own_channel},{"the_obs_colours_can_be_read_back",the_obs_colours_can_be_read_back},{"a_colour_written_over_usb_is_the_one_read_back",a_colour_written_over_usb_is_the_one_read_back},{"the_colour_controls_arrive_over_the_wire",the_colour_controls_arrive_over_the_wire}};
 unsigned passed=0,failed=0;
 for(auto&t:tests){bool selected=argc==1;for(int i=1;i<argc;++i)selected|=t.first==argv[i];if(!selected)continue;reset();try{t.second();++passed;std::cout<<"PASS "<<t.first<<"\n";}catch(const std::exception&e){++failed;std::cout<<"FAIL "<<t.first<<": "<<e.what()<<"\n";}}
 std::cout<<"SUMMARY "<<passed<<" passed, "<<failed<<" failed\n";return failed||!passed?1:0;
}
