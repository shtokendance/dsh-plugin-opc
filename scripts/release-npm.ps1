$projectRoot = Split-Path -Parent $PSScriptRoot
& npm.cmd --prefix $projectRoot run release:npm -- @args
exit $LASTEXITCODE
