; Thoth's NSIS installer hooks (bundle.windows.nsis.installerHooks). Keep this file ASCII: NSIS refuses other text
; without a byte order mark.
;
; thoth-mcp.exe is started by other apps (Claude Desktop, Cursor and others: ADR-0021), not by Thoth, so Tauri's check
; for a running Thoth never stops it, and an update failed with "Error opening file for writing: thoth-mcp.exe". Windows
; lets a running program be renamed but not overwritten: the old copy is moved aside, the apps keep running it until
; they start it again, and it is deleted by the next install or the uninstaller once nothing runs it. No /REBOOTOK:
; that would make the finish page ask to restart Windows. thoth.exe, the CLI (ADR-0064), is run from terminals the
; same way and is set aside the same way.

!macro NSIS_HOOK_PREINSTALL
  Push $0
  Delete "$INSTDIR\thoth-mcp.*.old" ; copies set aside by earlier updates (one still running stays)
  ${If} ${FileExists} "$INSTDIR\thoth-mcp.exe"
    ClearErrors
    Delete "$INSTDIR\thoth-mcp.exe"
    ${If} ${Errors} ; still running: set it aside under a name no earlier copy has
      System::Call "kernel32::GetTickCount() i .r0"
      Rename "$INSTDIR\thoth-mcp.exe" "$INSTDIR\thoth-mcp.$0.old"
    ${EndIf}
  ${EndIf}
  Delete "$INSTDIR\thoth.*.old"
  ${If} ${FileExists} "$INSTDIR\thoth.exe"
    ClearErrors
    Delete "$INSTDIR\thoth.exe"
    ${If} ${Errors}
      System::Call "kernel32::GetTickCount() i .r0"
      Rename "$INSTDIR\thoth.exe" "$INSTDIR\thoth.$0.old"
    ${EndIf}
  ${EndIf}
  ClearErrors
  Pop $0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\thoth-mcp.*.old"
  Delete "$INSTDIR\thoth.*.old"
  RMDir "$INSTDIR"
!macroend
