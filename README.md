# NEON NIGHT FIGHT

온라인 매칭, 랭킹, 저장을 지원하는 게임 서버예요. 외부 라이브러리가 없어서 Node.js 16 이상만 있으면 돼요.

- 실행: `node server.js` 후 http://localhost:3000 접속
- 배포: Render에서 이 저장소를 Web Service로 연결 (Start Command: `node server.js`)
- 실시간 공지, 할인율, 트로피 배율은 `cfg.json`을 수정하면 바뀌어요
- 랭킹과 저장 데이터는 `data.json`에 저장돼요. 무료 호스팅에서는 재배포나 재시작 때 지워질 수 있어요
