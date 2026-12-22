param(
    [Parameter(Mandatory = $true)][string]$InputJson,
    [Parameter(Mandatory = $true)][string]$OutputJson
)

# Per-page OCR with Windows PowerShell 5.1 + WinRT Windows.Media.Ocr.
# This file must stay pure ASCII: Windows PowerShell 5.1 reads BOM-less
# scripts with the system ANSI code page, so non-ASCII literals would break.
# Input : JSON array of absolute image paths (UTF-8).
# Output: JSON array of {"page":N,"text":"..."} (UTF-8, no BOM).
# Errors go to stderr only and exit non-zero; stdout stays clean.

$ErrorActionPreference = 'Stop'

function Fail([string]$message) {
    [Console]::Error.WriteLine("win_ocr: " + $message)
    exit 1
}

try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
    $null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.BitmapTransform, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
    $null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]

    $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]
    if ($null -eq $asTaskGeneric) {
        throw 'WinRT AsTask helper not found'
    }

    function Await($WinRtTask, $ResultType) {
        $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
        $netTask = $asTask.Invoke($null, @($WinRtTask))
        $netTask.Wait(-1) | Out-Null
        $netTask.Result
    }

    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
} catch {
    Fail ("failed to initialize WinRT OCR: " + $_.Exception.Message)
}

if ($null -eq $engine) {
    Fail 'Windows OCR engine unavailable (no OCR language pack for the user profile languages)'
}

try {
    $inputText = [System.IO.File]::ReadAllText($InputJson, [System.Text.Encoding]::UTF8)
    $parsed = ConvertFrom-Json -InputObject $inputText
    if ($null -eq $parsed) {
        $images = @()
    } elseif ($parsed -is [System.Array]) {
        $images = $parsed
    } else {
        $images = @($parsed)
    }
} catch {
    Fail ("failed to read input JSON: " + $_.Exception.Message)
}
if ($images.Count -eq 0) {
    Fail 'input image list is empty'
}

$maxDim = [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension
$results = New-Object System.Collections.ArrayList
$index = 0

foreach ($item in $images) {
    $index++
    $imgPath = [string]$item
    if (-not [System.IO.File]::Exists($imgPath)) {
        Fail ("image not found: " + $imgPath)
    }
    try {
        $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])
        $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
        $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])

        $width = [int]$decoder.PixelWidth
        $height = [int]$decoder.PixelHeight
        if ($width -gt $maxDim -or $height -gt $maxDim) {
            # Shrink proportionally past OcrEngine.MaxImageDimension so
            # RecognizeAsync does not reject large pages.
            $scale = [Math]::Min($maxDim / [double]$width, $maxDim / [double]$height)
            $newWidth = [uint32][Math]::Max(1, [Math]::Floor($width * $scale))
            $newHeight = [uint32][Math]::Max(1, [Math]::Floor($height * $scale))
            $transform = New-Object Windows.Graphics.Imaging.BitmapTransform
            $transform.ScaledWidth = $newWidth
            $transform.ScaledHeight = $newHeight
            $transform.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Fant
            $bitmap = Await ($decoder.GetSoftwareBitmapAsync(
                [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
                [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied,
                $transform,
                [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,
                [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage
            )) ([Windows.Graphics.Imaging.SoftwareBitmap])
        } else {
            $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        }

        $ocrResult = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
        $bitmap.Dispose()
        $stream.Dispose()

        $lineTexts = New-Object System.Collections.ArrayList
        foreach ($line in $ocrResult.Lines) {
            $words = @($line.Words)
            if ($words.Count -eq 0) { continue }
            $sb = New-Object System.Text.StringBuilder
            $first = $words[0]
            [void]$sb.Append([string]$first.Text)
            $prevRect = $first.BoundingRect
            $prevRight = [double]$prevRect.X + [double]$prevRect.Width
            $prevH = [double]$prevRect.Height
            for ($i = 1; $i -lt $words.Count; $i++) {
                $word = $words[$i]
                $rect = $word.BoundingRect
                $curH = [double]$rect.Height
                $gap = [double]$rect.X - $prevRight
                $threshold = [Math]::Max(6.0, 0.28 * [Math]::Max($prevH, $curH))
                if ($gap -ge $threshold) {
                    [void]$sb.Append(' ')
                }
                [void]$sb.Append([string]$word.Text)
                $prevRight = [double]$rect.X + [double]$rect.Width
                $prevH = $curH
            }
            [void]$lineTexts.Add($sb.ToString())
        }

        $pageText = [string]::Join("`n", $lineTexts.ToArray([string]))
        [void]$results.Add([pscustomobject]@{ page = $index; text = $pageText })
    } catch {
        Fail ("page $index OCR failed: " + $_.Exception.Message)
    }
}

try {
    $json = ConvertTo-Json -InputObject @($results) -Depth 4 -Compress
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($OutputJson, $json, $utf8)
} catch {
    Fail ("failed to write output JSON: " + $_.Exception.Message)
}
exit 0
