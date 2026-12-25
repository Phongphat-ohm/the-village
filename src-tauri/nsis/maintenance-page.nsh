; =============================================================================
; The Village — Full Maintenance, In-Place Update, Repair & Uninstall Module
; =============================================================================
; Flows:
;   1. Fresh Install ($HasExistingInstall = 0):
;      Welcome -> Choose Directory -> Install Progress -> Finish
;   2. Update ($HasExistingInstall = 1, $VersionCompareResult = 1):
;      Maintenance Page (Update [default] / Repair / Uninstall)
;        - Update or Repair -> Direct In-Place Install Progress (NO uninstaller popup,
;          NO directory prompt, 100% SQLite AppData preserved) -> Finish
;        - Uninstall -> Launches Uninstaller -> Quits cleanly
;   3. Same Version ($HasExistingInstall = 1, $VersionCompareResult = 0):
;      Maintenance Page (Repair [default] / Uninstall)
;        - Repair -> Direct In-Place Install Progress -> Finish
;        - Uninstall -> Launches Uninstaller -> Quits cleanly
;   4. Downgrade ($HasExistingInstall = 1, $VersionCompareResult = -1):
;      Maintenance Page (Downgrade / Uninstall)
; =============================================================================

Var HasExistingInstall
Var MaintenanceAction ; "update" | "repair" | "downgrade" | "uninstall"
Var ReinstallPageCheck
Var HasThirdOption

Var ReinstallDialog
Var ReinstallCardLabel
Var ReinstallMetaLabel
Var ReinstallNoteLabel
Var ReinstallFirstOption
Var ReinstallSecondOption
Var ReinstallThirdOption
Var ReinstallFirstOptionText
Var ReinstallSecondOptionText
Var ReinstallThirdOptionText
Var ReinstallSummaryText
Var ReinstallSelection
Var NextButtonHandle

Var WixSearchIndex
Var WixSearchKey
Var WixDisplayName
Var WixPublisher
Var WixUninstallString
Var WixMsiexecOffset
Var WixSearchResult

Var ExistingUninstallKeyValue
Var ExistingUninstallString
Var UninstallCommand
Var UninstallExitCode

Function FindWixInstall
  StrCpy $WixSearchResult ""
  StrCpy $WixSearchIndex 0
  wix_loop:
    EnumRegKey $WixSearchKey HKLM "${WINDOWSUNINSTKEY}" $WixSearchIndex
    StrCmp $WixSearchKey "" wix_loop_done
    IntOp $WixSearchIndex $WixSearchIndex + 1
    ReadRegStr $WixDisplayName HKLM "${WINDOWSUNINSTKEY}\$WixSearchKey" "DisplayName"
    ReadRegStr $WixPublisher HKLM "${WINDOWSUNINSTKEY}\$WixSearchKey" "Publisher"
    StrCmp "$WixDisplayName$WixPublisher" "${PRODUCTNAME}${MANUFACTURER}" 0 wix_loop
    ReadRegStr $WixUninstallString HKLM "${WINDOWSUNINSTKEY}\$WixSearchKey" "UninstallString"
    ${StrCase} $WixUninstallString $WixUninstallString "L"
    ${StrLoc} $WixMsiexecOffset $WixUninstallString "msiexec" ">"
    StrCmp $WixMsiexecOffset 0 0 wix_loop_done
    StrCpy $WixSearchResult "${WINDOWSUNINSTKEY}\$WixSearchKey"
  wix_loop_done:
FunctionEnd

; Called during `.onInit` after SetContext & RestorePreviousInstallLocation
Function DetectExistingInstallation
  StrCpy $HasExistingInstall 0
  StrCpy $ExistingVersion ""
  StrCpy $VersionCompareResult 0

  Call FindWixInstall
  ${If} $WixSearchResult != ""
    StrCpy $WixUninstallKey "$WixSearchResult"
    ReadRegStr $ExistingVersion HKLM "$WixUninstallKey" "DisplayVersion"
    StrCpy $HasExistingInstall 1
  ${Else}
    ReadRegStr $ExistingUninstallKeyValue SHCTX "${UNINSTKEY}" ""
    ReadRegStr $ExistingUninstallString SHCTX "${UNINSTKEY}" "UninstallString"
    ${If} "$ExistingUninstallKeyValue$ExistingUninstallString" != ""
      ReadRegStr $ExistingVersion SHCTX "${UNINSTKEY}" "DisplayVersion"
      StrCpy $HasExistingInstall 1
    ${EndIf}
  ${EndIf}

  ${If} $HasExistingInstall = 1
    ${If} $ExistingVersion == ""
      StrCpy $VersionCompareResult 1
    ${Else}
      nsis_tauri_utils::SemverCompare "${VERSION}" $ExistingVersion
      Pop $VersionCompareResult
    ${EndIf}
  ${EndIf}
FunctionEnd

Function UpdateMaintenanceNextButton
  GetDlgItem $NextButtonHandle $HWNDPARENT 1
  ${If} $MaintenanceAction == "update"
    SendMessage $NextButtonHandle ${WM_SETTEXT} 0 "STR:อัปเดตทันที >"
  ${ElseIf} $MaintenanceAction == "repair"
    SendMessage $NextButtonHandle ${WM_SETTEXT} 0 "STR:ซ่อมแซม >"
  ${ElseIf} $MaintenanceAction == "downgrade"
    SendMessage $NextButtonHandle ${WM_SETTEXT} 0 "STR:ติดตั้งทับ >"
  ${ElseIf} $MaintenanceAction == "uninstall"
    SendMessage $NextButtonHandle ${WM_SETTEXT} 0 "STR:ถอนการติดตั้ง >"
  ${EndIf}
FunctionEnd

Function SyncMaintenanceActionFromChoice
  ${If} $VersionCompareResult = 1
    ${If} $ReinstallPageCheck = 1
      StrCpy $MaintenanceAction "update"
    ${ElseIf} $ReinstallPageCheck = 2
      StrCpy $MaintenanceAction "repair"
    ${Else}
      StrCpy $MaintenanceAction "uninstall"
    ${EndIf}
  ${ElseIf} $VersionCompareResult = 0
    ${If} $ReinstallPageCheck = 1
      StrCpy $MaintenanceAction "repair"
    ${Else}
      StrCpy $MaintenanceAction "uninstall"
    ${EndIf}
  ${Else}
    ${If} $ReinstallPageCheck = 1
      StrCpy $MaintenanceAction "downgrade"
    ${Else}
      StrCpy $MaintenanceAction "uninstall"
    ${EndIf}
  ${EndIf}
  Call UpdateMaintenanceNextButton
FunctionEnd

Function PageReinstall
  ; Re-verify in case registry changed
  Call DetectExistingInstallation
  ${IfThen} $HasExistingInstall = 0 ${|} Abort ${|}

  StrCpy $HasThirdOption 0

  ; Case 1: Upgrading to a newer version ($VersionCompareResult = 1)
  ${If} $VersionCompareResult = 1
    StrCpy $HasThirdOption 1
    ${If} $ExistingVersion == ""
      StrCpy $ReinstallSummaryText "ตรวจพบ ${PRODUCTNAME} ติดตั้งอยู่ในเครื่องแล้ว พร้อมอัปเดตเป็นเวอร์ชัน ${VERSION}"
    ${Else}
      StrCpy $ReinstallSummaryText "พบอัปเดตเวอร์ชันใหม่สำหรับ ${PRODUCTNAME} (จากเดิม v$ExistingVersion  ->  v${VERSION})"
    ${EndIf}
    StrCpy $ReinstallFirstOptionText "อัปเดตเป็นเวอร์ชัน ${VERSION} ทันที (Update — แนะนำ)"
    StrCpy $ReinstallSecondOptionText "ซ่อมแซมไฟล์โปรแกรมทั้งหมด (Repair / Reinstall)"
    StrCpy $ReinstallThirdOptionText "ถอนการติดตั้ง ${PRODUCTNAME} ออกจากเครื่อง (Uninstall)"
    !insertmacro MUI_HEADER_TEXT "อัปเดตโปรแกรม ${PRODUCTNAME}" "ตรวจพบเวอร์ชันใหม่ v${VERSION} พร้อมอัปเดตทับตำแหน่งเดิมโดยตรง"

  ; Case 2: Same version already installed ($VersionCompareResult = 0)
  ${ElseIf} $VersionCompareResult = 0
    StrCpy $ReinstallSummaryText "เครื่องนี้ติดตั้ง ${PRODUCTNAME} เวอร์ชันล่าสุด (v${VERSION}) อยู่แล้ว กรุณาเลือกการดำเนินการ"
    StrCpy $ReinstallFirstOptionText "ซ่อมแซมไฟล์โปรแกรม (Repair — ติดตั้งไฟล์ระบบซ้ำโดยไม่ลบฐานข้อมูล)"
    StrCpy $ReinstallSecondOptionText "ถอนการติดตั้ง ${PRODUCTNAME} ออกจากเครื่อง (Uninstall)"
    !insertmacro MUI_HEADER_TEXT "บำรุงรักษา ${PRODUCTNAME} v${VERSION}" "เลือก ซ่อมแซมโปรแกรม หรือ ถอนการติดตั้ง"

  ; Case 3: Newer version already installed ($VersionCompareResult = -1)
  ${Else}
    StrCpy $ReinstallSummaryText "เครื่องนี้ติดตั้ง ${PRODUCTNAME} เวอร์ชันใหม่กว่า (v$ExistingVersion) อยู่แล้ว (ตัวติดตั้งนี้คือ v${VERSION})"
    StrCpy $ReinstallFirstOptionText "ติดตั้งเวอร์ชัน ${VERSION} ทับเวอร์ชันปัจจุบัน (Downgrade)"
    StrCpy $ReinstallSecondOptionText "ถอนการติดตั้ง ${PRODUCTNAME} ออกจากเครื่อง (Uninstall)"
    !insertmacro MUI_HEADER_TEXT "ตรวจพบเวอร์ชันใหม่กว่าในเครื่อง" "ในเครื่องมี v$ExistingVersion อยู่แล้ว กรุณาเลือกการดำเนินการ"
  ${EndIf}

  ${If} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
    StrCpy $ReinstallPageCheck 1
    Call PageLeaveReinstall
  ${Else}
    nsDialogs::Create 1018
    Pop $ReinstallDialog
    ${IfThen} $(^RTL) = 1 ${|} nsDialogs::SetRTL $(^RTL) ${|}

    ${NSD_CreateLabel} 0 0 100% 18u $ReinstallSummaryText
    Pop $ReinstallCardLabel

    ${NSD_CreateLabel} 0 20u 100% 14u "ตำแหน่งติดตั้ง: $INSTDIR"
    Pop $ReinstallMetaLabel

    ${NSD_CreateRadioButton} 14u 42u -14u 14u $ReinstallFirstOptionText
    Pop $ReinstallFirstOption
    ${NSD_OnClick} $ReinstallFirstOption PageReinstallUpdateSelection

    ${NSD_CreateRadioButton} 14u 62u -14u 14u $ReinstallSecondOptionText
    Pop $ReinstallSecondOption
    !if "${ALLOWDOWNGRADES}" == "false"
      ${If} $VersionCompareResult = -1
        EnableWindow $ReinstallFirstOption 0
        StrCpy $ReinstallPageCheck 2
      ${EndIf}
    !endif
    ${NSD_OnClick} $ReinstallSecondOption PageReinstallUpdateSelection

    ${If} $HasThirdOption = 1
      ${NSD_CreateRadioButton} 14u 82u -14u 14u $ReinstallThirdOptionText
      Pop $ReinstallThirdOption
      ${NSD_OnClick} $ReinstallThirdOption PageReinstallUpdateSelection
    ${EndIf}

    ${NSD_CreateLabel} 0 108u 100% 24u "หมายเหตุ: การอัปเดตและซ่อมแซมจะเขียนทับเฉพาะไฟล์ระบบเท่านั้น ข้อมูลฐานข้อมูล สำรองข้อมูล และเอกสารในเครื่องจะอยู่ครบถ้วน 100%"
    Pop $ReinstallNoteLabel

    ${If} $ReinstallPageCheck = 2
      SendMessage $ReinstallSecondOption ${BM_SETCHECK} ${BST_CHECKED} 0
      ${NSD_SetFocus} $ReinstallSecondOption
    ${ElseIf} $ReinstallPageCheck = 3
    ${AndIf} $HasThirdOption = 1
      SendMessage $ReinstallThirdOption ${BM_SETCHECK} ${BST_CHECKED} 0
      ${NSD_SetFocus} $ReinstallThirdOption
    ${Else}
      StrCpy $ReinstallPageCheck 1
      SendMessage $ReinstallFirstOption ${BM_SETCHECK} ${BST_CHECKED} 0
      ${NSD_SetFocus} $ReinstallFirstOption
    ${EndIf}

    Call SyncMaintenanceActionFromChoice
    nsDialogs::Show
  ${EndIf}
FunctionEnd

Function PageReinstallUpdateSelection
  ${NSD_GetState} $ReinstallFirstOption $ReinstallSelection
  ${If} $ReinstallSelection == ${BST_CHECKED}
    StrCpy $ReinstallPageCheck 1
    Call SyncMaintenanceActionFromChoice
    Return
  ${EndIf}
  ${NSD_GetState} $ReinstallSecondOption $ReinstallSelection
  ${If} $ReinstallSelection == ${BST_CHECKED}
    StrCpy $ReinstallPageCheck 2
    Call SyncMaintenanceActionFromChoice
    Return
  ${EndIf}
  ${If} $HasThirdOption = 1
    ${NSD_GetState} $ReinstallThirdOption $ReinstallSelection
    ${If} $ReinstallSelection == ${BST_CHECKED}
      StrCpy $ReinstallPageCheck 3
      Call SyncMaintenanceActionFromChoice
      Return
    ${EndIf}
  ${EndIf}
FunctionEnd

Function PageLeaveReinstall
  ; Ensure $MaintenanceAction matches current radio selection
  Call SyncMaintenanceActionFromChoice

  ; Legacy WiX MSI migration: remove old MSI entry before installing NSIS build
  ${If} $WixUninstallKey != ""
  ${AndIf} $MaintenanceAction != "uninstall"
    ReadRegStr $UninstallCommand HKLM "$WixUninstallKey" "UninstallString"
    HideWindow
    ExecWait '$UninstallCommand /passive' $UninstallExitCode
    BringToFront
    Goto maintenance_proceed_install
  ${EndIf}

  ; Update / Repair / Downgrade on NSIS:
  ; Proceed directly into `Section Install` (in-place atomic overwrite at $INSTDIR,
  ; NO uninstaller wizard popup, 100% SQLite AppData & shortcuts preserved!)
  ${If} $MaintenanceAction != "uninstall"
    StrCpy $UpdateMode 1
    Goto maintenance_proceed_install
  ${EndIf}

  ; Explicit Uninstall chosen by user: launch interactive uninstaller and Quit when done
  HideWindow
  ClearErrors

  ${If} $WixUninstallKey != ""
    ReadRegStr $UninstallCommand HKLM "$WixUninstallKey" "UninstallString"
    ExecWait '$UninstallCommand' $UninstallExitCode
  ${Else}
    Call GetPreviousInstallLocation
    ReadRegStr $UninstallCommand SHCTX "${UNINSTKEY}" "UninstallString"
    StrCpy $UninstallCommand "$UninstallCommand _?=$PreviousInstallDir"
    ExecWait '$UninstallCommand' $UninstallExitCode
  ${EndIf}

  BringToFront
  ${IfThen} ${Errors} ${|} StrCpy $UninstallExitCode 2 ${|}

  ; If user clicked Cancel inside uninstaller, return cleanly to Maintenance Page
  ${If} $UninstallExitCode <> 0
  ${OrIf} ${FileExists} "$PreviousInstallDir\${MAINBINARYNAME}.exe"
    ${If} $WixUninstallKey != ""
    ${AndIf} $UninstallExitCode = 1602
      Call UpdateMaintenanceNextButton
      Abort
    ${EndIf}
    ${If} $UninstallExitCode = 1
      Call UpdateMaintenanceNextButton
      Abort
    ${EndIf}
    MessageBox MB_ICONEXCLAMATION "$(unableToUninstall)"
    Call UpdateMaintenanceNextButton
    Abort
  ${EndIf}

  ; Clean up residual uninstaller binary copied by `_?=` and exit installer immediately
  ${If} $WixUninstallKey == ""
  ${AndIf} $PreviousInstallDir != ""
    Delete "$PreviousInstallDir\uninstall.exe"
    RMDir "$PreviousInstallDir"
  ${EndIf}
  Quit

  maintenance_proceed_install:
FunctionEnd
