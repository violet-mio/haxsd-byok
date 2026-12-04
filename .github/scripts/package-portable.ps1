[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$Version,
    [string]$Executable = (Join-Path $PSScriptRoot '../../target/release/haxsd-byok-desktop.exe'),
    [string]$Loader = (Join-Path $PSScriptRoot '../../apps/desktop/src-tauri/webview2/WebView2Loader.dll'),
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '../../target/portable')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Keep the version safe for a file name and consistent with the release manifests.
if ($Version -cnotmatch '^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$') {
    throw "Invalid version: $Version"
}

# Explicit inputs only: never archive the build tree or a user's data directory.
$files = @(
    @{ Source = $Executable; Name = 'haxsd-byok-desktop.exe' },
    @{ Source = $Loader; Name = 'WebView2Loader.dll' }
)
foreach ($file in $files) {
    if (-not (Test-Path -LiteralPath $file.Source -PathType Leaf)) {
        throw "Missing portable package input: $($file.Source)"
    }
    if ((Get-Item -LiteralPath $file.Source).Length -eq 0) {
        throw "Empty portable package input: $($file.Source)"
    }
    $file.Source = (Resolve-Path -LiteralPath $file.Source).Path
}

Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$output = [System.IO.Directory]::CreateDirectory($OutputDirectory).FullName
$destination = Join-Path $output "haxsd-byok-$Version-windows-x64.zip"
$temporary = Join-Path $output ('.portable-' + [guid]::NewGuid().ToString('N') + '.zip')

try {
    $archive = [System.IO.Compression.ZipFile]::Open(
        $temporary, [System.IO.Compression.ZipArchiveMode]::Create
    )
    try {
        foreach ($file in $files) {
            [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $archive, $file.Source, $file.Name,
                [System.IO.Compression.CompressionLevel]::Optimal
            )
        }
    }
    finally {
        $archive.Dispose()
    }

    # Validate the finished archive before making it available to upload steps.
    $archive = [System.IO.Compression.ZipFile]::OpenRead($temporary)
    try {
        $entries = @($archive.Entries | Sort-Object FullName)
        if ($entries.Count -ne 2 -or
            $entries[0].FullName -cne 'haxsd-byok-desktop.exe' -or
            $entries[1].FullName -cne 'WebView2Loader.dll' -or
            $entries[0].Length -eq 0 -or $entries[1].Length -eq 0) {
            throw 'Portable archive must contain exactly the executable and loader at its root'
        }
    }
    finally {
        $archive.Dispose()
    }

    Move-Item -LiteralPath $temporary -Destination $destination -Force
    Write-Output $destination
}
finally {
    if (Test-Path -LiteralPath $temporary) {
        Remove-Item -LiteralPath $temporary -Force
    }
}
