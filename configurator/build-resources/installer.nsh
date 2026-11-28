; RebellDeck Firmware Configurator - NSIS Custom Installer Script
; This script runs during NSIS installer execution to install bundled dependencies

!include "MUI2.nsh"
!include "LogicLib.nsh"

Var /GLOBAL INSTALL_PYTHON
Var /GLOBAL INSTALL_PLATFORMIO
Var /GLOBAL INSTALL_ARM_TOOLCHAIN

; Post-installation - runs after files are copied
Function .onInstSuccess
  ; Check if we should install bundled dependencies (could be made configurable)
  StrCpy $INSTALL_PYTHON 1
  StrCpy $INSTALL_PLATFORMIO 1
  StrCpy $INSTALL_ARM_TOOLCHAIN 1

  ${If} $INSTALL_PYTHON == 1
    DetailPrint "Installing Python 3.x..."
    ; Python installer would be bundled as extraResource
    ; ExecWait '"$INSTDIR\resources\python\python-3.12.0-amd64.exe" /quiet InstallAllUsers=1 PrependPath=1 Include_test=0'
    DetailPrint "Python installation placeholder - bundle python installer in extraResources"
  ${EndIf}

  ${If} $INSTALL_PLATFORMIO == 1
    DetailPrint "Installing PlatformIO..."
    DetailPrint "PlatformIO installation placeholder - runs via bundled Python"
  ${EndIf}

  ${If} $INSTALL_ARM_TOOLCHAIN == 1
    DetailPrint "Installing ARM GCC Toolchain..."
    DetailPrint "ARM Toolchain installation placeholder - bundle toolchain in extraResources"
  ${EndIf}

  DetailPrint "Installation complete!"
  DetailPrint "Note: You may need to restart your terminal/IDE for PATH changes to take effect."
FunctionEnd

; Section for additional registry keys, file associations, etc.
Section "PostInstall" SEC_POSTINSTALL
  ; Add application to "Open with" for .json files (config files)
  WriteRegStr HKCR "RebellDeck.Config\shell\open\command" "" '"$INSTDIR\RebellDeck Firmware Configurator.exe" "%1"'
  WriteRegStr HKCR ".json\OpenWithProgids" "RebellDeck.Config" ""
SectionEnd