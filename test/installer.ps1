# Tests the installer on Windows, with the app running in a real WebView:
# install, upgrade while it runs, uninstall while it runs, and install again,
# with a task added at the start that must still be there at the end.
#
#   pwsh test/installer.ps1 -Installer dist\TodoAlternative-Setup-0.1.0.exe
#
# With -Publisher it also checks that the installer, the program and the
# uninstaller are signed by that name, as a release's are.
#
# It is for CI, on a machine that is thrown away. It installs and uninstalls
# the app for the current user and adds a task to that user's own, so
# elsewhere it does nothing unless given -Force.
param(
  [Parameter(Mandatory)] [string] $Installer,
  [string] $Publisher,
  [switch] $Force
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if ($env:GITHUB_ACTIONS -ne 'true' -and -not $Force) {
  throw 'This installs and then uninstalls Todo Alternative for the current user. Use -Force if that is wanted.'
}

$Installer = (Resolve-Path $Installer).Path
$name = 'Todo Alternative'
$program = "$env:LOCALAPPDATA\Programs\$name"
$exe = "$program\TodoAlternative.exe"
$data = "$env:LOCALAPPDATA\$name"
$shortcut = "$([Environment]::GetFolderPath('Programs'))\$name.lnk"
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\TodoAlternative'
$settingsKey = "HKCU:\Software\$name"
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$appIdKey = 'HKCU:\Software\Classes\AppUserModelId\com.todoalternative.app'
$clsid = '{BB2F3041-C107-4CA4-BA9C-86A2913DF6CC}'
$clsidKey = "HKCU:\Software\Classes\CLSID\$clsid"
$task = "Installer test $([guid]::NewGuid())"

# The page is reached through the browser's debugging port, which WebView2 is
# told to open from outside the app. In a program run as administrator, as
# everything is on GitHub's runners, WebView2 takes that only from a policy for
# the whole machine, and ignores the environment variable:
# https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/security
$port = 9222
$portArgument = "--remote-debugging-port=$port"
$policyKey = 'HKLM:\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'
$policyName = 'TodoAlternative.exe'
$elevated = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

function Step($what) { Write-Host "== $what" }

function Check($ok, $what) {
  if (-not $ok) { throw "FAILED: $what" }
  Write-Host "   ok: $what"
}

# Tries until $condition gives something true, and returns that.
function WaitFor($what, $condition, $seconds = 60) {
  $end = (Get-Date).AddSeconds($seconds)
  $problem = ''
  do {
    try {
      $result = & $condition
      if ($result) { Write-Host "   ok: $what"; return $result }
    } catch { $problem = " ($_)" }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $end)
  throw "FAILED: $what, after $seconds seconds$problem"
}

# Runs a program and returns its exit code. Not Start-Process -Wait, which
# would also wait for the app that a silent upgrade starts.
function Run($file, $arguments) {
  $process = Start-Process $file -ArgumentList $arguments -PassThru
  $null = $process.Handle  # without this the exit code is not kept
  if (-not $process.WaitForExit(120000)) { $process.Kill(); throw "FAILED: $file $arguments did not finish" }
  $process.ExitCode
}

# A registry value, or null if it or its key is not there.
function RegValue($key, $value) { if (Test-Path $key) { (Get-Item $key).GetValue($value) } }

function SetRegValue($key, $value, $to) {
  if (-not (Test-Path $key)) { $null = New-Item $key -Force }
  Set-ItemProperty $key $value $to
}

function AppProcess { Get-Process TodoAlternative -ErrorAction SilentlyContinue | Select-Object -First 1 }

# The value of a JavaScript expression in the app's page.
function InPage($expression) {
  $page = Invoke-RestMethod "http://127.0.0.1:$port/json/list" -TimeoutSec 5 |
    ForEach-Object { $_ } |
    Where-Object { $_.type -eq 'page' -and $_.url -like 'https://app.todoalternative.com/*' } |
    Select-Object -First 1
  if (-not $page) { throw 'the app''s page is not open' }
  $timeout = [Threading.CancellationTokenSource]::new(10000)
  $socket = [Net.WebSockets.ClientWebSocket]::new()
  try {
    $null = $socket.ConnectAsync($page.webSocketDebuggerUrl, $timeout.Token).GetAwaiter().GetResult()
    $request = @{ id = 1; method = 'Runtime.evaluate'
      params = @{ expression = $expression; awaitPromise = $true; returnByValue = $true } } | ConvertTo-Json -Compress
    $bytes = [Text.Encoding]::UTF8.GetBytes($request)
    $null = $socket.SendAsync([ArraySegment[byte]]::new($bytes), 'Text', $true, $timeout.Token).GetAwaiter().GetResult()
    $buffer = [byte[]]::new(65536)
    $answer = [IO.MemoryStream]::new()
    do {
      $part = $socket.ReceiveAsync([ArraySegment[byte]]::new($buffer), $timeout.Token).GetAwaiter().GetResult()
      $answer.Write($buffer, 0, $part.Count)
    } until ($part.EndOfMessage)
    $reply = [Text.Encoding]::UTF8.GetString($answer.ToArray()) | ConvertFrom-Json -AsHashtable
    if ($reply.ContainsKey('error')) { throw $reply.error.message }
    if ($reply.result.ContainsKey('exceptionDetails')) { throw "in the page: $($reply.result.exceptionDetails | ConvertTo-Json -Depth 5 -Compress)" }
    $reply.result.result['value']
  } finally {
    $socket.Dispose()
    $timeout.Dispose()
  }
}

function WaitForPage { $null = WaitFor 'the page has loaded' { InPage '!!(window.chrome?.webview && window.__todo)' } }
function HasTask { InPage "JSON.stringify(window.__todo.store.exportData()).includes('$task')" }

# The processor a program is for, from its header.
function ProcessorOf($file) {
  $bytes = [IO.File]::ReadAllBytes($file)
  $machine = [BitConverter]::ToUInt16($bytes, [BitConverter]::ToInt32($bytes, 0x3c) + 4)
  switch ($machine) { 0x8664 { 'X64' } 0xaa64 { 'Arm64' } default { "unknown ($machine)" } }
}

# Timestamped too, as the certificate is only valid for days and the signature
# would be no longer than that.
function CheckSigned($file) {
  if (-not $Publisher) { return }
  $leaf = Split-Path $file -Leaf
  $signature = Get-AuthenticodeSignature $file
  Check ($signature.Status -eq 'Valid') "$leaf has a valid signature ($($signature.Status): $($signature.StatusMessage))"
  $signer = $signature.SignerCertificate.GetNameInfo('SimpleName', $false)
  Check ($signer -ceq $Publisher) "$leaf is signed by $Publisher (it is by $signer)"
  Check $signature.TimeStamperCertificate "$leaf's signature is timestamped"
}

function CheckInstalled {
  foreach ($file in 'TodoAlternative.exe', 'WebView2Loader.dll', 'THIRD-PARTY-NOTICES.txt', 'uninstall.exe', 'web\index.html') {
    Check (Test-Path "$program\$file") "$file is installed"
  }
  $processor = "$([Runtime.InteropServices.RuntimeInformation]::OSArchitecture)"
  foreach ($file in 'TodoAlternative.exe', 'WebView2Loader.dll') {
    Check ((ProcessorOf "$program\$file") -eq $processor) "$file is the one for this computer, $processor"
  }
  CheckSigned $exe
  CheckSigned "$program\uninstall.exe"
  $entry = Get-ItemProperty $uninstallKey
  $version = (Get-Item $exe).VersionInfo.ProductVersion
  Check ($entry.DisplayName -eq $name) 'it is in Installed apps'
  Check ($entry.DisplayVersion -eq $version) "Installed apps has the program's version, $version"
  $folder = (New-Object -ComObject Shell.Application).Namespace((Split-Path $shortcut))
  $item = $folder.ParseName((Split-Path $shortcut -Leaf))
  Check $item 'it is in the Start menu'
  Check ($item.ExtendedProperty('System.AppUserModel.ID') -eq 'com.todoalternative.app') 'the shortcut has the app id'
  Check ("$($item.ExtendedProperty('{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3} 26'))" -eq $clsid) 'the shortcut has the toast activator'
  $target = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut).TargetPath
  Check ($target -eq $exe) 'the shortcut starts the installed program'
}

# The uninstaller goes on in a copy of itself after the first has exited.
function Uninstall {
  Check ((Run "$program\uninstall.exe" '/S') -eq 0) 'the uninstaller ran'
  $null = WaitFor 'the program is gone' { -not (Test-Path $program) -and -not (Test-Path $uninstallKey) }
}

$failed = $false
try {
  if ($elevated) {
    # Not both: the policy is read only if the variable is not set.
    Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue
    SetRegValue $policyKey $policyName $portArgument
  } else {
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $portArgument
  }

  Check (-not (Test-Path $program) -and -not (AppProcess)) 'the app is not here to begin with'

  CheckSigned $Installer

  Step 'Install'
  Check ((Run $Installer '/S') -eq 0) 'the installer succeeded'
  CheckInstalled
  Check (-not (AppProcess)) 'a first silent install does not start the app'

  Step 'Start'
  Start-Process $exe
  WaitForPage
  Check ((AppProcess).Path -eq $exe) 'the installed program is running'
  Check (Test-Path $appIdKey) 'it has registered for notifications'

  Step 'Upgrade while running'
  $before = (AppProcess).Id
  # What an older version could have left, and what an upgrade must keep.
  Set-Content "$program\web\left-over.js" ''
  SetRegValue $uninstallKey DisplayVersion '0.0.1'
  SetRegValue $settingsKey InstallerTest 1
  SetRegValue $runKey $name "`"$exe`" --background"
  # Added just before, so that the app has to finish writing when told to quit.
  $null = InPage "window.__todo.store.addTask({ title: '$task' }), true"
  Check ((Run $Installer '/S') -eq 0) 'the installer succeeded'
  CheckInstalled
  Check (-not (Test-Path "$program\web\left-over.js")) 'the older version''s files are gone'
  Check ((RegValue $settingsKey InstallerTest) -eq 1) 'the settings are kept'
  Check (RegValue $runKey $name) 'it still starts at sign-in'
  $null = WaitFor 'the app was started again' { $p = AppProcess; $p -and $p.Id -ne $before }
  WaitForPage
  $null = WaitFor 'the task is still there' { HasTask }

  Step 'Uninstall while running'
  Uninstall
  Check (-not (AppProcess)) 'the app has quit'
  Check (-not (Test-Path $shortcut)) 'the shortcut is gone'
  foreach ($key in $settingsKey, $appIdKey, $clsidKey) { Check (-not (Test-Path $key)) "$key is gone" }
  Check (-not (RegValue $runKey $name)) 'it no longer starts at sign-in'
  Check (Test-Path "$data\*") 'the user''s data is kept'

  Step 'Install again'
  Check ((Run $Installer '/S') -eq 0) 'the installer succeeded'
  Start-Process $exe
  WaitForPage
  $null = WaitFor 'the task is still there' { HasTask }
  Uninstall

  Write-Host 'All passed.'
} catch {
  Write-Host "::error::$_"
  Write-Host $_.ScriptStackTrace
  Write-Host "Elevated: $elevated"
  Write-Host 'Processes:'
  Get-CimInstance Win32_Process -Filter "Name = 'TodoAlternative.exe' OR Name = 'msedgewebview2.exe'" |
    ForEach-Object { Write-Host "  $($_.ProcessId) $($_.CreationDate) $($_.CommandLine)" }
  Write-Host "Listening on port ${port}:"
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Out-Host
  if (Test-Path $program) { Get-ChildItem $program | Out-Host }
  $failed = $true
} finally {
  if ($elevated -and (Test-Path $policyKey)) { Remove-ItemProperty $policyKey $policyName -ErrorAction SilentlyContinue }
}
if ($failed) { exit 1 }
