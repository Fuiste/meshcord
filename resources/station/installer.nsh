; Keep the installation directory separate from the original Meshcord desktop.
!define /redef APP_FILENAME "meshcord-station"

!macro customInstall
  CreateShortCut "$SMPROGRAMS\meshcord station terminal.lnk" "$SYSDIR\cmd.exe" '/D /S /K ""$INSTDIR\resources\station\terminal.cmd""' "$INSTDIR\meshcord-station.exe"
!macroend

!macro customUnInstall
  Delete "$SMPROGRAMS\meshcord station terminal.lnk"
!macroend
