import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import express from 'express';
import { createAuthRouter } from '../src/routes/auth.js';
import { verifySecret } from '../src/utils/crypto.js';

const profiles = [];
const resetCodes = [];
let lastResetCode = null;
let sentEmailCount = 0;
let server;

function rowCount(rows) {
  return { rows, rowCount: rows.length };
}

async function fakeQuery(statement, values = []) {
  const sql = statement.replace(/\s+/g, ' ').trim().toLowerCase();

  if (sql.startsWith('begin') || sql.startsWith('commit') || sql.startsWith('rollback')) {
    return rowCount([]);
  }

  if (sql.startsWith('select id, email, username from public.profiles')) {
    const [email, username] = values;
    const existing = profiles.find(
      (profile) =>
        profile.email.toLowerCase() === email ||
        profile.username.toLowerCase() === username
    );
    return rowCount(existing ? [existing] : []);
  }

  if (sql.startsWith('select id, password_hash from public.profiles')) {
    const profile = profiles.find(
      (item) => item.email.toLowerCase() === values[0]
    );
    return rowCount(
      profile
        ? [{ id: profile.id, password_hash: profile.password_hash }]
        : []
    );
  }

  if (sql.startsWith('select id, username, email, password_hash, pin_hash, role')) {
    const profile = profiles.find(
      (item) => item.email.toLowerCase() === values[0]
    );
    return rowCount(profile ? [profile] : []);
  }

  if (sql.startsWith('select id, username, email, pin_hash, role')) {
    const profile = profiles.find(
      (item) =>
        item.email.toLowerCase() === values[0] ||
        item.username.toLowerCase() === values[0]
    );
    return rowCount(profile ? [profile] : []);
  }

  if (sql.startsWith('select id, email from public.profiles')) {
    const profile = profiles.find(
      (item) => item.email.toLowerCase() === values[0]
    );
    return rowCount(profile ? [{ id: profile.id, email: profile.email }] : []);
  }

  if (sql.startsWith('select count(*)::int as count')) {
    const [profileId] = values;
    const cutoff = Date.now() - 15 * 60 * 1000;
    const count = resetCodes.filter(
      (code) => code.profile_id === profileId && code.created_at > cutoff
    ).length;
    return rowCount([{ count }]);
  }

  if (sql.startsWith('insert into public.profiles')) {
    const [username, email, passwordHash, pinHash] = values;
    const profile = {
      id: randomUUID(),
      username,
      email,
      password_hash: passwordHash,
      pin_hash: pinHash,
      role: 'loan_officer',
      created_at: new Date().toISOString(),
    };
    profiles.push(profile);
    return rowCount([profile]);
  }

  if (sql.startsWith('insert into public.password_reset_codes')) {
    const [profileId, codeHash, lifetimeMinutes] = values;
    const code = {
      id: randomUUID(),
      profile_id: profileId,
      code_hash: codeHash,
      expires_at: Date.now() + lifetimeMinutes * 60 * 1000,
      attempt_count: 0,
      used_at: null,
      created_at: Date.now(),
    };
    resetCodes.push(code);
    return rowCount([{ id: code.id }]);
  }

  if (sql.startsWith('update public.password_reset_codes prc set attempt_count')) {
    const [email] = values;
    const profile = profiles.find((item) => item.email.toLowerCase() === email);
    for (const code of resetCodes) {
      if (
        code.profile_id === profile?.id &&
        !code.used_at &&
        code.expires_at > Date.now() &&
        code.attempt_count < 5
      ) {
        code.attempt_count += 1;
      }
    }
    return rowCount([]);
  }

  if (sql.startsWith('update public.password_reset_codes set used_at = now() where profile_id = $1 and id <> $2')) {
    const [profileId, currentId] = values;
    for (const code of resetCodes) {
      if (code.profile_id === profileId && code.id !== currentId && !code.used_at) {
        code.used_at = Date.now();
      }
    }
    return rowCount([]);
  }

  if (sql.startsWith('update public.password_reset_codes set used_at = now() where id = $1')) {
    const [id] = values;
    const code = resetCodes.find(
      (item) =>
        item.id === id &&
        !item.used_at &&
        item.expires_at > Date.now()
    );
    if (!code) return rowCount([]);
    code.used_at = Date.now();
    return rowCount([{ profile_id: code.profile_id }]);
  }

  if (sql.startsWith('update public.password_reset_codes set used_at = now() where profile_id = $1')) {
    const [profileId] = values;
    for (const code of resetCodes) {
      if (code.profile_id === profileId && !code.used_at) {
        code.used_at = Date.now();
      }
    }
    return rowCount([]);
  }

  if (sql.startsWith('select prc.id, prc.profile_id, prc.code_hash')) {
    const [email] = values;
    const profile = profiles.find((item) => item.email.toLowerCase() === email);
    const activeCodes = resetCodes
      .filter(
        (code) =>
          code.profile_id === profile?.id &&
          !code.used_at &&
          code.expires_at > Date.now() &&
          code.attempt_count < 5
      )
      .sort((left, right) => right.created_at - left.created_at)
      .slice(0, 5)
      .map(({ id, profile_id, code_hash }) => ({ id, profile_id, code_hash }));
    return rowCount(activeCodes);
  }

  if (sql.startsWith('update public.profiles set pin_hash')) {
    const [pinHash, profileId] = values;
    const profile = profiles.find((item) => item.id === profileId);
    if (!profile) return rowCount([]);
    profile.pin_hash = pinHash;
    return rowCount([profile]);
  }

  if (sql.startsWith('update public.profiles set password_hash')) {
    const [passwordHash, profileId] = values;
    const profile = profiles.find((item) => item.id === profileId);
    if (!profile) return rowCount([]);
    profile.password_hash = passwordHash;
    return rowCount([profile]);
  }

  if (sql.startsWith('delete from public.password_reset_codes')) {
    const [id] = values;
    const index = resetCodes.findIndex((code) => code.id === id);
    if (index >= 0) resetCodes.splice(index, 1);
    return rowCount([]);
  }

  throw new Error(`Unexpected SQL in auth test: ${sql}`);
}

test('auth API registration, sign-in, PIN, and password recovery', async (t) => {
  const previousResendKey = process.env.RESEND_API_KEY;
  const previousFromAddress = process.env.AUTH_FROM_EMAIL;
  process.env.RESEND_API_KEY = 'auth-test-key';
  process.env.AUTH_FROM_EMAIL = 'Pelot Test <test@example.test>';

  const database = {
    query: fakeQuery,
    connect: async () => ({
      query: fakeQuery,
      release() {},
    }),
  };
  const authRouter = createAuthRouter(database, async (email, code) => {
    assert.equal(email, 'auth-test@example.test');
    lastResetCode = code;
    sentEmailCount += 1;
  });

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}/api/auth`;

  const request = async (path, body) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };

  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    if (previousResendKey === undefined) {
      delete process.env.RESEND_API_KEY;
    } else {
      process.env.RESEND_API_KEY = previousResendKey;
    }
    if (previousFromAddress === undefined) {
      delete process.env.AUTH_FROM_EMAIL;
    } else {
      process.env.AUTH_FROM_EMAIL = previousFromAddress;
    }
  });

  await t.test('registers accounts with hashed credentials and rejects duplicates', async () => {
    const registration = await request('/register', {
      username: 'Test Officer',
      email: 'auth-test@example.test',
      password: 'TestPassword#123',
      pin: '4826',
    });

    assert.equal(registration.status, 201);
    assert.equal(registration.body.user.email, 'auth-test@example.test');
    assert.equal(registration.body.user.hasPin, true);

    const profile = profiles[0];
    assert.notEqual(profile.password_hash, 'TestPassword#123');
    assert.notEqual(profile.pin_hash, '4826');
    assert.equal(verifySecret('TestPassword#123', profile.password_hash), true);
    assert.equal(verifySecret('4826', profile.pin_hash), true);

    const duplicate = await request('/register', {
      username: 'Different Officer',
      email: 'AUTH-TEST@example.test',
      password: 'OtherPassword#123',
      pin: '1937',
    });
    assert.equal(duplicate.status, 409);

    const invalid = await request('/register', {
      username: 'Short',
      email: 'invalid@example.test',
      password: 'short',
      pin: '123',
    });
    assert.equal(invalid.status, 400);
  });

  await t.test('accepts valid credentials and rejects invalid password and PIN', async () => {
    const validLogin = await request('/login', {
      email: 'AUTH-TEST@example.test',
      password: 'TestPassword#123',
    });
    assert.equal(validLogin.status, 200);
    assert.equal(validLogin.body.user.hasPin, true);
    assert.ok(validLogin.body.token);

    const invalidLogin = await request('/login', {
      email: 'auth-test@example.test',
      password: 'wrong-password',
    });
    assert.equal(invalidLogin.status, 401);

    const validPin = await request('/pin-login', {
      email_or_username: 'Test Officer',
      pin: '4826',
    });
    assert.equal(validPin.status, 200);

    const invalidPin = await request('/pin-login', {
      email_or_username: 'auth-test@example.test',
      pin: '0000',
    });
    assert.equal(invalidPin.status, 401);
  });

  await t.test('requires the current password to change an account PIN', async () => {
    const denied = await request('/set-pin', {
      email: 'auth-test@example.test',
      password: 'wrong-password',
      pin: '2648',
    });
    assert.equal(denied.status, 401);

    const updated = await request('/set-pin', {
      email: 'auth-test@example.test',
      password: 'TestPassword#123',
      pin: '2648',
    });
    assert.equal(updated.status, 200);
    assert.equal(verifySecret('2648', profiles[0].pin_hash), true);
  });

  await t.test('sends expiring reset codes, consumes once, and rate-limits sends', async () => {
    const unknownEmail = await request('/forgot-password', {
      email: 'missing@example.test',
    });
    assert.equal(unknownEmail.status, 202);
    assert.equal(sentEmailCount, 0);

    const firstRequest = await request('/forgot-password', {
      email: 'AUTH-TEST@example.test',
    });
    assert.equal(firstRequest.status, 202);
    assert.ok(lastResetCode);
    assert.notEqual(resetCodes[0].code_hash, lastResetCode);
    resetCodes[0].expires_at = Date.now() - 1;

    const expired = await request('/reset-password', {
      email: 'auth-test@example.test',
      code: lastResetCode,
      password: 'ChangedPassword#456',
    });
    assert.equal(expired.status, 400);

    const secondRequest = await request('/forgot-password', {
      email: 'auth-test@example.test',
    });
    assert.equal(secondRequest.status, 202);
    const validCode = lastResetCode;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrongCode = await request('/reset-password', {
        email: 'auth-test@example.test',
        code: '000000',
        password: 'ChangedPassword#456',
      });
      assert.equal(wrongCode.status, 400);
    }

    const lockedCode = await request('/reset-password', {
      email: 'auth-test@example.test',
      code: validCode,
      password: 'ChangedPassword#456',
    });
    assert.equal(lockedCode.status, 400);

    await request('/forgot-password', { email: 'auth-test@example.test' });
    const usableCode = lastResetCode;

    const reset = await request('/reset-password', {
      email: 'auth-test@example.test',
      code: usableCode,
      password: 'ChangedPassword#456',
    });
    assert.equal(reset.status, 200);

    const reusedCode = await request('/reset-password', {
      email: 'auth-test@example.test',
      code: usableCode,
      password: 'AnotherPassword#789',
    });
    assert.equal(reusedCode.status, 400);

    const oldPassword = await request('/login', {
      email: 'auth-test@example.test',
      password: 'TestPassword#123',
    });
    assert.equal(oldPassword.status, 401);

    const newPassword = await request('/login', {
      email: 'auth-test@example.test',
      password: 'ChangedPassword#456',
    });
    assert.equal(newPassword.status, 200);

    await request('/forgot-password', { email: 'auth-test@example.test' });
    await request('/forgot-password', { email: 'auth-test@example.test' });
    await request('/forgot-password', { email: 'auth-test@example.test' });
    assert.equal(sentEmailCount, 3);
  });
});
