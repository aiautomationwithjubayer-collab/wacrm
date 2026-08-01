-- ============================================================
-- 041_product_catalog.sql — product catalog for the e-commerce AI agent
--
-- `products` mirrors the reference `Product` model's fields (title,
-- description, category, price/currency, cta_buttons, stock tracking,
-- quick-reply keywords), plus the same hybrid FTS/semantic retrieval
-- pattern `ai_knowledge_chunks` already uses (migration 030) — one row
-- IS the searchable unit here (a product's title+description is already
-- chunk-sized, no document/chunk split needed). `product_media` holds
-- per-product images (and general, product_id-null, attachments).
-- `image_match_logs` records every `match_product_from_image` tool call
-- for owner review (matched product + confidence, or a miss).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- products
-- ============================================================
CREATE TABLE IF NOT EXISTS products (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id            uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by            uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  title                 text NOT NULL,
  description           text,
  category              text,
  price                 numeric(10,2) NOT NULL DEFAULT 0,
  currency              text NOT NULL DEFAULT 'BDT',
  cta_buttons           text[] NOT NULL DEFAULT ARRAY['Buy', 'Details'],
  is_active             boolean NOT NULL DEFAULT true,
  in_stock              boolean NOT NULL DEFAULT true,
  -- NULL = stock not tracked (in_stock is the manual source of truth).
  -- Set = the source of truth; app code keeps in_stock in sync on writes.
  stock_quantity        integer,
  low_stock_threshold   integer,
  quick_reply_keywords  text[] NOT NULL DEFAULT '{}',
  -- Same language-neutral 'simple' FTS config as ai_knowledge_chunks.
  fts                   tsvector GENERATED ALWAYS AS (
                          to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(description, '') || ' ' || coalesce(category, ''))
                        ) STORED,
  embedding             vector(1536),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS products_account_id_idx ON products (account_id);
CREATE INDEX IF NOT EXISTS products_category_idx ON products (account_id, category);
CREATE INDEX IF NOT EXISTS products_fts_idx ON products USING gin (fts);
CREATE INDEX IF NOT EXISTS products_embedding_idx
  ON products USING hnsw (embedding vector_cosine_ops);

ALTER TABLE products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS products_select ON products;
CREATE POLICY products_select ON products FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS products_insert ON products;
CREATE POLICY products_insert ON products FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS products_update ON products;
CREATE POLICY products_update ON products FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS products_delete ON products;
CREATE POLICY products_delete ON products FOR DELETE
  USING (is_account_member(account_id, 'admin'));

CREATE OR REPLACE FUNCTION public.update_products_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS products_updated_at ON products;
CREATE TRIGGER products_updated_at
  BEFORE UPDATE ON products
  FOR EACH ROW
  EXECUTE FUNCTION public.update_products_updated_at();

-- ============================================================
-- product_media — images/attachments. product_id NULL = general
-- knowledge media (not tied to one product).
-- ============================================================
CREATE TABLE IF NOT EXISTS product_media (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  product_id     uuid REFERENCES products(id) ON DELETE CASCADE,
  file_url       text NOT NULL,
  file_type      text NOT NULL DEFAULT 'image' CHECK (file_type IN ('image', 'video', 'audio', 'document')),
  transcription  text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS product_media_account_id_idx ON product_media (account_id);
CREATE INDEX IF NOT EXISTS product_media_product_id_idx ON product_media (product_id);

ALTER TABLE product_media ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS product_media_select ON product_media;
CREATE POLICY product_media_select ON product_media FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS product_media_insert ON product_media;
CREATE POLICY product_media_insert ON product_media FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS product_media_update ON product_media;
CREATE POLICY product_media_update ON product_media FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS product_media_delete ON product_media;
CREATE POLICY product_media_delete ON product_media FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ============================================================
-- image_match_logs — every match_product_from_image tool call, for
-- owner review (did the agent guess right?).
-- ============================================================
CREATE TABLE IF NOT EXISTS image_match_logs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id         uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id         uuid REFERENCES contacts(id) ON DELETE SET NULL,
  description        text NOT NULL,
  matched_product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  confidence         real,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS image_match_logs_account_id_idx ON image_match_logs (account_id);

ALTER TABLE image_match_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS image_match_logs_select ON image_match_logs;
CREATE POLICY image_match_logs_select ON image_match_logs FOR SELECT
  USING (is_account_member(account_id));

-- Insert-only from the service-role tool executor — no dashboard write path.

-- ============================================================
-- Retrieval RPCs — same shape as match_ai_knowledge_fts/semantic
-- (migration 030), scoped to products.
-- ============================================================
CREATE OR REPLACE FUNCTION public.match_products_fts(
  p_account_id  uuid,
  p_query       text,
  p_match_count integer
)
RETURNS TABLE (id uuid, title text, description text, rank real) AS $$
  SELECT p.id, p.title, p.description,
         ts_rank(p.fts, plainto_tsquery('simple', p_query)) AS rank
  FROM products p
  WHERE p.account_id = p_account_id
    AND p.is_active
    AND p.fts @@ plainto_tsquery('simple', p_query)
  ORDER BY rank DESC
  LIMIT GREATEST(p_match_count, 0);
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.match_products_semantic(
  p_account_id      uuid,
  p_query_embedding text,
  p_match_count     integer,
  -- When set, restricts to these candidate ids (image-match tool passes
  -- the model's own shortlist rather than searching the whole catalog).
  p_candidate_ids   uuid[] DEFAULT NULL
)
RETURNS TABLE (id uuid, title text, description text, distance real) AS $$
  SELECT p.id, p.title, p.description,
         (p.embedding <=> p_query_embedding::vector(1536)) AS distance
  FROM products p
  WHERE p.account_id = p_account_id
    AND p.is_active
    AND p.embedding IS NOT NULL
    AND (p_candidate_ids IS NULL OR p.id = ANY(p_candidate_ids))
  ORDER BY p.embedding <=> p_query_embedding::vector(1536)
  LIMIT GREATEST(p_match_count, 0);
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.match_products_fts(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_products_fts(uuid, text, integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.match_products_semantic(uuid, text, integer, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_products_semantic(uuid, text, integer, uuid[]) TO authenticated, service_role;

-- ============================================================
-- product-images storage bucket. Public bucket (Meta/evolution/WaSender
-- all fetch by public URL, same trade-off as avatars/flow-media).
-- Path convention: product-images/{account_id}/<file> — account-scoped,
-- not per-user, since products are shared across the whole team (unlike
-- flow-media/avatars which are per-uploader).
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'product-images',
  'product-images',
  TRUE,
  5242880, -- 5 MB (Meta's image cap)
  ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Product images are publicly readable" ON storage.objects;
CREATE POLICY "Product images are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'product-images');

DROP POLICY IF EXISTS "Account admins can upload product images" ON storage.objects;
CREATE POLICY "Account admins can upload product images"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'product-images'
    AND is_account_member(((storage.foldername(name))[1])::uuid, 'admin')
  );

DROP POLICY IF EXISTS "Account admins can update product images" ON storage.objects;
CREATE POLICY "Account admins can update product images"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'product-images'
    AND is_account_member(((storage.foldername(name))[1])::uuid, 'admin')
  );

DROP POLICY IF EXISTS "Account admins can delete product images" ON storage.objects;
CREATE POLICY "Account admins can delete product images"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'product-images'
    AND is_account_member(((storage.foldername(name))[1])::uuid, 'admin')
  );
