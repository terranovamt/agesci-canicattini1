const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const source = name => fs.readFileSync(path.join(__dirname, '../assets/js/', name), 'utf8');

test('NAS authentication uses the server cookie, never persists passwords or a shared key', async () => {
  const requests = [], removed = [];
  const c = {
    window: { NAS: { user: null } },
    sessionStorage: { removeItem: k => removed.push(k), setItem() {} },
    localStorage: { removeItem: k => removed.push(k) },
    fetch: async (url, options) => {
      requests.push([url, options]);
      return { ok: true, json: async () => ({ user: { admin: true, code: '23816938' } }) };
    }
  };
  vm.runInNewContext(source('shared/accesso.js'), c);
  assert.equal(c.window.ACCESSO.verificata(), false);
  await c.window.ACCESSO.entra('A-long-password1!', '23816938', 'A-long-password1!');
  assert.equal(c.window.ACCESSO.verificata(), true);
  assert.equal(requests[0][0], '/api/auth/login');
  assert.equal(requests[0][1].credentials, 'same-origin');
  assert.deepEqual(JSON.parse(requests[0][1].body), {
    password: 'A-long-password1!', code: '23816938', confirmation: 'A-long-password1!'
  });
  await c.window.ACCESSO.esci();
  assert.equal(c.window.ACCESSO.verificata(), false);
  assert.equal(requests[1][0], '/api/logout');
  assert.ok(removed.includes('assemblea-gh-token'));
});

test('NAS expired sessions and failed requests are explicit errors', async () => {
  const c = {
    window: { NAS: { user: { admin: false } } },
    sessionStorage: { removeItem() {} },
    localStorage: { removeItem() {} },
    fetch: async () => ({ ok: false, status: 401, text: async () => 'Accedi di nuovo.' })
  };
  vm.runInNewContext(source('shared/accesso.js'), c);
  await assert.rejects(c.window.ACCESSO.request('people'), /Accedi di nuovo/);
  assert.equal(c.window.ACCESSO.verificata(), false);
});

function loginPage(mustChange) {
  const elements = new Map(), calls = [];
  const get = id => {
    if (!elements.has(id)) elements.set(id, {
      value: '', type: 'password', hidden: true, disabled: true, required: false, attributes: {},
      focus() {}, setAttribute(name, value) { this.attributes[name] = value },
      removeAttribute(name) { delete this.attributes[name]; if (name === 'pattern') this.pattern = undefined },
      querySelector(selector) { return get(id + (selector === 'button[type="submit"]' ? '-submit' : '-button')) },
      querySelectorAll() { return [...elements.values()].filter(input => input.attributes['aria-invalid']); }
    });
    return elements.get(id);
  };
  get('nas-login-form-submit').disabled = false;
  const c = {
    document: { getElementById: get },
    location: { replace() {} },
    window: {
      NAS: { user: null },
      AREA_DASHBOARD: { load() { calls.push(['dashboard']) } },
      ACCESSO: {
        verificata: () => false,
        entra: async (...args) => {
          calls.push(['login', ...args]);
          if (mustChange && args[2] === undefined) return { mustChange: true };
          c.window.NAS.user = { admin: false };
        },
        esci: async () => {}
      }
    }
  };
  vm.runInNewContext(source('area-riservata.js'), c);
  return { get, calls };
}

test('NAS first access requires a verified temporary password before choosing a personal one', async () => {
  const t = loginPage(true);
  assert.equal(t.get('nas-login-form').hidden, false);
  assert.equal(t.get('login-form').hidden, true);
  assert.equal(t.get('password-fields').hidden, false);
  t.get('census-code').value = '7654321';
  t.get('nas-password').value = 'Canicattini1';
  await t.get('nas-login-form').onsubmit({ preventDefault() {} });
  assert.deepEqual(t.calls, [['login', 'Canicattini1', '7654321', undefined, undefined]]);
  assert.equal(t.get('riservata').hidden, true);
  assert.equal(t.get('password-fields').hidden, false);
  assert.equal(t.get('confirmation-field').hidden, false);
  assert.equal(t.get('nas-confirmation').required, true);
  assert.equal(t.get('toggle-nas-password').disabled, false);
  assert.equal(t.get('toggle-nas-confirmation').disabled, false);
  t.get('toggle-nas-password').onclick();
  assert.equal(t.get('nas-password').type, 'text');
  assert.equal(t.get('toggle-nas-password').attributes['aria-label'], 'Nascondi password');
  assert.equal(t.get('toggle-nas-password').attributes['aria-pressed'], 'true');
  t.get('toggle-nas-confirmation').onclick();
  assert.equal(t.get('nas-confirmation').type, 'text');
  assert.equal(t.get('toggle-nas-confirmation').attributes['aria-label'], 'Nascondi conferma password');
  t.get('toggle-nas-password').onclick();
  t.get('toggle-nas-confirmation').onclick();
  assert.equal(t.get('nas-password').type, 'password');
  assert.equal(t.get('nas-confirmation').type, 'password');
  assert.equal(t.get('toggle-nas-password').attributes['aria-label'], 'Mostra password');
  assert.equal(t.get('toggle-nas-confirmation').attributes['aria-label'], 'Mostra conferma password');
  assert.equal(t.get('nas-password').minLength, 8);
  const policy = new RegExp('^(?:' + t.get('nas-password').pattern + ')$', 'v');
  assert.equal(policy.test('Abcdef1@'), true);
  assert.equal(policy.test('Canic@ttini1'), true);
  for (const invalid of ['Abcde1@', 'abcdef1@', 'ABCDEF1@', 'Abcdefg@', 'Abcdefg1', 'Abcdef1 '])
    assert.equal(policy.test(invalid), false, invalid);
  assert.equal(t.get('nas-password').autocomplete, 'new-password');
  t.get('nas-password').value = t.get('nas-confirmation').value = 'A-long-password!';
  await t.get('nas-login-form').onsubmit({ preventDefault() {} });
  assert.deepEqual(t.calls[1], ['login', 'A-long-password!', '7654321', 'A-long-password!', 'Canicattini1']);
  assert.equal(t.get('riservata').hidden, false);
  assert.equal(t.get('nas-password').value, '');
  assert.equal(t.get('nas-password').type, 'password');
});

test('NAS returning access submits the current code without requiring input events', async () => {
  const t = loginPage(false);
  assert.equal(t.get('confirmation-field').hidden, true);
  assert.equal(t.get('nas-confirmation').disabled, true);
  assert.equal(t.get('toggle-nas-confirmation').disabled, true);
  assert.equal(t.get('nas-password').autocomplete, 'current-password');
  assert.equal(t.get('nas-password').pattern, undefined);
  t.get('nas-password').value = 'A-long-password!';
  t.get('census-code').value = '7654321';
  t.get('census-code').value = '7654322';
  await t.get('nas-login-form').onsubmit({ preventDefault() {} });
  assert.deepEqual(t.calls[0], ['login', 'A-long-password!', '7654322', undefined, undefined]);
});

for (const firstAccess of [false, true]) {
  test(`NAS autofill of the same username preserves the password step (first access: ${firstAccess})`, async () => {
    const t = loginPage(firstAccess);
    t.get('nas-login-form-submit').disabled = false;
    t.get('census-code').value = '7654321';
    if (firstAccess) {
      t.get('nas-password').value = 'Canicattini1';
      await t.get('nas-login-form').onsubmit({ preventDefault() {} });
    }
    t.get('nas-password').value = 'Autofill-password1!';
    if (firstAccess) t.get('nas-confirmation').value = 'Autofill-password1!';
    t.get('census-code').oninput();
    assert.equal(t.get('password-fields').hidden, false);
    assert.equal(t.get('nas-password').value, 'Autofill-password1!');
    await t.get('nas-login-form').onsubmit({ preventDefault() {} });
    assert.deepEqual(t.calls[firstAccess ? 1 : 0], ['login', 'Autofill-password1!', '7654321',
      firstAccess ? 'Autofill-password1!' : undefined, firstAccess ? 'Canicattini1' : undefined]);
    assert.equal(t.get('riservata').hidden, false);
  });
}

for (const order of ['username-first', 'password-first', 'without-events']) {
  test(`NAS keeps initial combined autofill until login (${order})`, async () => {
    const t = loginPage(false);
    const code = t.get('census-code'), password = t.get('nas-password');
    if (order === 'password-first') password.value = 'Autofill-password1!';
    code.value = '7654321';
    if (order !== 'without-events') code.oninput();
    if (order !== 'password-first') password.value = 'Autofill-password1!';
    if (order !== 'without-events') code.oninput();
    assert.equal(t.get('password-fields').hidden, false);
    assert.equal(password.value, 'Autofill-password1!');
    await t.get('nas-login-form').onsubmit({ preventDefault() {} });
    assert.equal(t.calls.length, 2, 'one submit logs in and loads the dashboard');
    assert.equal(password.required, true);
    assert.deepEqual(t.calls[0], ['login', 'Autofill-password1!', '7654321', undefined, undefined]);
    assert.equal(password.value, '', 'the password is cleared after login');
  });
}

for (const withEvent of [true, false]) {
  test(`NAS changing the code during password setup clears credentials (input event: ${withEvent})`, async () => {
    const t = loginPage(true);
    t.get('census-code').value = '7654321';
    t.get('nas-password').value = 'Canicattini1';
    await t.get('nas-login-form').onsubmit({ preventDefault() {} });
    assert.equal(t.get('nas-password').value, '');
    assert.equal(t.get('nas-password').autocomplete, 'new-password');
    assert.equal(t.get('nas-password').required, true);
    assert.equal(t.get('nas-confirmation').required, true);
    t.get('nas-password').value = t.get('nas-confirmation').value = 'New-password1!';
    t.get('census-code').value = '7654322';
    if (withEvent) t.get('census-code').oninput();
    else await t.get('nas-login-form').onsubmit({ preventDefault() {} });
    assert.equal(t.calls.length, 1, 'never use a verified temporary password with another account');
    assert.equal(t.get('nas-password').value, '');
    assert.equal(t.get('nas-password').disabled, false);
    assert.equal(t.get('nas-password').required, true);
    assert.equal(t.get('nas-password').autocomplete, 'current-password');
    assert.equal(t.get('nas-confirmation').required, false);
    assert.equal(t.get('nas-confirmation').disabled, true);
  });
}

test('NAS login validates census codes and access management exposes no account-creation form', () => {
  const login = fs.readFileSync(path.join(__dirname, '../area-riservata/index.html'), 'utf8');
  const input = login.match(/<input[^>]+id="census-code"[^>]*>/)[0];
  assert.match(input, /minlength="5"/);
  assert.match(input, /maxlength="9"/);
  assert.match(input, /pattern="\[0-9\]\{5,9\}"/);
  assert.match(input, /placeholder="7654321"/);
  assert.doesNotMatch(input, /23816938/);
  const access = fs.readFileSync(path.join(__dirname, '../area-riservata/persone.html'), 'utf8');
  assert.match(access, /NAS_CAPO_CODES/);
  assert.doesNotMatch(access, /name="code"|name="kind"|Aggiungi capo/);
});
