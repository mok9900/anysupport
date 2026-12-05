import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
const secret = readFileSync('.env', 'utf8').match(/^OPERATOR_SECRET=(.+)$/m)[1].trim();

async function pair(browser) {
  const a = await browser.newContext({ ignoreHTTPSErrors: true });
  const b = await browser.newContext({ ignoreHTTPSErrors: true });
  const operator = await a.newPage(), customer = await b.newPage();
  await Promise.all([operator.goto('https://localhost:8443'), customer.goto('https://localhost:8443')]);
  await operator.getByLabel('상담원 접속 키', { exact: true }).fill(secret);
  await operator.locator('#operatorOwned').check(); await operator.getByRole('button', { name: '인증 코드 만들기' }).click();
  await expect(operator.locator('#issuedCode')).toHaveText(/^\d{6}$/); const code = await operator.locator('#issuedCode').innerText();
  await customer.getByLabel('6자리 인증 코드').fill(code); await customer.locator('#customerOwned').check();
  await customer.getByRole('button', { name: '연결 요청', exact: true }).click();
  await expect(customer.locator('#pairing')).toHaveText(/^[A-F0-9]{6}$/);
  await expect(customer.locator('#pairing')).toHaveText(await operator.locator('#pairing').innerText());
  await expect(customer.locator('#activePanel')).toBeHidden();
  await operator.getByRole('button', { name: '상대방 확인 · 연결 허용' }).click();
  await expect(customer.getByRole('button', { name: '테스트 보드 공유', exact: true })).toBeDisabled();
  return { a, b, operator, customer };
}
test('separate browsers: consent, JPEG relay, board control/revocation, chat escaping, termination', async ({ browser }) => {
  const { a, b, operator, customer } = await pair(browser);
  try {
    await customer.locator('#shareConsent').check(); await customer.getByRole('button', { name: '테스트 보드 공유', exact: true }).click();
    await expect(operator.locator('#remoteImage')).toHaveJSProperty('naturalWidth', 960);
    await expect(operator.locator('#controlButtons')).toBeHidden();
    await operator.getByRole('button', { name: '테스트 보드 제어 요청' }).click();
    await expect(customer.locator('#controlConsent')).toBeVisible(); await expect(operator.locator('#controlButtons')).toBeHidden();
    await customer.getByRole('button', { name: '테스트 보드 제어에 동의' }).click();
    await operator.getByRole('button', { name: '카운터 +1' }).click(); await expect(customer.locator('#counter')).toHaveText('1');
    await customer.getByRole('button', { name: '보드 제어 동의 철회', exact: true }).click();
    await expect(operator.locator('#controlButtons')).toBeHidden();
    const text = '<img src=x onerror=alert(1)> test'; await customer.locator('#chatInput').fill(text);
    await customer.getByRole('button', { name: '보내기' }).click(); await expect(operator.locator('#messages')).toContainText(text);
    await expect(operator.locator('#messages img')).toHaveCount(0);
    await customer.getByRole('button', { name: '즉시 종료 · 동의 철회' }).click();
    await expect(operator.locator('#session')).toBeHidden(); await expect(customer.locator('#session')).toBeHidden();
    await expect(operator.locator('#messages li')).toHaveCount(0); await expect(operator.locator('#remoteImage')).not.toHaveAttribute('src');
  } finally { await a.close(); await b.close(); }
});
test('screen capture cancellation never activates a session', async ({ browser }) => {
  const { a, b, operator, customer } = await pair(browser);
  try {
    await customer.evaluate(() => { navigator.mediaDevices.getDisplayMedia = async () => { throw new DOMException('cancel', 'NotAllowedError'); }; });
    await customer.locator('#shareConsent').check(); await customer.getByRole('button', { name: '화면 선택 후 공유' }).click();
    await expect(customer.locator('#error')).toContainText('취소'); await expect(operator.locator('#activePanel')).toBeHidden();
  } finally { await a.close(); await b.close(); }
});
test('screen-sharing pipeline uses a synthetic media stream; stopping its track ends both sides', async ({ browser }) => {
  const { a, b, operator, customer } = await pair(browser);
  try {
    // Explicitly synthetic: this does not capture the real desktop or bypass a person's prompt.
    await customer.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = '#1155aa'; ctx.fillRect(0, 0, 640, 360);
      const stream = canvas.captureStream(5); window.syntheticStream = stream;
      navigator.mediaDevices.getDisplayMedia = async () => stream;
    });
    await customer.locator('#shareConsent').check(); await customer.getByRole('button', { name: '화면 선택 후 공유' }).click();
    await expect(operator.locator('#remoteImage')).toHaveJSProperty('naturalWidth', 640);
    await expect(operator.locator('#operatorControls')).toBeHidden();
    await customer.evaluate(() => { const track = window.syntheticStream.getVideoTracks()[0]; track.stop(); track.dispatchEvent(new Event('ended')); });
    await expect(operator.locator('#session')).toBeHidden();
  } finally { await a.close(); await b.close(); }
});
test('closing customer browser immediately stops the operator session', async ({ browser }) => {
  const { a, b, operator, customer } = await pair(browser);
  try {
    await customer.locator('#shareConsent').check(); await customer.getByRole('button', { name: '테스트 보드 공유', exact: true }).click();
    await expect(operator.locator('#activePanel')).toBeVisible(); await b.close();
    await expect(operator.locator('#session')).toBeHidden();
  } finally { await a.close(); await b.close(); }
});
