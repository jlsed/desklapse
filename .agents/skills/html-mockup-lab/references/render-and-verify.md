# Render and verify — exact recipes

All commands assume Windows + PowerShell 7, the temp workspace from `SKILL.md` Phase 1, Python 3 for the local HTTP server, and Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`).

## 1. Serve the workspace over http

Local assets and `@font-face` rules do not load reliably from `file://` in headless Chrome — always serve over HTTP:

```powershell
$base = "$env:TEMP\desklapse\<name>-mockups"
Start-Process -WindowStyle Hidden -FilePath python -ArgumentList '-m','http.server','8377','--directory',$base
# verify:
(Invoke-WebRequest -Uri "http://127.0.0.1:8377/mock.css" -UseBasicParsing).StatusCode   # 200
```

Cleanup when done:

```powershell
Get-NetTCPConnection -LocalPort 8377 -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

## 2. Frame selector (put this in every variant file)

```html
<style>
  .frame { display: none; }
  .frame.show { display: flex; }   /* flex, not block — desktop views lay out as flex columns/rows */
</style>
<script>
  (function () {
    var i = parseInt(new URLSearchParams(location.search).get('i') || '0', 10);
    var frames = document.querySelectorAll('.frame');
    if (frames[i]) frames[i].classList.add('show');
  })();
</script>
```

**Why not stack + scroll:** under `--virtual-time-budget`, Chrome paints only the initial viewport; scrolling to frame N before the screenshot leaves tiles below the initial viewport unpainted (blank grey PNG). The visibility selector keeps the requested frame at `y=0` and always paints.

## 3. Render one frame

```powershell
$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$prof   = "$env:TEMP\desklapse\chrome-mock-profile"
& $chrome --headless --disable-gpu --hide-scrollbars --no-first-run --no-default-browser-check `
  "--user-data-dir=$prof" --window-size=1280,800 --force-device-scale-factor=2 `
  --virtual-time-budget=4000 `
  "--screenshot=$base\shots\A_idle_1280.png" `
  "http://127.0.0.1:8377/variant-a.html?i=0"
```

- `--window-size` must match the frame dimensions (`1280,800` for default DeskLapse window; `900,620` for minimum window size) — the screenshot captures the exact viewport.
- `--force-device-scale-factor=2` doubles the output PNG (`2560x1600` for a `1280x800` frame) for crisp inspection and boards.
- `--hide-scrollbars` keeps scrollbars out of the right/bottom edge.
- `--virtual-time-budget=4000` gives fonts, images, and layout time to settle before the shot.

## 4. Batch-render variant files

Supports per-frame dimensions so standard (`1280,800`) and compact (`900,620`) states can be rendered in one pass:

```powershell
$frames = @(
  @{ v = "a"; i = 0; w = 1280; h = 800; name = "A_idle_1280" },
  @{ v = "a"; i = 1; w = 1280; h = 800; name = "A_active_1280" },
  @{ v = "a"; i = 2; w = 900;  h = 620; name = "A_compact_900" },
  @{ v = "b"; i = 0; w = 1280; h = 800; name = "B_idle_1280" }
)

foreach ($f in $frames) {
  $out = "$base\shots\$($f.name).png"
  & $chrome --headless --disable-gpu --hide-scrollbars --no-first-run --no-default-browser-check `
    "--user-data-dir=$prof" "--window-size=$($f.w),$($f.h)" --force-device-scale-factor=2 `
    --virtual-time-budget=4000 "--screenshot=$out" `
    "http://127.0.0.1:8377/variant-$($f.v).html?i=$($f.i)" 2>$null | Out-Null
  if (Test-Path $out) { "OK $($f.name)" } else { "FAIL $($f.name)" }
}
```

Naming: `{VARIANT}_{state}_{width}.png` (`A_idle_1280`, `A_active_1280`, `B_compact_900`, ...) so the board and review stay unambiguous.

## 5. Review — always read the image back

Use `read_file` on **every** PNG (it renders images directly). Fix the HTML/CSS -> re-render -> re-read. If a CSS edit does not appear, headless Chrome hit cache: bump the URL (`?i=0&v=2`) or delete `$prof`.

## 6. Option board

Build `board.html` **after** the individual frames exist; embed the 2x PNGs scaled cleanly (e.g., a `2560x1600` shot displayed at `width: 640px` stays razor sharp):

```html
<img class="shot" src="shots/A_idle_1280.png" style="width: 640px; height: auto;">
```

Render the board with its measured content width and height at DPR 1:

```powershell
& $chrome --headless --disable-gpu --hide-scrollbars --no-first-run --no-default-browser-check `
  "--user-data-dir=$prof" --window-size=1440,2200 --virtual-time-budget=8000 `
  "--screenshot=$base\shots\board.png" "http://127.0.0.1:8377/board.html"
```

## 7. Gotchas checklist

- **Blank frame N>0** -> you stacked frames and scrolled; switch to the visibility selector (§2).
- **Missing local image/font** -> you loaded over `file://`; serve over http (§1).
- **All frames identical** -> the `?i=` script ran before the frames existed in the DOM; keep it at the end of `<body>`.
- **Broken layout inside `.frame`** -> `.frame` lost its `flex` display (a page-level `display: block` override beat it); selector CSS must set `display: flex` for `.frame.show`.
- **Stale styles after editing `mock.css`** -> headless Chrome cached the stylesheet; pass `?i=0&v=2` or remove `$prof`.
- **WebView differences** -> Chrome renders with Blink, whereas DeskLapse runs on WebView2 (Windows), WKWebView (macOS), and WebKitGTK (Linux); always verify the winning direction live with `npm run tauri dev` in Phase 6.
