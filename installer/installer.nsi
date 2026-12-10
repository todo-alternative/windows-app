; The installer, made by installer.sh. It installs for the current user only,
; so it needs no administrator rights:
;
;   %LOCALAPPDATA%\Programs\Todo Alternative    the program
;   Start menu                                  a shortcut
;   HKCU\...\Uninstall\TodoAlternative          its entry in Installed apps
;
; The user's tasks are NOT there but in %LOCALAPPDATA%\Todo Alternative, which
; the installer never touches and the uninstaller removes only if the user
; ticks the box for it (overview decision 23).
;
; It has the program for both x64 and ARM64, and installs the one for the
; computer it is run on. The installer itself is a 32-bit program, which
; Windows runs on either.
;
; Installing again, over any version, upgrades. /S installs or uninstalls
; without showing anything, as winget does, and /D=C:\folder (last, without
; quotes) installs somewhere else. The exit code is 0 if it worked.

Unicode true
ManifestDPIAware true
ManifestSupportedOS Win10
RequestExecutionLevel user
SetCompressor /SOLID lzma

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "WinVer.nsh"
!include "x64.nsh"

!define NAME "Todo Alternative"
!define PUBLISHER "Bozeman Pass, Inc."
!define EXE_NAME "TodoAlternative.exe"
; Never change this name: an upgrade finds the installed copy by it.
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\TodoAlternative"
!define SHORTCUT "$SMPROGRAMS\${NAME}.lnk"
!define DATA_DIR "$LOCALAPPDATA\${NAME}"
; How Microsoft says to look for the WebView2 Runtime, and its installer.
!define WEBVIEW2_KEY "Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!define WEBVIEW2_SETUP_URL "https://go.microsoft.com/fwlink/p/?LinkId=2124703"

Name "${NAME}"
OutFile "${OUT}"
BrandingText "${NAME} ${VERSION}"
InstallDir "$LOCALAPPDATA\Programs\${NAME}"
InstallDirRegKey HKCU "${UNINSTALL_KEY}" "InstallLocation"
SpaceTexts none
ShowInstDetails nevershow
ShowUninstDetails nevershow

VIProductVersion "${VERSION}.0"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "FileDescription" "${NAME} installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" ""
VIAddVersionKey "ProductName" "${NAME}"
VIAddVersionKey "ProductVersion" "${VERSION}"

!ifdef SIGN
  !uninstfinalize '"${SIGN}" "%1"' = 0
!endif

!define MUI_ICON "..\res\app.ico"
!define MUI_UNICON "..\res\app.ico"
; Made by tools/make-icon.sh.
!define MUI_WELCOMEFINISHPAGE_BITMAP "side.bmp"
!define MUI_WELCOMEPAGE_TITLE "Install ${NAME}"
!define MUI_WELCOMEPAGE_TEXT "This installs ${NAME} ${VERSION} for you only, not for other people who use this computer.$\r$\n$\r$\nIf it is already installed it is updated, and your tasks stay as they are."
!define MUI_FINISHPAGE_TITLE "${NAME} is installed"
!define MUI_FINISHPAGE_TEXT "You can find it in the Start menu."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE_NAME}"
!define MUI_FINISHPAGE_RUN_TEXT "Start ${NAME}"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!define MUI_COMPONENTSPAGE_NODESC
!define MUI_PAGE_HEADER_TEXT "Uninstall ${NAME}"
!define MUI_PAGE_HEADER_SUBTEXT "Choose what to remove from this computer."
!define MUI_COMPONENTSPAGE_TEXT_COMPLIST "Remove:"
!define MUI_COMPONENTSPAGE_TEXT_TOP "Your tasks are kept on this computer unless you tick the box to delete them too. Tasks that have not been synced or backed up cannot be got back."
!insertmacro MUI_UNPAGE_COMPONENTS
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Var WasRunning

; Put the program and its loader for this computer's processor in the current
; output folder. Not ${RunningX64}, which is true of ARM64 too.
!macro ExtractProgram
  ${If} ${IsNativeARM64}
    File "/oname=${EXE_NAME}" "${PROGRAMS}\arm64\${EXE_NAME}"
    File "${BUILD}\arm64\WebView2Loader.dll"
  ${Else}
    File "/oname=${EXE_NAME}" "${PROGRAMS}\x64\${EXE_NAME}"
    File "${BUILD}\x64\WebView2Loader.dll"
  ${EndIf}
!macroend

; Have a running copy of the app quit, with the program at PROGRAM. It may be
; a copy from another folder: only one runs at a time, whichever it is.
!macro QuitApp PROGRAM
  StrCpy $WasRunning 0
  ${Do}
    ClearErrors
    ExecWait '"${PROGRAM}" --quit' $0
    ${If} ${Errors}
      StrCpy $0 2
    ${EndIf}
    ${If} $0 == 1
      StrCpy $WasRunning 1
    ${EndIf}
    ${If} $0 == 0
    ${OrIf} $0 == 1
      ${ExitDo}
    ${EndIf}
    ${If} ${Cmd} `MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${NAME} is running and could not be closed. Quit it from its icon in the notification area, then try again." /SD IDCANCEL IDCANCEL`
      SetErrorLevel 2
      Abort "${NAME} is still running."
    ${EndIf}
  ${Loop}
!macroend

Function .onInit
  SetShellVarContext current
  ${IfNot} ${AtLeastWin10}
  ${OrIfNot} ${RunningX64}  ; or ARM64
    MessageBox MB_OK|MB_ICONSTOP "${NAME} needs 64-bit Windows 10 or later." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
FunctionEnd

; The program needs Microsoft's WebView2 Runtime, which nearly every Windows
; 10 and 11 has. If it cannot be installed the app is installed all the same:
; on starting, it says what is missing and offers the download page.
Function InstallWebView2
  ReadRegStr $0 HKLM "SOFTWARE\${WEBVIEW2_KEY}" "pv"  ; as a 32-bit program, so under WOW6432Node
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "Software\${WEBVIEW2_KEY}" "pv"
  ${EndIf}
  ${If} $0 != ""
  ${AndIf} $0 != "0.0.0.0"
    Return
  ${EndIf}
  ${If} ${Cmd} `MessageBox MB_YESNO|MB_ICONQUESTION "${NAME} needs the Microsoft Edge WebView2 Runtime, which this computer does not have. Download it from Microsoft and install it now?" /SD IDYES IDNO`
    Return
  ${EndIf}
  DetailPrint "Installing the Microsoft Edge WebView2 Runtime..."
  ; curl is part of Windows 10 since 2018.
  nsExec::Exec '"$SYSDIR\curl.exe" -fsSL --proto =https --proto-redir =https --connect-timeout 30 -o "$PLUGINSDIR\webview2setup.exe" "${WEBVIEW2_SETUP_URL}"'
  Pop $0
  ${If} $0 == 0
    ClearErrors
    ExecWait '"$PLUGINSDIR\webview2setup.exe" /silent /install' $0
    ${If} ${Errors}
      StrCpy $0 1
    ${EndIf}
  ${EndIf}
  ${If} $0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "The WebView2 Runtime could not be installed. ${NAME} will offer its download page when it starts." /SD IDOK
  ${EndIf}
FunctionEnd

Section
  ; This version's program does the asking, as there may be none installed
  ; yet, or one that cannot.
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  !insertmacro ExtractProgram
  !insertmacro QuitApp "$PLUGINSDIR\${EXE_NAME}"

  Call InstallWebView2

  ; An older version's files that this one no longer has must not stay. Only
  ; where the app is installed: with /D the folder may be anything.
  ${If} ${FileExists} "$INSTDIR\${EXE_NAME}"
    RMDir /r "$INSTDIR\web"
  ${EndIf}
  ClearErrors
  SetOutPath "$INSTDIR"
  !insertmacro ExtractProgram
  File "${BUILD}\x64\THIRD-PARTY-NOTICES.txt"  ; these are the same for both
  File /r "${BUILD}\x64\web"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "${NAME}'s files could not be written to $INSTDIR." /SD IDOK
    SetErrorLevel 2
    Abort "The files could not be written."
  ${EndIf}

  ; Written by the program, as it knows the identity the shortcut carries for
  ; notifications. Without that, a plain one is better than none.
  ExecWait '"$INSTDIR\${EXE_NAME}" --shortcut "${SHORTCUT}"' $0
  ${If} $0 != 0
    CreateShortcut "${SHORTCUT}" "$INSTDIR\${EXE_NAME}"
  ${EndIf}

  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${EXE_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "URLInfoAbout" "https://todo-alternative.com"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" ${SIZE_KB}
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1

  ; A silent upgrade puts back what it stopped, or reminders would not come
  ; until the app was next opened. Otherwise the last page offers to start it.
  ${If} ${Silent}
  ${AndIf} $WasRunning == 1
    Exec '"$INSTDIR\${EXE_NAME}" --background'
  ${EndIf}
SectionEnd

Function un.onInit
  SetShellVarContext current
FunctionEnd

Section "un.${NAME}"
  SectionIn RO
  ${If} ${FileExists} "$INSTDIR\${EXE_NAME}"
    !insertmacro QuitApp "$INSTDIR\${EXE_NAME}"
    ExecWait '"$INSTDIR\${EXE_NAME}" --unregister'
  ${EndIf}
  Delete "${SHORTCUT}"
  Delete "$INSTDIR\${EXE_NAME}"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\THIRD-PARTY-NOTICES.txt"
  RMDir /r "$INSTDIR\web"
  Delete "$INSTDIR\uninstall.exe"
  SetOutPath "$TEMP"
  RMDir "$INSTDIR"  ; only if nothing else is in it
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
SectionEnd

; Not ticked to begin with, so a silent uninstall never does this.
Section /o "un.Delete my tasks and sync settings from this computer"
  ; WebView2's own processes can hold the files for a moment after the app has
  ; gone.
  ${ForEach} $1 1 10 + 1
    ClearErrors
    RMDir /r "${DATA_DIR}"
    ${IfNot} ${FileExists} "${DATA_DIR}\*.*"
      ${ExitFor}
    ${EndIf}
    Sleep 1000
  ${Next}
  ${If} ${FileExists} "${DATA_DIR}\*.*"
    MessageBox MB_OK|MB_ICONEXCLAMATION "Some of your data could not be deleted. It is in ${DATA_DIR}." /SD IDOK
  ${EndIf}
SectionEnd
