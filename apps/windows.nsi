; The installer for Windows: for one person, without a password. Made by apps/windows.sh.
Unicode true
!include MUI2.nsh
!define APP "Octropy Design"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\OctropyDesign"
Name "${APP}"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\${APP}"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Octropy Design.exe"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "FileDescription" "${APP}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Open source, AGPL-3.0"

Section
  SetOutPath "$INSTDIR"
  File "/oname=Octropy Design.exe" "${EXE}"
  File Example.design
  File icon.ico
  File ..\LICENSE
  File ..\NOTICE.md
  SetOutPath "$INSTDIR\licenses"
  File ..\licenses\*
  !ifdef OCTROPY
    SetOutPath "$INSTDIR\octropy"
    File "${OCTROPY}/octropy-node.exe"
    File "${OCTROPY}/version.json"
  !endif
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\Octropy Design.exe" "" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "${KEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  ; Files that end in .design, and links that begin with octropy-design:
  WriteRegStr HKCU "Software\Classes\.design" "" "OctropyDesign.canvas"
  WriteRegStr HKCU "Software\Classes\OctropyDesign.canvas" "" "Octropy Design canvas"
  WriteRegStr HKCU "Software\Classes\OctropyDesign.canvas\DefaultIcon" "" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "Software\Classes\OctropyDesign.canvas\shell\open\command" "" '"$INSTDIR\Octropy Design.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\octropy-design" "" "URL:Octropy Design"
  WriteRegStr HKCU "Software\Classes\octropy-design" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\octropy-design\shell\open\command" "" '"$INSTDIR\Octropy Design.exe" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
SectionEnd

Section Uninstall
  ; Only what was put here, by name. Your canvases stay where they are.
  Delete "$SMPROGRAMS\${APP}.lnk"
  Delete "$INSTDIR\Octropy Design.exe"
  Delete "$INSTDIR\Example.design"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\NOTICE.md"
  Delete "$INSTDIR\licenses\*.txt"
  RMDir "$INSTDIR\licenses"
  Delete "$INSTDIR\octropy\octropy-node.exe"
  Delete "$INSTDIR\octropy\version.json"
  RMDir "$INSTDIR\octropy"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${KEY}"
  DeleteRegKey HKCU "Software\Classes\.design"
  DeleteRegKey HKCU "Software\Classes\OctropyDesign.canvas"
  DeleteRegKey HKCU "Software\Classes\octropy-design"
SectionEnd
