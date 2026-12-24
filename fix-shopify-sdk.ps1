param(
    [string]$AppsRoot = $PSScriptRoot,
    [string]$CommitMessage = "Security update: bump @shopify packages"
)

if (-not $AppsRoot) {
    $AppsRoot = (Get-Location).Path
}

Get-ChildItem -Path $AppsRoot -Directory | ForEach-Object {
    $appDir = $_.FullName
    $pkgPath = Join-Path $appDir "package.json"
    $gitPath = Join-Path $appDir ".git"

    if ((Test-Path $pkgPath) -and (Test-Path $gitPath)) {
        Write-Host "`n>>> 正在更新: $($_.Name)" -ForegroundColor Cyan
        Push-Location $appDir
        try {
            npm install @shopify/shopify-app-react-router@4.0.7 @shopify/shopify-api@latest
            if ($LASTEXITCODE -ne 0) {
                Write-Warning "[$($_.Name)] npm install 失败，跳过提交与推送"
                return
            }

            git add package.json package-lock.json 2>$null
            $changes = git status --porcelain
            if ($changes) {
                git commit -m $CommitMessage
                if ($LASTEXITCODE -ne 0) {
                    Write-Warning "[$($_.Name)] git commit 失败"
                    return
                }

                git push
                if ($LASTEXITCODE -ne 0) {
                    Write-Warning "[$($_.Name)] git push 失败，请检查该仓库远端/权限"
                    return
                }
                Write-Host "[$($_.Name)] 更新并推送完成" -ForegroundColor Green
            } else {
                Write-Host "[$($_.Name)] 依赖版本无变化，跳过提交" -ForegroundColor Yellow
            }
        }
        finally {
            Pop-Location
        }
    }
}
