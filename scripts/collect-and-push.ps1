# scripts\collect-and-push.ps1
# 采集 → 有变化就提交并推送 → GitHub Pages 自动更新
# 由 Windows 计划任务按固定周期调用；也可手动执行。
#
# 参数：
#   -NoKline          完全跳过日/周/月 K 线（只要新闻，最快）
#   -MinuteKline      顺带刷新分钟 K（data/kline/min/）
#   -KlineStaleHours  日 K 快照超过这个小时数才补刷一次（默认 6；0 = 每轮都刷）
#   -NewsStaleMinutes 最新新闻超过这个分钟数才真正采集（默认 45；0 = 每轮都采）
#   -SyncOnly         只做同步与守卫自检，不采集（临时仓库验证用）

param(
    [switch]$NoKline,
    [switch]$MinuteKline,
    [int]$KlineStaleHours = 6,
    [int]$NewsStaleMinutes = 45,
    # 只做同步与自检，不采集（用于临时仓库验证 2.4.16 的同步逻辑）
    [switch]$SyncOnly
)

$ErrorActionPreference = 'Continue'

# ⚠ 日志乱码修复：node 输出 UTF-8，而 PowerShell 5.1 默认按控制台代码页（GBK）解码，
#   结果是「[collect] 寮€濮?」这种乱码，出问题时根本没法看日志。
#   显式把原生进程输出流按 UTF-8 解码。
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$logDir = Join-Path $root 'logs'
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }
$log = Join-Path $logDir ("collect-{0}.log" -f (Get-Date -Format 'yyyyMMdd'))

function Say($m) {
    $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m
    Write-Host $line
    Add-Content -Path $log -Value $line -Encoding UTF8
}

# 2.23.0：同步层共享件（fetch 重试 + 本地对齐哨兵），只写 .local/，绝不写 data/
. (Join-Path $PSScriptRoot 'git-sync-lib.ps1')

# 只保留最近 14 天的日志，避免无限增长
Get-ChildItem $logDir -Filter 'collect-*.log' -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-14) } |
    ForEach-Object { Remove-Item $_.FullName -Force -ErrorAction SilentlyContinue }

Say "=== 采集开始 ==="

# ---- 运行台账（2.4.22）----
# 每轮结束（成功/跳过/失败）向 .local/metrics/collect-runs.jsonl 追加一行 JSON。
# .local/ 已 gitignore；台账只用于自有管道用量的长期趋势，不入库、不进 data/。
# 写台账失败只告警，不影响主流程与退出码。
$runStart = Get-Date
$metricsDir = Join-Path $root '.local\metrics'
$ledgerFile = Join-Path $metricsDir 'collect-runs.jsonl'
$runMode = 'collect'
if ($SyncOnly) { $runMode = 'sync-only' }
$runStats = [ordered]@{
    at = ''
    day = ''
    host = $env:COMPUTERNAME
    mode = $runMode
    result = 'failed'
    headBefore = ''
    headAfter = ''
    behind = $null
    ahead = $null
    filesWritten = 0
    commitCreated = $false
    skipReason = ''
    dirtyStreak = 0
    syncResult = ''
    # 2.28.3：脏清单也进台账——`sync-state.json` 是「最新一轮」，台账要能逐轮回看
    consumedDirty = @()
    dirtyPaths = @()
    # 2.23.0：fetch 失败要能自证「重试了几次、最后一句错误是什么」
    fetchAttempts = 0
    syncError = ''
    durationMs = 0
    # 2.9.0：跳过采集 = result 仍 ok，但 collected 必须是 false，不能再混成「成功采集」
    collected = $false
    quotesGeneratedAt = ''
    pmSnapshotExists = $false
    pmCapturedAt = ''
}

# 2.13.6：连续「脏工作区让路」告警。
#   语义：**本机兜底失效 N 轮**，不是「新闻停更」——站点由云端 Worker 每 15 分钟采集，
#   本机 2 小时一轮只是兜底，平时多数轮次本来就会因「云端已是最新」而跳过。
#   落点只在本机（.local/ 台账 + 每日日志）：脏时脚本刻意不写任何 data/ 文件（含 _last-run.json），
#   所以不能靠前端页脚亮灯——那样在工作区长期不干净时永远等不到「干净的那一轮」。
#   阈值 3 轮 ≈ 6 小时；中途任何一轮不是 dirty（成功采集 / 正常同步 / news-fresh / 其它跳过）即清零。
$script:DirtyAlertStreak = 3

function Get-DirtyStreak {
    # 读台账尾部，数「连续 dirty-worktree 让路」；sync-only 是人工验证轮，不计入兜底轮次
    try {
        if (-not (Test-Path $ledgerFile)) { return 0 }
        $tail = @(Get-Content $ledgerFile -Tail 40 -Encoding UTF8)
        $n = 0
        for ($i = $tail.Count - 1; $i -ge 0; $i--) {
            $e = $null
            try { $e = $tail[$i] | ConvertFrom-Json } catch { break }
            if ($null -eq $e) { break }
            if ($e.mode -eq 'sync-only') { continue }
            if ($e.skipReason -eq 'dirty-worktree') { $n++ } else { break }
        }
        return $n
    } catch { return 0 }
}

function Write-DirtyAlert($active, $streak) {
    # 状态文件与台账同目录（.local/，已 gitignore）：脏轮写它不会让工作区变脏
    try {
        if (-not (Test-Path $metricsDir)) {
            New-Item -ItemType Directory -Path $metricsDir -Force | Out-Null
        }
        $doc = [ordered]@{
            updatedAt = $runStats.at
            kind = 'dirty-worktree'
            active = [bool]$active
            streak = [int]$streak
            threshold = $script:DirtyAlertStreak
            lastRunAt = $runStats.at
            note = '本机兜底连续让路；站点由云端 Worker 每 15 分钟采集，不代表新闻停更'
        }
        $enc = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText((Join-Path $metricsDir 'alert.json'), (($doc | ConvertTo-Json -Compress) + "`n"), $enc)
    } catch { }
}

function Write-RunLedger {
    $prevCode = $LASTEXITCODE
    try {
        $runStats.at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
        # 2.13.5：台账日键必须与 GH 统计的「北京日」同口径。
        #   本机在 UTC 单数小时 :54 跑（01:54Z = 北京 09:54，23:54Z = 次日北京 07:54），
        #   若用 at 的 UTC 日期当键，每个「台账日」实际覆盖北京 08:54 → 次日 07:54，逐日对齐会错开一档。
        #   这里显式记北京日；Asia/Shanghai 恒为 UTC+8（无夏令时），直接加 8 小时即可。
        $runStats.day = (Get-Date).ToUniversalTime().AddHours(8).ToString('yyyy-MM-dd')
        $runStats.durationMs = [int]((Get-Date) - $runStart).TotalMilliseconds
        # 账本要能自证「本轮行情是什么时点、今天的 pm 在不在本地」
        try {
            $qPath = Join-Path $root 'data\quotes.json'
            if (Test-Path $qPath) {
                $qDoc = ConvertFrom-Json (Get-Content $qPath -Raw -Encoding UTF8)
                if ($qDoc.generatedAt) { $runStats.quotesGeneratedAt = [string]$qDoc.generatedAt }
            }
            $todayStr = Get-Date -Format 'yyyy-MM-dd'
            $pmPath = Join-Path $root ("data\snapshots\{0}_pm.json" -f $todayStr)
            if (Test-Path $pmPath) {
                $runStats.pmSnapshotExists = $true
                $pmDoc = ConvertFrom-Json (Get-Content $pmPath -Raw -Encoding UTF8)
                if ($pmDoc.capturedAt) { $runStats.pmCapturedAt = [string]$pmDoc.capturedAt }
            }
        } catch { }
        try {
            $h = [string](& git rev-parse --short HEAD 2>$null | Select-Object -First 1)
            if ($h) { $runStats.headAfter = $h }
        } catch { }
        if (-not (Test-Path $metricsDir)) {
            New-Item -ItemType Directory -Path $metricsDir -Force | Out-Null
        }
        # 2.13.6：先按「已有台账尾部」算连续让路轮数，再决定本行值与该不该亮灯
        $prevDirty = Get-DirtyStreak
        if ($runStats.skipReason -eq 'dirty-worktree' -and $runStats.mode -ne 'sync-only') {
            $runStats.dirtyStreak = $prevDirty + 1
        } else {
            $runStats.dirtyStreak = 0
        }
        if ($runStats.dirtyStreak -ge $script:DirtyAlertStreak) {
            Say ("⚠ 本机兜底已连续让路 {0} 轮（脏工作区，约 {1} 小时）：站点更新不受影响（云端 Worker 每 15 分钟采集），但本机兜底目前是失效的，请人工处理工作区未提交改动。" -f `
                $runStats.dirtyStreak, ($runStats.dirtyStreak * 2))
        }
        $line = ($runStats | ConvertTo-Json -Compress)
        $enc = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::AppendAllText($ledgerFile, $line + "`n", $enc)
        Write-DirtyAlert ($runStats.dirtyStreak -ge $script:DirtyAlertStreak) $runStats.dirtyStreak
    } catch {
        try { Say "ledger: 写入失败（$($_.Exception.Message)）—— 不影响本轮结果" } catch { }
    } finally {
        $LASTEXITCODE = $prevCode
    }
}

# ---- 0. 启动自检：确认写锁/成交量守卫已接线（缺失只告警，不停摆）----
function Get-GuardStatus {
    $lock = Join-Path $root 'src\kline-lock.mjs'
    $last = Join-Path $root 'scripts\update-kline-last.mjs'
    if (-not (Test-Path $lock) -or -not (Test-Path $last)) { return 'missing' }
    try {
        $txt = Get-Content $last -Raw -Encoding UTF8
        if ($txt -match 'upsertBars') { return 'ok' }
    } catch { }
    return 'missing'
}
function Say-Guard($phase) {
    $st = Get-GuardStatus
    if ($st -eq 'ok') {
        Say "guard:ok（$phase：src/kline-lock.mjs + update-kline-last/upsertBars）"
    } else {
        Say "🛡 guard:missing（$phase：src\kline-lock.mjs 缺失或 update-kline-last 未引用 upsertBars）—— 继续采集，但本轮可能缺少写锁/成交量保护"
    }
    return $st
}
$guardBefore = Say-Guard '启动'

# 2.4.17：把本机同步结果写进 data/_last-run.json 的 localSync 子对象
function Write-LocalSync($result) {
    $cli = Join-Path $root 'scripts\local-sync-write.mjs'
    if (-not (Test-Path $cli)) {
        Say "localSync: 写盘脚本缺失（$cli）"
        return $false
    }
    $out = & node $cli --root $root --result $result 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
        $first = ($out.Trim() -split "`r?`n" | Select-Object -First 1)
        Say "localSync: 写入失败（$result）：$first"
        return $false
    }
    Say "localSync: $($out.Trim())"
    return $true
}

# 跳过轮只发布状态文件：仅在 HEAD 与 origin/main 同步时提交，不 merge、不 force
# 2.23.0：写盘顺序必须是 fetch → at-origin 判定 → 写盘 → 提交。
#   旧实现先写 data/_last-run.json 再判，一旦 fetch 失败或 behind≠0 就直接 return，
#   这个**已跟踪**文件就永远停在脏状态，后续每轮都被 dirty-worktree 判据挡下
#   （2026-11-16：15:57 fetch 失败 → 16:18/16:33/16:48 收盘同步全部 ff 失败）。
function Publish-LocalSync($result) {
    $f = Invoke-GitFetchRetry -Max 2
    if (-not $f.ok) {
        Say "localSync:publish=offline（fetch 失败，重试 $($f.attempts) 次；不写 data/，状态见 .local/metrics/sync-state.json）"
        return
    }

    # 只有 HEAD == origin/main 才提交状态，避免在分叉/落后时制造无法推送的本地提交
    $behind = [int](& git rev-list --count HEAD..origin/main 2>$null)
    $ahead = [int](& git rev-list --count origin/main..HEAD 2>$null)
    if ($behind -ne 0 -or $ahead -ne 0) {
        Say "localSync:publish=skipped-not-at-origin（behind=$behind ahead=$ahead；不写 data/，避免留下脏工作区）"
        return
    }

    # 未合并状态下 commit 必然失败，写盘只会再留一个脏文件；直接不写
    $unmergedNow = @(& git ls-files -u 2>$null)
    if ($unmergedNow.Count -gt 0) {
        Say "localSync:publish=skipped-unmerged（存在未合并文件；不写 data/，先人工解决）"
        return
    }

    if (-not (Write-LocalSync $result)) { return }

    $null = git add -- data/_last-run.json
    $commitOut = & git commit -m "data: 本机同步跳过（$result）" -- data/_last-run.json 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
        $first = ($commitOut.Trim() -split "`r?`n" | Select-Object -First 1)
        Say "localSync:publish=commit-failed（$first）"
        return
    }
    $runStats.commitCreated = $true
    $runStats.filesWritten = 1
    for ($i = 1; $i -le 2; $i++) {
        $pushOut = & git push origin main 2>&1 | Out-String
        if ($LASTEXITCODE -eq 0) {
            Say "localSync:publish=ok（$result）"
            return
        }
        if ($i -lt 2) { Start-Sleep -Seconds 5 }
        else {
            $first = ($pushOut.Trim() -split "`r?`n" | Select-Object -First 1)
            Say "localSync:publish=push-failed（$first；本地提交保留，下一轮再试）"
        }
    }
}

try {

# ---- 0.1 先同步再跑（2.4.16）----
# 底线：不做硬重置、不做路径级覆盖、不用 ours 合并策略、不强制推送。
# 同步失败/冲突时宁可本轮不采集，也不覆盖本地文件。
$headBefore = [string](& git rev-parse --short HEAD 2>$null | Select-Object -First 1)
if (-not $headBefore) { $headBefore = 'unknown' }
$runStats.headBefore = $headBefore

$unmerged = @(& git ls-files -u 2>$null)
if ($unmerged.Count -gt 0) {
    $runStats.result = 'skipped'
    $runStats.skipReason = 'unmerged'
    $runStats.syncResult = 'skipped:unmerged'
    Say "sync: head=$headBefore result=skipped:unmerged（存在未合并文件，先人工解决；本轮不采集）"
    if (-not $SyncOnly) { Publish-LocalSync 'skipped:unmerged' }
    exit 0
}

# 2.13.3：脏工作区只用来**让路**，不再 stash/pop。
#   2026-11-11 19:54 事故：脚本在脏工作区上 stash → ff-only 拉远端 → pop，
#   而远端那几个提交改的正是本地正在编辑的同一批文件 ⇒ pop 直接冲突。
#   现在：工作区脏就整轮跳过（不 stash、不 merge、不 pop）。
#   未跟踪文件（`??`）不计入脏：git 拉取不会覆盖它们，`git stash`（不带 -u）也不会碰，
#   把它们算脏会让 `.trae-html-share-packages/` 这类工具目录把本机采集永久卡死。
# 2.28.1：脏的作用域收敛到「收盘基准真正消费的数据」（见 git-sync-lib.ps1 的 CloseBasisPaths）。
#   2026-11-18~20 连续事故：并行会话的源码/测试/工作流改动、早报线的 data/index.json 长期脏，
#   而云端每 15 分钟就提交 index/latest/quotes 等同一批文件 ⇒ 每天都 skipped:dirty-worktree，
#   17:00 消费端只能把当天标成「估（本地未同步）」。这些脏与「本地收盘截面能不能用」无关。
$allDirtyPaths = @(Get-GitDirtyPaths)
$dirtyPaths = @(Get-CloseBasisDirtyPaths)
$unrelatedDirtyPaths = @($allDirtyPaths | Where-Object { $dirtyPaths -notcontains $_ })
$dirty = if ($dirtyPaths.Count -gt 0) { 'yes' } else { 'no' }
# 2.28.3：台账与 sync-state.json 同源记录脏清单，事后不必再翻当轮日志
$runStats.consumedDirty = @($dirtyPaths | Select-Object -First 20)
$runStats.dirtyPaths = @($allDirtyPaths | Select-Object -First 20)
if ($unrelatedDirtyPaths.Count -gt 0) {
    Say ("sync: 无关脏 {0} 个（不影响本轮，仅记录）：{1}" -f $unrelatedDirtyPaths.Count, (($unrelatedDirtyPaths | Select-Object -First 6) -join ', '))
}

$fetchRetry = Invoke-GitFetchRetry
$fetchOk = $fetchRetry.ok

if (-not $fetchOk) {
    $first = $fetchRetry.error
    $runStats.result = 'skipped'
    $runStats.skipReason = 'fetch-failed'
    $runStats.syncResult = 'skipped:fetch-failed'
    $runStats.fetchAttempts = $fetchRetry.attempts
    $runStats.syncError = $first
    $refSha = [string](& git rev-parse --short origin/main 2>$null | Select-Object -First 1)
    $refAt = [string](& git log -1 --format=%cI origin/main 2>$null | Select-Object -First 1)
    Say "sync: head=$headBefore behind=unknown ahead=unknown dirty=$dirty result=skipped:fetch-failed head_after=$headBefore stash=none（重试 $($fetchRetry.attempts) 次：$first）"
    Say "⚠ 本轮 fetch 失败：本地工作树＝上次成功同步的截面，**不是远端最新**；本地 origin/main ref 停在 $refSha（$refAt），也不能代表远端现状。"
    Say "本轮不采集、不提交，也不写 data/（写而不提交会把工作区永久弄脏，导致后续每轮全部让路）；状态只写 .local/metrics/sync-state.json，下一轮重试。"
    # 3.2.0：fetch 失败也裁决当天收盘基准——先走 HTTPS 反通道取当天 pm，取不到再标 stale / 退 quotes
    $basisFail = Resolve-CloseBasis -Root $root -Date (Get-Date -Format 'yyyy-MM-dd') -FetchOk $false
    Say ("closeBasis: tier={0} usable={1} stale={2} partial={3} source={4}" -f `
        $basisFail.tier, $basisFail.usable, $basisFail.stale, $basisFail.partial, $basisFail.source)
    Write-SyncState -Root $root -Source 'collect-and-push.ps1' -Result 'skipped:fetch-failed' `
        -Error $first -FetchAttempts $fetchRetry.attempts -Head $headBefore -FetchOk $false `
        -LocalFresh ($basisFail.tier -eq 'local-pm') -CloseBasis $basisFail
    exit 0
}

$behind = [int](& git rev-list --count HEAD..origin/main 2>$null)
$ahead = [int](& git rev-list --count origin/main..HEAD 2>$null)
$runStats.behind = $behind
$runStats.ahead = $ahead

# 2.13.3：脏工作区 → 整轮让路。
#   只做只读的 fetch（已在上面完成，仅用于记录 behind），
#   不 stash、不 merge、不 pop，也不调用 Publish-LocalSync（它会写 data/_last-run.json）。
if ($dirty -eq 'yes') {
    $runStats.result = 'skipped'
    $runStats.skipReason = 'dirty-worktree'
    $runStats.syncResult = 'skipped:dirty-worktree'
    Say ("sync: head={0} behind={1} ahead={2} dirty=yes result=skipped:dirty-worktree head_after={0} stash=none" -f `
        $headBefore, $behind, $ahead)
    Say ("sync: 被消费数据有 {0} 个文件未提交改动，脚本主动让路——本轮不 stash、不合并、不 pop、不写任何工作区文件；下一轮重试。" -f $dirtyPaths.Count)
    foreach ($p in $dirtyPaths) { Say "sync: dirty: $p" }
    # 2.23.0：脏轮不写 data/，但必须让消费方知道「本地落后多少」
    # 2.28.1：只有 data/snapshots 脏才会走到这里；localFresh 直接 false（判据与 sync-close 一致）
    $pmDirty = Get-PmSnapshotState -Root $root -Date (Get-Date -Format 'yyyy-MM-dd')
    $basisDirty = Resolve-CloseBasis -Root $root -Date $pmDirty.date -FetchOk $true -PmState $pmDirty
    Write-SyncState -Root $root -Source 'collect-and-push.ps1' -Result 'skipped:dirty-worktree' `
        -Head $headBefore -Behind $behind -Ahead $ahead -FetchOk $true -LocalFresh ($basisDirty.tier -eq 'local-pm') `
        -CloseBasisDirty $dirtyPaths -PmDrift $pmDirty.drift -DirtyPaths $allDirtyPaths `
        -FetchAttempts $fetchRetry.attempts -CloseBasis $basisDirty `
        -PmDate $pmDirty.date -PmAvailable ($pmDirty.exists -and $pmDirty.gate -eq 'ok') `
        -PmCapturedAt $pmDirty.capturedAt -PmGate $pmDirty.gate -PmInRemote $pmDirty.inRemote
    exit 0
}

$headAfter = $headBefore
$syncResult = ''

if ($behind -eq 0) {
    $syncResult = 'up-to-date'
} elseif ($ahead -eq 0) {
    $mergeOut = & git merge --ff-only origin/main 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
        $first = ($mergeOut.Trim() -split "`r?`n" | Select-Object -First 1)
        Say "sync: ff-only 失败：$first"
        $syncResult = 'skipped:ff-only-failed'
    } else {
        $headAfter = [string](& git rev-parse --short HEAD 2>$null | Select-Object -First 1)
        $syncResult = 'ff-only'
    }
} else {
    # 本地有未推提交且远端也前进：普通 merge，冲突则 abort，不覆盖任何本地提交
    $mergeOut = & git merge --no-edit origin/main 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
        $first = ($mergeOut.Trim() -split "`r?`n" | Select-Object -First 1)
        Say "sync: merge 冲突，abort（本地提交保留，未 reset）：$first"
        $null = & git merge --abort 2>&1
        $syncResult = 'skipped:merge-conflict'
    } else {
        $headAfter = [string](& git rev-parse --short HEAD 2>$null | Select-Object -First 1)
        $syncResult = 'merge'
    }
}

Say ("sync: head={0} behind={1} ahead={2} dirty={3} result={4} head_after={5} stash=none" -f `
    $headBefore, $behind, $ahead, $dirty, $syncResult, $headAfter)
$runStats.syncResult = $syncResult

# 2.23.1：behind/ahead 必须在同步之后再测一次。
#   merge 成功后 HEAD 已经等于 origin/main，但上面那对值是同步前的；
#   继续拿旧值写 sync-state 会出现「result=ff-only 但 behind>0」或「behind>0 却 localFresh=true」。
$behindAfter = [int](& git rev-list --count HEAD..origin/main 2>$null)
$aheadAfter = [int](& git rev-list --count origin/main..HEAD 2>$null)
$runStats.behind = $behindAfter
$runStats.ahead = $aheadAfter
Say ("sync: behind_after={0} ahead_after={1}" -f $behindAfter, $aheadAfter)

# 2.28.1：localFresh 与 sync-close 用同一判据（当天 pm 收盘基准是否可用），不再用 behind==0：
#   无关路径脏或无关提交落后，都不该让下游把当天标成「本地未同步」。
$todayState = Get-Date -Format 'yyyy-MM-dd'
$pmState = Get-PmSnapshotState -Root $root -Date $todayState
# 3.2.0：同一套五档裁决，localFresh 只在 tier=local-pm 时为 true
$basisAfter = Resolve-CloseBasis -Root $root -Date $todayState -FetchOk $true -PmState $pmState
$localFreshAfter = ($basisAfter.tier -eq 'local-pm')
$allDirtyAfter = @(Get-GitDirtyPaths)

if ($syncResult -like 'skipped:*') {
    $runStats.result = 'skipped'
    $runStats.skipReason = ($syncResult -replace '^skipped:', '')
    if (-not $SyncOnly) { Publish-LocalSync $syncResult }
    Write-SyncState -Root $root -Source 'collect-and-push.ps1' -Result $syncResult `
        -Head $headAfter -Behind $behindAfter -Ahead $aheadAfter -FetchOk $true `
        -LocalFresh $localFreshAfter -CloseBasisDirty $dirtyPaths -PmDrift $pmState.drift `
        -DirtyPaths $allDirtyAfter -FetchAttempts $fetchRetry.attempts -CloseBasis $basisAfter `
        -PmDate $todayState -PmAvailable ($pmState.exists -and $pmState.gate -eq 'ok') `
        -PmCapturedAt $pmState.capturedAt -PmGate $pmState.gate -PmInRemote $pmState.inRemote
    Say "同步未完成（$syncResult），本轮不采集、不提交；下一轮重试。"
    exit 0
}

# 同步成功：把结果写进 localSync（成功轮重置 consecutiveSkips）
if (-not $SyncOnly) {
    $null = Write-LocalSync $syncResult
}
Write-SyncState -Root $root -Source 'collect-and-push.ps1' -Result $syncResult `
    -Head $headAfter -Behind $behindAfter -Ahead $aheadAfter -FetchOk $true `
    -LocalFresh $localFreshAfter -CloseBasisDirty $dirtyPaths -PmDrift $pmState.drift `
    -DirtyPaths $allDirtyAfter -FetchAttempts $fetchRetry.attempts -CloseBasis $basisAfter `
    -PmDate $todayState -PmAvailable ($pmState.exists -and $pmState.gate -eq 'ok') `
    -PmCapturedAt $pmState.capturedAt -PmGate $pmState.gate -PmInRemote $pmState.inRemote

# 同步更新了代码/HEAD 时再复核一次守卫（旧代码检查已在启动时做过）
if ($headAfter -ne $headBefore -or $guardBefore -eq 'missing') {
    $null = Say-Guard '同步后'
}

if ($SyncOnly) {
    $runStats.result = 'ok'
    $runStats.skipReason = 'sync-only'
    Say "sync-only：结束（不采集）"
    exit 0
}

# ---- 1. 陈旧度判定：云端还活着就不重复采 ----
# 云端 collect.yml 每 15 分钟一轮（另有 30 分钟备份 cron）。本机每 120 分钟一轮，
# 默认只在「新闻已经超过 45 分钟没更新」时才真正采集：
#   · 云端正常 → 本机跳过，省掉 8 个源 + 行情的请求，也不产生空提交；
#   · 云端停摆（2026-10-30 实测排程器丢掉 3.75 小时的 schedule 事件）→ 45 分钟后本机接管。
# 判据看 latest.json 的**最新条目时间**，而不是 _last-run.json 的 startedAt：
# 采集器内容没变时不重写文件（省 git），startedAt 在安静时段会显得很旧。
$latestFile = Join-Path $root 'data\latest.json'
$newsAgeMin = $null
if (Test-Path $latestFile) {
    try {
        $latest = ConvertFrom-Json (Get-Content $latestFile -Raw -Encoding UTF8)
        $newest = $latest.items | Sort-Object { [double]$_.ts } -Descending | Select-Object -First 1
        if ($newest) {
            if ($newest.ts) {
                $t = ([datetime]'1970-01-01T00:00:00Z').AddSeconds([int64]$newest.ts).ToLocalTime()
            } else {
                $t = [datetime]$newest.time
            }
            $newsAgeMin = [math]::Round(((Get-Date) - $t).TotalMinutes, 0)
        }
    } catch {
        Say "latest.json 解析失败：$($_.Exception.Message)"
    }
}

$needCollect = $true
if ($null -ne $newsAgeMin -and $newsAgeMin -lt 0) {
    # 最新条目「在未来」= 本机或远端的时钟不同步。若照常按「新鲜」跳过，本机兜底会永远不跑。
    Say "最新条目时间在未来（$newsAgeMin 分钟），时钟可能不同步 —— 按陈旧处理，本机接管采集"
} elseif ($null -ne $newsAgeMin -and $NewsStaleMinutes -gt 0 -and $newsAgeMin -lt $NewsStaleMinutes) {
    $needCollect = $false
    Say "最新条目 $newsAgeMin 分钟前（阈值 $NewsStaleMinutes），云端链路在线，跳过新闻/行情采集"
} elseif ($null -eq $newsAgeMin) {
    Say "读不到最新条目时间，本机直接采集"
} else {
    Say "最新条目 $newsAgeMin 分钟前（阈值 $NewsStaleMinutes），本机接管采集"
}

# 2.9.0：把「是否真的采集」写进账本。以前跳过采集时，只要 _last-run.json 有变化
# 就会记成 result=ok + filesWritten=1 + skipReason=""，事后完全看不出没采。
$runStats.collected = $needCollect
if (-not $needCollect) { $runStats.skipReason = 'news-fresh' }

if ($needCollect) {
    # ⚠ 一律带 --no-kline：日/周/月 K 由第 2 步按「陈旧度」单独刷。
    #   每轮都刷 K 线的话，每轮要打 21×3=63 个请求，本机 IP 会被东财打到熔断，
    #   而且慢 8 倍（602 秒 vs 1~2 分钟）—— 定时任务的性价比全毁在这里。
    $nodeOut = & node src\collect.mjs --no-kline 2>&1 | Out-String
    $nodeOut.TrimEnd() -split "`r?`n" | ForEach-Object { Say $_ }
    if ($LASTEXITCODE -ne 0) {
        Say "采集进程返回非 0（$LASTEXITCODE），仍尝试检查是否有新数据"
    }
}

# ---- 2. 日/周/月 K（按陈旧度刷，不是每轮都刷）----
# ⚠ GitHub 的 kline-full.yml 每天刷一次；本机这一份是**兜底**：
#   万一 Actions 的排程器再抽风（2026-10-30 曾连续 3.75 小时不产生任何 schedule 事件），
#   本机任务至少能把日 K 顶到「几天内」的新鲜度。
if (-not $NoKline) {
    $klineDir = Join-Path $root 'data\kline'
    # 3.7.4：新鲜度必须看**文件内容里的 generatedAt**，不能看 mtime ——
    #   git pull / 同步会刷新 mtime（xau/xag/brent 每小时在动、_heartbeat.json 每轮都写），
    #   旧判据「最新 mtime 距今 < 阈值」于是永远为真 ⇒ Actions 被东财限流时本机一次都不会补刷
    #   （2026-12-31 事故：sge_au9999 日 K 冻在 12-30 22:49 的夜盘快照，本机 09:54 却报「0 小时前刷过」跳过）。
    # 判据：
    #   ① 只看日 K 快照 <key>.json（排除 _heartbeat/_status/_full、周/月 _1w/_1M 与单独导出的 divlv）；
    #   ② 末根 bar 日期 ≥ 今天（北京时间）= 这根还在途，generatedAt 超过阈值即判陈旧 ⇒ 只补刷这些标的；
    #   ③ 所有日 K 的 generatedAt 都超过阈值 = 整条链路停摆 ⇒ 全量补刷（保留原兜底语义）。
    $runAll = ($KlineStaleHours -le 0)
    $staleKeys = New-Object System.Collections.ArrayList
    $newestGen = $null
    $newestFile = ''
    if (-not $runAll) {
        $todayBj = (Get-Date).ToUniversalTime().AddHours(8).ToString('yyyy-MM-dd')
        $dailyFiles = Get-ChildItem $klineDir -Filter '*.json' -File -ErrorAction SilentlyContinue |
            Where-Object {
                $_.Name -notmatch '^_' -and
                $_.Name -notmatch '_(1w|1M|full)\.json$' -and
                $_.Name -ne 'divlv.json'
            }
        foreach ($f in $dailyFiles) {
            $doc = $null
            try { $doc = Get-Content -LiteralPath $f.FullName -Raw -Encoding UTF8 | ConvertFrom-Json } catch { continue }
            if ($null -eq $doc) { continue }
            $gen = $null
            if ($doc.generatedAt) {
                try { $gen = [DateTimeOffset]::Parse([string]$doc.generatedAt).UtcDateTime } catch { $gen = $null }
            }
            if ($null -eq $gen) { $gen = [DateTime]::MinValue }
            if ($null -eq $newestGen -or $gen -gt $newestGen) { $newestGen = $gen; $newestFile = $f.Name }
            $ageHours = ((Get-Date).ToUniversalTime() - $gen).TotalHours
            $lastDate = ''
            if ($doc.bars -and $doc.bars.Count -gt 0) {
                $lb = $doc.bars[$doc.bars.Count - 1]
                if ($lb -is [string]) { $lastDate = $lb }
                elseif ($lb -is [array]) { if ($lb.Count -gt 0) { $lastDate = [string]$lb[0] } }
                elseif ($null -ne $lb.t) { $lastDate = [string]$lb.t }
            }
            if ($lastDate.Length -ge 10) { $lastDate = $lastDate.Substring(0, 10) }
            if ($lastDate -ge $todayBj -and $ageHours -ge $KlineStaleHours) {
                [void]$staleKeys.Add([System.IO.Path]::GetFileNameWithoutExtension($f.Name))
                Say ("  K线陈旧（在途末根 $lastDate，内容 generatedAt 距今 {0} 小时）：{1}" -f [math]::Round($ageHours, 1), $f.Name)
            }
        }
    }
    $newestAge = 999
    if ($null -ne $newestGen -and $newestGen -gt [DateTime]::MinValue) {
        $newestAge = [math]::Round(((Get-Date).ToUniversalTime() - $newestGen).TotalHours, 1)
    }
    if (-not $runAll -and $staleKeys.Count -eq 0 -and $newestAge -lt $KlineStaleHours) {
        Say ("日/周/月K 快照还新鲜（最新内容 generatedAt 在 {0} 小时前〔{1}〕，阈值 {2} 小时），跳过" -f $newestAge, $newestFile, $KlineStaleHours)
    } elseif (-not $runAll -and $staleKeys.Count -gt 0) {
        $onlyArg = ($staleKeys -join ',')
        Say ("补刷陈旧日K（{0} 个标的：{1}；本机可能被东财限流，失败则保留旧快照）……" -f $staleKeys.Count, $onlyArg)
        $kOut = & node src\collect.mjs --kline-only $onlyArg 2>&1 | Out-String
        $kOut.TrimEnd() -split "`r?`n" | ForEach-Object { Say $_ }
        if ($LASTEXITCODE -ne 0) { Say "K线刷新返回非 0（$LASTEXITCODE），旧快照保留" }
    } else {
        if ($runAll) {
            Say "刷新日/周/月K（-KlineStaleHours<=0：每轮都刷；本机可能被东财限流，失败则保留旧快照）……"
        } else {
            Say ("日/周/月K 内容均已过期（最新 generatedAt 也在 {0} 小时前〔{1}〕，链路可能停摆）——补刷全部标的……" -f $newestAge, $newestFile)
        }
        $kOut = & node src\collect.mjs --kline-only 2>&1 | Out-String
        $kOut.TrimEnd() -split "`r?`n" | ForEach-Object { Say $_ }
        if ($LASTEXITCODE -ne 0) { Say "K线刷新返回非 0（$LASTEXITCODE），旧快照保留" }
    }
}

# ---- 2b. 红利低波（H30269）日线导出 ----
# 下游（C:\Work\投资组合研究 的影子账户）需要 H30269，而它的老路径 akshare→东财
# push2his 在本机被 TLS 层拒绝（见 scripts/update-divlv-daily.mjs 头注释）。
# 本机改从中证指数官网取，逐日 upsert 到 data/kline/divlv.json；无变化时不写文件，
# 避免每轮都改 generatedAt 造成无意义的提交。
if (-not $NoKline) {
    $dOut = & node scripts\update-divlv-daily.mjs 2>&1 | Out-String
    $dOut.TrimEnd() -split "`r?`n" | ForEach-Object { Say $_ }
    if ($LASTEXITCODE -ne 0) { Say "红利低波导出返回非 0（$LASTEXITCODE），旧快照保留" }
}

# ---- 3. 分钟 K（可选）----
#   欧日韩指数 / 上海金 / 伦敦银的分钟K **只有东财一个源**，
#   客户端直连失败时只能靠这份服务端预生成快照 ⇒ 本机这条是「客户端直连不通」时的救命稻草。
if ($MinuteKline) {
    Say "刷新分钟K（data/kline/min/）……"
    $mOut = & node scripts\update-kline-minute.mjs 2>&1 | Out-String
    $mOut.TrimEnd() -split "`r?`n" | ForEach-Object { Say $_ }
    if ($LASTEXITCODE -ne 0) { Say "分钟K刷新返回非 0（$LASTEXITCODE），旧快照保留" }
}

# ---- 3c. 归档滚动交接（archive → history，与 collect.yml 第 5 步同一脚本）----
# 3.19.1：本机推送前必须先跑，否则本机的旧 index.json / archive 会把 CI 已交接的日期
#   「复活」：2026-12-31 事故——CI 上 10-02 已交接删除，本机 09:54 把未交接状态原样推回，
#   之后每轮 CI 都在同一天摔倒（分片校验失败 → 第 5 步失败 → 推送被跳过 → 采集停摆）。
# rollover 幂等且自校验（校验不过不写盘）；失败只告警不阻断本轮推送，
# CI 存活时下一轮会重做同样的事。
Say "归档滚动交接（archive → history）……"
$rOut = & node scripts\archive-rollover.mjs 2>&1 | Out-String
$rOut.TrimEnd() -split "`r?`n" | ForEach-Object { Say $_ }
if ($LASTEXITCODE -ne 0) {
    Say ("归档滚动交接返回非 0（{0}）：本轮照常推送已生成的数据，CI 下一轮会重试（幂等）" -f $LASTEXITCODE)
}

# ---- 4. 只暂存采集链路自己生成的文件（白名单）----
# 注意：不要写成 `git add ... 2>&1 | Out-Null`。
# PowerShell 5.1 下把原生命令的输出管道给 Out-Null 时，该命令可能根本不执行
# （表现为 add 没生效、后续 commit 报 "no changes added to commit"）。
# `$null =` 才是既执行又丢弃输出的正确写法。
#
# ⚠ 以前是 `git add -- data`（整个目录）：任何落在 data/ 下的意外产物都会被打包推送。
#   2026-11-02 实测：2.2.1 模拟误写的规则版早报与 _briefing-status.json 就是这样上的远端。
#   现在只提交本任务真正会写的文件：
#     · data/archive/<今天|昨天>.json（按需新建；其余日期由云端采集提交）
#     · data/kline/**（已跟踪文件的更新；新标的文件由云端 kline-full.yml 提交）
#     · latest / index / quotes / _last-run
#     · _briefing-status.json（早报兜底状态，单文件、低频；页脚要读它才看得见）
#   search.json 自 2.33.1 起不进 git（部署期由 scripts/build-search.mjs 现算），
#   这里也一并移除；search-history/ 同理。
#   briefings 只放行「今天/昨天」的单个已存在文件（2.4.2：publish 漏推时兜底）；
#   **绝不整目录 add data/briefings**；3.19.1 起 history / search-history 归本任务
#   （rollover 交接产物，见 3c 步）；snapshots / macro 仍不归本任务。
$today = Get-Date -Format 'yyyy-MM-dd'
$yesterday = (Get-Date).AddDays(-1).ToString('yyyy-MM-dd')
$fixed = @(
    'data/latest.json', 'data/index.json',
    'data/quotes.json', 'data/_last-run.json', 'data/_briefing-status.json'
)
# -u 只暂存「已跟踪文件」的修改，不会把未跟踪的意外新增文件扫进来
$null = git add -u -- data/archive data/kline
# 3.19.1：本机 rollover 的交接产物必须一起推，否则远端会出现
#   「archive 已删、history 切片没更新」的中间态（归档里补进 history 的条目会丢）：
#     · data/history/**：交接改写的切片（含 index.json；新交接日会新建切片文件，用整目录 add）
#   ⚠ data/search-history/ 在 .gitignore 里（Pages 部署期由 build-search.mjs 现算、
#     只进 artifact，不进 git），不能也不需要 add——这也是 2026-12-31 事故里
#     rollover 的分片重建在 CI 上「白算」却 exit 6 炸掉整条链路的背景。
$null = git add -- data/history
# divlv.json 首次生成时还未被跟踪，-u 扫不到 ⇒ 单独放行这一个文件（不整目录 add）
$divlv = 'data/kline/divlv.json'
if (Test-Path $divlv) { $null = git add -- $divlv }
foreach ($d in @($today, $yesterday)) {
    $p = "data/archive/$d.json"
    if (Test-Path $p) { $null = git add -- $p }
    # 2.4.2 兜底：只提交当天/昨天已存在的早报文件（不整目录 add）
    $bp = "data/briefings/$d.json"
    if (Test-Path $bp) { $null = git add -- $bp }
}
foreach ($p in $fixed) {
    if (Test-Path $p) { $null = git add -- $p }
}

$staged = @(git diff --cached --name-only)
$runStats.filesWritten = $staged.Count
if ($staged.Count -eq 0) {
    $runStats.result = 'skipped'
    $runStats.skipReason = if ($needCollect) { 'no-data-changes' } else { 'news-fresh' }
    Say "无新数据，跳过提交与推送"
    exit 0
}

Say "检测到 $($staged.Count) 个数据文件有变化"

# ---- 5. 先提交，再合并（顺序不能反）----
# ⚠ 2026-10-30 实测：原顺序是「先 fetch+merge，后 commit」，但脚本在合并前已经
#   `git add -- data`，索引里带着未提交的改动，而远端也在改同一批 data 文件 ⇒
#   git merge 直接拒绝：
#     error: Your local changes to the following files would be overwritten by merge
#     Please commit your changes or stash them before you merge.
#   合并失败 → 脚本「放弃本次提交」→ 本机备份一条都推不上去。
#   正确顺序：**先 commit（工作区变干净），再 fetch+merge**。
#   2.4.16：去掉 ours 合并策略。普通 merge；冲突就 abort + 记日志 + 放弃本轮推送，
#   本地提交保留，下一轮重试（必要时人工处理）。绝不强制推送或重置覆盖。
$stamp = Get-Date -Format 'yyyy-MM-dd HH:mm'
$null = git commit -m "data: 宏观资讯自动采集（$stamp）"
if ($LASTEXITCODE -ne 0) {
    $runStats.result = 'failed'
    $runStats.skipReason = 'commit-failed'
    Say "提交失败，跳过推送"
    exit 1
}
$runStats.commitCreated = $true
Say "已提交"

$null = git fetch origin main
if ($LASTEXITCODE -eq 0) {
    $behind = [int](git rev-list --count HEAD..origin/main 2>$null)
    if ($behind -gt 0) {
        Say "远端领先 $behind 个提交，普通合并（冲突则 abort，保留本地提交）"
        $mergeOut = & git merge --no-edit origin/main 2>&1 | Out-String
        if ($LASTEXITCODE -ne 0) {
            $first = ($mergeOut.Trim() -split "`r?`n" | Select-Object -First 1)
            $runStats.result = 'failed'
            $runStats.skipReason = 'merge-conflict'
            Say "合并冲突，abort：$first（本地提交保留；下一轮重试，必要时人工处理）"
            $null = & git merge --abort 2>&1
            exit 1
        }
    }
}

# ---- 6. 定期 gc：压缩仓库历史（长期体积的主要杠杆） ----
# 每 200 次提交做一次。git 对相似 JSON 的 delta 压缩率约 80%，
# 不 gc 的话松散对象会无限累积。
$commitCount = [int](git rev-list --count HEAD 2>$null)
if ($commitCount -gt 0 -and ($commitCount % 200) -eq 0) {
    Say "达到 $commitCount 次提交，执行 git gc 压缩仓库"
    $null = git gc --quiet --auto
    $gitMB = [math]::Round(((Get-ChildItem (Join-Path $root '.git') -Recurse -File -Force |
        Measure-Object Length -Sum).Sum / 1MB), 2)
    Say "gc 完成，.git 当前 ${gitMB} MB"
}

# ---- 7. 推送（带重试）----
# ⚠ SSH-443 会被随机 reset（实测：连续 4 次失败、第 5 次成功是常态）⇒ 必须重试。
#   重试前再 fetch + merge 一次：失败的这段时间里远端可能又前进了
#   （Actions 的其它链路也在推），不合并就是 non-fast-forward，推一百次也推不上去。
# 注意：PowerShell 会把 git 的 stderr 包装成错误文本，
# 必须以 $LASTEXITCODE 判断成败，不能看有没有红色输出。
$pushOk = $false
for ($i = 1; $i -le 6; $i++) {
    $pushOut = & git push origin main 2>&1 | Out-String
    if ($LASTEXITCODE -eq 0) {
        Say "推送成功（第 $i 次），GitHub Pages 将在 1-2 分钟内更新"
        $pushOk = $true
        break
    }
    $firstLine = ($pushOut.TrimEnd() -split "`r?`n" | Select-Object -First 1)
    Say "推送失败（第 $i 次）：$firstLine"
    if ($i -lt 6) {
        $null = git fetch origin main
        $mergeOut = & git merge --no-edit origin/main 2>&1 | Out-String
        if ($LASTEXITCODE -ne 0) {
            $first = ($mergeOut.Trim() -split "`r?`n" | Select-Object -First 1)
            $runStats.result = 'failed'
            $runStats.skipReason = 'merge-conflict'
            Say "合并冲突，abort，放弃重推（本地提交保留）：$first"
            $null = & git merge --abort 2>&1
            break
        }
        Start-Sleep -Seconds 5
    }
}
if (-not $pushOk) {
    $runStats.result = 'failed'
    if (-not $runStats.skipReason) { $runStats.skipReason = 'push-failed' }
    Say "推送未成功：数据已安全保存在本地提交里，下次运行会自动重试。"
} else {
    $runStats.result = 'ok'
}

} finally {
    Write-RunLedger

    # ---- 8. 容量周报（每周一次，只读）----
    # 挂在本任务上：每 2 小时被调用一次，但 --weekly 让它在非周一 / 本周已跑过时
    # 立刻退出（约 0.1s、不联网、不写盘）。真正的体检只写 .local/metrics/，
    # 不改 data/、不提交，因此不影响采集结果，失败也不改变本轮的 result。
    try {
        $capScript = Join-Path $root 'scripts\capacity.mjs'
        if (Test-Path $capScript) {
            $capOut = & node $capScript --weekly 2>&1 | Out-String
            $capOut = $capOut.Trim()
            if ($capOut) {
                Say $capOut
                $capLog = Join-Path $root '.local\metrics\capacity-run.log'
                $stamp = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
                Add-Content -LiteralPath $capLog -Value "[$stamp]`n$capOut`n" -Encoding UTF8
            }
        }
    } catch {
        Say "容量周报执行失败（不影响采集）：$($_.Exception.Message)"
    }
}
