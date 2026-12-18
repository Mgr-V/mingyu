/** The login page must work before the application bundle and its assets are accessible. */
export function familyLoginPage(nonce: string): string {
  const safeNonce = /^[A-Za-z0-9+/_-]+={0,2}$/.test(nonce) ? nonce : '';
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
  <meta name="theme-color" content="#f6f3ec">
  <meta name="robots" content="noindex, nofollow">
  <title>家庭登录 · 命语</title>
  <style nonce="${safeNonce}">
    * { box-sizing: border-box }
    body {
      margin: 0; min-height: 100vh; min-height: 100dvh; display: flex;
      padding: max(20px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right))
               max(20px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
      color: #292524; font: 16px/1.6 system-ui, "PingFang SC", "Microsoft YaHei", sans-serif;
      background: radial-gradient(ellipse at 50% 12%, #fffcf4, transparent 70%), #f1ede4;
    }
    main {
      width: min(100%, 25rem); margin: auto; padding: 0 clamp(20px, 7vw, 40px) 28px;
      background: #fffdf8; border: 1px solid #ded8ca; border-radius: 18px;
      box-shadow: 0 18px 60px #47300e0e, 0 3px 9px #47300e06;
    }
    .mountains { display: block; width: 100%; height: 96px; margin-top: 16px }
    h1 {
      display: flex; align-items: center; justify-content: center; gap: 12px; margin: 4px 0 28px;
      font: 600 2rem/1.35 "Songti SC", "Noto Serif CJK SC", SimSun, serif; letter-spacing: .15em;
    }
    h1 span {
      color: #a33323; border: 1px solid; border-radius: 4px; padding: 3px 2px;
      writing-mode: vertical-rl; font-size: .75rem; line-height: 1; letter-spacing: .1em;
    }
    label { font-size: .94rem; font-weight: 600 }
    .field {
      margin-top: 8px; display: flex; align-items: center; background: white;
      border: 1px solid #a69e90; border-radius: 10px;
    }
    .field:focus-within { border-color: #a33323; box-shadow: 0 0 0 3px #a333231c }
    button, input { font: inherit; color: inherit; background: transparent; border: 0; border-radius: 9px }
    input { padding: 12px 0 12px 14px; width: 100%; min-width: 0; outline: 0 }
    button { cursor: pointer; min-height: 48px }
    button:focus-visible { outline: 2px solid #292524; outline-offset: 2px }
    #toggle { color: #923326; flex: none; font-size: .9rem; padding: 0 14px }
    #submit { width: 100%; background: #a33323; color: white; font-weight: 600; letter-spacing: .15em }
    #submit:hover { background: #86281c }
    #submit:disabled { cursor: wait; background: #795349 }
    #message { min-height: 1.6em; margin: 5px 0 9px; color: #ab271e; font-size: .9rem }
    #hint { text-align: center; margin: 14px 0 0; color: #686155; font-size: .875rem }
    @media (max-height: 490px) {
      .mountains { display: none }
      h1 { margin: 16px 0 }
    }
  </style>
</head>
<body>
  <main>
    <svg class="mountains" viewBox="0 0 320 96" aria-hidden="true">
      <circle cx="184" cy="36" r="20" fill="#bc4632"/>
      <path fill="#e6e4da" d="M10 74 58 56 83 61 118 44 133 50 155 38 187 52 226 33 257 50 296 64 260 75Z"/>
      <path fill="#c9cec3" d="M17 76 59 64 87 42 99 46 110 38 161 64 191 55 203 58 230 47 273 67 306 76Z"/>
      <path fill="#819087" d="M7 76 49 65 65 68 94 57 131 67 155 77ZM159 77 206 66 218 67 249 58 284 71 315 76Z"/>
      <path stroke="#bbb6a5" d="M69 82h87m12 0h56m-100 5h66"/>
      <path fill="none" stroke="#575c54" stroke-linecap="round" d="M123 24q5-1 8 3 3-6 9-6m-30 10q4-1 6 2 2-4 6-4"/>
    </svg>
    <h1>命语<span>家庭</span></h1>
    <form method="post" action="/_family/login" autocomplete="off">
      <label for="password">家庭密码</label>
      <div class="field">
        <input id="password" type="password" required autocomplete="off" autocapitalize="none"
               spellcheck="false" enterkeyhint="go" aria-describedby="message hint">
        <button type="button" id="toggle" aria-controls="password" aria-label="显示密码">显示</button>
      </div>
      <p id="message" role="alert"></p>
      <button id="submit" type="submit" disabled>进入命语</button>
      <p id="hint">登录后，此设备 30 天内免输密码。</p>
      <noscript>请启用 JavaScript 后重新打开页面。</noscript>
    </form>
  </main>
  <script nonce="${safeNonce}">
    // Retire the previous public shell or the signed-out family's offline
    // package. Keep local profiles, history and settings intact.
    const cleanup = (async () => {
      const registration = await navigator.serviceWorker?.getRegistration('/');
      if (registration?.active?.scriptURL === location.origin + '/sw.js') {
        await registration.unregister();
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter(k => k.startsWith('mingyu-v2-')).map(k => caches.delete(k)));
      }
    })().catch(() => {});
    const form = document.querySelector('form');
    const field = document.getElementById('password');
    const toggle = document.getElementById('toggle');
    const submitButton = document.getElementById('submit');
    const message = document.getElementById('message');
    function showPassword(visible) {
      field.type = visible ? 'text' : 'password';
      toggle.textContent = visible ? '隐藏' : '显示';
      toggle.setAttribute('aria-label', visible ? '隐藏密码' : '显示密码');
    }
    toggle.addEventListener('click', () => showPassword(field.type === 'password'));
    field.addEventListener('input', () => {
      message.textContent = '';
      field.removeAttribute('aria-invalid');
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (submitButton.disabled) return;
      showPassword(false);
      field.readOnly = toggle.disabled = submitButton.disabled = true;
      submitButton.textContent = '正在验证…';
      message.textContent = '';
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const response = await fetch('/_family/login', {
          method: 'POST', credentials: 'same-origin', redirect: 'error',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: field.value }), signal: controller.signal,
        });
        if (response.status === 200 || response.status === 204) {
          field.value = '';
          await cleanup;
          if (location.pathname === '/_family/login') location.replace('/');
          else location.reload();
          return;
        }
        if (response.status === 401) {
          field.value = '';
          field.setAttribute('aria-invalid', 'true');
          message.textContent = '家庭密码不正确，请重新输入。';
        } else if (response.status === 503) {
          message.textContent = '服务器尚未配置家庭登录，请联系管理员。';
        } else if (response.status === 429) {
          message.textContent = '尝试次数过多，请稍后再试。';
        } else {
          message.textContent = '登录暂时不可用，请稍后重试。';
        }
      } catch {
        message.textContent = '无法连接服务器，请检查网络后重试。';
      } finally {
        clearTimeout(timer);
      }
      field.readOnly = toggle.disabled = submitButton.disabled = false;
      submitButton.textContent = '进入命语';
      field.focus();
    });
    submitButton.disabled = false;
  </script>
</body>
</html>`;
}
