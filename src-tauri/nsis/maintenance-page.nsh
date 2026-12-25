; Custom Maintenance Mode Page for The Village Windows NSIS Installer
; Supports:
;   - Version Detection (`nsis_tauri_utils::SemverCompare`)
;   - Update (when installer version > installed version)
;   - Repair / Reinstall (keeps SQLite database intact)
;   - Uninstall Only (cleanly exits after uninstalling — never accidentally reinstalls!)

Var ReinstallPageCheck
Var ReinstallMessage
Var ReinstallFirstOptionText
Var ReinstallSecondOptionText
Var ReinstallThirdOptionText
Var HasThirdOption

Var ReinstallDialog
Var ReinstallLabel
Var ReinstallFirstOption
Var ReinstallSecondOption
Var ReinstallThirdOption
Var ReinstallSelection

Var WixSearchIndex
Var WixSearchKey
Var WixDisplayName
Var WixPublisher
Var WixUninstallString
Var WixMsiexecOffset
Var WixSearchResult

Var ExistingUninstallKeyValue
Var ExistingUninstallString
Var ExistingVersionKind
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

Function PageReinstall
  Call FindWixInstall
  ${If} $WixSearchResult != ""
    StrCpy $WixUninstallKey "$WixSearchResult"
    Goto compare_version
  ${EndIf}

  ReadRegStr $ExistingUninstallKeyValue SHCTX "${UNINSTKEY}" ""
  ReadRegStr $ExistingUninstallString SHCTX "${UNINSTKEY}" "UninstallString"
  ${IfThen} "$ExistingUninstallKeyValue$ExistingUninstallString" == "" ${|} Abort ${|}

  compare_version:
  StrCpy $ExistingVersionKind "$(older)"
  ${If} $WixUninstallKey != ""
    ReadRegStr $ExistingVersion HKLM "$WixUninstallKey" "DisplayVersion"
  ${Else}
    ReadRegStr $ExistingVersion SHCTX "${UNINSTKEY}" "DisplayVersion"
  ${EndIf}
  ${IfThen} $ExistingVersion == "" ${|} StrCpy $ExistingVersionKind "$(unknown)" ${|}
  StrCpy $R4 "$ExistingVersionKind"

  nsis_tauri_utils::SemverCompare "${VERSION}" $ExistingVersion
  Pop $VersionCompareResult

  StrCpy $HasThirdOption 0

  ; 1) Same version installed: Repair or Uninstall Only
  ${If} $VersionCompareResult = 0
    StrCpy $ReinstallMessage "ตรวจพบ ${PRODUCTNAME} เวอร์ชัน ${VERSION} ติดตั้งอยู่ในเครื่องแล้ว กรุณาเลือกการดำเนินการที่ต้องการ (ข้อมูลฐานข้อมูลจะไม่สูญหายเมื่อซ่อมแซม)"
    StrCpy $ReinstallFirstOptionText "ซ่อมแซม / ติดตั้งโปรแกรมใหม่ (Repair — เก็บข้อมูลฐานข้อมูลเดิม)"
    StrCpy $ReinstallSecondOptionText "ถอนการติดตั้ง ${PRODUCTNAME} ออกจากเครื่อง (Uninstall)"
    !insertmacro MUI_HEADER_TEXT "การบำรุงรักษาโปรแกรม / Maintenance" "เลือกรูปแบบการดำเนินการ: ซ่อมแซม (Repair) หรือ ถอนการติดตั้ง (Uninstall)"
  ; 2) Older version installed: Update (recommended), Repair/In-Place, or Uninstall Only
  ${ElseIf} $VersionCompareResult = 1
    StrCpy $HasThirdOption 1
    StrCpy $ReinstallMessage "ตรวจพบ ${PRODUCTNAME} เวอร์ชันเดิม ($ExistingVersion) ติดตั้งอยู่ในเครื่อง ตัวติดตั้งนี้เป็นเวอร์ชันใหม่กว่า (${VERSION}) — ข้อมูลฐานข้อมูลเดิมจะอยู่ครบถ้วน"
    StrCpy $ReinstallFirstOptionText "อัปเดตเป็นเวอร์ชัน ${VERSION} / Update to ${VERSION} (แนะนำ)"
    StrCpy $ReinstallSecondOptionText "ซ่อมแซม / อัปเดตทับเวอร์ชันเดิมโดยตรง (Repair / Update in-place)"
    StrCpy $ReinstallThirdOptionText "ถอนการติดตั้ง ${PRODUCTNAME} ออกจากเครื่องเท่านั้น (Uninstall)"
    !insertmacro MUI_HEADER_TEXT "ตรวจพบเวอร์ชันใหม่กว่า / Update Available" "อัปเดต ${PRODUCTNAME} จาก $ExistingVersion เป็น ${VERSION}"
  ; 3) Newer version installed: Downgrade or Uninstall Only
  ${ElseIf} $VersionCompareResult = -1
    StrCpy $ReinstallMessage "เครื่องนี้ติดตั้ง ${PRODUCTNAME} เวอร์ชันใหม่กว่า ($ExistingVersion) อยู่แล้ว กรุณาเลือกการดำเนินการที่ต้องการ"
    StrCpy $ReinstallFirstOptionText "ถอนเวอร์ชัน $ExistingVersion แล้วติดตั้งเวอร์ชัน ${VERSION}"
    StrCpy $ReinstallSecondOptionText "ถอนการติดตั้ง ${PRODUCTNAME} ออกจากเครื่องเท่านั้น (Uninstall)"
    !insertmacro MUI_HEADER_TEXT "ตรวจพบเวอร์ชันใหม่กว่าติดตั้งอยู่แล้ว" "เลือกรูปแบบการดำเนินการสำหรับ ${PRODUCTNAME}"
  ${Else}
    Abort
  ${EndIf}

  ${If} $PassiveMode = 1
    Call PageLeaveReinstall
  ${Else}
    nsDialogs::Create 1018
    Pop $ReinstallDialog
    ${IfThen} $(^RTL) = 1 ${|} nsDialogs::SetRTL $(^RTL) ${|}

    ${NSD_CreateLabel} 0 0 100% 34u $ReinstallMessage
    Pop $ReinstallLabel

    ${NSD_CreateRadioButton} 16u 46u -16u 14u $ReinstallFirstOptionText
    Pop $ReinstallFirstOption
    ${NSD_OnClick} $ReinstallFirstOption PageReinstallUpdateSelection

    ${NSD_CreateRadioButton} 16u 68u -16u 14u $ReinstallSecondOptionText
    Pop $ReinstallSecondOption
    ${NSD_OnClick} $ReinstallSecondOption PageReinstallUpdateSelection

    ${If} $HasThirdOption = 1
      ${NSD_CreateRadioButton} 16u 90u -16u 14u $ReinstallThirdOptionText
      Pop $ReinstallThirdOption
      ${NSD_OnClick} $ReinstallThirdOption PageReinstallUpdateSelection
    ${EndIf}

    ${If} $ReinstallPageCheck = 2
      SendMessage $ReinstallSecondOption ${BM_SETCHECK} ${BST_CHECKED} 0
    ${ElseIf} $ReinstallPageCheck = 3
    ${AndIf} $HasThirdOption = 1
      SendMessage $ReinstallThirdOption ${BM_SETCHECK} ${BST_CHECKED} 0
    ${Else}
      StrCpy $ReinstallPageCheck 1
      SendMessage $ReinstallFirstOption ${BM_SETCHECK} ${BST_CHECKED} 0
    ${EndIf}

    ${NSD_SetFocus} $ReinstallFirstOption
    nsDialogs::Show
  ${EndIf}
FunctionEnd

Function PageReinstallUpdateSelection
  ${NSD_GetState} $ReinstallFirstOption $ReinstallSelection
  ${If} $ReinstallSelection == ${BST_CHECKED}
    StrCpy $ReinstallPageCheck 1
    Return
  ${EndIf}
  ${NSD_GetState} $ReinstallSecondOption $ReinstallSelection
  ${If} $ReinstallSelection == ${BST_CHECKED}
    StrCpy $ReinstallPageCheck 2
    Return
  ${EndIf}
  ${If} $HasThirdOption = 1
    ${NSD_GetState} $ReinstallThirdOption $ReinstallSelection
    ${If} $ReinstallSelection == ${BST_CHECKED}
      StrCpy $ReinstallPageCheck 3
      Return
    ${EndIf}
  ${EndIf}
FunctionEnd

Function PageLeaveReinstall
  ${If} $WixUninstallKey != ""
    Goto reinst_uninstall_and_continue
  ${EndIf}

  ${If} $UpdateMode = 1
    Goto reinst_done
  ${EndIf}

  ${If} $VersionCompareResult = 0
    ; Option 1 = Repair (reinstall), Option 2 = Uninstall Only (Quit!)
    ${If} $ReinstallPageCheck = 1
      Goto reinst_done
    ${Else}
      Goto reinst_uninstall_only
    ${EndIf}
  ${ElseIf} $VersionCompareResult = 1
    ; Option 1 = Update (uninstall old binaries then install new), Option 2 = Repair/In-place, Option 3 = Uninstall Only (Quit!)
    ${If} $ReinstallPageCheck = 1
      Goto reinst_uninstall_and_continue
    ${ElseIf} $ReinstallPageCheck = 2
      Goto reinst_done
    ${Else}
      Goto reinst_uninstall_only
    ${EndIf}
  ${ElseIf} $VersionCompareResult = -1
    ; Option 1 = Uninstall old then install, Option 2 = Uninstall Only (Quit!)
    ${If} $ReinstallPageCheck = 1
      Goto reinst_uninstall_and_continue
    ${Else}
      Goto reinst_uninstall_only
    ${EndIf}
  ${EndIf}

  reinst_uninstall_and_continue:
    Call RunExistingUninstaller
    Goto reinst_done

  reinst_uninstall_only:
    Call RunExistingUninstaller
    Quit

  reinst_done:
FunctionEnd

Function RunExistingUninstaller
  HideWindow
  ClearErrors

  ${If} $WixUninstallKey != ""
    ReadRegStr $UninstallCommand HKLM "$WixUninstallKey" "UninstallString"
    ExecWait '$UninstallCommand' $UninstallExitCode
  ${Else}
    Call GetPreviousInstallLocation
    ReadRegStr $UninstallCommand SHCTX "${UNINSTKEY}" "UninstallString"
    ${IfThen} $UpdateMode = 1 ${|} StrCpy $UninstallCommand "$UninstallCommand /UPDATE" ${|}
    ${IfThen} $PassiveMode = 1 ${|} StrCpy $UninstallCommand "$UninstallCommand /P" ${|}
    StrCpy $UninstallCommand "$UninstallCommand _?=$PreviousInstallDir"
    ExecWait '$UninstallCommand' $UninstallExitCode
  ${EndIf}

  BringToFront

  ${IfThen} ${Errors} ${|} StrCpy $UninstallExitCode 2 ${|}

  ${If} $UninstallExitCode <> 0
  ${OrIf} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    ${If} $WixUninstallKey != ""
    ${AndIf} $UninstallExitCode = 1602
      Abort
    ${EndIf}
    ${If} $UninstallExitCode = 1
      Abort
    ${EndIf}
    MessageBox MB_ICONEXCLAMATION "$(unableToUninstall)"
    Abort
  ${EndIf}

  ${If} $WixUninstallKey == ""
  ${AndIf} $PreviousInstallDir != ""
    Delete "$PreviousInstallDir\uninstall.exe"
    RMDir "$PreviousInstallDir"
  ${EndIf}
FunctionEnd
