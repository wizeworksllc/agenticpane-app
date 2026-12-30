; Added to the installer by electron-builder (nsis.include in electron-builder.yml).
;
; On an update the installer keeps the shortcuts it finds, with their old target. When an update moves the app to
; another folder (0.2.2: "@agenticpanedesktop" -> "AgenticPane"), they would point to a program that is gone, and
; the installer starts the app through the Start menu shortcut. So: point the shortcuts that exist at this app.
!macro customInstall
  ${if} ${FileExists} "$newStartMenuLink"
    CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
  ${endIf}
  ${if} ${FileExists} "$newDesktopLink"
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
  ${endIf}
!macroend

; "Start when I log in" (src/main/startup.ts). An update also runs the old uninstaller, and must keep it.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
  ${endIf}
!macroend
