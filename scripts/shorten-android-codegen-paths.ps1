param(
    [Parameter(Mandatory)][string]$Manifest,
    [Parameter(Mandatory)][string]$JunctionRoot
)
$ErrorActionPreference = 'Stop'
$cmake = [IO.File]::ReadAllText($Manifest)
$updated = $cmake
$generatedJni = 'add_subdirectory\("(?<original>[^"]+/build/generated/source/codegen/jni/)"\s+(?<target>[a-zA-Z0-9_]+)_autolinked_build\)'
foreach ($match in [regex]::Matches($cmake, $generatedJni)) {
    $original = $match.Groups['original'].Value
    $target = (Resolve-Path -LiteralPath $original).Path.TrimEnd('\','/')
    if (-not (Test-Path -LiteralPath (Join-Path $target 'CMakeLists.txt') -PathType Leaf)) { throw "Missing generated JNI folder: $target" }
    $pathHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($target))).Substring(0, 10)
    $alias = Join-Path $JunctionRoot $pathHash
    if (-not (Test-Path -LiteralPath $alias)) {
        New-Item -ItemType Directory -Path $JunctionRoot -Force | Out-Null
        New-Item -ItemType Junction -Path $alias -Target $target | Out-Null
    }
    $link = Get-Item -LiteralPath $alias
    if ($link.LinkType -ne 'Junction' -or $link.Target.TrimEnd('\','/') -ne $target) { throw "Existing JNI alias points elsewhere: $alias" }
    $updated = $updated.Replace($original, ($alias.Replace('\','/') + '/'))
    "Short JNI path for $($match.Groups['target'].Value)"
}
if ($updated -cne $cmake) { [IO.File]::WriteAllText($Manifest, $updated) }
