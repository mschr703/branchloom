; Use the styled NSIS install page while preserving the per-user target.
; Updated installations launched from Branchloom remain silent.
!ifndef BUILD_UNINSTALLER
  AutoCloseWindow true

  ; Skip the install-mode choice in the assisted template.
  !macro customInstallMode
    StrCpy $isForceCurrentInstall "1"
  !macroend

  ; Keep the manual setup direct: no extra finish screen after installation.
  !macro customFinishPage
  !macroend

  !macro customInstall
    ; Check the merged view first. Never take over another application's protocol.
    ClearErrors
    ReadRegStr $R0 HKCR "branchloom\shell\open\command" ""
    ${if} ${Errors}
      ClearErrors
      ReadRegStr $R0 HKCR "branchloom" "URL Protocol"
      ${if} ${Errors}
        ClearErrors
        WriteRegStr HKCU "Software\Classes\branchloom" "" "URL:Branchloom team invitation"
        WriteRegStr HKCU "Software\Classes\branchloom\shell\open\command" "" '"$appExe" -- "%1"'
        WriteRegStr HKCU "Software\Classes\branchloom" "URL Protocol" ""
        System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
      ${endIf}
    ${endIf}

    ${ifNot} ${Silent}
      ${if} ${isUpdated}
        StrCpy $R0 "--updated"
      ${else}
        StrCpy $R0 ""
      ${endif}
      ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$R0"
    ${endif}
  !macroend
  !define MUI_BGCOLOR F6F5F2
  !define MUI_TEXTCOLOR 25262A
  !define MUI_INSTFILESPAGE_COLORS "373B46 F6F5F2"
  !define MUI_INSTFILESPAGE_PROGRESSBAR "smooth colored"
  !define MUI_PAGE_HEADER_TEXT "Setting up Branchloom"
  !define MUI_PAGE_HEADER_SUBTEXT "Your workspace will be ready in a moment."

  !macro customPageAfterChangeDir
    !define MUI_PAGE_CUSTOMFUNCTION_SHOW BranchloomInstallPageShow
  !macroend

  Function BranchloomInstallPageShow
    FindWindow $0 "#32770" "" $HWNDPARENT
    SetCtlColors $0 25262A F6F5F2
    GetDlgItem $1 $0 1006
    SetCtlColors $1 25262A F6F5F2

    GetDlgItem $1 $0 1004
    StrCmp $1 0 branchloom_install_page_done
    ; Windows visual styles ignore PBM_SETBARCOLOR. Disable them for this control only.
    System::Call 'UxTheme::SetWindowTheme(ir1,w"",w"")'
    SendMessage $1 0x0409 0 0x00463B37
    SendMessage $1 0x2001 0 0x00E0E5E7
  branchloom_install_page_done:
  FunctionEnd
!endif

; The check for team reminders belongs to this Windows user. Updates keep it, because Branchloom registers it again.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ; An update keeps the handler. A later registration by another app also stays.
    ReadRegStr $R0 HKCU "Software\Classes\branchloom\shell\open\command" ""
    ${if} $R0 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
      DeleteRegKey HKCU "Software\Classes\branchloom"
    ${endIf}

    ReadEnvStr $R0 USERNAME
    nsExec::Exec '"$SYSDIR\schtasks.exe" /Delete /TN "Branchloom Reminders - $R0" /F'
    Pop $R0
    DeleteRegKey HKCU "Software\Classes\CLSID\{4285B09E-AE4D-4DDF-8903-86B17938E130}"
  ${endIf}
!macroend
