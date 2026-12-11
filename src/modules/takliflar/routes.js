// Takliflar va shikoyatlar moduli
const express = require('express');
const db = require('../../db/pool');
const { ah, flash, idParam, notFound, forbidden } = require('../../lib/http');
const { isAdmin, isManager } = require('../../middleware/rbac');
const { userScope } = require('../../lib/scope');
const { audit } = require('../../lib/audit');
const opts = require('../../lib/options');

const router = express.Router();

const TURLAR = ['taklif', 'shikoyat'];
const STATUSLAR = ['yangi', 'korib_chiqilmoqda', 'hal_qilindi', 'rad_etildi'];

const TURI_LABEL = {
  taklif: 'Taklif',
  shikoyat: 'Shikoyat',
};

const STATUS_LABEL = {
  yangi: 'Yangi',
  korib_chiqilmoqda: "Ko'rib chiqilmoqda",
  hal_qilindi: 'Hal qilindi',
  rad_etildi: 'Rad etildi',
};

const STATUS_BADGE = {
  yangi: 'b-tasdiqlandi',
  korib_chiqilmoqda: 'b-kutilmoqda',
  hal_qilindi: 'b-qabul_qilindi',
  rad_etildi: 'b-rad_etildi',
};

function parseCreate(body) {
  const bolimRaw = String(body.bolim_id || '').trim();
  const bolim_id = bolimRaw ? Number(bolimRaw) : null;
  const d = {
    turi: String(body.turi || '').trim(),
    bolim_id,
    mavzu: String(body.mavzu || '').trim(),
    matn: String(body.matn || '').trim(),
    anonim: body.anonim === '1',
  };
  const errors = {};
  if (!TURLAR.includes(d.turi)) errors.turi = 'Turini tanlang';
  if (bolimRaw && (!Number.isSafeInteger(bolim_id) || bolim_id <= 0)) errors.bolim_id = "Noto'g'ri bo'lim";
  if (!d.mavzu) errors.mavzu = 'Mavzuni kiriting';
  else if (d.mavzu.length > 200) errors.mavzu = 'Mavzu 200 belgidan oshmasin';
  if (!d.matn) errors.matn = 'Matnni kiriting';
  else if (d.matn.length > 3000) errors.matn = 'Matn 3000 belgidan oshmasin';
  return { d, errors };
}

async function canAccessTaklif(actor, row, req) {
  if (isAdmin(actor) || row.user_id === actor.id) return true;
  if (actor.role === 'dekanat') {
    if (row.bolim_id === null) return true;
    const scope = await userScope(actor, req);
    return scope.bolimIds.includes(Number(row.bolim_id));
  }
  return false;
}

async function canRespondTaklif(actor, row, req) {
  if (isAdmin(actor)) return true;
  if (actor.role === 'dekanat') {
    if (row.bolim_id === null) return true;
    const scope = await userScope(actor, req);
    return scope.bolimIds.includes(Number(row.bolim_id));
  }
  return false;
}

function decorateRow(row, currentUserId) {
  const isOwner = Number(row.user_id) === Number(currentUserId);
  const muallif = row.anonim && !isOwner
    ? 'Anonim foydalanuvchi'
    : [row.familiya, row.ism, row.ochestva].filter(Boolean).join(' ');
  return {
    ...row,
    isOwner,
    muallif,
    turiLabel: TURI_LABEL[row.turi] || row.turi,
    statusLabel: STATUS_LABEL[row.status] || row.status,
    statusBadge: STATUS_BADGE[row.status] || 'b-kelmadi',
  };
}

router.get('/takliflar', ah(async (req, res) => {
  const turi = TURLAR.includes(req.query.turi) ? req.query.turi : '';
  const status = STATUSLAR.includes(req.query.status) ? req.query.status : '';
  const q = String(req.query.q || '').trim();
  const manager = isManager(req.user);

  const conds = [];
  const params = [];
  let idx = 1;

  if (req.user.role === 'admin') {
    // admin hammasini ko'radi
  } else if (req.user.role === 'dekanat') {
    const scope = await userScope(req.user, req);
    conds.push(`(t.user_id = $${idx} OR t.bolim_id IS NULL OR t.bolim_id = ANY($${idx + 1}::bigint[]))`);
    params.push(req.user.id, scope.bolimIds);
    idx += 2;
  } else {
    conds.push(`t.user_id = $${idx}`);
    params.push(req.user.id);
    idx += 1;
  }

  if (turi) {
    conds.push(`t.turi = $${idx}`);
    params.push(turi);
    idx += 1;
  }
  if (status) {
    conds.push(`t.status = $${idx}`);
    params.push(status);
    idx += 1;
  }
  if (q) {
    conds.push(`(t.mavzu ILIKE $${idx} OR t.matn ILIKE $${idx})`);
    params.push(`%${q}%`);
    idx += 1;
  }

  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const { rows } = await db.query(
    `SELECT t.*, b.nomi AS bolim_nomi,
            u.ism, u.familiya, u.ochestva, u.role AS muallif_role,
            to_char(t.created_at AT TIME ZONE 'Asia/Tashkent', 'DD.MM.YYYY HH24:MI') AS vaqt_fmt
       FROM takliflar t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN bolimlar b ON b.id = t.bolim_id
       ${where}
       ORDER BY t.created_at DESC
       LIMIT 200`,
    params,
  );

  const items = rows.map((r) => decorateRow(r, req.user.id));
  res.render('takliflar/list', {
    title: 'Takliflar va shikoyatlar',
    items,
    manager,
    filters: { turi, status, q },
    statusOptions: STATUSLAR.map((k) => ({ value: k, label: STATUS_LABEL[k] })),
  });
}));

router.get('/takliflar/yangi', ah(async (req, res) => {
  const bolimlar = await opts.bolimTree({ onlyActive: true });
  res.render('takliflar/form', {
    title: 'Yangi taklif yoki shikoyat',
    t: { turi: 'taklif' },
    bolimlar,
  });
}));

router.post('/takliflar', ah(async (req, res) => {
  const { d, errors } = parseCreate(req.body);
  if (d.bolim_id && !errors.bolim_id) {
    const { rows: [b] } = await db.query('SELECT id FROM bolimlar WHERE id = $1 AND status', [d.bolim_id]);
    if (!b) errors.bolim_id = "Bo'lim topilmadi";
  }

  if (Object.keys(errors).length) {
    const bolimlar = await opts.bolimTree({ onlyActive: true });
    return res.status(400).render('takliflar/form', {
      title: 'Yangi taklif yoki shikoyat',
      t: d,
      errors,
      bolimlar,
    });
  }

  const { rows: [created] } = await db.query(
    `INSERT INTO takliflar (user_id, bolim_id, turi, mavzu, matn, anonim)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [req.user.id, d.bolim_id, d.turi, d.mavzu, d.matn, d.anonim],
  );
  await audit({
    req,
    amal: 'taklif.create',
    obyekt: 'takliflar',
    obyektId: created.id,
    yangi: { turi: d.turi, bolim_id: d.bolim_id, anonim: d.anonim },
  });
  flash(req, 'ok', 'Murojaatingiz qabul qilindi');
  res.redirect(`/takliflar/${created.id}`);
}));

router.get('/takliflar/:id', ah(async (req, res) => {
  const id = idParam(req.params.id);
  const { rows: [row] } = await db.query(
    `SELECT t.*, b.nomi AS bolim_nomi,
            u.ism, u.familiya, u.ochestva, u.role AS muallif_role,
            ju.ism AS j_ism, ju.familiya AS j_familiya,
            to_char(t.created_at AT TIME ZONE 'Asia/Tashkent', 'DD.MM.YYYY HH24:MI') AS vaqt_fmt,
            to_char(t.javob_vaqti AT TIME ZONE 'Asia/Tashkent', 'DD.MM.YYYY HH24:MI') AS javob_vaqti_fmt
       FROM takliflar t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN bolimlar b ON b.id = t.bolim_id
       LEFT JOIN users ju ON ju.id = t.javob_bergan_id
      WHERE t.id = $1`,
    [id],
  );
  if (!row) throw notFound('Taklif yoki shikoyat topilmadi');
  if (!(await canAccessTaklif(req.user, row, req))) throw forbidden();

  const item = decorateRow(row, req.user.id);
  item.javobBergan = row.j_familiya ? `${row.j_familiya} ${row.j_ism}` : '';
  const canRespond = await canRespondTaklif(req.user, row, req);
  const canDelete = isAdmin(req.user) || (item.isOwner && row.status === 'yangi');

  res.render('takliflar/show', {
    title: item.mavzu,
    item,
    canRespond,
    canDelete,
    statusOptions: STATUSLAR.map((k) => ({ value: k, label: STATUS_LABEL[k] })),
  });
}));

router.post('/takliflar/:id/javob', ah(async (req, res) => {
  const id = idParam(req.params.id);
  const { rows: [old] } = await db.query('SELECT * FROM takliflar WHERE id = $1', [id]);
  if (!old) throw notFound('Taklif yoki shikoyat topilmadi');
  if (!(await canRespondTaklif(req.user, old, req))) throw forbidden();

  const status = String(req.body.status || '').trim();
  const javob = String(req.body.javob || '').trim() || null;

  if (!STATUSLAR.includes(status)) {
    flash(req, 'err', "Noto'g'ri holat tanlandi");
    return res.redirect(`/takliflar/${id}`);
  }
  if (javob && javob.length > 3000) {
    flash(req, 'err', 'Javob matni 3000 belgidan oshmasin');
    return res.redirect(`/takliflar/${id}`);
  }

  await db.query(
    `UPDATE takliflar
        SET status = $1,
            javob = $2,
            javob_bergan_id = $3,
            javob_vaqti = CASE WHEN $2 IS NOT NULL THEN now() ELSE javob_vaqti END
      WHERE id = $4`,
    [status, javob, req.user.id, id],
  );
  await audit({
    req,
    amal: 'taklif.respond',
    obyekt: 'takliflar',
    obyektId: id,
    eski: { status: old.status },
    yangi: { status, hasJavob: Boolean(javob) },
  });
  flash(req, 'ok', 'Javob saqlandi');
  res.redirect(`/takliflar/${id}`);
}));

router.post('/takliflar/:id/delete', ah(async (req, res) => {
  const id = idParam(req.params.id);
  const { rows: [old] } = await db.query('SELECT * FROM takliflar WHERE id = $1', [id]);
  if (!old) throw notFound('Taklif yoki shikoyat topilmadi');

  const allowed = isAdmin(req.user) || (old.user_id === req.user.id && old.status === 'yangi');
  if (!allowed) throw forbidden("Faqat yangi holatdagi o'z murojaatingizni o'chirishingiz mumkin");

  await db.query('DELETE FROM takliflar WHERE id = $1', [id]);
  await audit({ req, amal: 'taklif.delete', obyekt: 'takliflar', obyektId: id, eski: { turi: old.turi, status: old.status } });
  flash(req, 'ok', "O'chirildi");
  res.redirect('/takliflar');
}));

module.exports = router;
