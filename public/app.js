const $ = id => document.getElementById(id);
let ws, role, phase, scope, control = false, stream, sending = false, ended = false;
let expiresAt = 0, lastHeartbeat = 0, lastFrame = 0, heartbeatTimer, frameTimer, imageUrl, frameVersion = 0;
let count = 0, boardColor = '#197d69';
const ctx = $('demoCanvas').getContext('2d');
const capture = document.createElement('canvas');
const captureCtx = capture.getContext('2d');
const messages = {
  invalid_code: '코드가 만료되었거나 올바르지 않습니다. 새 코드를 요청하세요.',
  unauthorized: '상담원 접속 키와 기기 소유 확인을 확인하세요.',
  rate_limited: '요청 횟수를 초과했습니다. 1분 후 다시 시도하세요.',
  capacity: '테스트 서버의 세션이 가득 찼습니다.',
  consent_required: '양쪽 확인과 공유 동의가 필요합니다.',
  control_not_allowed: '테스트 보드 제어 동의가 필요합니다.'
};
const show = (id, yes) => { $(id).hidden = !yes; };
function send(msg) { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); }
function stopCapture() {
  clearInterval(frameTimer); stream?.getTracks().forEach(track => track.stop()); stream = null;
  $('preview').srcObject = null; sending = false;
}
function finish(reason = '세션 종료') {
  if (ended) return;
  ended = true; phase = 'ended'; control = false; frameVersion++;
  stopCapture(); clearInterval(heartbeatTimer); ws?.close();
  $('secret').value = ''; $('code').value = ''; $('issuedCode').textContent = ''; $('pairing').textContent = '';
  $('messages').replaceChildren(); $('chatInput').value = ''; $('remoteImage').removeAttribute('src');
  if (imageUrl) URL.revokeObjectURL(imageUrl); imageUrl = null;
  ctx.clearRect(0, 0, 960, 540); expiresAt = 0;
  show('entry', false); show('session', false); show('restart', true);
  $('status').textContent = reason;
}
async function connect(nextRole, first) {
  if (ws && ws.readyState < WebSocket.CLOSING) return;
  role = nextRole; ended = false; phase = 'connecting'; $('error').textContent = '';
  ws = new WebSocket(`${location.origin.replace('https:', 'wss:')}/ws`);
  ws.addEventListener('open', () => {
    send(first); first = null; $('secret').value = ''; $('code').value = '';
    lastHeartbeat = performance.now();
    heartbeatTimer = setInterval(() => {
      if (performance.now() - lastHeartbeat > 12000) return finish('연결 끊김 · 공유 종료');
      send({ type: 'heartbeat' });
    }, 3000);
  });
  ws.addEventListener('message', event => {
    let msg; try { msg = JSON.parse(event.data); } catch { return finish('통신 오류 · 종료'); }
    if (msg.type === 'heartbeat') { lastHeartbeat = performance.now(); return; }
    if (msg.type === 'error') {
      $('error').textContent = messages[msg.error] || '요청을 처리할 수 없습니다.';
      if (phase === 'connecting') finish('연결 실패');
      return;
    }
    if (msg.type === 'issued') {
      expiresAt = msg.expiresAt; phase = 'waiting';
      $('issuedCode').textContent = msg.code; $('status').textContent = '상대방 연결 대기';
      show('entry', false); show('session', true); show('issued', true);
      $('roleTitle').textContent = '상담원 테스트 세션';
    }
    if (msg.type === 'pairing') {
      $('pairing').textContent = msg.pairing; $('issuedCode').textContent = '';
      show('entry', false); show('session', true); show('issued', false); show('pairingPanel', true);
    }
    if (msg.type === 'state') applyState(msg);
    if (msg.type === 'ended') finish(msg.reason === 'expired' ? '유효시간 만료 · 종료' : msg.reason === 'disconnected' ? '상대방 연결 끊김 · 종료' : '동의 철회 · 세션 종료');
    if (msg.type === 'chat') addMessage(msg.text, '상대방');
    if (msg.type === 'control' && role === 'customer' && scope === 'demo' && control && phase === 'active') {
      if (msg.action === 'increment') count++;
      if (msg.action === 'reset') { count = 0; boardColor = '#197d69'; }
      if (msg.action === 'blue') boardColor = '#265db0';
      if (msg.action === 'green') boardColor = '#197d69';
      drawBoard();
    }
    if (msg.type === 'frame' && role === 'operator' && phase === 'active') renderFrame(msg.data);
  });
  ws.addEventListener('close', () => finish('연결 종료 · 공유 중지'));
  ws.addEventListener('error', () => { $('error').textContent = 'TLS 연결을 확인하세요. 인증서를 신뢰하는 테스트 주소에서 접속해야 합니다.'; finish('서버 연결 실패'); });
}
function applyState(s) {
  phase = s.phase; scope = s.scope; control = s.control; expiresAt = s.expiresAt;
  $('roleTitle').textContent = role === 'operator' ? '상담원 테스트 세션' : '지원받는 사람의 테스트 세션';
  $('status').textContent = ({ requested: '연결 요청 · 양쪽 확인 중', awaiting_consent: '공유 동의 대기', active: '연결됨 · 동의한 범위만 공유' })[phase];
  $('instructions').textContent = phase === 'active' ? '상단 종료 버튼으로 언제든 공유를 멈출 수 있습니다.' : '확인 문구를 비교하세요. 화면 공유는 아직 시작되지 않았습니다.';
  show('pairButtons', role === 'operator' && phase === 'requested');
  show('consentPanel', role === 'customer' && phase === 'awaiting_consent');
  show('activePanel', phase === 'active');
  if (phase !== 'active') return;
  show('pairingPanel', false);
  $('scopeLabel').textContent = scope === 'demo' ? '테스트 보드 · OS 제어 없음' : '선택한 화면 · 보기 전용';
  show('remoteImage', role === 'operator');
  show('demoCanvas', role === 'customer' && scope === 'demo');
  show('preview', role === 'customer' && scope === 'screen');
  show('operatorControls', role === 'operator' && scope === 'demo');
  show('controlButtons', role === 'operator' && control);
  show('requestControl', !control && !s.controlRequested);
  show('controlConsent', role === 'customer' && s.controlRequested);
  show('revokeControl', role === 'customer' && control);
  $('controlStatus').textContent = scope === 'demo' ? control ? '테스트 보드 제어 허용됨' : s.controlRequested ? '테스트 보드 제어 동의 대기' : '테스트 보드 보기 전용' : '화면 보기 전용';
  if (role === 'customer' && !frameTimer) {
    if (scope === 'demo') drawBoard();
    frameTimer = setInterval(sendFrame, 220);
    sendFrame();
  }
}
function drawBoard() {
  ctx.fillStyle = '#102635'; ctx.fillRect(0, 0, 960, 540);
  ctx.fillStyle = '#d3f0e8'; ctx.font = '22px sans-serif'; ctx.fillText('CONSENT SUPPORT LAB / SYNTHETIC TEST BOARD', 44, 64);
  ctx.fillStyle = boardColor; ctx.fillRect(44, 100, 872, 330);
  ctx.fillStyle = 'white'; ctx.font = 'bold 100px sans-serif'; ctx.fillText(String(count), 82, 255);
  ctx.font = '26px sans-serif'; ctx.fillText('Only this board can be controlled.', 82, 333);
  ctx.font = '18px sans-serif'; ctx.fillText('No desktop, files, passwords or real device input.', 44, 492);
  $('counter').textContent = String(count);
}
function sendFrame() {
  if (sending || phase !== 'active' || ws?.readyState !== WebSocket.OPEN || ws.bufferedAmount > 256000) return;
  const source = scope === 'demo' ? $('demoCanvas') : $('preview');
  const w = scope === 'demo' ? 960 : source.videoWidth, h = scope === 'demo' ? 540 : source.videoHeight;
  if (!w || !h) return;
  const ratio = Math.min(1, 1280 / w, 720 / h); capture.width = Math.round(w * ratio); capture.height = Math.round(h * ratio);
  captureCtx.drawImage(source, 0, 0, capture.width, capture.height); sending = true;
  capture.toBlob(blob => {
    if (!blob || blob.size > 160000 || phase !== 'active') { sending = false; return; }
    const reader = new FileReader();
    reader.onload = () => { if (phase === 'active') send({ type: 'frame', data: reader.result }); sending = false; lastFrame = performance.now(); };
    reader.onerror = () => { sending = false; };
    reader.readAsDataURL(blob);
  }, 'image/jpeg', 0.55);
}
function renderFrame(data) {
  if (!data.startsWith('data:image/jpeg;base64,') || data.length > 220000) return;
  try {
    const bytes = Uint8Array.from(atob(data.slice(23)), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = url; $('remoteImage').src = url; lastFrame = performance.now(); frameVersion++;
  } catch { /* Invalid media does not become markup or a URL navigation. */ }
}
function addMessage(text, name) {
  const li = document.createElement('li'); li.textContent = `${name}: ${text}`;
  $('messages').append(li); while ($('messages').children.length > 50) $('messages').firstChild.remove();
}
$('operatorForm').onsubmit = e => { e.preventDefault(); connect('operator', { type: 'operator', secret: $('secret').value, owned: $('operatorOwned').checked }); };
$('joinForm').onsubmit = e => { e.preventDefault(); connect('customer', { type: 'join', code: $('code').value, owned: $('customerOwned').checked }); };
$('acceptPair').onclick = () => send({ type: 'pair', allow: true });
$('denyPair').onclick = () => send({ type: 'pair', allow: false });
$('shareConsent').onchange = () => { $('shareDemo').disabled = $('shareScreen').disabled = !$('shareConsent').checked; };
$('shareDemo').onclick = () => { if ($('shareConsent').checked) send({ type: 'consent', allow: true, scope: 'demo' }); };
$('shareScreen').onclick = async () => {
  if (!$('shareConsent').checked || stream || ended) return;
  $('shareScreen').disabled = $('shareDemo').disabled = true;
  try {
    const selected = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5, width: 1280 }, audio: false });
    if (ended || phase !== 'awaiting_consent') { selected.getTracks().forEach(t => t.stop()); return; }
    stream = selected;
    stream.getVideoTracks()[0].addEventListener('ended', () => { send({ type: 'end' }); finish('화면 공유 중지 · 세션 종료'); });
    $('preview').srcObject = stream; await $('preview').play();
    send({ type: 'consent', allow: true, scope: 'screen' });
  } catch {
    stopCapture(); $('error').textContent = '화면 선택이 취소되었거나 지원되지 않습니다. 화면은 공유되지 않았습니다.';
    $('shareScreen').disabled = $('shareDemo').disabled = !$('shareConsent').checked;
  }
};
$('requestControl').onclick = () => send({ type: 'control_request' });
$('allowControl').onclick = () => send({ type: 'control_decision', allow: true });
$('denyControl').onclick = () => send({ type: 'control_decision', allow: false });
$('revokeControl').onclick = () => { control = false; send({ type: 'control_decision', allow: false }); };
document.querySelectorAll('[data-action]').forEach(button => { button.onclick = () => send({ type: 'control', action: button.dataset.action }); });
$('end').onclick = () => { send({ type: 'end' }); finish('동의 철회 · 세션 종료'); };
$('restart').onclick = () => location.reload();
$('chatForm').onsubmit = e => { e.preventDefault(); const text = $('chatInput').value.trim(); if (text && phase === 'active') { send({ type: 'chat', text }); addMessage(text, '나'); $('chatInput').value = ''; } };
window.addEventListener('pagehide', () => { send({ type: 'end' }); finish(); });
setInterval(() => {
  $('timer').textContent = expiresAt ? `남은 시간 ${Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))}초` : '';
  if (expiresAt && Date.now() >= expiresAt) finish('유효시간 만료 · 종료');
  if (phase === 'active') $('frameStatus').textContent = lastFrame && performance.now() - lastFrame < 3000 ? '화면 전송 정상' : '화면 수신/전송 대기 · 연결 확인 필요';
}, 1000);
async function health() {
  try { const r = await fetch('/health', { cache: 'no-store', signal: AbortSignal.timeout(3000) }); const d = await r.json(); $('health').textContent = r.ok && d.protocol === 'consent-lab/1' ? 'TLS 서버 정상' : '서버 확인 실패'; }
  catch { $('health').textContent = '서버 연결 실패'; }
}
health(); setInterval(health, 15000);
