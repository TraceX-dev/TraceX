!macro tracexInstallDir
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\TraceXDesktop"
!macroend

!macro customInit
  !insertmacro tracexInstallDir
  ; Auto-update starts the installer with --updated but without /S. Run it
  ; silently so the setup wizard only appears on a manual install. The updater
  ; also passes --force-run, which restarts the app after a silent install.
  ${if} ${isUpdated}
    SetSilent silent
  ${endif}
!macroend

!macro customWelcomePage
  !insertmacro MUI_PAGE_WELCOME
!macroend

; The assisted installer is per-user only: skip the "who should this be
; installed for" page. setInstallModePerUser resets $INSTDIR, so set it again.
!macro customInstallMode
  !ifndef BUILD_UNINSTALLER
    !insertmacro setInstallModePerUser
    !insertmacro tracexInstallDir
    Abort
  !endif
!macroend
