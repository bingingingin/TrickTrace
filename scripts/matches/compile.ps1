$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
foreach ($key in @('before','after')) {
  Set-Content -Encoding utf8 "$key/index.html" '<!doctype html><html><head><meta charset="utf-8"/></head><body><script type="module" src="/test-entry.ts"></script></body></html>'
  Set-Content -Encoding utf8 "$key/test-entry.ts" "import {compute,cancelAll} from './src/engine/client';import { play } from './src/core/cards';import {inferCCBA} from './src/engine/ccba';import {clearSimulationCache} from './src/engine/lead-pool';window.realBench={compute,play,cancelAll,inferCCBA,clearSimulationCache};"
  if ($key -eq 'after') {Add-Content -Encoding utf8 "$key/test-entry.ts" "import {inferenceSettings} from './src/engine/deal-model';Object.assign(window.realBench,{inferenceSettings});"}
  & ../../node_modules/.bin/vite.cmd build "$key" --config "$key/vite.config.ts"
  if($LASTEXITCODE){throw "Build failed $key"}
}