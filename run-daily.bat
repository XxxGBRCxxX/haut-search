@echo off
chcp 65001 >nul
REM 每日增量：只抓新出现的 URL，然后重建静态索引并同步到站点目录
REM 挂计划任务（管理员 PowerShell 一条）：
REM   schtasks /Create /TN "haut-search-daily" /SC DAILY /ST 07:30 /TR "\"D:\DeepSeek Works\tools\10-haut-search\run-daily.bat\""
setlocal
cd /d "%~dp0"
set NODE=C:\Users\xxxgb\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe

echo [1/3] 增量抓取
"%NODE%" indexer.js --incremental
if errorlevel 1 goto err

echo [2/3] 同步到个人站（index.html 与 data/hs）
"%NODE%" -e "const fs=require('fs'),p=require('path');const R='D:/DeepSeek Works';fs.mkdirSync(R+'/site/data/hs',{recursive:true});for(const f of ['docs.json','meta.json'])fs.copyFileSync(p.join(__dirname,'data',f),R+'/site/data/hs/'+f);fs.mkdirSync(R+'/site/assets',{recursive:true});fs.copyFileSync(p.join(__dirname,'lib/rank.js'),R+'/site/assets/rank.js');console.log('  copied');"
if errorlevel 1 goto err

echo [3/3] 发布（构建 + 拷进主页仓库，推送需要你手动跑 git）
call "%R%site\_gen\sync.bat" >nul 2>&1
echo   站点已重建：%R%_work\github-stage\XxxGBRCxxX.github.io
echo   推送：cd /d "D:\DeepSeek Works\_work\github-stage\XxxGBRCxxX.github.io" ^&^& git add -A ^&^& git commit -m "daily index" ^&^& git push
exit /b 0

:err
echo !!! 失败了，看上面输出
exit /b 1
