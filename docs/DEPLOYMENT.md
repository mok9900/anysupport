# 소유 기기/VM 배치

## 기본: 현재 PC의 로컬 테스트

`npm ci && npm run setup` 후 `npm start`를 실행합니다. 서버 기본 주소는 `127.0.0.1:8443`이며 이 PC에서만 접근 가능합니다. setup은 서버를 백그라운드 서비스로 설치하거나 방화벽을 열지 않습니다. 자체 서명 인증서는 7일 후 만료됩니다. 갱신 시 `.certs`의 두 파일을 백업하고 새 인증서를 발급하거나 신뢰하는 인증서를 지정하세요.

## 소유한 별도 VM/기기

1. Node.js 24 이상이 있는 본인 VM에 이 저장소를 복제하고 `npm ci --omit=dev`를 실행합니다.
2. 별도 비관리자 계정으로 실행합니다. Linux 서비스 예시는 `deploy/consent-lab.service`입니다. 실제 설치 경로와 Node 실행 경로를 확인하세요.
3. `OPERATOR_SECRET`를 32바이트 이상 난수로 생성해 서비스 관리자만 읽는 환경 파일에 저장합니다. 키/개인키를 저장소에 넣지 않습니다.
4. 클라이언트에서 신뢰하는 호스트명 인증서와 일치하는 `PUBLIC_ORIGIN=https://support-test.example.com`, `TLS_CERT`, `TLS_KEY`를 설정합니다. `PUBLIC_ORIGIN`에는 끝 슬래시나 경로를 넣지 않습니다.
5. 직접 LAN 접속 시 `HOST`를 해당 사설 인터페이스 주소로 지정하고 두 테스트 기기 주소만 방화벽에서 허용합니다. 인터넷 전체에 포트를 열지 마세요. 고객 브라우저도 해당 인증서를 신뢰해야 화면 공유가 가능합니다.
6. `/health`뿐 아니라 두 기기의 코드·문구 비교·동의·공유·종료를 순서대로 확인합니다. 연결이 살아 있어도 프레임이 멈출 수 있으므로 화면 갱신 표시도 확인합니다.

## Cloudflare 확인 결과 — 2026-12-05 KST

연결된 Cloudflare 계정, 활성 도메인, 터널 목록, Access 앱 목록을 읽기 전용으로 확인했습니다. 기존 터널은 있으나 이 실험 전용 호스트/터널/Access 앱은 확인되지 않았습니다. 기존 서비스의 DNS·터널·Access 설정은 변경하지 않았습니다. 기존 리소스 이름과 계정 식별자는 공개 저장소에 기록하지 않습니다.

- [공식 Tunnel 프로토콜 문서](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/protocols/)는 HTTP/HTTPS 경로와 별도 TCP/SSH/RDP 경로를 구분합니다. 일반 TCP는 클라이언트 측 cloudflared 같은 추가 설정이 필요할 수 있습니다.
- [공식 WebSocket 문서](https://developers.cloudflare.com/network/websockets/)에 따라 이 앱의 HTTPS/WSS는 지원되는 방식입니다. WebSocket 사용 설정, Access 로그인, WAF 핸드셰이크 규칙, 호스트와 인증서를 실제 배치 대상에서 확인해야 합니다. 문서상 지원과 외부 연결 실증은 서로 다릅니다.
- 이 앱은 JPEG를 WSS로 중계하므로 별도 UDP/WebRTC/TURN을 사용하지 않습니다. Cloudflare는 AnySupport의 비공개 TCP/UDP 프로토콜을 자동으로 호환시키지 않습니다.

외부 테스트가 필요하면 사용자가 지정한 소유 VM에서 장기 실행하고, **이 앱 전용 named tunnel + 본인 테스트 계정만 허용하는 Access 정책**을 구성하세요. 서버는 계속 loopback에 바인딩할 수 있습니다. `deploy/cloudflared.example.yml`은 템플릿입니다. 실제 UUID·호스트·경로를 채우고 `caPool`로 원본 인증서를 검증해야 합니다. `noTLSVerify`를 켜지 마세요. HTTPS 공개 Origin과 `httpHostHeader`를 일치시키세요. 토큰/터널 자격증명은 보안 파일이나 서비스 환경에서만 전달합니다.

현재 외부 DNS, 새 터널, 공개 엔드포인트는 생성하지 않았으며 VM 서비스 설치도 수행하지 않았습니다. 이 로컬 실행만으로 다른 네트워크에서의 연결, 브라우저 인증서 신뢰, 사용량/비용, 계정별 실제 WebSocket 설정이 검증된 것은 아닙니다.

## CI 정책

GitHub Actions는 의존성 설치, 코드 검사, 단위/통합/브라우저 테스트만 수행합니다. 작업은 최대 10분이며 완료 즉시 테스트 서버가 종료됩니다. Quick Tunnel, SSH 접속 제공, 긴 sleep, 재실행을 통한 장기 호스팅은 없습니다.
