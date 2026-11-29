; RebellDeck Firmware Configurator - NSIS Custom Installer Script
; This script runs during NSIS installer execution
; The portable Python + PlatformIO runtime is bundled in resources/runtime/
; No post-install dependencies needed — everything runs self-contained

!include "MUI2.nsh"
!include "LogicLib.nsh"

; Post-installation - runs after files are copied
Function .onInstSuccess
  DetailPrint "Installation complete!"
  DetailPrint "RebellDeck Firmware Configurator includes a portable Python 3.12 + PlatformIO 6.2 runtime."
  DetailPrint "No separate Python or PlatformIO installation is required."
  DetailPrint ""
  DetailPrint "Launch the app and generate firmware headers, then build with PlatformIO."
FunctionEnd

; Section for additional registry keys, file associations, etc.
Section "PostInstall" SEC_POSTINSTALL
  ; Add application to "Open with" for .json files (config files)
  WriteRegStr HKCR "RebellDeck.Config\shell\open\command" "" '"$INSTDIR\RebellDeck Firmware Configurator.exe" "%1"'
  WriteRegStr HKCR ".json\OpenWithProgids" "RebellDeck.Config" ""
SectionEnd