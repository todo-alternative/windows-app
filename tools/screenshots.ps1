# The part of tools/make-screenshots.sh that runs on Windows. Beside this file
# are app\ (the screenshots build) and demo-backup.json; the pictures go in out\.
#
# The page is driven through WebView2's debugging port, which only this copy of
# the app has, and only for programs on this computer. The demo tasks are for
# one particular day, so the page's clock is set to the moment the file says it
# was exported, and its time zone to UTC.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

Add-Type -ReferencedAssemblies System.Drawing @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class Shot {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowW(string cls, IntPtr title);
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr w);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr w, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr w, out RECT r);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr w, out RECT r);
  [DllImport("user32.dll")] static extern int MapWindowPoints(IntPtr from, IntPtr to, ref RECT r, int points);
  [DllImport("user32.dll")] static extern IntPtr SendMessageW(IntPtr w, uint msg, IntPtr wp, IntPtr lp);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr w, IntPtr dc, uint flags);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr w, uint attribute, out RECT r, int size);

  public static IntPtr Find() { return FindWindowW("TodoAlternativeScreenshotsWindow", IntPtr.Zero); }

  static void PerMonitor() { SetThreadDpiAwarenessContext(new IntPtr(-4)); }

  // Shows the window behind all others and without making it the active one,
  // at the size the app first opens with.
  public static void Show(IntPtr w) {
    PerMonitor();
    int dpi = (int)GetDpiForWindow(w);
    SetWindowPos(w, new IntPtr(1) /* HWND_BOTTOM */, 40, 40, 1200 * dpi / 96, 800 * dpi / 96, 0x0050 /* SHOWWINDOW | NOACTIVATE */);
  }

  // The window alone, whatever is in front of it.
  public static void Save(IntPtr w, string path) {
    PerMonitor();
    SendMessageW(w, 0x0086 /* WM_NCACTIVATE */, new IntPtr(1), IntPtr.Zero);  // the title bar of an active window
    System.Threading.Thread.Sleep(300);
    RECT all, seen, content;
    GetWindowRect(w, out all);
    // Without the invisible edges by which the window can be resized.
    DwmGetWindowAttribute(w, 9 /* DWMWA_EXTENDED_FRAME_BOUNDS */, out seen, 16);
    // Nor the outline, which comes out black: up to the content, but with the title bar.
    GetClientRect(w, out content);
    MapWindowPoints(w, IntPtr.Zero, ref content, 2);
    seen.L = content.L; seen.R = content.R; seen.B = content.B;
    int width = seen.R - seen.L, height = seen.B - seen.T;
    using (var whole = new Bitmap(all.R - all.L, all.B - all.T, PixelFormat.Format32bppRgb))
    using (var picture = new Bitmap(width, height, PixelFormat.Format32bppArgb)) {
      using (var g = Graphics.FromImage(whole)) {
        IntPtr dc = g.GetHdc();
        bool ok = PrintWindow(w, dc, 2 /* PW_RENDERFULLCONTENT */);
        g.ReleaseHdc(dc);
        if (!ok) throw new Exception("PrintWindow failed");
      }
      // Windows 11's rounded corners and thin outline are added as the window
      // is put on the screen, so they are drawn here.
      float scale = GetDpiForWindow(w) / 96f, d = 16 * scale;
      using (var g = Graphics.FromImage(picture))
      using (var shape = new GraphicsPath())
      using (var brush = new TextureBrush(whole))
      using (var pen = new Pen(Color.FromArgb(255, 176, 180, 188), 1)) {
        float r = width - 1, b = height - 1;
        shape.AddArc(0, 0, d, d, 180, 90);
        shape.AddArc(r - d, 0, d, d, 270, 90);
        shape.AddArc(r - d, b - d, d, d, 0, 90);
        shape.AddArc(0, b - d, d, d, 90, 90);
        shape.CloseFigure();
        g.SmoothingMode = SmoothingMode.AntiAlias;
        brush.TranslateTransform(all.L - seen.L, all.T - seen.T);
        g.FillPath(brush, shape);
        g.DrawPath(pen, shape);
      }
      picture.Save(path, ImageFormat.Png);
    }
  }
}
'@

function Wait-For($what, [scriptblock]$check) {
  $until = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $until) {
    $found = & $check
    if ($found) { return $found }
    Start-Sleep -Milliseconds 100
  }
  throw "Gave up waiting for $what"
}

$script:socket = $null
$script:lastId = 0

# One command of the Chrome DevTools Protocol, and its result.
function Send($method, $params = @{}) {
  $none = [Threading.CancellationToken]::None
  $id = ++$script:lastId
  $json = @{ id = $id; method = $method; params = $params } | ConvertTo-Json -Depth 10 -Compress
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  $script:socket.SendAsync([ArraySegment[byte]]::new($bytes), 'Text', $true, $none).Wait()
  $buffer = [byte[]]::new(65536)
  while ($true) {
    $message = [IO.MemoryStream]::new()
    do {
      $receive = $script:socket.ReceiveAsync([ArraySegment[byte]]::new($buffer), $none)
      if (-not $receive.Wait(30000)) { throw "No answer to $method" }
      $message.Write($buffer, 0, $receive.Result.Count)
    } until ($receive.Result.EndOfMessage)
    $answer = [Text.Encoding]::UTF8.GetString($message.ToArray()) | ConvertFrom-Json
    if (-not $answer.PSObject.Properties['id'] -or $answer.id -ne $id) { continue }  # an event
    if ($answer.PSObject.Properties['error']) { throw "${method}: $($answer.error.message)" }
    return $answer.result
  }
}

function Eval($code) {
  $r = Send 'Runtime.evaluate' @{ expression = $code; returnByValue = $true; awaitPromise = $true }
  if ($r.PSObject.Properties['exceptionDetails']) { throw "In the page: $($r.exceptionDetails | ConvertTo-Json -Depth 5)" }
  if ($r.result.PSObject.Properties['value']) { return $r.result.value }
}

function Click-On($selector, $text) {
  $find = "[...document.querySelectorAll('$selector')].find((e) => e.textContent.includes('$text'))"
  Wait-For "$text" { Eval "!!$find" } | Out-Null
  Eval "$find.click()"
}

# Once nothing is focused and the page has been drawn.
function Save-Picture($name) {
  Eval "document.activeElement?.blur(); document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 500)))" | Out-Null
  [Shot]::Save($window, "$out\$name.png")
}

$exe = "$PSScriptRoot\app\TodoAlternative.exe"
$demo = "$PSScriptRoot\demo-backup.json"
$out = "$PSScriptRoot\out"
$data = "$env:LOCALAPPDATA\Todo Alternative Screenshots"  # src/identity.h
New-Item -ItemType Directory -Force $out | Out-Null
if ([Shot]::Find() -ne [IntPtr]::Zero) { throw 'The screenshots build is already running' }
if (Test-Path $data) { Remove-Item -Recurse -Force $data }

# Port 0: any free one, which the browser writes in a file.
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=0 --disable-features=CalculateNativeWinOcclusion --force-prefers-reduced-motion'
$app = Start-Process $exe '--background' -PassThru
try {
  $window = Wait-For 'the window' { $w = [Shot]::Find(); if ($w -ne [IntPtr]::Zero) { $w } }
  [Shot]::Show($window)
  $port = Wait-For 'the debugging port' {
    $f = "$data\EBWebView\DevToolsActivePort"
    if (Test-Path $f) { Get-Content $f -TotalCount 1 }
  }
  $target = Wait-For 'the page' {
    (Invoke-RestMethod "http://127.0.0.1:$port/json/list") | Where-Object { $_.url -like 'https://app.todoalternative.com/*' -and $_.type -eq 'page' }
  }
  $script:socket = [Net.WebSockets.ClientWebSocket]::new()
  $script:socket.ConnectAsync($target.webSocketDebuggerUrl, [Threading.CancellationToken]::None).Wait()

  $now = ([DateTimeOffset](Get-Content -Raw $demo | ConvertFrom-Json).exportedAt).ToUnixTimeMilliseconds()
  Send 'Page.enable' | Out-Null
  Send 'Emulation.setTimezoneOverride' @{ timezoneId = 'UTC' } | Out-Null
  Send 'Emulation.setLocaleOverride' @{ locale = 'en-US' } | Out-Null
  Send 'Emulation.setEmulatedMedia' @{ features = @(@{ name = 'prefers-color-scheme'; value = 'light' }) } | Out-Null
  Send 'Page.addScriptToEvaluateOnNewDocument' @{ source = @"
    globalThis.fixedClock = true;
    globalThis.Date = class extends Date {
      constructor(...args) { if (args.length) super(...args); else super($now); }
      static now() { return $now; }
    };
"@ } | Out-Null
  Send 'Page.reload' | Out-Null
  Wait-For 'the app' { Eval "!!globalThis.fixedClock && document.documentElement.classList.contains('ready')" } | Out-Null

  $root = (Send 'DOM.getDocument').root.nodeId
  $import = (Send 'DOM.querySelector' @{ nodeId = $root; selector = '#import-file' }).nodeId
  Send 'DOM.setFileInputFiles' @{ nodeId = $import; files = @($demo) } | Out-Null
  Wait-For 'the import' { Eval "document.querySelector('#import-result').textContent.includes('Imported')" } | Out-Null

  Click-On '.sidebar .nav-item' 'My Day'
  Click-On '#tasks .task-body' 'Write the quarterly report'
  Wait-For 'the task' { Eval "document.querySelector('#d-title').value === 'Write the quarterly report'" } | Out-Null
  Save-Picture 'task'
  Click-On '.sidebar .nav-item' 'Planned'
  Wait-For 'Planned' { Eval "document.querySelector('#detail').offsetParent === null" } | Out-Null
  Save-Picture 'planned'
} finally {
  if ($script:socket) { $script:socket.Dispose() }
  # Only ever this build: it looks for a running copy by its own names.
  Start-Process $exe '--quit' -Wait
  if (-not $app.HasExited) { $app.Kill() }
  Start-Process $exe '--unregister' -Wait
  # The browser's processes take a moment to let go of their files.
  for ($i = 0; $i -lt 50 -and (Test-Path $data); $i++) {
    Remove-Item -Recurse -Force $data -ErrorAction SilentlyContinue
    if (Test-Path $data) { Start-Sleep -Milliseconds 200 }
  }
  if (Test-Path $data) { Write-Warning "Could not delete $data" }
}
