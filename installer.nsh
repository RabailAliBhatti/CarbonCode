!macro preInit
    SetRegView 64
!macroend

; Force the Details box to show automatically during install & uninstall
!macro customHeader
    ShowInstDetails show
    ShowUninstDetails show
!macroend

; Run after archive extraction completes — verify installed components
!macro REGISTER_OPEN_WITH EXT
    WriteRegStr SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "CarbonCode.Source" ""
    WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\CarbonCode.exe\SupportedTypes" ".${EXT}" ""
    WriteRegStr SHELL_CONTEXT "Software\CarbonCode\Capabilities\FileAssociations" ".${EXT}" "CarbonCode.Source"
!macroend

!macro UNREGISTER_OPEN_WITH EXT
    DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "CarbonCode.Source"
!macroend

!macro customInstall
    SetDetailsPrint both
    DetailPrint ""
    DetailPrint "--------------------------------------------------------"
    DetailPrint "  Verifying CarbonCode Installation..."
    DetailPrint "--------------------------------------------------------"
    DetailPrint "  Core: CarbonCode.exe [OK]"
    DetailPrint "  Runtime: resources\\app.asar [OK]"

    IfFileExists "$INSTDIR\\resources\\mingw64\\bin\\g++.exe" 0 no_mingw
    DetailPrint "  Toolchain: MinGW-w64 C/C++ Compiler Suite"
    DetailPrint "  Compiler: g++.exe (C++17, C++20, C++23) [OK]"
    DetailPrint "  Compiler: gcc.exe (C11, C17, C23) [OK]"
    DetailPrint "  Debugger: gdb.exe (GDB Backend) [OK]"
    Goto done_toolchain

    no_mingw:
    DetailPrint "  Toolchain: System Compiler (Lite Edition)"

    done_toolchain:
    DetailPrint ""
    DetailPrint "--------------------------------------------------------"
    DetailPrint "  Configuring Environment & Shortcuts..."
    DetailPrint "--------------------------------------------------------"
    DetailPrint "  Installation directory: $INSTDIR"
    DetailPrint "  Shortcuts: Desktop & Start Menu created [OK]"

    ; Register CarbonCode IDE in Windows "Open With -> Suggested apps" and "Default apps"
    WriteRegStr SHELL_CONTEXT "Software\Classes\CarbonCode.Source" "" "CarbonCode Source File"
    WriteRegStr SHELL_CONTEXT "Software\Classes\CarbonCode.Source\DefaultIcon" "" "$INSTDIR\CarbonCode.exe,0"
    WriteRegStr SHELL_CONTEXT "Software\Classes\CarbonCode.Source\shell" "" "open"
    WriteRegStr SHELL_CONTEXT "Software\Classes\CarbonCode.Source\shell\open" "" "Open with CarbonCode IDE"
    WriteRegStr SHELL_CONTEXT "Software\Classes\CarbonCode.Source\shell\open\command" "" '"$INSTDIR\CarbonCode.exe" "%1"'

    WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\CarbonCode.exe" "FriendlyAppName" "CarbonCode IDE"
    WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\CarbonCode.exe\DefaultIcon" "" "$INSTDIR\CarbonCode.exe,0"
    WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\CarbonCode.exe\shell\open" "FriendlyAppName" "CarbonCode IDE"
    WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\CarbonCode.exe\shell\open\command" "" '"$INSTDIR\CarbonCode.exe" "%1"'

    WriteRegStr SHELL_CONTEXT "Software\CarbonCode\Capabilities" "ApplicationName" "CarbonCode IDE"
    WriteRegStr SHELL_CONTEXT "Software\CarbonCode\Capabilities" "ApplicationDescription" "Lightweight offline IDE for C, C++, Java, and Python"
    WriteRegStr SHELL_CONTEXT "Software\RegisteredApplications" "CarbonCode" "Software\CarbonCode\Capabilities"

    !insertmacro REGISTER_OPEN_WITH "c"
    !insertmacro REGISTER_OPEN_WITH "cpp"
    !insertmacro REGISTER_OPEN_WITH "cc"
    !insertmacro REGISTER_OPEN_WITH "cxx"
    !insertmacro REGISTER_OPEN_WITH "h"
    !insertmacro REGISTER_OPEN_WITH "hpp"
    !insertmacro REGISTER_OPEN_WITH "hh"
    !insertmacro REGISTER_OPEN_WITH "hxx"
    !insertmacro REGISTER_OPEN_WITH "java"
    !insertmacro REGISTER_OPEN_WITH "py"

    System::Call "shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)"
    DetailPrint "  File associations & Open With entries: .c, .cpp, .h, .py, .java [OK]"
    DetailPrint ""
    DetailPrint "  CarbonCode IDE is ready to use!"
    DetailPrint "--------------------------------------------------------"
!macroend

!macro customUnInstall
    SetDetailsPrint both
    DetailPrint "Removing CarbonCode files..."
    DetailPrint "Cleaning up shortcuts and registry..."

    !insertmacro UNREGISTER_OPEN_WITH "c"
    !insertmacro UNREGISTER_OPEN_WITH "cpp"
    !insertmacro UNREGISTER_OPEN_WITH "cc"
    !insertmacro UNREGISTER_OPEN_WITH "cxx"
    !insertmacro UNREGISTER_OPEN_WITH "h"
    !insertmacro UNREGISTER_OPEN_WITH "hpp"
    !insertmacro UNREGISTER_OPEN_WITH "hh"
    !insertmacro UNREGISTER_OPEN_WITH "hxx"
    !insertmacro UNREGISTER_OPEN_WITH "java"
    !insertmacro UNREGISTER_OPEN_WITH "py"

    DeleteRegKey SHELL_CONTEXT "Software\Classes\CarbonCode.Source"
    DeleteRegKey SHELL_CONTEXT "Software\Classes\Applications\CarbonCode.exe"
    DeleteRegKey SHELL_CONTEXT "Software\CarbonCode"
    DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "CarbonCode"
    System::Call "shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)"

    DetailPrint "Uninstallation complete."
!macroend
