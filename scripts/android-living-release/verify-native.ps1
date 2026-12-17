param([Parameter(Mandatory)][string]$Archive)
$ErrorActionPreference = 'Stop'
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Archive).Path)
try {
  $count = 0
  foreach ($entry in $zip.Entries) {
    if ($entry.FullName -notmatch '(^|/)lib/(arm64-v8a|x86_64)/[^/]+\.so$') { continue }
    $stream = $entry.Open()
    try {
      $header = [byte[]]::new(64)
      $stream.ReadExactly($header)
      if ([BitConverter]::ToUInt32($header,0) -ne 0x464c457f -or $header[4] -ne 2 -or $header[5] -ne 1) { throw "Invalid ELF64 $entry" }
      $offset = [BitConverter]::ToUInt64($header,32)
      $size = [BitConverter]::ToUInt16($header,54)
      $entries = [BitConverter]::ToUInt16($header,56)
      if ($offset -lt 64 -or $offset -gt 1048576 -or $size -lt 56) {throw "Unexpected program header $entry"}
      if ($offset -gt 64) { $stream.ReadExactly([byte[]]::new($offset-64)) }
      $record = [byte[]]::new($size)
      $loads = 0
      for ($i=0; $i -lt $entries; $i++) {
        $stream.ReadExactly($record)
        if ([BitConverter]::ToUInt32($record,0) -ne 1) {continue}
        $loads++
        if ([BitConverter]::ToUInt64($record,48) -lt 16384 -or
            [BitConverter]::ToUInt64($record,8) % 16384 -ne [BitConverter]::ToUInt64($record,16) % 16384) {
          throw "Incompatible 16 KiB PT_LOAD in $entry"
        }
      }
      if (!$loads) {throw "No load segments in $entry"}
      $count++
    } finally { $stream.Dispose() }
  }
  if (!$count) {throw 'No 64-bit native libraries'}
  Write-Output "Verified 16 KiB ELF alignment for $count libraries in $Archive"
} finally { $zip.Dispose() }
