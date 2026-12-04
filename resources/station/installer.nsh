; electron-builder derives this directory from the desktop executable name.
; The station and the original desktop both ship meshcord.exe.
!define /redef APP_FILENAME "meshcord-station-preview"

!macro customInstall
  CreateShortCut "$SMPROGRAMS\meshcord station terminal.lnk" "$SYSDIR\cmd.exe" '/D /S /K ""$INSTDIR\resources\station\terminal.cmd""' "$INSTDIR\meshcord.exe"
!macroend

!macro customUnInstall
  Delete "$SMPROGRAMS\meshcord station terminal.lnk"
!macroend
