@echo off
chcp 65001 > nul
echo ====================================================================
echo   Firebase Hosting으로 KB국민은행 퇴직연금 ETF 웹앱을 배포합니다...
echo ====================================================================
call firebase deploy --only hosting --non-interactive
echo.
echo ====================================================================
echo   배포 완료 후 스마트폰/PC에서 아래 주소로 접속하실 수 있습니다:
echo   - KB 퇴직연금 ETF 차트: https://studio-7527545089-f307c.web.app/kb-etf.html
echo   - 1R 트레이더 메인:     https://studio-7527545089-f307c.web.app
echo ====================================================================
pause
