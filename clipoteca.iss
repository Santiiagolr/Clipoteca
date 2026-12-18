#define Programa ".cache\setup\Clipoteca-win32-x64"
#define Vendor "resources\app\vendor"
#define Modelo "ggml-large-v3-turbo.bin"

[Setup]
AppId=Clipoteca.Desktop
AppName=Clipoteca
AppVersion={#AppVersion}
VersionInfoVersion={#AppVersion}.0
VersionInfoDescription=Instalador de Clipoteca
AppPublisher=Clipoteca
DefaultDirName={localappdata}\Programs\Clipoteca
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
DisableProgramGroupPage=yes
DisableDirPage=yes
WizardStyle=modern
SetupIconFile=.cache\setup\Clipoteca.ico
LicenseFile=LICENSE
OutputDir=dist
OutputBaseFilename=Clipoteca-Setup-{#AppVersion}-x64
UninstallDisplayIcon={app}\Clipoteca.exe
Compression=lzma2/fast
SolidCompression=yes
ArchiveExtraction=full
CloseApplications=yes
RestartApplications=no
CloseApplicationsFilter=Clipoteca.exe,whisper-cli.exe
DisableWelcomePage=no
AllowCancelDuringInstall=yes
SetupLogging=no

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"

[Messages]
WelcomeLabel1=Instalar Clipoteca
WelcomeLabel2=Este asistente instalará Clipoteca en tu cuenta de Windows. Incluye la biblioteca, el reconocimiento de texto y el modelo de voz para CPU.%n%nCerrá Clipoteca antes de continuar. Si falta Microsoft Visual C++, el asistente lo descargará y te pedirá que completes su instalación.%n%nTus publicaciones y preferencias se conservan al actualizar o desinstalar.

[Tasks]
Name: "desktopicon"; Description: "Crear un acceso directo en el escritorio"; GroupDescription: "Accesos directos"; Check: DesktopAvailable
Name: "cuda"; Description: "Agregar aceleración NVIDIA CUDA 12.4 (descarga de 736 MB)"; GroupDescription: "Transcripción opcional"; Flags: unchecked

[Files]
Source: "{#Programa}\*"; Excludes: "\{#Vendor}\{#Modelo},\{#Vendor}\Release\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs
Source: "{#Programa}\{#Vendor}\Release\*"; DestDir: "{app}\{#Vendor}\Release"; Flags: ignoreversion; Tasks: not cuda
Source: "{tmp}\cuda\Release\*.dll"; DestDir: "{app}\{#Vendor}\Release"; Flags: external ignoreversion; Tasks: cuda
Source: "{tmp}\cuda\Release\whisper-cli.exe"; DestDir: "{app}\{#Vendor}\Release"; Flags: external ignoreversion; Tasks: cuda
Source: "{#Programa}\{#Vendor}\{#Modelo}"; DestDir: "{app}\{#Vendor}"; Flags: ignoreversion nocompression

[InstallDelete]
; Retirar sólo los componentes NVIDIA de Clipoteca al volver a la variante CPU.
Type: files; Name: "{app}\{#Vendor}\Release\ggml-cuda.dll"; Tasks: not cuda
Type: files; Name: "{app}\{#Vendor}\Release\cublas64_12.dll"; Tasks: not cuda
Type: files; Name: "{app}\{#Vendor}\Release\cublasLt64_12.dll"; Tasks: not cuda
Type: files; Name: "{app}\{#Vendor}\Release\cudart64_12.dll"; Tasks: not cuda
Type: files; Name: "{app}\{#Vendor}\Release\nvblas64_12.dll"; Tasks: not cuda
Type: files; Name: "{app}\{#Vendor}\Release\nvrtc-builtins64_124.dll"; Tasks: not cuda
Type: files; Name: "{app}\{#Vendor}\Release\nvrtc64_120_0.dll"; Tasks: not cuda

[Icons]
Name: "{userprograms}\Clipoteca"; Filename: "{app}\Clipoteca.exe"; WorkingDir: "{app}"; AppUserModelID: "Clipoteca.Desktop"
Name: "{userdesktop}\Clipoteca"; Filename: "{app}\Clipoteca.exe"; WorkingDir: "{app}"; AppUserModelID: "Clipoteca.Desktop"; Tasks: desktopicon

[Run]
Filename: "{app}\Clipoteca.exe"; Description: "Abrir Clipoteca"; Flags: nowait postinstall skipifsilent

[Code]
var
  Downloads: TDownloadWizardPage;
  Extraction: TExtractionWizardPage;

function DesktopAvailable: Boolean;
begin
  Result := not FileExists(ExpandConstant('{userdesktop}\Clipoteca.lnk'));
end;

function NeedRuntime: Boolean;
var
  Installed, Minor: Cardinal;
  Key: String;
begin
  Key := 'SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64';
  Result := not (RegQueryDWordValue(HKLM64, Key, 'Installed', Installed) and
                 (Installed = 1) and RegQueryDWordValue(HKLM64, Key, 'Minor', Minor) and
                 (Minor >= 44) and FileExists(ExpandConstant('{sys}\vcomp140.dll')) and
                 FileExists(ExpandConstant('{sys}\vcruntime140_1.dll')));
end;

procedure InitializeWizard;
begin
  Downloads := CreateDownloadPage('Descargando componentes', 'Se verificará la integridad de cada archivo.', nil);
  Downloads.ShowBaseNameInsteadOfUrl := True;
  Extraction := CreateExtractionPage('Preparando el motor de transcripción', 'Extrayendo los componentes de NVIDIA.', nil);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
  Runtime, GPU: Boolean;
begin
  Result := '';
  Runtime := NeedRuntime;
  GPU := WizardIsTaskSelected('cuda');
  if not (Runtime or GPU) then exit;
  try
    Downloads.Clear;
    if Runtime then
      Downloads.Add('https://download.visualstudio.microsoft.com/download/pr/ced55bd0-7b56-4221-832d-ba87f2f40e8c/CC0FF0EB1DC3F5188AE6300FAEF32BF5BEEBA4BDD6E8E445A9184072096B713B/VC_redist.x64.exe',
        'VC_redist.x64.exe', 'cc0ff0eb1dc3f5188ae6300faef32bf5beeba4bdd6e8e445a9184072096b713b');
    if GPU then
      Downloads.Add('{#CudaUrl}', 'whisper-cuda.zip', '{#CudaHash}');
    Downloads.Show;
    try
      Downloads.Download;
    finally
      Downloads.Hide;
    end;
    if Runtime then begin
      if not ShellExec('', ExpandConstant('{tmp}\VC_redist.x64.exe'), '/install /norestart', '',
          SW_SHOWNORMAL, ewWaitUntilTerminated, Code) or ((Code <> 0) and (Code <> 3010)) then begin
        Result := 'Completá la instalación de Microsoft Visual C++ x64 para continuar.';
        exit;
      end;
      if Code = 3010 then begin
        NeedsRestart := True;
        Result := 'Reiniciá Windows y ejecutá nuevamente el instalador de Clipoteca.';
        exit;
      end;
    end;
    if GPU then begin
      Extraction.Clear;
      Extraction.Add(ExpandConstant('{tmp}\whisper-cuda.zip'), ExpandConstant('{tmp}\cuda'), True);
      Extraction.Show;
      try
        Extraction.Extract;
      finally
        Extraction.Hide;
      end;
    end;
  except
    Result := GetExceptionMessage;
    if GPU then Result := Result + #13#10 + 'También podés volver y continuar sin la opción NVIDIA.';
  end;
end;
