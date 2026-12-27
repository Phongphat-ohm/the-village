-- Phase 32: Product description field for product management & Price Tag Designer {{description}}
ALTER TABLE shop_products
    ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
