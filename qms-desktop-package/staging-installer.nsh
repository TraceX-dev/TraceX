; Copyright © 2026 TraceX SAS.
;
; Licensed under the Eclipse Public License, Version 2.0 (the "License");
; you may not use this file except in compliance with the License. You may
; obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
;
; Unless required by applicable law or agreed to in writing, software
; distributed under the License is distributed on an "AS IS" BASIS,
; WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
;
; See the License for the specific language governing permissions and
; limitations under the License.

!macro tracexInstallDir
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\TraceXStaging"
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
