param(
    [string]$Version = ''
)

# 把 vscode-hover-doc 目录打包成 VSIX（VS Code 正规安装格式）
$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
$stage = Join-Path $env:TEMP 'vsix-stage'

$pkgPath = Join-Path $src 'package.json'
$pkg = Get-Content $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $Version) { $Version = $pkg.version }
if ($pkg.version -ne $Version) {
    Write-Host ("注意：package.json 版本是 " + $pkg.version + "，但你传的是 " + $Version)
    $Version = $pkg.version
}
$vsixOut = Join-Path $src ("hover-doc-zh-{0}.vsix" -f $Version)
Get-ChildItem (Join-Path $src 'hover-doc-zh-*.vsix') -ErrorAction SilentlyContinue | Remove-Item -Force

Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item $vsixOut -Force -ErrorAction SilentlyContinue
$ext = Join-Path $stage 'extension'
New-Item -ItemType Directory -Force -Path $ext | Out-Null
Copy-Item (Join-Path $src 'package.json'), (Join-Path $src 'extension.js'), (Join-Path $src 'core.js'), (Join-Path $src 'README.md') -Destination $ext

$ct = @'
<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
</Types>
'@
[IO.File]::WriteAllText((Join-Path $stage '[Content_Types].xml'), $ct, (New-Object Text.UTF8Encoding($false)))

$man = @"
<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="hover-doc-zh" Version="$Version" Publisher="local" />
    <DisplayName>$($pkg.displayName)</DisplayName>
    <Description xml:space="preserve">$($pkg.description)</Description>
    <Categories>Other</Categories>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code"/>
  </Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />
  </Assets>
</PackageManifest>
"@
[IO.File]::WriteAllText((Join-Path $stage 'extension.vsixmanifest'), $man, (New-Object Text.UTF8Encoding($false)))

Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($stage, $vsixOut, [IO.Compression.CompressionLevel]::Optimal, $false)

Write-Host ("已生成: " + $vsixOut)
Write-Host "安装命令:"
Write-Host ('  "D:\Microsoft VS Code\bin\code.cmd" --install-extension "' + $vsixOut + '" --force')
