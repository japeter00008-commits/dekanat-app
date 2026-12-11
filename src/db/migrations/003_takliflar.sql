-- =====================================================================
-- 003_takliflar — Takliflar va shikoyatlar jadvali
-- =====================================================================
CREATE TABLE IF NOT EXISTS takliflar (
  id              BIGSERIAL PRIMARY KEY,
  user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bolim_id        BIGINT REFERENCES bolimlar(id) ON DELETE SET NULL,
  turi            VARCHAR(20) NOT NULL CHECK (turi IN ('taklif', 'shikoyat')),
  mavzu           VARCHAR(200) NOT NULL,
  matn            TEXT NOT NULL CHECK (char_length(matn) <= 3000),
  anonim          BOOLEAN NOT NULL DEFAULT FALSE,
  status          VARCHAR(25) NOT NULL DEFAULT 'yangi'
                  CHECK (status IN ('yangi', 'korib_chiqilmoqda', 'hal_qilindi', 'rad_etildi')),
  javob           TEXT CHECK (char_length(javob) <= 3000),
  javob_bergan_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  javob_vaqti     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_takliflar_user   ON takliflar (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_takliflar_status ON takliflar (status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_takliflar_bolim  ON takliflar (bolim_id);

DROP TRIGGER IF EXISTS trg_takliflar_updated_at ON takliflar;
CREATE TRIGGER trg_takliflar_updated_at BEFORE UPDATE ON takliflar
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
