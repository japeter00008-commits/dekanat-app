// Takliflar va shikoyatlar moduli testlari
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { pool, createApp, resetDb, login } = require('./helpers');

let app;
before(async () => { await resetDb(); app = createApp(); });
after(() => pool.end());

test('talaba: taklif va anonim shikoyat yuborishi, boshqa talaba ko\'ra olmasligi', async () => {
  const talaba1 = await login(app, 'talaba1');
  const talaba2 = await login(app, 'talaba2');

  let r = await talaba1.get('/takliflar');
  assert.equal(r.status, 200);
  r = await talaba1.get('/takliflar/yangi');
  assert.equal(r.status, 200);

  // Oddiy taklif yaratish
  r = await talaba1.form('/takliflar', {
    turi: 'taklif',
    bolim_id: '',
    mavzu: 'Kutubxona vaqtini uzaytirish',
    matn: 'Kechki soat 20:00 gacha ishlasa yaxshi bo\'lardi.',
  });
  assert.equal(r.status, 302);
  const id1 = Number(r.headers.location.split('/').pop());

  // Talaba1 o'z taklifini ko'radi
  r = await talaba1.get(`/takliflar/${id1}`);
  assert.equal(r.status, 200);
  assert.match(r.text, /Kutubxona vaqtini uzaytirish/);

  // Talaba2 ko'ra olmaydi (403)
  r = await talaba2.get(`/takliflar/${id1}`);
  assert.equal(r.status, 403);

  // Anonim shikoyat yaratish
  r = await talaba1.form('/takliflar', {
    turi: 'shikoyat',
    bolim_id: '',
    mavzu: 'Auditoriya sovuq',
    matn: '302-xona isitish tizimi ishlamayapti.',
    anonim: '1',
  });
  assert.equal(r.status, 302);
  const id2 = Number(r.headers.location.split('/').pop());

  // Admin anonim muallif ismini ko'rmaydi va javob bera oladi
  const admin = await login(app, 'admin', 'admin12345');
  r = await admin.get(`/takliflar/${id2}`);
  assert.equal(r.status, 200);
  assert.match(r.text, /Anonim foydalanuvchi/);
  assert.match(r.text, /Auditoriya sovuq/);

  // Talaba javob bera olmaydi (403)
  r = await talaba1.form(`/takliflar/${id2}/javob`, { status: 'hal_qilindi', javob: 'Test' });
  assert.equal(r.status, 403);

  // Admin javob beradi
  r = await admin.form(`/takliflar/${id2}/javob`, {
    status: 'hal_qilindi',
    javob: 'Isitish tizimi ta\'mirlandi.',
  });
  assert.equal(r.status, 302);

  r = await talaba1.get(`/takliflar/${id2}`);
  assert.equal(r.status, 200);
  assert.match(r.text, /Hal qilindi/);
  assert.match(r.text, /Isitish tizimi ta'mirlandi/);

  // Hal qilingan murojaatni talaba o'chira olmaydi, yangisini esa o'chira oladi
  r = await talaba1.form(`/takliflar/${id2}/delete`);
  assert.equal(r.status, 403);

  r = await talaba1.form(`/takliflar/${id1}/delete`);
  assert.equal(r.status, 302);
});
